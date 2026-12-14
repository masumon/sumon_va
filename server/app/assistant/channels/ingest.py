"""Bring one incoming message from any channel into the shared inbox."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import privacy, promo
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow as flow
from app.models.wa import WaContact, WaMessage

MAX_BODY = 4000


async def ingest(db: AsyncSession, *, channel: str, key: str, name: str | None, body: str, ext_id: str,
                 kind: str = "text", meta: dict[str, Any] | None = None, at: datetime | None = None) -> uuid.UUID | None:
    """Store one inbound message. `key` identifies the person on that channel ("tg:123", "sms:+8801...").

    Returns the new message id, or None when the same message was already stored (providers retry; a phone may resend).
    The caller commits and then starts `flow.process_inbound(id)` in the background, exactly like the WhatsApp webhook.
    """
    key = key.strip()[:80]
    ext = f"{channel}:{ext_id}"[:120]
    if not key or not ext_id:
        return None
    if channel == "notif":
        who_low = (name or "").strip().lower()
        tail_low = key.split(":")[-1].strip().lower()
        if who_low in ("you", "আপনি", "me", "আমি") or tail_low in ("you", "আপনি", "me", "আমি"):
            return None  # self-echo notification from Android RemoteInput reply
    if (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == ext))).first():
        return None
    contact = await flow.upsert_contact(db, key, name)
    if (contact.channel or "whatsapp") != channel:
        contact.channel = channel
    ts = at or datetime.now(timezone.utc)
    # Phase 9 (voice merge): a notification-path voice note may be the twin of a webhook
    # audio row that already arrived (webhook has the audio, the notification has the
    # duration). Attach the duration to that row and store nothing twice.
    if channel == "notif" and (meta or {}).get("voice_note") and (meta or {}).get("voice_duration_sec") is not None:
        from app.assistant import wa_coexist as _coexist

        merged = await _coexist.merge_listener_voice(db, key, ts, int((meta or {}).get("voice_duration_sec") or 0))
        if merged is not None:
            await db.flush()
            return None  # webhook row now carries duration + audio; no second row, no second reply
    safe_body, masked = privacy.mask_secrets((body or "")[:MAX_BODY])  # a one-time code is never stored, alerted or sent to an AI
    # Master Plan §7.2/§18.4: flag instruction-like traps and scam patterns
    # in a stranger's words. Flag only — the message itself is stored and
    # handled exactly as before; the brain/AI layers read the flags.
    mp_flags: dict[str, Any] = {}
    try:
        from app.assistant.master_plan import digital_life, security_guard

        if security_guard.looks_like_trap(safe_body):
            mp_flags["injection_suspect"] = True
        if digital_life.scam_check(safe_body)["scam_risk"]:
            mp_flags["scam_risk"] = True
    except Exception:  # noqa: BLE001 — a guard problem must never lose a message
        mp_flags = {}
    junk = False
    try:
        junk = promo.is_promo(channel, key, name, safe_body, await wcfg.load_config(db, scope="app"))
    except Exception:  # noqa: BLE001 - a filter problem must never lose a message
        junk = False
    if junk:
        contact.category = "spam"  # straight to the spam folder: never in the inbox, no reply, no alert; kept 3 days
    stored_body = privacy.seal(safe_body) if privacy.is_private(contact) else safe_body
    msg = WaMessage(contact_id=contact.id, direction="in", channel=channel, wa_id=ext, kind=kind,
                    body=stored_body, status="received", meta={**(meta or {}), **({"masked": True} if masked else {}), **({"promo": True} if junk else {}), **mp_flags}, created_at=ts)
    db.add(msg)
    contact.unread += 1
    contact.last_inbound_at = contact.last_message_at = ts
    # The old need/summary described the previous message; a new one makes it stale (owner audit 2026-12-14:
    # the card kept saying "মাথার ব্যথা…" after newer messages). The brain writes a fresh one when it reads this.
    contact.need, contact.summary = None, None
    await db.flush()
    return msg.id
