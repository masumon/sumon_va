"""AI Hub — many AI connections, one dependable answer.

The admin adds any number of keys (Gemini, Groq, OpenRouter, NVIDIA, Cloudflare,
Mistral, Vercel AI Gateway, a local Ollama/LM Studio server, or paid OpenAI /
Claude / DeepSeek / xAI). For every call the hub:

* tries free connections first and paid ones last (paid only within a daily cap),
* ranks each connection's models for the task (chat / translate / vision /
  writing / json) by a Bangla self-test plus the real success rate and speed it
  has measured, so it "learns" which model works best,
* on a limit, outage, timeout or bad key moves on to the next model/connection
  and rests the failing one for a while.

Models are never hard-coded: they are discovered from each provider's model list
and tested when a key is added and again by the daily check, because free model
lists and limits change every month.

Storage: three rows in the settings table (no schema change) — the connection
list Fernet-encrypted as one JSON blob, plus plain JSON for stats and prefs.
The single key saved by the old "Google AI" card is migrated in automatically
and left in place, so nothing that used it stops working.
"""
from __future__ import annotations

from app.core import bg as _bg
import asyncio
import hashlib
import hmac
import json
import logging
import re
import time
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import ai_gemini as ag
from app.assistant import ai_providers as ap
from app.assistant import privacy
from app.core.totp_crypto import decrypt_totp_secret, encrypt_totp_secret
from app.models.models import Setting

logger = logging.getLogger(__name__)

CONN_SETTING = "ai_hub_connections_enc"
STATS_SETTING = "ai_hub_stats"
PREFS_SETTING = "ai_hub_prefs"
QUOTA_SETTING = "ai_hub_quota"          # Phase 2: per-provider quota state (persisted — rest survives a restart)
EXACT_CACHE_SETTING = "va_ai_exact_cache"      # Phase 2: exact cache (SHA256 keys)
SEMANTIC_CACHE_SETTING = "va_ai_semantic_cache"  # Phase 6: semantic cache (pseudonymized keys)
MEDIA_CACHE_SETTING = "va_ai_media_cache"      # Phase 6: media-id cache (30-day reuse)
TASKS = ("chat", "translate", "vision", "writing", "json")
PAID_PROVIDERS = {"openai", "anthropic", "deepseek", "xai"}
DEFAULT_PREFS: dict[str, Any] = {"allow_paid": True, "paid_daily_cap": 100, "tasks": {}}

# Rest periods after a failure (seconds).
REST_BAD_KEY, REST_LIMIT, REST_ERROR = 6 * 3600, 15 * 60, 120
REST_RATE = 60  # pure rate-limit ("too many requests right now"): back in 1 minute

def _limit_kind(exc: httpx.HTTPStatusError) -> str:
    """'quota' when the provider says the daily/free quota is really used up,
    'rate' when it is only a short burst/rate limit. The two must never be
    confused: a rate limit clears in a minute, a quota only tomorrow (or with
    billing). Reads the error body, because the status code (429) is the same."""
    try:
        body = (exc.response.text or "").lower()
    except Exception:  # noqa: BLE001
        body = ""
    if any(k in body for k in ("quota", "daily", "insufficient", "billing", "credit", "out of credits", "usage limit", "free tier")):
        return "quota"
    if any(k in body for k in ("rate_limit", "rate limit", "too many requests", "slow down", "throttl")):
        return "rate"
    return "rate"  # no quota wording: assume a transient burst limit


def parse_retry_after(exc: httpx.HTTPStatusError, now: float | None = None) -> float | None:
    """Seconds the provider itself asked us to wait, or None. Reads the
    Retry-After header (delta-seconds or HTTP-date) first, then common body
    shapes ("retry_after": 30, "try again in 2m"). Clamped to [1 s, 7 days]
    so a bogus value can neither spin a hot retry loop nor rest forever."""
    now_ts = now if now is not None else time.time()
    try:
        header = exc.response.headers.get("retry-after") or exc.response.headers.get("Retry-After") or ""
    except Exception:  # noqa: BLE001
        header = ""
    secs: float | None = None
    if header.strip().isdigit():
        secs = float(header.strip())
    elif header.strip():
        try:
            from email.utils import parsedate_to_datetime

            when = parsedate_to_datetime(header.strip())
            if when is not None:
                if when.tzinfo is None:
                    when = when.replace(tzinfo=timezone.utc)
                secs = when.timestamp() - now_ts
        except (TypeError, ValueError):
            secs = None
    if secs is None:
        try:
            body = exc.response.text or ""
        except Exception:  # noqa: BLE001
            body = ""
        m = re.search(r'retry[_ -]?after["\']?\s*[:=]\s*"?(\d+(?:\.\d+)?)', body, re.I)
        if m:
            secs = float(m.group(1))
        else:
            m = re.search(r"(?:try again|retry|wait) in (\d+(?:\.\d+)?)\s*(s|sec|seconds?|m|min|minutes?|h|hours?)\b", body, re.I)
            if m:
                mult = {"s": 1, "m": 60, "h": 3600}[m.group(2).lower()[0]]
                secs = float(m.group(1)) * mult
    if secs is None or secs != secs:  # absent or NaN
        return None
    return min(max(secs, 1.0), 7 * 86400.0)

_VISION = re.compile(r"gemini|gpt-4o|gpt-4\.1|gpt-5|claude|llama-4|maverick|scout|vision|gemma-?[34]|qwen.*vl|-vl|pixtral|grok-4|nemotron.*vl|glm-[\d.]+v", re.I)
_NOT_CHAT = re.compile(r"embed|whisper|tts|audio|image-gen|dall|moderation|realtime|transcri|guard|rerank|bge|sdxl|flux|stable-diff|speech|ocr-only", re.I)
_GOOD = re.compile(r"gemini|gpt-oss|gpt|claude|llama-3\.3-70b|llama-4|qwen|inkling|gemma|deepseek|mistral|nemotron|kimi|glm|grok", re.I)
_BN = re.compile(r"[ঀ-৿]")

_state: dict[str, Any] = {"at": 0.0, "conns": None, "prefs": None, "stats": None, "dirty_at": 0.0}
_rest: dict[str, float] = {}
# Phase 2 quota state (persisted): conn_id -> {"rest_until": ts, "reset_at": iso|None, "kind": str, "provider": str}
_quota: dict[str, dict[str, Any]] = {}
# Phase 2/6 caches (persisted with the stats flush, capped): exact by SHA256 key,
# semantic as a list of pseudonymized-key entries, media by media_id.
_exact_cache: dict[str, dict[str, Any]] = {}
_semantic_cache: list[dict[str, Any]] = []
_media_cache: dict[str, dict[str, Any]] = {}
# Phase 0 audit log, in-memory (metadata only; flushed with the stats flush).
_audit_mem: list[dict[str, Any]] = []
_flush_lock: asyncio.Lock | None = None


# ── Phase 2 — quota state: reset-aware retry ──────────────────────────────────
# A quota 429 does NOT clear in a fixed 15 minutes: it clears at the
# provider's reset time (daily → next UTC midnight, monthly → 1st of next
# month, minute → +60 s, credit → never on its own). The rest is persisted
# so a server restart does not forget it.

def quota_reset_at(provider: str, now: datetime | None = None) -> datetime | None:
    """When this provider's quota resets (None = no automatic reset)."""
    now = now or datetime.now(timezone.utc)
    window = QUOTA_PROFILES.get(provider, {}).get("window", "daily")
    if window == "daily":
        return (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    if window == "monthly":
        y, m = (now.year + 1, 1) if now.month == 12 else (now.year, now.month + 1)
        return now.replace(year=y, month=m, day=1, hour=0, minute=0, second=0, microsecond=0)
    if window == "minute":
        return now + timedelta(seconds=60)
    return None  # "credit": only billing/top-up brings it back


def rest_until_for(kind: str, provider: str, now: float | None = None,
                   retry_after: float | None = None) -> float:
    """Epoch seconds until this failure kind may be retried (reset-aware).
    A provider-supplied Retry-After is authoritative: it replaces the
    profile guess, so we neither retry early (burn) nor rest past recovery."""
    now_ts = now if now is not None else time.time()
    if retry_after is not None:
        return now_ts + min(max(float(retry_after), 1.0), 7 * 86400.0)
    if kind == "quota":
        reset = quota_reset_at(provider, datetime.fromtimestamp(now_ts, tz=timezone.utc))
        return reset.timestamp() if reset is not None else now_ts + REST_LIMIT
    if kind == "rate":
        return now_ts + REST_RATE
    if kind in ("bad_key", "credits"):
        return now_ts + REST_BAD_KEY
    return now_ts + REST_ERROR


def next_retry_at(conn_id: str, now: float | None = None) -> float | None:
    """When a connection may be retried (persisted quota state); None = now."""
    q = _quota.get(conn_id)
    if not q:
        return None
    until = float(q.get("rest_until") or 0)
    return until if until > (now if now is not None else time.time()) else None


def _set_quota(conn: dict[str, Any], kind: str, retry_after: float | None = None) -> float:
    """Record one failure in the persisted quota state (and the in-memory
    rest). Returns the rest-until epoch. Persistence happens on the next
    _flush_stats (run()/test_all()/keep_alive flush; check() forces one)."""
    until = rest_until_for(kind, str(conn.get("provider") or ""), retry_after=retry_after)
    _rest[conn["id"]] = until
    if retry_after is not None:
        reset = datetime.fromtimestamp(until, timezone.utc)
    else:
        reset = quota_reset_at(str(conn.get("provider") or "")) if kind == "quota" else None
    _quota[conn["id"]] = {"rest_until": until,
                          "reset_at": reset.isoformat(timespec="seconds") if reset else None,
                          "kind": kind, "provider": str(conn.get("provider") or "")}
    return until


def _cleanup_expired(now: float | None = None) -> int:
    """Drop expired rest/quota entries (keep-alive + daily housekeeping, so
    stale rests never accumulate or resurrect after a restart)."""
    now_ts = now if now is not None else time.time()
    gone = 0
    for key in [k for k, until in list(_rest.items()) if until <= now_ts]:
        _rest.pop(key, None)
        gone += 1
    for cid in [c for c, q in list(_quota.items()) if float(q.get("rest_until") or 0) <= now_ts]:
        _quota.pop(cid, None)
        gone += 1
    return gone


def _probe_skip_reason(conn: dict[str, Any], now: float | None = None) -> str | None:
    """Why an AUTOMATIC probe (keep-alive/daily/test-all-auto) must not burn a
    request on this connection, or None if probing is worthwhile. Manual
    retest/add still probe — the owner asked, and a fixed key must recover."""
    if not conn.get("enabled"):
        return "disabled"
    now_ts = now if now is not None else time.time()
    if _rest.get(conn["id"], 0) > now_ts or (next_retry_at(conn["id"], now_ts) or 0) > now_ts:
        return "resting"
    if conn.get("status") == "bad":
        return "bad_key"
    q = _quota.get(conn["id"]) or {}
    if q.get("kind") in ("credits", "bad_key") or str(conn.get("last_error") or "").startswith("402"):
        return "credits"  # 402: probing cannot mint credit; owner tops up / retests
    if conn.get("status") == "limit" and q.get("kind") == "quota":
        try:
            reset_ts = datetime.fromisoformat(str(q.get("reset_at") or "")).timestamp()
        except ValueError:
            reset_ts = 0.0
        if reset_ts > now_ts:
            return "quota"  # reset not reached yet: never re-burn the same window
    return None


def _clear_quota(conn_id: str) -> None:
    _quota.pop(conn_id, None)
    _rest.pop(conn_id, None)


def quota_status() -> list[dict[str, Any]]:
    """Persisted quota state, for the admin status screen."""
    now_ts = time.time()
    out = []
    for cid, q in _quota.items():
        until = float(q.get("rest_until") or 0)
        out.append({"connection_id": cid, "provider": q.get("provider", ""), "kind": q.get("kind", ""),
                    "resting": until > now_ts, "rest_until": datetime.fromtimestamp(until, timezone.utc).isoformat(timespec="seconds") if until else "",
                    "reset_at": q.get("reset_at") or ""})
    return out


# ── Phase 2 — exact cache (SHA256, TTL hours–days) ────────────────────────────

def exact_cache_key(task: str, user: str, system: str = "") -> str:
    seed = f"{task}\n{system}\n{user}" if system else f"{task}\n{user}"
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


def _entry_valid(entry: dict[str, Any], now_ts: float) -> bool:
    try:
        at = datetime.fromisoformat(str(entry.get("at") or "")).timestamp()
    except ValueError:
        return False
    return now_ts - at < float(entry.get("ttl_h") or 24) * 3600


def exact_cache_get(store: dict[str, Any], key: str, now_ts: float | None = None) -> str | None:
    entry = store.get(key)
    if not isinstance(entry, dict):
        return None
    now_ts = now_ts if now_ts is not None else time.time()
    return str(entry.get("reply") or "") if _entry_valid(entry, now_ts) else None


def exact_cache_put(store: dict[str, Any], key: str, reply: str, ttl_h: float = 24,
                    now: datetime | None = None, cap: int = 200) -> dict[str, Any]:
    """Store one exact-cache entry (oldest evicted past the cap)."""
    now = now or datetime.now(timezone.utc)
    store[key] = {"reply": reply, "at": now.isoformat(timespec="seconds"), "ttl_h": ttl_h}
    while len(store) > cap:
        oldest = min(store, key=lambda k: str(store[k].get("at") or ""))
        del store[oldest]
    return store


# ── Phase 6 — semantic cache (pseudonymized keys, threshold ≥ 0.93) ──────────

SEMANTIC_THRESHOLD = 0.93


def semantic_cache_lookup(store: list[dict[str, Any]], query: str, *, threshold: float = SEMANTIC_THRESHOLD,
                          person: str | None = None, topic: str | None = None,
                          now_ts: float | None = None, strict_person: bool = False) -> str | None:
    """Closest cached reply for the same meaning (per-person/per-topic).
    Keys are pseudonymized text, never raw PII. Never used for
    family-private / time-sensitive / personal answers — the caller decides
    that with `allow_cache`/`sensitive` before calling."""
    from app.assistant import classifier as _clf

    now_ts = now_ts if now_ts is not None else time.time()
    best: tuple[float, str] | None = None
    for entry in store:
        if not isinstance(entry, dict) or not _entry_valid(entry, now_ts):
            continue
        if person and entry.get("person") not in (None, person):
            continue
        if strict_person and entry.get("person") != person:
            continue  # F-15: a reply cached without a person (or for someone else) is never replayed into this chat
        if topic and entry.get("topic") not in (None, topic):
            continue
        score = _clf.token_similarity(query or "", str(entry.get("key") or ""))
        if score >= threshold and (best is None or score > best[0]):
            best = (score, str(entry.get("reply") or ""))
    return best[1] if best else None


def semantic_cache_put(store: list[dict[str, Any]], key: str, reply: str, *,
                       person: str | None = None, topic: str | None = None,
                       ttl_h: float = 24, now: datetime | None = None, cap: int = 200) -> list[dict[str, Any]]:
    """Store one semantic-cache entry (key must already be pseudonymized)."""
    now = now or datetime.now(timezone.utc)
    store[:] = [e for e in store if e.get("key") != key]
    store.append({"key": key, "reply": reply, "person": person, "topic": topic,
                  "at": now.isoformat(timespec="seconds"), "ttl_h": ttl_h})
    while len(store) > cap:
        store.pop(0)
    return store


# ── Phase 6 — media-id cache (30-day reuse) ───────────────────────────────────

def media_cache_get(store: dict[str, Any], media_id: str, now_ts: float | None = None,
                    ttl_days: int = 30) -> str | None:
    entry = store.get(media_id)
    if not isinstance(entry, dict):
        return None
    now_ts = now_ts if now_ts is not None else time.time()
    try:
        at = datetime.fromisoformat(str(entry.get("at") or "")).timestamp()
    except ValueError:
        return None
    return str(entry.get("text") or "") if now_ts - at < ttl_days * 86400 else None


def media_cache_put(store: dict[str, Any], media_id: str, text: str,
                    now: datetime | None = None, cap: int = 200) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    store[media_id] = {"text": text, "at": now.isoformat(timespec="seconds")}
    while len(store) > cap:
        oldest = min(store, key=lambda k: str(store[k].get("at") or ""))
        del store[oldest]
    return store


def _audit(provider: str, tier: int, pseudonymized: bool, message_id: str | None = None,
           event: str = "ai_call", *, model: str | None = None, kind: str = "chat", chars: int = 0) -> None:
    """Append one metadata-only audit entry to the in-memory log (flushed
    with the stats flush). Content is never recorded."""
    _audit_mem.append(privacy.audit_entry(provider=provider, tier=tier, pseudonymized=pseudonymized,
                                          message_id=message_id, event=event, model=model, kind=kind, chars=chars))
    while len(_audit_mem) > privacy.AI_AUDIT_MAX:
        _audit_mem.pop(0)


class HubError(Exception):
    def __init__(self, message_bn: str, message_en: str, status: int = 503) -> None:
        super().__init__(message_en)
        self.message_bn, self.message_en, self.status = message_bn, message_en, status


# ── storage ──────────────────────────────────────────────────────────────────

async def _rows(db: AsyncSession, keys: list[str]) -> dict[str, Any]:
    """Read-only views (`.value`) of live settings. Egress-saving: each value is downloaded only when its md5 changed
    (the AI caches here are 45-91 KB and were re-downloaded every minute)."""
    from types import SimpleNamespace

    from app.core import settings_cache

    return {k: SimpleNamespace(key=k, value=v) for k, v in (await settings_cache.read_values(db, keys)).items()}


async def _put(db: AsyncSession, key: str, value: str, secret: bool) -> None:
    from app.core import settings_cache

    row = await settings_cache.row_for_write(db, key, include_deleted=False)  # never download the old value just to replace it
    settings_cache.remember(key, value)
    if row:
        row.value, row.is_secret = value, secret
    else:
        db.add(Setting(key=key, value=value, data_type="string", is_secret=secret, is_editable=False,
                       description="AI Hub (managed by Admin → AI সংযোগ)"))


def _today() -> str:
    return date.today().isoformat()


def _fresh_stats() -> dict[str, Any]:
    return {"day": _today(), "count": 0, "paid": 0, "per": {}, "models": {}}


async def _load(db: AsyncSession, force: bool = False) -> None:
    if not force and _state["conns"] is not None and time.monotonic() - _state["at"] < 60:
        return
    rows = await _rows(db, [CONN_SETTING, STATS_SETTING, PREFS_SETTING, QUOTA_SETTING,
                            EXACT_CACHE_SETTING, SEMANTIC_CACHE_SETTING, MEDIA_CACHE_SETTING])
    # Phase 2: persisted quota state restores the in-memory rest windows, so a
    # restart does not forget that a provider is resting until its reset time.
    try:
        saved_quota = json.loads(rows[QUOTA_SETTING].value) if QUOTA_SETTING in rows and rows[QUOTA_SETTING].value else {}
        if isinstance(saved_quota, dict):
            _quota.update({k: v for k, v in saved_quota.items() if isinstance(v, dict)})
            now_ts = time.time()
            for cid, q in list(_quota.items()):
                until = float(q.get("rest_until") or 0)
                if until > now_ts:
                    _rest[cid] = until
                else:
                    _quota.pop(cid, None)
    except (ValueError, TypeError):
        pass
    for key, store in ((EXACT_CACHE_SETTING, _exact_cache), (MEDIA_CACHE_SETTING, _media_cache)):
        try:
            data = json.loads(rows[key].value) if key in rows and rows[key].value else {}
            if isinstance(data, dict):
                store.clear()
                store.update(data)
        except (ValueError, TypeError):
            pass
    try:
        data = json.loads(rows[SEMANTIC_CACHE_SETTING].value) if SEMANTIC_CACHE_SETTING in rows and rows[SEMANTIC_CACHE_SETTING].value else []
        if isinstance(data, list):
            _semantic_cache.clear()
            _semantic_cache.extend(data)
    except (ValueError, TypeError):
        pass
    conns: list[dict[str, Any]] = []
    enc = rows[CONN_SETTING].value if CONN_SETTING in rows else ""
    if enc:
        try:
            conns = json.loads(decrypt_totp_secret(enc)) or []
        except Exception as exc:  # noqa: BLE001
            logger.warning("AI hub: could not read connections: %s", type(exc).__name__)
    try:
        prefs = {**DEFAULT_PREFS, **json.loads(rows[PREFS_SETTING].value)} if PREFS_SETTING in rows else dict(DEFAULT_PREFS)
    except ValueError:
        prefs = dict(DEFAULT_PREFS)
    # Keep in-memory stats if newer (they are only flushed every 30 s).
    stats = _state["stats"]
    if stats is None:
        try:
            stats = json.loads(rows[STATS_SETTING].value) if STATS_SETTING in rows else _fresh_stats()
        except ValueError:
            stats = _fresh_stats()
    if not conns:
        conns = await _migrate_legacy(db)
    _state.update(at=time.monotonic(), conns=conns, prefs=prefs, stats=stats)


async def _migrate_legacy(db: AsyncSession) -> list[dict[str, Any]]:
    """The single key from the old Google-AI card becomes connection #1."""
    try:
        cfg = await ag.load_config(db)
    except Exception:  # noqa: BLE001
        return []
    if not cfg.get("key"):
        return []
    prov = cfg.get("provider") or "gemini"
    model = (cfg.get("model_raw") or cfg.get("model") or "").split("@")[0]
    conn = _new_conn(prov, cfg["key"], cfg.get("base_url") or "", label="")
    conn["auth"] = cfg.get("auth") or "header"
    if model:
        conn["models"] = [{"id": model, "vision": bool(_VISION.search(model)), "score": 2, "ms": 0}]
    conn["status"], conn["note"] = "ok", "আগের সেটিং থেকে আনা হয়েছে"
    try:  # own session: never commit the caller's half-done work
        from app.core.database import AsyncSessionLocal

        async with AsyncSessionLocal() as s:
            await _put(s, CONN_SETTING, encrypt_totp_secret(json.dumps([conn], ensure_ascii=False)), True)
            await s.commit()
    except Exception as exc:  # noqa: BLE001 — still usable from memory this time
        logger.warning("AI hub: legacy migration save failed: %s", type(exc).__name__)
    return [conn]


async def _save_conns(db: AsyncSession, conns: list[dict[str, Any]]) -> None:
    await _put(db, CONN_SETTING, encrypt_totp_secret(json.dumps(conns, ensure_ascii=False)), True)
    await db.commit()
    _state.update(conns=conns, at=time.monotonic())


async def _flush_stats(force: bool = False) -> None:
    """Persist stats at most every 30 s, outside the caller's session via a serialized background write.
    The same flush persists the quota state, both caches and the AI audit log."""
    if not force and time.monotonic() - _state["dirty_at"] < 30:
        return
    _state["dirty_at"] = time.monotonic()
    snapshot = json.dumps(_state["stats"] or _fresh_stats(), ensure_ascii=False)
    quota_snapshot = json.dumps(_quota, ensure_ascii=False)
    exact_snapshot = json.dumps(_exact_cache, ensure_ascii=False)
    semantic_snapshot = json.dumps(_semantic_cache, ensure_ascii=False)
    media_snapshot = json.dumps(_media_cache, ensure_ascii=False)
    audit_snapshot = list(_audit_mem)
    _audit_mem.clear()

    async def _persist() -> None:
        global _flush_lock
        if _flush_lock is None:
            _flush_lock = asyncio.Lock()
        async with _flush_lock:
            try:
                from app.core.database import AsyncSessionLocal

                async with AsyncSessionLocal() as s:
                    await _put(s, STATS_SETTING, snapshot, False)
                    await _put(s, QUOTA_SETTING, quota_snapshot, False)
                    await _put(s, EXACT_CACHE_SETTING, exact_snapshot, False)
                    await _put(s, SEMANTIC_CACHE_SETTING, semantic_snapshot, False)
                    await _put(s, MEDIA_CACHE_SETTING, media_snapshot, False)
                    await s.commit()
                    await privacy.save_ai_audit(s, audit_snapshot)
            except Exception as exc:  # noqa: BLE001
                logger.warning("AI hub: stats save failed: %s", type(exc).__name__)

    if force:
        await _persist()
    else:
        _bg.spawn(_persist(), name="ai-hub-stats")


def _stats() -> dict[str, Any]:
    st = _state["stats"] or _fresh_stats()
    if st.get("day") != _today():
        st.update(day=_today(), count=0, paid=0, per={})
    _state["stats"] = st
    return st


def _record(cid: str, model: str, task: str, ok: bool, ms: float, paid: bool) -> None:
    st = _stats()
    if ok:
        st["count"] += 1
        st["paid"] += 1 if paid else 0
        st["per"][cid] = st["per"].get(cid, 0) + 1
    m = st["models"].setdefault(f"{cid}|{model}|{task}", {"ok": 0, "fail": 0, "ms": 0})
    if ok:
        m["ms"] = round(ms if not m["ms"] else m["ms"] * 0.7 + ms * 0.3)
        m["ok"] += 1
    else:
        m["fail"] += 1
    # keep counts recent so the ranking keeps learning
    if m["ok"] + m["fail"] > 50:
        m["ok"], m["fail"] = m["ok"] // 2, m["fail"] // 2


# ── connections ──────────────────────────────────────────────────────────────

def _new_conn(provider: str, key: str, base_url: str, label: str) -> dict[str, Any]:
    return {
        "id": uuid.uuid4().hex[:8], "provider": provider, "label": label or ap.PROVIDERS.get(provider, ap.PROVIDERS["custom"])["label"],
        "key": key.strip(), "base_url": base_url.strip(), "auth": "header", "enabled": True,
        "tier": "paid" if provider in PAID_PROVIDERS else "free", "models": [],
        "added_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "checked_at": "", "status": "new", "note": "",
    }


def _tier_order(c: dict[str, Any]) -> int:
    return 1 if c.get("tier") == "paid" else 0


def _rank(conn: dict[str, Any], model: dict[str, Any], task: str) -> float:
    m = _stats()["models"].get(f"{conn['id']}|{model['id']}|{task}") or {}
    tries = m.get("ok", 0) + m.get("fail", 0)
    rate = (m.get("ok", 0) + 1) / (tries + 2)
    ms = m.get("ms") or model.get("ms") or 3000
    speed = (1.5 if task == "chat" else 0.4) * min(ms, 20000) / 10000
    return model.get("score", 1) + 2.5 * rate - speed


def _candidates(task: str, need_vision: bool) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    prefs = _state["prefs"] or DEFAULT_PREFS
    st = _stats()
    now = time.time()
    paid_ok = prefs.get("allow_paid", True) and st["paid"] < int(prefs.get("paid_daily_cap") or 0)
    out: list[tuple[float, int, dict, dict]] = []
    for idx, c in enumerate(_state["conns"] or []):
        if not c.get("enabled") or _rest.get(c["id"], 0) > now:
            continue
        if c.get("tier") == "paid" and not paid_ok:
            continue
        for m in c.get("models") or []:
            if need_vision and not m.get("vision"):
                continue
            if _rest.get(f"{c['id']}|{m['id']}", 0) > now:
                continue
            out.append((_tier_order(c), idx, c, m))
    # free before paid; inside a tier, best measured model first (connection order breaks ties)
    out.sort(key=lambda t: (t[0], -_rank(t[2], t[3], task), t[1]))
    pairs = [(c, m) for _, _, c, m in out]
    # Master Plan §2 names a preferred provider per job, but the hub's own
    # measured ranking is the primary order (this module's promise: it learns
    # which model works best). The plan table now only *seeds* models that
    # have never been tried for this task — a small prior added to their
    # measured rank — so a plan favourite can no longer outrank a model with
    # a proven track record, and free-before-paid always holds. A per-task
    # pin below still wins over everything.
    try:
        from app.assistant.master_plan import ai_routing as _mp_routing

        order = _mp_routing.order_for(task)
        if order:
            model_stats = _stats()["models"]

            def _eff_rank(p: tuple[dict[str, Any], dict[str, Any]]) -> float:
                c, m = p
                rank = _rank(c, m, task)
                st = model_stats.get(f"{c['id']}|{m['id']}|{task}") or {}
                if not (st.get("ok", 0) + st.get("fail", 0)):  # never tried: cold-start seed from the plan order
                    rank += (len(order) + 1 - _mp_routing.rank_of(str(c.get("provider") or ""), task)) * 0.01
                    # Phase 2 capability seed: for the same untried model, the
                    # provider best at this kind of work (voice/video/Bangla)
                    # gets a small prior too, ordered by measured ranking.
                    try:
                        cap_order = ap.best_for(ap.capability_for_task(task), {str(cc.get("provider") or ""): _rank(cc, mm, task)
                                                                               for cc, mm in pairs})
                        cap_rank = cap_order.index(str(c.get("provider") or "")) if str(c.get("provider") or "") in cap_order else len(cap_order)
                        rank += (len(cap_order) - cap_rank) * 0.005
                    except Exception:  # noqa: BLE001 — capability advice must never break ranking
                        pass
                return rank

            pairs.sort(key=lambda p: (_tier_order(p[0]), -_eff_rank(p)))
    except Exception:  # noqa: BLE001 — routing advice must never break a call
        pass
    pin = (prefs.get("tasks") or {}).get(task) or ""
    if pin and ":" in pin:
        cid, mid = pin.split(":", 1)
        pinned = [p for p in pairs if p[0]["id"] == cid and p[1]["id"] == mid]
        pairs = pinned + [p for p in pairs if p not in pinned]
    # at most 4 models per connection so rate-limited top models seamlessly fall back to other working models
    seen: dict[str, int] = {}
    picked = []
    for c, m in pairs:
        if seen.get(c["id"], 0) < 4:
            picked.append((c, m))
            seen[c["id"]] = seen.get(c["id"], 0) + 1
    return picked


async def connection_for(db: AsyncSession, provider: str) -> dict[str, Any] | None:
    """The first enabled connection for one provider (Master Plan modules
    such as Groq-Whisper STT reuse the owner's existing key — no new key
    is ever asked for). Returns the in-memory connection dict or None."""
    await _load(db)
    for c in _state["conns"] or []:
        if c.get("enabled") and c.get("provider") == provider and c.get("key"):
            return c
    return None


async def has_connections(db: AsyncSession) -> bool:
    """True only when some enabled connection can actually answer right now.

    A connection stuck on a limit (resting until its quota resets), a bad key,
    or one with no proven model must NOT count as "connected": the overview
    and the legacy Gemini path both read this, and counting a resting/limited
    connection here is how the app showed AI as connected while no AI could
    answer. A "limit" connection whose rest has expired counts again — it can
    answer, and run() will try it."""
    await _load(db)
    return any(c.get("enabled") and c.get("models") and c.get("status") != "bad"
               and next_retry_at(c["id"]) is None
               for c in _state["conns"] or [])


# ── one call ─────────────────────────────────────────────────────────────────

async def _call(conn: dict[str, Any], model: str, system: str, user: str, *, images=None, json_mode=False,
                max_tokens=2048, timeout=60.0) -> str:
    if conn["provider"] == "gemini":
        import base64

        parts: list[dict] = [{"text": user}]
        for mime, data in images or []:
            parts.append({"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode("ascii")}})
        gen: dict[str, Any] = {"temperature": 0.25, "maxOutputTokens": max_tokens}
        if json_mode:
            gen["responseMimeType"] = "application/json"
        headers, params = ag._auth(conn["key"], conn.get("auth") or "header")
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=8.0)) as client:
            r = await client.post(f"{ag.API_BASE}/models/{model}:generateContent", params=params, headers=headers, json={
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": parts}], "generationConfig": gen})
        if r.status_code != 200:
            raise httpx.HTTPStatusError("generate", request=r.request, response=r)
        out = ((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        return "".join(p.get("text", "") for p in out if not p.get("thought")).strip()
    return await ap.generate(conn["provider"], conn["key"], model, system, user, base_url=conn.get("base_url", ""),
                             max_tokens=max_tokens, json_mode=json_mode, images=images, timeout=timeout)


_SECRETISH = re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-]+|((?:api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*)[^\s,;\"']+"
                        r"|\b(?:sk|gsk|nvapi|vck|xai|AIza|AQ\.)[-_A-Za-z0-9]{8,}")


def _redact(text: str, secret: str = "") -> str:
    """Provider error text is stored (last_error) and logged: strip anything
    key-shaped first — a provider must never echo the owner's key into our
    logs, the admin screen, or a Telegram notice."""
    out = text or ""
    if secret and len(secret) >= 8:
        out = out.replace(secret, "••••••")
    return _SECRETISH.sub(lambda m: (m.group(1) or m.group(2) or "") + "••••••", out)


def _why(exc: Exception, conn: dict[str, Any] | None = None) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        return _redact(f"{exc.response.status_code} {ap.reason(exc) or ag._reason(exc)}".strip(),
                       str((conn or {}).get("key") or ""))
    return type(exc).__name__


def _limit_note(kind: str, provider: str, retry_after: float | None = None, *, key_ok: bool = False) -> str:
    """Honest Bangla wording for a 429 rest: the actual wait, never a guess."""
    tail = ", তবে কী ঠিক আছে" if key_ok else ""
    if retry_after is not None:
        mins = max(1, round(retry_after / 60))
        return f"সীমা শেষ — প্রায় {mins} মিনিট পর আবার চেষ্টা করা হবে{tail}"
    if kind == "quota":
        reset = quota_reset_at(provider)
        if reset is not None:
            return f"ফ্রি সীমা শেষ — আবার শুরু হওয়ার সময় ({reset.strftime('%H:%M UTC')}) আবার চেষ্টা করা হবে{tail}"
        return f"ফ্রি সীমা শেষ — ১৫ মিনিট পর আবার চেষ্টা করুন{tail}"
    return f"একটু বেশি চাপ — ১ মিনিট পরে আবার{tail}"


async def run(db: AsyncSession, task: str, system: str, user: str, *, images=None, json_mode: bool = False,
              max_tokens: int = 2048, budget: float | None = None, meta: dict | None = None,
              is_family: bool = False, family_ai: bool = False, private_media: bool = False,
              category: str | None = None,
              message_id: str | None = None, allow_cache: bool = True, sensitive: bool = False,
              cache_person: str | None = None, cache_topic: str | None = None, allow_pc: bool = True) -> str:
    """Best available answer for `task`, trying connections in order. Raises HubError.

    Last resort (allow_pc): when no SUMONIX AI can answer a text task, an online PC answers
    with its own AI keys (privacy gate already applied; words only, no PC action).

    Phase 0 + N9: the privacy gate runs FIRST — Tier 0 content never reaches any
    provider (HubError, local brain only), Tier 1 only pseudonymized, and
    family media stays local unless `family_ai` OR `private_media` (`private_voice`
    toggle, understanding-only with full masking & sealing) is explicitly on.
    `privacy.CALL_CONTEXT` acts as a mandatory floor so no helper can ever omit
    `is_family`. Every call (including blocked ones and cache hits) is written
    to the metadata-only audit log."""
    await _load(db)
    task = task if task in TASKS else "json"
    need_vision = bool(images)
    ctx = privacy.current_call_context()
    is_family = bool(is_family or ctx.get("is_family"))
    family_ai = bool(family_ai or ctx.get("family_ai"))
    private_media = bool(private_media or (need_vision and ctx.get("private_voice")))
    category = category if category is not None else ctx.get("category")
    message_id = message_id or ctx.get("message_id")
    is_priv = bool(is_family or ctx.get("is_private") or category == "personal")
    if is_priv:
        sensitive = True
        allow_cache = False
    # ── Phase 0 + N9 gate (the choke point: NO cloud-AI call bypasses this) ──
    if need_vision and is_family and not (family_ai or private_media):
        # Images/voice cannot be pseudonymized: family media stays local unless
        # family_ai or the explicit private_voice media-understanding switch is on.
        _audit("blocked", privacy.TIER_LOCAL_ONLY, False, message_id, event="blocked_family_media")
        await _flush_stats()
        raise HubError("পরিবারের ছবি/ভয়েস AI-এ পাঠানো হয় না — ফোনেই দেখা হবে।",
                       "Family media never goes to AI.", 503)
    gate_family_ai = bool(family_ai or (need_vision and private_media))
    gate = privacy.privacy_gate(user, is_family=is_family, family_ai=gate_family_ai, category=category)
    if gate["decision"] == "local_only":
        _audit("blocked", gate["tier"], False, message_id, event="blocked_tier0")
        await _flush_stats()
        raise HubError("এই বার্তায় সংবেদনশীল তথ্য আছে (কোড/পরিচয়পত্র/স্বাস্থ্য/পরিবারের কথা) — AI-এ পাঠানো যাবে না, সহকারী নিজে সামলাবে।",
                       "Tier 0 content — never sent to AI; handled locally by the brain.", 503)
    # Free AI tiers may train on what they receive: other people's phone numbers / e-mails / long numbers leave only as placeholders.
    user, _mapping = gate["safe_text"], gate["mapping"]
    if _mapping:
        system = system + "\n" + privacy.PLACEHOLDER_NOTE
    # ── Phase 2/6 caches (exact → semantic), never for sensitive content ──
    cacheable = bool(allow_cache and not sensitive and not need_vision and task in ("chat", "translate", "writing", "json"))
    cache_key = exact_cache_key(task, user, system) if cacheable else ""
    if cacheable:
        hit = exact_cache_get(_exact_cache, cache_key)
        if hit:
            _audit("cache", gate["tier"], True, message_id, event="cache_hit_exact", kind=task, chars=len(user))
            if meta is not None:
                meta.update(cache_hit="exact", model="cache")
            return privacy.restore(hit, _mapping)
        sem = semantic_cache_lookup(_semantic_cache, user, person=cache_person, topic=cache_topic)
        if sem:
            _audit("cache", gate["tier"], True, message_id, event="cache_hit_semantic", kind=task, chars=len(user))
            if meta is not None:
                meta.update(cache_hit="semantic", model="cache")
            return privacy.restore(sem, _mapping)
    async def _pc_backup() -> str | None:
        if not allow_pc or images:
            return None
        try:
            from app.api.v1.routes import pc_link
            txt = await pc_link.ask_pc_ai(system, user)
        except Exception:  # noqa: BLE001
            txt = ""
        if not txt:
            return None
        _audit("pc", gate["tier"], bool(_mapping), message_id, kind=task, chars=len(user))
        if meta is not None:
            meta.update(label="আমার পিসির AI", model="pc")
        return privacy.restore(txt, _mapping)

    pairs = _candidates(task, need_vision)
    if not pairs:
        backup = await _pc_backup()
        if backup:
            return backup
        if need_vision and any(c.get("enabled") for c in _state["conns"] or []):
            raise HubError("ছবি বুঝতে পারে এমন কোনো AI চালু নেই — Gemini বা অন্য ছবি-বোঝা AI যোগ করুন।",
                           "No connected AI can read images — add Gemini or another image-reading AI.", 400)
        raise HubError("এই মুহূর্তে কোনো AI সংযোগ পাওয়া যাচ্ছে না — Admin → AI সংযোগ দেখুন।",
                       "No AI connection is available right now — see Admin → AI connections.", 503)
    budget = budget or (28.0 if task == "chat" else 150.0)
    per_call = 11.0 if task == "chat" else 90.0
    started = time.monotonic()
    last = ""
    has_audio = bool(images and any((m or "").lower().startswith("audio/") for m, _ in images))
    now_ts = time.time()
    active_pairs = [
        (c, m) for c, m in pairs
        if not (has_audio and c.get("provider") != "gemini")
        and _rest.get(c["id"], 0) <= now_ts
        and _rest.get(f"{c['id']}|{m['id']}", 0) <= now_ts
    ]
    # Hedged Parallel Racing for interactive chat: if 2+ distinct free providers are ready,
    # start #1 immediately and race #2 after 0.85s if #1 hasn't answered yet — fastest wins, loser cancelled.
    if task == "chat" and not images and len(active_pairs) >= 2:
        p1 = active_pairs[0]
        p2 = next((x for x in active_pairs[1:6] if x[0]["id"] != p1[0]["id"] and x[0].get("tier") != "paid"), None)
        if p2 is not None and p1[0].get("tier") != "paid":
            t0_race = time.monotonic()

            async def _race_one(pair: tuple[dict[str, Any], dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any], str]:
                c_, m_ = pair
                txt = await _call(c_, m_["id"], system, user, images=images, json_mode=json_mode,
                                  max_tokens=max_tokens, timeout=min(per_call, budget))
                if not txt:
                    raise ValueError("empty reply")
                return c_, m_, txt

            task1 = asyncio.create_task(_race_one(p1))
            task2: asyncio.Task[tuple[dict[str, Any], dict[str, Any], str]] | None = None
            try:
                done, _ = await asyncio.wait({task1}, timeout=0.85)
                if not done:
                    task2 = asyncio.create_task(_race_one(p2))
                    pending_set: set[asyncio.Task[Any]] = {task1, task2}
                    while pending_set:
                        done, pending_set = await asyncio.wait(pending_set, return_when=asyncio.FIRST_COMPLETED)
                        for dt in done:
                            if dt.cancelled() or dt.exception() is not None:
                                continue
                            win_c, win_m, win_txt = dt.result()
                            for pt in pending_set:
                                pt.cancel()
                            ms_win = (time.monotonic() - t0_race) * 1000
                            _record(win_c["id"], win_m["id"], task, True, ms_win, False)
                            _clear_quota(win_c["id"])
                            _outage_event("up")
                            _audit(str(win_c.get("provider") or ""), gate["tier"], bool(_mapping), message_id,
                                   model=str(win_m.get("id") or ""), kind=task, chars=len(user))
                            if cacheable and not (_mapping and not cache_person):
                                exact_cache_put(_exact_cache, cache_key, win_txt)
                                semantic_cache_put(_semantic_cache, user, win_txt, person=cache_person, topic=cache_topic)
                            if meta is not None:
                                meta.update(label=win_c.get("label"), model=win_m["id"], ms=round(ms_win), raced=True)
                            await _flush_stats()
                            return privacy.restore(win_txt, _mapping)
                elif not task1.cancelled() and task1.exception() is None:
                    win_c, win_m, win_txt = task1.result()
                    ms_win = (time.monotonic() - t0_race) * 1000
                    _record(win_c["id"], win_m["id"], task, True, ms_win, False)
                    _clear_quota(win_c["id"])
                    _outage_event("up")
                    _audit(str(win_c.get("provider") or ""), gate["tier"], bool(_mapping), message_id,
                           model=str(win_m.get("id") or ""), kind=task, chars=len(user))
                    if cacheable and not (_mapping and not cache_person):
                        exact_cache_put(_exact_cache, cache_key, win_txt)
                        semantic_cache_put(_semantic_cache, user, win_txt, person=cache_person, topic=cache_topic)
                    if meta is not None:
                        meta.update(label=win_c.get("label"), model=win_m["id"], ms=round(ms_win))
                    await _flush_stats()
                    return privacy.restore(win_txt, _mapping)
            except Exception:  # noqa: BLE001 — fall through to full sequential loop
                pass
            finally:
                for t_ in (task1, task2):
                    if t_ is not None and not t_.done():
                        t_.cancel()
            # Drop the two already-failed raced pairs so sequential fallback tries fresh ones first
            raced_keys = {(p1[0]["id"], p1[1]["id"]), (p2[0]["id"], p2[1]["id"])}
            active_pairs = [x for x in active_pairs if (x[0]["id"], x[1]["id"]) not in raced_keys]
    for conn, model in active_pairs[:12]:
        left = budget - (time.monotonic() - started)
        if left < 3:
            break
        t0 = time.monotonic()
        try:
            text = await _call(conn, model["id"], system, user, images=images, json_mode=json_mode,
                               max_tokens=max_tokens, timeout=min(per_call, left))
            if not text:
                raise ValueError("empty reply")
            _record(conn["id"], model["id"], task, True, (time.monotonic() - t0) * 1000, conn.get("tier") == "paid")
            _clear_quota(conn["id"])  # healthy again: no rest (a "limit" result keeps its rest)
            _outage_event("up")
            _audit(str(conn.get("provider") or ""), gate["tier"], bool(_mapping), message_id,
                   model=str(model.get("id") or ""), kind=task, chars=len(user))
            if cacheable and not (_mapping and not cache_person):
                exact_cache_put(_exact_cache, cache_key, text)
                semantic_cache_put(_semantic_cache, user, text, person=cache_person, topic=cache_topic)
            if meta is not None:
                meta.update(label=conn.get("label"), model=model["id"], ms=round((time.monotonic() - t0) * 1000))
            await _flush_stats()
            return privacy.restore(text, _mapping)
        except Exception as exc:  # noqa: BLE001 — every failure just moves on to the next option
            _record(conn["id"], model["id"], task, False, 0, False)
            last = f"{conn.get('label')}: {_why(exc, conn)}"
            code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else 0
            if code in (401, 403):
                _set_quota(conn, "bad_key")
                conn["status"], conn["note"] = "bad", "চাবি কাজ করছে না — নতুন চাবি দিন"
                conn["last_error"] = last
            elif code == 402:
                _set_quota(conn, "credits", retry_after=parse_retry_after(exc) if isinstance(exc, httpx.HTTPStatusError) else None)
                conn["status"], conn["note"] = "limit", "পেমেন্ট/বিলিং প্রয়োজন — অন্য ফ্রি AI চলছে"
                conn["last_error"] = last
            elif code == 429:
                # Reset-aware retry: provider Retry-After first, else the
                # profile reset time — never a fixed 15 minutes, and the
                # rest is persisted (flush below) so a restart keeps it.
                kind = _limit_kind(exc)
                retry_after = parse_retry_after(exc)
                _set_quota(conn, kind, retry_after=retry_after)
                conn["status"] = "limit"
                conn["note"] = _limit_note(kind, str(conn.get("provider") or ""), retry_after)
                conn["last_error"] = last
            elif code == 404:
                _rest[f"{conn['id']}|{model['id']}"] = time.time() + REST_BAD_KEY
                conn["last_error"] = last
            elif code == 400:
                _rest[f"{conn['id']}|{model['id']}"] = time.time() + REST_ERROR
                conn["last_error"] = last
            else:
                _rest[f"{conn['id']}|{model['id']}"] = time.time() + REST_ERROR
                conn["last_error"] = last
            _audit(str(conn.get("provider") or ""), gate["tier"], bool(_mapping), message_id, event="ai_fail")
            logger.info("AI hub: %s/%s failed for %s: %s", conn.get("provider"), model["id"], task, _why(exc, conn))
    await _flush_stats()
    ag._note_error(last or "সব AI সংযোগ ব্যর্থ")
    if pairs and not has_audio:  # a voice-only miss (Gemini alone hears audio) is not a whole-cloud outage
        _outage_event("down")
    backup = await _pc_backup()
    if backup:
        return backup
    raise HubError("এই মুহূর্তে কোনো AI উত্তর দিতে পারেনি — একটু পরে আবার চেষ্টা করুন।",
                   "No AI could answer right now — please try again shortly.", 503)


# ── discovery + Bangla self-test ─────────────────────────────────────────────

PROBE_SYSTEM = 'You are a helpful assistant. Reply with JSON only: {"text": "..."}'
PROBE_USER = "বাংলায় এক বাক্যে উত্তর দিন: বাংলাদেশের রাজধানীর নাম কী?"


def _score(text: str) -> int:
    score = 1
    try:
        obj = ag.parse_json_text(text)
        t = str(obj.get("text", "")) if isinstance(obj, dict) else ""
        score += 1 if t else 0
    except ValueError:
        t = text
    letters = [ch for ch in t if ch.isalpha()]
    if letters and len(_BN.findall(t)) / len(letters) > 0.5 and "ঢাকা" in t:
        score += 1
    return score


async def _discover(conn: dict[str, Any]) -> list[str]:
    async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=8.0)) as client:
        if conn["provider"] == "gemini":
            listed = await ag._list_models(client, conn["key"], conn.get("auth") or "header")
            return list(dict.fromkeys([*listed, *ag.PREFERRED_MODELS]))[:12]
        listed = await ap.list_models(client, conn["provider"], conn["key"], conn.get("base_url", ""))
    chat = [m for m in listed if not _NOT_CHAT.search(m)]
    if conn["provider"] == "openrouter":
        chat = [m for m in chat if m.endswith(":free")] or chat
        preferred = [m for m in ap.PROVIDERS.get(conn["provider"], {}).get("models", ()) if m.endswith(":free")]
        first = [m for m in preferred if m in chat]
    else:
        preferred = list(ap.PROVIDERS.get(conn["provider"], {}).get("models", ()))
        first = [m for m in preferred if not listed or m in listed]
    good = sorted((m for m in chat if _GOOD.search(m)), key=lambda m: (-len(re.findall(r"\d+b", m.lower())), m))
    return list(dict.fromkeys([*first, *good, *chat]))[:12]


async def check(conn: dict[str, Any], probe_limit: int = 4) -> dict[str, Any]:
    """Discover + Bangla-test models; updates conn in place. Never raises."""
    from app.assistant.wa_brain import bn_digits  # lazy: wa_brain reaches the hub lazily too (no import cycle)

    conn["checked_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if not ap.base_of(conn["provider"], conn.get("base_url", "")) and conn["provider"] != "gemini":
        conn["status"], conn["note"] = "bad", "এই সংযোগের ঠিকানা (Base URL) দরকার"
        return conn
    auths = ["header", "bearer"] if conn["provider"] == "gemini" and conn["key"].startswith("AQ.") else [conn.get("auth") or "header"]
    good: list[dict[str, Any]] = []
    bad_key = limited = credits = False
    limit_kind, retry_after = "rate", None
    last = ""
    for auth in auths:
        conn["auth"] = auth
        discover_blocked = False
        try:
            names = await _discover(conn)
        except Exception as exc:  # noqa: BLE001
            names, last = [], _why(exc, conn)
            code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else 0
            if code in (401, 403, 402, 429):
                # Discovery itself was refused: probing seed models would only
                # burn more quota against the same wall.
                discover_blocked = True
                bad_key, credits, limited = code in (401, 403), code == 402, code == 429
                if limited:
                    limit_kind, retry_after = _limit_kind(exc), parse_retry_after(exc)
                if credits:
                    retry_after = parse_retry_after(exc)
        if discover_blocked:
            break
        if not names:
            # Discovery failed: probe the known seed models instead of giving
            # up. Gemini used to get NO fallback here, so a discovery hiccup
            # wrongly marked a good Gemini key as "bad".
            names = list(ag.PREFERRED_MODELS)[:3] if conn["provider"] == "gemini" else \
                list(ap.PROVIDERS.get(conn["provider"], {}).get("models", ()))[:3]
        for name in names:
            if len(good) >= probe_limit:
                break
            t0 = time.monotonic()
            try:
                text = await _call(conn, name, PROBE_SYSTEM, PROBE_USER, json_mode=True, max_tokens=512, timeout=25.0)
                good.append({"id": name, "vision": bool(_VISION.search(name)), "score": _score(text),
                             "ms": round((time.monotonic() - t0) * 1000)})
            except httpx.HTTPStatusError as exc:
                code, last = exc.response.status_code, _why(exc, conn)
                if code in (401, 403):
                    bad_key = True
                    break
                if code == 402:  # out of credits / billing needed — the key is fine, money is not
                    credits, retry_after = True, parse_retry_after(exc)
                    break
                if code == 429:  # exists, just limited right now
                    limited = True
                    limit_kind, retry_after = _limit_kind(exc), parse_retry_after(exc)
                    if not any(m["ms"] for m in good):
                        good.append({"id": name, "vision": bool(_VISION.search(name)), "score": 1, "ms": 0})
                    else:  # another model already answered: rest only this model, not the connection
                        _rest[f"{conn['id']}|{name}"] = rest_until_for(limit_kind, str(conn.get("provider") or ""),
                                                                       retry_after=retry_after)
                    break  # never probe the next model into the same 429 wall
            except Exception as exc:  # noqa: BLE001
                last = _why(exc, conn)
        if good or bad_key or credits:
            break
    good.sort(key=lambda m: (-m["score"], m["ms"] or 99999))
    conn["models"] = good
    conn["last_error"] = last[:200]
    if good:
        conn["status"] = "limit" if limited and all(m["ms"] == 0 for m in good) else "ok"
        best = good[0]
        if conn["status"] == "limit":
            # Reset-aware + persisted: a restart must not forget this rest
            # and immediately re-probe into the same quota wall.
            _set_quota(conn, limit_kind, retry_after=retry_after)
            conn["note"] = _limit_note(limit_kind, str(conn.get("provider") or ""), retry_after, key_ok=True)
            await _flush_stats(force=True)
        else:
            conn["note"] = (f"{bn_digits(len(good))}টি বুদ্ধি কাজ করছে · সেরা: {best['id']}"
                            + (" · বাংলায় ভালো" if best["score"] >= 3 else ""))
            conn["last_error"] = ""
            _clear_quota(conn["id"])  # healthy again: no rest (a "limit" result keeps its rest)
    elif credits:  # 402: never "bad key" — the key works, the credit ran out
        conn["status"] = "limit"
        conn["note"] = "টাকা জমা দরকার — জমা/ফ্রি সীমা শেষ; অন্য ফ্রি AI চলছে"
        _set_quota(conn, "credits", retry_after=retry_after)
        await _flush_stats(force=True)
    elif limited:  # discovery 429 with no model list to keep
        conn["status"] = "limit"
        conn["note"] = _limit_note(limit_kind, str(conn.get("provider") or ""), retry_after, key_ok=True)
        _set_quota(conn, limit_kind, retry_after=retry_after)
        await _flush_stats(force=True)
    else:
        conn["status"] = "bad"
        conn["note"] = "চাবি সঠিক নয় বা অনুমতি নেই" if bad_key else f"কোনো বুদ্ধি কাজ করেনি ({last[:80]})" if last else "কোনো বুদ্ধি পাওয়া যায়নি"
        if bad_key:
            _set_quota(conn, "bad_key")
            await _flush_stats(force=True)
    return conn


# ── admin operations ─────────────────────────────────────────────────────────

QUOTA_PROFILES: dict[str, dict[str, str]] = {
    "gemini": {"window": "daily", "reset": "প্রতিদিন সকাল (UTC 00:00)", "bn": "দৈনিক ফ্রি সীমা"},
    "groq": {"window": "minute", "reset": "প্রতি মিনিট / দৈনিক", "bn": "দ্রুত মিনিট ও দৈনিক সীমা"},
    "cerebras": {"window": "daily", "reset": "প্রতিদিন নতুন করে শুরু", "bn": "প্রতিদিনের ব্যবহারের সীমা"},
    "openrouter": {"window": "daily", "reset": "প্রতিদিন UTC 00:00", "bn": "দৈনিক ৫০ ফ্রি অনুরোধ"},
    "cloudflare": {"window": "daily", "reset": "প্রতিদিন UTC 00:00", "bn": "দৈনিক ১০,০০০ নিউরন"},
    "mistral": {"window": "monthly", "reset": "মাসিক / পরীক্ষামূলক সীমা", "bn": "পরীক্ষামূলক ফ্রি সীমা"},
    "sambanova": {"window": "credit", "reset": "ফ্রি জমা শেষ হলে টাকা লাগে", "bn": "সীমিত ফ্রি জমা"},
    "chutes": {"window": "daily", "reset": "দৈনিক ফ্রি সীমা", "bn": "দৈনিক ওপেন-ওয়েট সীমা"},
    "zai": {"window": "daily", "reset": "প্রতিদিনের ফ্রি GLM সীমা / সীমা আবার শুরু", "bn": "ফ্রি GLM সীমা"},
    "siliconflow": {"window": "credit", "reset": "ফ্রি জমা শেষ হলে টাকা জমা", "bn": "সীমিত ফ্রি জমা"},
    "opencode": {"window": "credit", "reset": "জমা টাকা/ফ্রি বুদ্ধির সীমা শেষ হলে টাকা জমা", "bn": "জমা টাকার ওপর সীমা"},
    "llm7": {"window": "minute", "reset": "প্রতি মিনিটে সীমা আবার শুরু", "bn": "মিনিটভিত্তিক ফ্রি রেট সীমা"},
    "ovh": {"window": "minute", "reset": "প্রতি মিনিটে সীমা আবার শুরু", "bn": "মিনিটভিত্তিক ফ্রি রেট সীমা"},
}


def classify_failure(code: int, status: str = "") -> str:
    """Distinguish rate_limit / quota_exhausted / bad_key / down for self-healing & plain-Bangla UI."""
    if code in (401, 403) or status == "bad":
        return "bad_key"
    if code == 402:
        return "quota_exhausted"
    if code == 429 or status == "limit":
        return "rate_limit"
    if code >= 500 or code == 0:
        return "down"
    return "error"


def _public(c: dict[str, Any]) -> dict[str, Any]:
    st = _stats()
    rest = _rest.get(c["id"], 0)
    now_ts = time.time()
    resting = rest > now_ts
    mins_left = max(1, int((rest - now_ts) // 60)) if resting else 0
    prof = QUOTA_PROFILES.get(c["provider"], {"window": "daily", "reset": "নিজে আবার শুরু", "bn": "ফ্রি সীমা"})
    fkind = "" if c.get("status") in ("ok", "new") else classify_failure(0, str(c.get("status") or ""))
    return {
        "id": c["id"], "provider": c["provider"], "label": c.get("label") or c["provider"], "hint": ag.key_hint(c.get("key", "")),
        "base_url": c.get("base_url", ""), "enabled": c.get("enabled", True), "tier": c.get("tier", "free"),
        "status": c.get("status", "new"), "note": c.get("note", ""), "checked_at": c.get("checked_at", ""),
        "last_error": c.get("last_error", ""),
        "resting_until": datetime.fromtimestamp(rest, timezone.utc).isoformat(timespec="seconds") if resting else "",
        "retry_in_minutes": mins_left,
        "failure_kind": fkind,
        "quota_profile": prof,
        "used_today": st["per"].get(c["id"], 0),
        "models": [{k: m.get(k) for k in ("id", "vision", "score", "ms")} for m in c.get("models") or []],
    }


async def summary(db: AsyncSession) -> dict[str, Any]:
    await _load(db, force=True)
    conns = _state["conns"] or []
    st = _stats()
    best = {t: (lambda p: f"{p[0]['label']} · {p[1]['id']}" if p else "")(next(iter(_candidates(t, t == "vision")), None)) for t in TASKS}
    try:
        cfg = await ag.load_config(db)
        enabled = bool(cfg.get("enabled"))
    except Exception:  # noqa: BLE001
        enabled = True
    # One honest line for the owner: ok = answering now, backup = limited/
    # resting but will return on its own, down = bad key / no model / off.
    now_ts = time.time()
    health = {"ok": 0, "backup": 0, "down": 0}
    for c in conns:
        if not c.get("enabled"):
            continue  # switched off by the owner: neither working nor broken — never "down"
        if c.get("status") == "bad" or not c.get("models"):
            health["down"] += 1
        elif c.get("status") == "limit" or _rest.get(c["id"], 0) > now_ts:
            health["backup"] += 1
        else:
            health["ok"] += 1
    one_line = (f"AI: {health['ok']}টি ঠিক আছে · {health['backup']}টি বিকল্প/বিশ্রামে · "
                f"{health['down']}টি বন্ধ/খারাপ") if conns else "AI: কোনো সংযোগ নেই"
    return {
        "enabled": enabled, "connections": [_public(c) for c in conns], "prefs": _state["prefs"],
        "today": {"count": st["count"], "paid": st["paid"]}, "best": best, "last_error": ag.last_error(),
        "quota": quota_status(), "health": health, "one_line": one_line,
        "working": health["ok"],
    }


def detect(key: str) -> str:
    """Thin delegate kept for existing callers: ai_providers.detect is the ONE
    provider detector (it already covers the nvapi-/vck_ prefixes this wrapper
    used to special-case before delegating)."""
    return ap.detect(key)


async def add(db: AsyncSession, key: str, provider: str = "auto", base_url: str = "", account_id: str = "",
              label: str = "") -> dict[str, Any]:
    await _load(db, force=True)
    key = (key or "").strip()
    prov = detect(key) if provider in ("", "auto") else provider
    if prov not in ap.PROVIDERS:
        prov = "custom"
    if prov == "cloudflare":
        if not re.fullmatch(r"[0-9a-f]{32}", (account_id or "").strip()):
            raise HubError("Cloudflare-এর Account ID দিন (৩২ অক্ষরের)।", "Enter your 32-character Cloudflare Account ID.", 400)
        base_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id.strip()}/ai/v1"
    if prov not in ("local", "custom"):
        if base_url.strip():
            raise HubError("এই সেবার ঠিকানা বদলানো যায় না।", "A custom address is not allowed for this service.", 400)
        if len(key) < 12:
            raise HubError("চাবিটা পুরোটা কপি করে বসান।", "Paste the whole key.", 400)
    else:
        from app.core.url_safety import validate_external_url

        if not base_url:
            raise HubError("ঠিকানা দিন।", "Enter the address.", 400)
        try:
            base_url = validate_external_url(base_url)
        except ValueError as exc:
            msg_bn = "লোকাল বা প্রাইভেট ঠিকানা অনুমোদিত নয়; পাবলিক https:// ঠিকানা দিন।" if "private" in str(exc) or "ip" in str(exc) else "ঠিকানা https:// দিয়ে শুরু হতে হবে।"
            raise HubError(msg_bn, f"Invalid Base URL: {exc}", 400) from exc
    conns = list(_state["conns"] or [])
    if key and any(c.get("key") == key and c.get("base_url", "") == (base_url or "") for c in conns):
        raise HubError("এই কী আগেই যোগ করা আছে।", "This key is already added.", 409)
    conn = await check(_new_conn(prov, key or "none", base_url, label))
    if conn["status"] == "bad":
        raise HubError(f"যোগ করা যায়নি — {conn['note']}", f"Could not add — {conn['note']}", 400)
    conns.append(conn)
    await _save_conns(db, conns)
    # make sure the AI switch is on once something works
    try:
        await ag._write(db, {ag.ENABLED_SETTING: ("true", False)})
        await db.commit()
        ag.invalidate()
    except Exception:  # noqa: BLE001
        pass
    return _public(conn)


def _find(cid: str) -> dict[str, Any]:
    for c in _state["conns"] or []:
        if c["id"] == cid:
            return c
    raise HubError("সংযোগ পাওয়া যায়নি।", "Connection not found.", 404)


async def retest(db: AsyncSession, cid: str) -> dict[str, Any]:
    await _load(db, force=True)
    conn = await check(_find(cid))
    await _save_conns(db, _state["conns"])
    return _public(conn)


async def update(db: AsyncSession, cid: str, *, enabled: bool | None = None, label: str | None = None,
                 move: int = 0, tier: str | None = None) -> dict[str, Any]:
    await _load(db, force=True)
    conns = list(_state["conns"] or [])
    conn = _find(cid)
    if enabled is not None:
        conn["enabled"] = enabled
    if label is not None and label.strip():
        conn["label"] = label.strip()[:60]
    if tier in ("free", "paid"):
        conn["tier"] = tier
    if move:
        i = conns.index(conn)
        j = max(0, min(len(conns) - 1, i + (1 if move > 0 else -1)))
        conns[i], conns[j] = conns[j], conns[i]
    await _save_conns(db, conns)
    return _public(conn)


async def remove(db: AsyncSession, cid: str) -> None:
    await _load(db, force=True)
    conns = [c for c in _state["conns"] or [] if c["id"] != cid]
    await _save_conns(db, conns)
    if not conns:  # the old single-key card would otherwise re-import itself
        await ag.remove_key(db)
        await db.commit()
        ag.invalidate()


async def set_prefs(db: AsyncSession, prefs: dict[str, Any]) -> dict[str, Any]:
    await _load(db, force=True)
    cur = dict(_state["prefs"] or DEFAULT_PREFS)
    if "allow_paid" in prefs:
        cur["allow_paid"] = bool(prefs["allow_paid"])
    if "paid_daily_cap" in prefs:
        cur["paid_daily_cap"] = max(0, min(int(prefs["paid_daily_cap"] or 0), 5000))
    if isinstance(prefs.get("tasks"), dict):
        cur["tasks"] = {t: str(v)[:200] for t, v in prefs["tasks"].items() if t in TASKS and v}
    await _put(db, PREFS_SETTING, json.dumps(cur, ensure_ascii=False), False)
    await db.commit()
    _state["prefs"] = cur
    return cur


async def test_all(db: AsyncSession, full: bool = True, *, automatic: bool = False) -> list[dict[str, Any]]:
    """Re-check enabled connections (full = rediscover models). Automatic
    runs (daily/keep-alive) skip resting / bad-key / 402-credit connections —
    probing those only burns quota; a manual test-all still checks everything."""
    await _load(db, force=True)
    _cleanup_expired()
    conns = _state["conns"] or []
    targets = [c for c in conns if c.get("enabled")
               and not (automatic and _probe_skip_reason(c))]
    if targets:
        await asyncio.gather(*(check(c, probe_limit=4 if full else 1) for c in targets))
    await _save_conns(db, conns)
    await _flush_stats(force=True)
    return [_public(c) for c in conns]


def cron_token() -> str:
    from app.core.config import settings

    return hmac.new(settings.SECRET_KEY.encode(), b"ai-hub-cron", hashlib.sha256).hexdigest()[:32]


async def daily_check(db: AsyncSession) -> dict[str, Any]:
    """Daily health check (in-process scheduler; the old cron URL still works). Full rediscovery once a week;
    tells the owner (Telegram + phone) when a connection stops working."""
    await _load(db, force=True)
    cleaned = _cleanup_expired()  # daily housekeeping: expired rests/quota never linger
    before = {c["id"]: c.get("status") for c in _state["conns"] or []}
    oldest = min((c.get("checked_at") or "" for c in _state["conns"] or []), default="")
    full = not oldest or (datetime.now(timezone.utc) - datetime.fromisoformat(oldest)).days >= 7
    result = await test_all(db, full=full, automatic=True)
    broken = [c for c in result if c["enabled"] and c["status"] == "bad" and before.get(c["id"]) != "bad"]
    healed = [c for c in result if c["enabled"] and c["status"] == "ok" and before.get(c["id"]) == "bad"]

    def names(cs: list[dict[str, Any]]) -> str:
        return ", ".join(str(c.get("label") or c.get("provider") or "AI") for c in cs)[:200]

    if broken:  # this server sends no e-mail: the owner hears it on Telegram and in the phone's alert list
        await _send_owner_notice(db, f"⚠ AI সংযোগ কাজ করছে না: {names(broken)}। মেনু → AI সংযোগ পাতায় নতুন চাবি দিন; অন্য সংযোগ দিয়ে কাজ চলছে।")
    if healed:  # owner 2026-12-17: say so when one heals by itself, too
        await _send_owner_notice(db, f"✅ AI সংযোগ আবার কাজ করছে: {names(healed)}।", target="p3")
    return {"checked": len(result), "broken": len(broken), "healed": len(healed), "full": full, "cleaned": cleaned}


async def _send_owner_notice(db: AsyncSession, text: str, target: str = "p3") -> None:
    """Telegram (the owner's bot) + the phone's alert list. Never raises."""
    try:
        from app.assistant.channels import telegram, wake
        from app.assistant.channels.alerts import with_open_marker
        from app.core.config import settings
        from app.models.wa import InboxCommand

        if telegram.configured() and settings.TELEGRAM_OWNER_ID:
            await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
        db.add(InboxCommand(device_id=None, kind="alert", target=target, body=with_open_marker(text, "ai")))
        await db.commit()
        wake.notify()
    except Exception as exc:  # noqa: BLE001 — type only: notice text/URLs must not reach logs
        logger.warning("AI hub: owner notice failed: %s", type(exc).__name__)


# ── Whole-cloud outage notice (owner 2026-12-17) ──────────────────────────────
# "সমস্যা হলে জানাবে … নিজে থেকে সেরে উঠবে … না পারলে আমাকে জানাবেন": when EVERY cloud AI fails a
# request, the owner hears it at once (at most every 6 hours), and again when an answer works again.
# Rules keep running meanwhile, and the phone's own model answers in the app if it is installed.
OUTAGE_RETELL_SEC = 6 * 3600
_OUTAGE: dict[str, float] = {"told_at": 0.0, "fails": 0.0}
_BG_TASKS: set[asyncio.Task[Any]] = set()


def _has_short_rate_recovery(now: float) -> bool:
    """True when at least one enabled connection is merely on a short (<90s) rate cooldown."""
    for c in (_state.get("conns") or []):
        if not c.get("enabled"):
            continue
        q = _quota.get(c["id"]) or {}
        if q.get("kind") == "rate" and float(q.get("rest_until") or 0) - now <= 90:
            return True
    return False


def _outage_event(kind: str) -> None:
    now = time.time()
    if kind == "down":
        _OUTAGE["fails"] = _OUTAGE.get("fails", 0.0) + 1.0
        # Never fire a scary "whole cloud down" alert on a single transient miss or a 60s rate cooldown.
        if _OUTAGE["fails"] < 2 or _has_short_rate_recovery(now):
            return
        if now - _OUTAGE["told_at"] < OUTAGE_RETELL_SEC:
            return
        _OUTAGE["told_at"] = now
        text = ("🧠 এই মুহূর্তে কোনো ক্লাউড AI উত্তর দিতে পারছে না (সবগুলোর ফ্রি সীমা শেষ বা সমস্যা)। সহকারী নিয়ম দিয়ে চলছে, "
                "ফোনে নিজের AI থাকলে সেটা কাজ করছে। সীমা আবার শুরু হলে নিজে থেকেই চালু হবে — তখন জানাব।")
        target = "p2"
    else:
        _OUTAGE["fails"] = 0.0
        if not _OUTAGE["told_at"]:
            return
        _OUTAGE["told_at"] = 0.0
        text, target = "✅ ক্লাউড AI আবার কাজ করছে — সব স্বাভাবিক।", "p3"
    OWNER_NOTICE(text, target)


def _notice_in_background(text: str, target: str) -> None:
    """Own session, own task: the notice never delays or commits the caller's work."""
    from app.core.config import settings

    if str(getattr(settings, "APP_ENV", "")).lower() == "test":
        return

    async def _go() -> None:
        from app.core.database import AsyncSessionLocal

        async with AsyncSessionLocal() as s:
            await _send_owner_notice(s, text, target)

    try:
        t = asyncio.get_running_loop().create_task(_go())
        _BG_TASKS.add(t)
        t.add_done_callback(_BG_TASKS.discard)
    except RuntimeError:
        pass


OWNER_NOTICE = _notice_in_background


_KEEPALIVE_KEY = "ai_hub_keepalive_at"


async def usable_summary(db: AsyncSession) -> dict[str, int]:
    """For the daily health alert (roadmap phase 4): how many switched-on connections can answer right now
    (status ok and not resting on a rate/quota limit). Reads state only — never probes, never spends quota."""
    await _load(db)
    now_ts = time.time()
    on = [c for c in (_state["conns"] or []) if c.get("enabled")]
    usable = [c for c in on if c.get("status") == "ok" and float((_quota.get(c["id"]) or {}).get("rest_until") or 0) <= now_ts]
    return {"total": len(on), "usable": len(usable)}


async def keep_alive(db: AsyncSession, every_minutes: int = 20) -> dict[str, Any]:
    """Periodic background keep-alive. It must NOT burn quota: healthy
    connections are never probed here (the daily check covers them), and
    resting / bad-key / 402 connections are skipped. Its only jobs are
    cleaning expired rests and re-checking a connection whose rest has just
    expired, so a recovered provider rejoins the rotation promptly."""
    await _load(db)
    conns = _state["conns"] or []
    if not conns:
        return {"skipped": True, "reason": "no_connections"}
    row = (await _rows(db, [_KEEPALIVE_KEY])).get(_KEEPALIVE_KEY)
    now = datetime.now(timezone.utc)
    if row and row.value:
        try:
            last = datetime.fromisoformat(row.value)
            if (now - last).total_seconds() < every_minutes * 60:
                return {"skipped": True}
        except ValueError:
            pass
    await _put(db, _KEEPALIVE_KEY, now.isoformat(timespec="seconds"), False)
    await db.commit()
    now_ts = time.time()
    due_ids = {cid for cid, q in _quota.items()
               if float(q.get("rest_until") or 0) <= now_ts and q.get("kind") in ("rate", "quota")}
    cleaned = _cleanup_expired(now_ts)
    due = [c for c in conns if c["id"] in due_ids and not _probe_skip_reason(c, now_ts)]
    if due:
        await asyncio.gather(*(check(c, probe_limit=1) for c in due))
        await _save_conns(db, conns)
    if cleaned or due:
        await _flush_stats(force=True)  # persist the cleaned quota state
    working = sum(1 for c in conns if c.get("enabled") and c.get("status") == "ok")
    return {"checked": len(due), "working": working, "cleaned": cleaned,
            "skipped_probes": len(conns) - len(due)}
