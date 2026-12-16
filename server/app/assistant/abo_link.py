"""Sumon VA ↔ ABO Enterprise automation (owner spec 2026-12-16, chapters 4, 5, 7, 8).

One small module for everything that talks to ABO on the owner's behalf:

* kill switch  — one toggle stops every ABO automation here (customer codes, payment-SMS forwarding, actions);
* customer_otp — ABO pushes {"type": "customer_otp", phone, code, expires_in}; the code goes to that number on
                 WhatsApp. The code is NEVER stored, logged or put in the audit; one code per number per minute;
* payment SMS  — SMS from the whitelisted money senders (Islami Bank/CellFin, bKash, Nagad, Rocket) are forwarded
                 word for word to ABO's /payment-sms/forward. One-time codes / PINs are never forwarded. A failed
                 send waits in a small queue and is retried by the regular tick (pushing our own data, not polling);
* VA → ABO     — /va/actions with a Bearer token and an Idempotency-Key, retried on 5xx with the SAME key
                 (2 s / 10 s / 30 s), never on 4xx; a 404 means "ABO has not switched this on yet";
* state/audit  — last forward / last action / last code time and a short audit list for the app (no codes).

HARD RULES: nothing here polls ABO on a timer; the only outgoing calls are a forward, an action the owner
started, or one reachability check when the owner opens the app. Tokens live only in env or the encrypted
secrets row. Nothing here touches the WhatsApp number / App / WABA / coexistence configuration.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_config as wcfg
from app.core.config import settings

logger = logging.getLogger(__name__)

KILL_KEY = "abo_auto_stopped"
STATE_KEY = "abo_link_state"
QUEUE_KEY = "abo_sms_queue"
DEFAULT_BASE = "https://api.aboenterprise.com/api/v1"
MAX_QUEUE = 60
AUDIT_KEEP = 120
RETRY_WAITS = (2, 10, 30)  # seconds, spec chapter 4


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ── settings rows (small JSON values in the shared settings table) ────────────────────────────────────────────

async def _get(db: AsyncSession, key: str) -> str:
    from app.assistant import wa_flow as flow
    return await flow._get_val(db, key)


async def _put(db: AsyncSession, key: str, value: str) -> None:
    from app.assistant import wa_flow as flow
    await flow._set_val(db, key, value)


async def _json(db: AsyncSession, key: str, default: Any) -> Any:
    try:
        v = json.loads(await _get(db, key) or "null")
    except ValueError:
        v = None
    return default if v is None else v


async def is_stopped(db: AsyncSession) -> bool:
    return (await _get(db, KILL_KEY)) == "1"


async def set_stopped(db: AsyncSession, stopped: bool) -> None:
    await _put(db, KILL_KEY, "1" if stopped else "0")
    await audit(db, "kill_switch", "stopped" if stopped else "running")
    await db.commit()


async def state(db: AsyncSession) -> dict[str, Any]:
    return dict(await _json(db, STATE_KEY, {}))


async def _patch_state(db: AsyncSession, **kv: Any) -> None:
    st = await state(db)
    st.update(kv)
    await _put(db, STATE_KEY, json.dumps(st, ensure_ascii=False, default=str))


async def audit(db: AsyncSession, what: str, result: str, detail: str = "") -> None:
    """Append one line to the audit list. Callers never pass a code, token or full SMS here."""
    st = await state(db)
    log = list(st.get("audit") or [])
    log.append({"at": _now().isoformat(), "what": what[:40], "result": result[:40], "detail": detail[:160]})
    st["audit"] = log[-AUDIT_KEEP:]
    await _put(db, STATE_KEY, json.dumps(st, ensure_ascii=False, default=str))


async def _token(db: AsyncSession, field: str, env_value: str) -> str:
    return (env_value or "").strip() or (await wcfg.get_abo_secrets(db)).get(field, "")


async def base_url(db: AsyncSession) -> str:
    try:
        cfg = await wcfg.load_config(db, scope="app")
        b = str(((cfg.get("abo") or {}).get("api_base_url")) or "").strip()
    except Exception:  # noqa: BLE001
        b = ""
    b = b or (settings.ABO_API_BASE or "").strip() or DEFAULT_BASE
    return b.rstrip("/")


# ── chapter 7: customer one-time code ────────────────────────────────────────────────────────────────────────

_OTP_SENT: dict[str, float] = {}  # sha256(phone) → monotonic time of the last code; never the code itself
_CODE_RE = re.compile(r"^\d{4,8}$")


def _bd_phone(raw: str) -> str:
    d = re.sub(r"\D", "", raw or "")
    if d.startswith("00"):
        d = d[2:]
    if d.startswith("0") and len(d) == 11:
        d = "88" + d
    return d


def otp_text(code: str, minutes: int) -> str:
    return (f"আপনার ABO Enterprise যাচাই কোড: {code}\n"
            f"কোডটি {minutes} মিনিট কাজ করবে। কাউকে এই কোড বলবেন না — আমরা কখনো ফোন করে কোড চাই না।")


async def _send_wa(creds: dict[str, str], to: str, code: str, minutes: int, template: str, lang: str) -> None:
    from app.assistant import wa_send
    if not template:
        await wa_send.send_text(creds, to, otp_text(code, minutes))
        return
    url = f"{wa_send.GRAPH}/{wa_send._ver(creds)}/{creds['phone_number_id']}/messages"
    payload = {"messaging_product": "whatsapp", "to": to, "type": "template", "template": {
        "name": template, "language": {"code": lang or "en"},
        "components": [{"type": "body", "parameters": [{"type": "text", "text": code}]},
                       {"type": "button", "sub_type": "url", "index": "0", "parameters": [{"type": "text", "text": code}]}]}}
    async with httpx.AsyncClient(timeout=httpx.Timeout(4.0, connect=2.0)) as client:
        r = await client.post(url, json=payload, headers={"Authorization": f"Bearer {creds['token']}"})
    if r.status_code != 200:
        raise wa_send.SendError(f"{r.status_code}")


async def deliver(db: AsyncSession, payload: dict) -> dict[str, Any]:
    """Send ABO's customer code over WhatsApp. Returns {"sent": bool, "why": str, "status": http status}."""
    from app.assistant import wa_send
    phone = _bd_phone(str(payload.get("phone") or ""))
    code = str(payload.get("code") or "").strip()
    try:
        minutes = max(1, min(30, int(int(payload.get("expires_in") or 300) / 60)))
    except (TypeError, ValueError):
        minutes = 5
    if len(phone) < 10 or not _CODE_RE.match(code):
        return {"sent": False, "why": "invalid", "status": 400}
    if await is_stopped(db):
        await audit(db, "customer_otp", "stopped")
        await db.commit()
        return {"sent": False, "why": "disabled", "status": 503}
    who = hashlib.sha256(phone.encode()).hexdigest()[:16]
    now = time.monotonic()
    if now - _OTP_SENT.get(who, -1e9) < 60:
        return {"sent": False, "why": "rate_limited", "status": 429}
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        await audit(db, "customer_otp", "not_ready")
        await db.commit()
        return {"sent": False, "why": "whatsapp_not_ready", "status": 503}
    try:
        cfg = await wcfg.load_config(db, scope="app")
        abo_cfg = cfg.get("abo") or {}
    except Exception:  # noqa: BLE001
        abo_cfg = {}
    _OTP_SENT[who] = now
    try:
        await asyncio.wait_for(_send_wa(creds, phone, code, minutes, str(abo_cfg.get("otp_template") or ""),
                                        str(abo_cfg.get("otp_template_lang") or "en")), timeout=4.5)
        ok, why = True, ""
    except Exception as exc:  # noqa: BLE001 — the reason only, never the code
        ok, why = False, type(exc).__name__
    finally:
        code = ""  # drop our only reference
    masked = f"…{phone[-3:]}"
    await audit(db, "customer_otp", "sent" if ok else "failed", masked)
    await _patch_state(db, last_otp_at=_now().isoformat(), last_otp_ok=ok)
    await db.commit()
    return {"sent": True} if ok else {"sent": False, "why": "send_failed", "status": 502, "detail": why}


# ── chapter 5: payment SMS forwarder ─────────────────────────────────────────────────────────────────────────

_PROVIDERS = (
    ("islamibank", "islamibank"), ("ibbl", "islamibank"), ("cellfin", "islamibank"),
    ("bkash", "bkash"), ("nagad", "nagad"), ("rocket", "rocket"), ("16216", "rocket"), ("dbbl", "rocket"),
)
_SECRET_RE = re.compile(
    r"(otp|o\.t\.p|one[\s-]*time|verification|verify code|pin\b|password|passcode|security code|"
    r"ওটিপি|পিন|গোপন|যাচাই\s*কোড|ভেরিফিকেশন|কোড\s*\d|code\s*[:\-]?\s*\d)", re.I)

SMS_STATUS_BN: dict[str, str] = {
    "matched": "টাকা মিলেছে — অর্ডার নিশ্চিত হয়েছে",
    "unmatched": "টাকা এসেছে, কিন্তু কোনো অর্ডারের সাথে মেলেনি",
    "accepted": "ওয়েবসাইট SMS-টা নিয়েছে — মিলেছে কি না ওয়েবসাইটে দেখা যাবে",
    "duplicate": "এই SMS আগেই পাঠানো হয়েছিল",
    "rejected": "ওয়েবসাইট SMS-টা নেয়নি",
    "disabled": "ওয়েবসাইটে এই সুবিধা এখন বন্ধ",
    "unauthorized": "চাবি মিলছে না — চাবিটা আবার বসান",
    "queued": "ওয়েবসাইট পাওয়া যায়নি — অপেক্ষায় আছে, নিজে আবার চেষ্টা হবে",
    "no_token": "চাবি এখনো বসানো হয়নি — তাই পাঠানো হয়নি",
    "stopped": "অটোমেশন বন্ধ রাখা আছে — পাঠানো হয়নি",
}


def provider_of(sender: str) -> str:
    s = re.sub(r"[^a-z0-9]", "", (sender or "").lower())
    for needle, prov in _PROVIDERS:
        if needle in s:
            return prov
    return ""


def is_secret_sms(text: str) -> bool:
    return bool(_SECRET_RE.search(text or ""))


def should_forward(sender: str, text: str) -> bool:
    """Whitelisted money sender AND not a code/PIN message."""
    return bool(provider_of(sender)) and bool((text or "").strip()) and not is_secret_sms(text)


async def _post_sms(db: AsyncSession, item: dict[str, Any], token: str) -> str:
    url = f"{await base_url(db)}/payment-sms/forward"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0)) as client:
            r = await client.post(url, json=item, headers={"X-ABO-SMS-Token": token})
    except httpx.HTTPError:
        return "queued"
    if r.status_code == 401 or r.status_code == 403:
        return "unauthorized"
    if r.status_code >= 500:
        return "queued"
    try:
        st = str((r.json() or {}).get("status") or (r.json().get("data") or {}).get("status") or "").lower()
    except (ValueError, AttributeError):
        st = ""
    if st in SMS_STATUS_BN:
        return st
    return "rejected" if r.status_code >= 400 else "accepted"  # never guess "matched" (spec: payment is never assumed)


async def _queue(db: AsyncSession) -> list[dict[str, Any]]:
    return list(await _json(db, QUEUE_KEY, []))


async def forward_sms(db: AsyncSession, sender: str, text: str, received_at: str, device_id: str) -> str:
    """Forward one payment SMS (text exactly as received). Returns a status key of SMS_STATUS_BN."""
    if not should_forward(sender, text):
        return "skipped"
    item = {"sender": sender[:60], "text": text[:2000], "provider": provider_of(sender),
            "device_id": device_id[:64], "received_at": received_at}
    if await is_stopped(db):
        status = "stopped"
    else:
        token = await _token(db, "sms_token", settings.ABO_SMS_TOKEN)
        status = "no_token" if not token else await _post_sms(db, item, token)
    if status == "queued":
        q = await _queue(db)
        q.append({**item, "tries": 1})
        await _put(db, QUEUE_KEY, json.dumps(q[-MAX_QUEUE:], ensure_ascii=False))
    counts = dict((await state(db)).get("sms_counts") or {})
    counts[status] = int(counts.get(status) or 0) + 1
    await _patch_state(db, last_sms_at=_now().isoformat(), last_sms_status=status, sms_counts=counts,
                       last_sms_provider=item["provider"])
    await audit(db, "payment_sms", status, item["provider"])
    await db.commit()
    return status


async def forward_many(items: list[dict[str, str]]) -> None:
    """Background task after the phone's batch is saved (own session)."""
    from app.core.database import AsyncSessionLocal
    try:
        async with AsyncSessionLocal() as db:
            for it in items:
                await forward_sms(db, it["sender"], it["text"], it["received_at"], it["device_id"])
    except Exception:  # noqa: BLE001 — a forward problem must never touch the inbox
        logger.exception("payment SMS forward failed")


async def retry_queue(db: AsyncSession) -> int:
    """Called by the regular tick: re-send waiting SMS (only when there is something waiting)."""
    q = await _queue(db)
    if not q or await is_stopped(db):
        return 0
    token = await _token(db, "sms_token", settings.ABO_SMS_TOKEN)
    if not token:
        return 0
    left: list[dict[str, Any]] = []
    done = 0
    for it in q:
        body = {k: it[k] for k in ("sender", "text", "provider", "device_id", "received_at") if k in it}
        status = await _post_sms(db, body, token)
        if status == "queued" and int(it.get("tries") or 1) < 30:
            left.append({**it, "tries": int(it.get("tries") or 1) + 1})
            continue
        done += 1
        await _patch_state(db, last_sms_at=_now().isoformat(), last_sms_status=status)
        await audit(db, "payment_sms_retry", status, str(it.get("provider") or ""))
    await _put(db, QUEUE_KEY, json.dumps(left, ensure_ascii=False))
    await db.commit()
    return done


# ── chapter 4: VA → ABO actions ──────────────────────────────────────────────────────────────────────────────

ACTIONS = ("confirm_payment", "update_order_status", "update_pre_booking_status", "reply_customer")
ACTION_RESULT_BN = {
    "ok": "হয়ে গেছে",
    "not_yet": "ওয়েবসাইটে এই সুবিধা এখনো চালু হয়নি",
    "refused": "ওয়েবসাইট কাজটা নেয়নি",
    "unauthorized": "চাবি মিলছে না — চাবিটা আবার বসান",
    "failed": "ওয়েবসাইট পাওয়া যায়নি — পরে আবার চেষ্টা করুন",
    "no_token": "চাবি এখনো বসানো হয়নি",
    "stopped": "অটোমেশন বন্ধ রাখা আছে",
}


async def act(db: AsyncSession, action: str, data: dict[str, Any], *, sleep=asyncio.sleep) -> dict[str, Any]:
    if action not in ACTIONS:
        return {"result": "refused", "text": "অচেনা কাজ"}
    if await is_stopped(db):
        res = "stopped"
    else:
        token = await _token(db, "actions_token", settings.ABO_VA_ACTIONS_TOKEN)
        if not token:
            res = "no_token"
        else:
            key = str(uuid.uuid4())  # one key for every retry of THIS action (ABO de-duplicates on it)
            url = f"{await base_url(db)}/va/actions"
            res = "failed"
            for attempt in range(len(RETRY_WAITS) + 1):
                try:
                    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=5.0)) as client:
                        r = await client.post(url, json={"action": action, "data": data},
                                              headers={"Authorization": f"Bearer {token}", "Idempotency-Key": key})
                    code = r.status_code
                except httpx.HTTPError:
                    code = 599
                if code < 300:
                    res = "ok"
                    break
                if code == 404:
                    res = "not_yet"
                    break
                if code in (401, 403):
                    res = "unauthorized"
                    break
                if code < 500:
                    res = "refused"
                    break
                if attempt < len(RETRY_WAITS):
                    await sleep(RETRY_WAITS[attempt])
    await _patch_state(db, last_action_at=_now().isoformat(), last_action=action, last_action_result=res)
    await audit(db, "action:" + action, res)
    await db.commit()
    return {"result": res, "text": ACTION_RESULT_BN.get(res, res)}


# ── chapter 8: one check when the owner opens the app ────────────────────────────────────────────────────────

async def reachable(db: AsyncSession) -> bool | None:
    """One quick look whether ABO answers at all (called only when the owner opens the page)."""
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(5.0, connect=3.0)) as client:
            r = await client.get(f"{await base_url(db)}/health")
        return r.status_code < 500
    except httpx.HTTPError:
        return False
