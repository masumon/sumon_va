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

import asyncio
import hashlib
import hmac
import json
import logging
import re
import time
import uuid
from datetime import date, datetime, timezone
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

_VISION = re.compile(r"gemini|gpt-4o|gpt-4\.1|gpt-5|claude|llama-4|maverick|scout|vision|gemma-?[34]|qwen.*vl|-vl|pixtral|grok-4|nemotron.*vl|glm-[\d.]+v", re.I)
_NOT_CHAT = re.compile(r"embed|whisper|tts|audio|image-gen|dall|moderation|realtime|transcri|guard|rerank|bge|sdxl|flux|stable-diff|speech|ocr-only", re.I)
_GOOD = re.compile(r"gemini|gpt|claude|llama-3\.3-70b|llama-4|qwen|gemma|deepseek|mistral|nemotron|kimi|glm|grok|gpt-oss", re.I)
_BN = re.compile(r"[ঀ-৿]")

_state: dict[str, Any] = {"at": 0.0, "conns": None, "prefs": None, "stats": None, "dirty_at": 0.0}
_rest: dict[str, float] = {}


class HubError(Exception):
    def __init__(self, message_bn: str, message_en: str, status: int = 503) -> None:
        super().__init__(message_en)
        self.message_bn, self.message_en, self.status = message_bn, message_en, status


# ── storage ──────────────────────────────────────────────────────────────────

async def _rows(db: AsyncSession, keys: list[str]) -> dict[str, Setting]:
    rows = await db.execute(select(Setting).where(Setting.key.in_(keys), Setting.is_deleted == False))  # noqa: E712
    return {s.key: s for s in rows.scalars().all()}


async def _put(db: AsyncSession, key: str, value: str, secret: bool) -> None:
    row = (await _rows(db, [key])).get(key)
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
    rows = await _rows(db, [CONN_SETTING, STATS_SETTING, PREFS_SETTING])
    conns: list[dict[str, Any]] = []
    enc = rows[CONN_SETTING].value if CONN_SETTING in rows else ""
    if enc:
        try:
            conns = json.loads(decrypt_totp_secret(enc)) or []
        except Exception as exc:  # noqa: BLE001
            logger.warning("AI hub: could not read connections: %s", exc)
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
        logger.warning("AI hub: legacy migration save failed: %s", exc)
    return [conn]


async def _save_conns(db: AsyncSession, conns: list[dict[str, Any]]) -> None:
    await _put(db, CONN_SETTING, encrypt_totp_secret(json.dumps(conns, ensure_ascii=False)), True)
    await db.commit()
    _state.update(conns=conns, at=time.monotonic())


async def _flush_stats(force: bool = False) -> None:
    """Persist stats at most every 30 s, outside the caller's session via a serialized background write."""
    if not force and time.monotonic() - _state["dirty_at"] < 30:
        return
    _state["dirty_at"] = time.monotonic()
    snapshot = json.dumps(_state["stats"], ensure_ascii=False)

    async def _persist() -> None:
        try:
            from app.core.database import AsyncSessionLocal

            async with AsyncSessionLocal() as s:
                await _put(s, STATS_SETTING, snapshot, False)
                await s.commit()
        except Exception as exc:  # noqa: BLE001
            logger.warning("AI hub: stats save failed: %s", exc)

    if force:
        await _persist()
    else:
        asyncio.create_task(_persist())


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
    await _load(db)
    return any(c.get("enabled") and c.get("models") for c in _state["conns"] or [])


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


def _why(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        return f"{exc.response.status_code} {ap.reason(exc) or ag._reason(exc)}".strip()
    return type(exc).__name__


async def run(db: AsyncSession, task: str, system: str, user: str, *, images=None, json_mode: bool = False,
              max_tokens: int = 2048, budget: float | None = None, meta: dict | None = None) -> str:
    """Best available answer for `task`, trying connections in order. Raises HubError."""
    await _load(db)
    task = task if task in TASKS else "json"
    need_vision = bool(images)
    pairs = _candidates(task, need_vision)
    if not pairs:
        if need_vision and any(c.get("enabled") for c in _state["conns"] or []):
            raise HubError("ছবি বুঝতে পারে এমন কোনো AI চালু নেই — Gemini বা অন্য ছবি-বোঝা AI যোগ করুন।",
                           "No connected AI can read images — add Gemini or another vision model.", 400)
        raise HubError("এই মুহূর্তে কোনো AI সংযোগ পাওয়া যাচ্ছে না — Admin → AI সংযোগ দেখুন।",
                       "No AI connection is available right now — see Admin → AI connections.", 503)
    budget = budget or (14.0 if task == "chat" else 150.0)
    per_call = 9.0 if task == "chat" else 90.0
    # Free AI tiers may train on what they receive: other people's phone numbers / e-mails / long numbers leave only as placeholders.
    user, _mapping = privacy.pseudonymize(user)
    if _mapping:
        system = system + "\n" + privacy.PLACEHOLDER_NOTE
    started = time.monotonic()
    last = ""
    has_audio = bool(images and any((m or "").lower().startswith("audio/") for m, _ in images))
    for conn, model in pairs[:6]:
        if has_audio and conn.get("provider") != "gemini":
            continue
        if _rest.get(conn["id"], 0) > time.time() or _rest.get(f"{conn['id']}|{model['id']}", 0) > time.time():
            continue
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
            if meta is not None:
                meta.update(label=conn.get("label"), model=model["id"], ms=round((time.monotonic() - t0) * 1000))
            await _flush_stats()
            return privacy.restore(text, _mapping)
        except Exception as exc:  # noqa: BLE001 — every failure just moves on to the next option
            _record(conn["id"], model["id"], task, False, 0, False)
            last = f"{conn.get('label')}: {_why(exc)}"
            code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else 0
            if code in (401, 403):
                _rest[conn["id"]] = time.time() + REST_BAD_KEY
                conn["status"], conn["note"] = "bad", "কী কাজ করছে না — নতুন কী দিন"
                conn["last_error"] = last
            elif code == 402:
                _rest[conn["id"]] = time.time() + REST_BAD_KEY
                conn["status"], conn["note"] = "limit", "পেমেন্ট/বিলিং প্রয়োজন — অন্য ফ্রি AI চলছে"
                conn["last_error"] = last
            elif code == 429:
                if _limit_kind(exc) == "quota":
                    _rest[conn["id"]] = time.time() + REST_LIMIT
                    conn["status"], conn["note"] = "limit", "ফ্রি সীমা শেষ — ১৫ মিনিট পর আবার চেষ্টা করুন"
                else:  # pure rate limit: a short burst, back in a minute
                    _rest[conn["id"]] = time.time() + REST_RATE
                    conn["status"], conn["note"] = "limit", "একটু বেশি চাপ — ১ মিনিট পরে আবার"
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
            logger.info("AI hub: %s/%s failed for %s: %s", conn.get("provider"), model["id"], task, _why(exc))
    await _flush_stats()
    ag._note_error(last or "সব AI সংযোগ ব্যর্থ")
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
    bad_key = limited = credits = quota = False
    last = ""
    for auth in auths:
        conn["auth"] = auth
        try:
            names = await _discover(conn)
        except Exception as exc:  # noqa: BLE001
            names, last = [], _why(exc)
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
                code, last = exc.response.status_code, _why(exc)
                if code in (401, 403):
                    bad_key = True
                    break
                if code == 402:  # out of credits / billing needed — the key is fine, money is not
                    credits = True
                    break
                if code == 429:  # exists, just limited right now
                    limited = True
                    if _limit_kind(exc) == "quota":
                        quota = True
                        _rest[conn["id"]] = time.time() + REST_LIMIT
                    else:  # pure rate limit: back in a minute
                        _rest[conn["id"]] = time.time() + REST_RATE
                    good.append({"id": name, "vision": bool(_VISION.search(name)), "score": 1, "ms": 0})
            except Exception as exc:  # noqa: BLE001
                last = _why(exc)
        if good or bad_key or credits:
            break
    good.sort(key=lambda m: (-m["score"], m["ms"] or 99999))
    conn["models"] = good
    conn["last_error"] = last[:200]
    if good:
        conn["status"] = "limit" if limited and all(m["ms"] == 0 for m in good) else "ok"
        best = good[0]
        if conn["status"] == "limit":
            conn["note"] = ("ফ্রি সীমা শেষ — ১৫ মিনিট পর আবার চেষ্টা করুন, তবে কী ঠিক আছে" if quota
                            else "একটু বেশি চাপ — ১ মিনিট পরে আবার, তবে কী ঠিক আছে")
        else:
            conn["note"] = (f"{bn_digits(len(good))}টি মডেল কাজ করছে · সেরা: {best['id']}"
                            + (" · বাংলায় ভালো" if best["score"] >= 3 else ""))
            conn["last_error"] = ""
            _rest.pop(conn["id"], None)  # healthy again: no rest (a "limit" result keeps its rest)
    elif credits:  # 402 on every model: never "bad key" — the key works, the credit ran out
        conn["status"] = "limit"
        conn["note"] = "পেমেন্ট/বিলিং প্রয়োজন — ক্রেডিট/ফ্রি সীমা শেষ; অন্য ফ্রি AI চলছে"
        _rest[conn["id"]] = time.time() + REST_BAD_KEY
    else:
        conn["status"] = "bad"
        conn["note"] = "কী সঠিক নয় বা অনুমতি নেই" if bad_key else f"কোনো মডেল কাজ করেনি ({last[:80]})" if last else "কোনো মডেল পাওয়া যায়নি"
    return conn


# ── admin operations ─────────────────────────────────────────────────────────

QUOTA_PROFILES: dict[str, dict[str, str]] = {
    "gemini": {"window": "daily", "reset": "প্রতিদিন সকাল (UTC 00:00)", "bn": "দৈনিক ফ্রি সীমা"},
    "groq": {"window": "minute", "reset": "প্রতি মিনিট / দৈনিক", "bn": "দ্রুত মিনিট ও দৈনিক সীমা"},
    "cerebras": {"window": "daily", "reset": "দৈনিক রিসেট", "bn": "দৈনিক টোকেন সীমা"},
    "openrouter": {"window": "daily", "reset": "প্রতিদিন UTC 00:00", "bn": "দৈনিক ৫০ ফ্রি অনুরোধ"},
    "cloudflare": {"window": "daily", "reset": "প্রতিদিন UTC 00:00", "bn": "দৈনিক ১০,০০০ নিউরন"},
    "mistral": {"window": "monthly", "reset": "মাসিক / পরীক্ষামূলক সীমা", "bn": "পরীক্ষামূলক ফ্রি সীমা"},
    "sambanova": {"window": "credit", "reset": "ফ্রি ক্রেডিট শেষ হলে পেইড", "bn": "সীমিত ফ্রি ক্রেডিট"},
    "chutes": {"window": "daily", "reset": "দৈনিক ফ্রি সীমা", "bn": "দৈনিক ওপেন-ওয়েট সীমা"},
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
    prof = QUOTA_PROFILES.get(c["provider"], {"window": "daily", "reset": "স্বয়ংক্রিয় রিসেট", "bn": "ফ্রি সীমা"})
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
    return {
        "enabled": enabled, "connections": [_public(c) for c in conns], "prefs": _state["prefs"],
        "today": {"count": st["count"], "paid": st["paid"]}, "best": best, "last_error": ag.last_error(),
        "working": sum(1 for c in conns if c.get("enabled") and c.get("status") in ("ok", "limit") and c.get("models")),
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
            raise HubError("এই প্রোভাইডারের ঠিকানা বদলানো যায় না।", "Custom Base URL is not allowed for this provider.", 400)
        if len(key) < 12:
            raise HubError("কী-টা পুরোটা কপি করে বসান।", "Paste the whole key.", 400)
    else:
        from app.core.url_safety import validate_external_url

        if not base_url:
            raise HubError("সার্ভারের ঠিকানা (Base URL) দিন।", "Enter the server address (Base URL).", 400)
        try:
            base_url = validate_external_url(base_url)
        except ValueError as exc:
            msg_bn = "লোকাল বা প্রাইভেট ঠিকানা অনুমোদিত নয়; পাবলিক https:// ঠিকানা দিন।" if "private" in str(exc) or "ip" in str(exc) else "সার্ভারের ঠিকানা https:// দিয়ে শুরু হতে হবে।"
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


async def test_all(db: AsyncSession, full: bool = True) -> list[dict[str, Any]]:
    """Re-check every enabled connection (full = rediscover models)."""
    await _load(db, force=True)
    conns = _state["conns"] or []
    targets = [c for c in conns if c.get("enabled")]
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
    before = {c["id"]: c.get("status") for c in _state["conns"] or []}
    oldest = min((c.get("checked_at") or "" for c in _state["conns"] or []), default="")
    full = not oldest or (datetime.now(timezone.utc) - datetime.fromisoformat(oldest)).days >= 7
    result = await test_all(db, full=full)
    broken = [c for c in result if c["enabled"] and c["status"] == "bad" and before.get(c["id"]) != "bad"]
    if broken:  # this server sends no e-mail: the owner hears it on Telegram and in the phone's alert list
        try:
            from app.assistant.channels import telegram, wake
            from app.core.config import settings
            from app.models.wa import InboxCommand

            names = ", ".join(str(c.get("label") or c.get("provider") or "AI") for c in broken)[:200]
            text = f"⚠ AI সংযোগ কাজ করছে না: {names}। মেনু → AI সংযোগ পাতায় নতুন কী দিন; অন্য সংযোগ দিয়ে কাজ চলছে।"
            if telegram.configured() and settings.TELEGRAM_OWNER_ID:
                await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
            db.add(InboxCommand(device_id=None, kind="alert", target="p3", body=text[:400]))
            await db.commit()
            wake.notify()
        except Exception as exc:  # noqa: BLE001
            logger.warning("AI hub: broken-connection notice failed: %s", exc)
    return {"checked": len(result), "broken": len(broken), "full": full}


_KEEPALIVE_KEY = "ai_hub_keepalive_at"


async def keep_alive(db: AsyncSession, every_minutes: int = 20) -> dict[str, Any]:
    """Periodic background keep-alive called by cron: wakes up idle/resting AI connections and keeps model rankings fresh."""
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
    # Self-healing: clear expired rest windows so previously rate-limited or transiently failed free providers auto-recover.
    now_ts = time.time()
    for rk in [k for k, until in list(_rest.items()) if until <= now_ts]:
        _rest.pop(rk, None)
    result = await test_all(db, full=False)
    working = sum(1 for c in result if c.get("enabled") and c.get("status") == "ok")
    return {"checked": len(result), "working": working}
