"""Send one queued reply on a non-WhatsApp channel. (WhatsApp keeps its own, untouched path in wa_flow.deliver.)"""
from __future__ import annotations

import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import privacy
from app.assistant.channels import telegram, wake
from app.assistant.wa_send import SendError
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage

logger = logging.getLogger(__name__)
ONLINE = timedelta(days=3)  # a phone not seen for this long is not a place to queue an SMS
PHONE_OFFLINE_ALERT_DAYS = 3  # Phase 10: offline longer than this → the owner is alerted
PHONE_OFFLINE_ALERT_KEY = "va_phone_offline_alerted_on"  # date stamp: at most one alert per day
SMS_DAILY_CAP = 50  # hard ceiling on device-queued SMS per Dhaka day (carrier anti-spam / runaway-loop guard); env SMS_DAILY_CAP overrides


def _aware(dt: datetime | None) -> datetime | None:
    """SQLite returns naive datetimes; treat them as UTC so offline math never raises."""
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


async def check_phone_offline_alert(db: AsyncSession, cfg: dict | None = None) -> dict[str, Any]:
    """Phase 10 — phone-offline alert. When the phone has not been seen for more than
    PHONE_OFFLINE_ALERT_DAYS, tell the owner (Telegram + a durable notification row);
    Cloud-API WhatsApp replies still work inside the 24h window while the phone is off —
    only phone-only paths (SMS, listener ingest, phone fallback) are down. At most one
    alert per day; never raises. Returns {"alerted": bool, ...}."""
    from app.assistant import wa_flow as flow
    from app.core.notifications import create_notification

    try:
        dev = await _active_device(db)
        if dev is None:
            return {"alerted": False, "reason": "no_device"}
        last = _aware(dev.last_seen_at)
        if last is None:
            return {"alerted": False, "reason": "never_seen"}
        offline_days = (datetime.now(timezone.utc) - last).total_seconds() / 86400.0
        if offline_days <= PHONE_OFFLINE_ALERT_DAYS:
            return {"alerted": False, "reason": "recent", "offline_days": round(offline_days, 1)}
        today = datetime.now(timezone.utc).date().isoformat()
        if await flow._get_val(db, PHONE_OFFLINE_ALERT_KEY) == today:
            return {"alerted": False, "reason": "already_alerted_today", "offline_days": round(offline_days, 1)}
        days_n = int(offline_days)
        text = (
            f"📴 ফোন {days_n} দিন ধরে ইন্টারনেট ছাড়া — SMS, ফোনের জানানোর বার্তা আর ফোন দিয়ে পাঠানোর পথ বন্ধ আছে। "
            "WhatsApp-এর উত্তর WhatsApp Business পথে এখনও যাচ্ছে (২৪ ঘণ্টার সময়ের ভেতরে)। "
            "ফোনটি চার্জে দিয়ে ইন্টারনেট চালু করে অ্যাপটি একবার খুলুন।"
        )
        await flow._set_val(db, PHONE_OFFLINE_ALERT_KEY, today)
        await create_notification(
            db, type="phone_offline", severity="warning",
            title=f"ফোন {days_n} দিন ধরে ইন্টারনেট ছাড়া", body=text,
            meta={"offline_days": days_n, "channel": "phone"},
        )
        if telegram.configured():
            try:
                from app.core.config import settings as _settings

                if _settings.TELEGRAM_OWNER_ID:
                    await telegram.send_text(_settings.TELEGRAM_OWNER_ID, text)
            except Exception:  # noqa: BLE001 — a failed Telegram send must never break the alert
                logger.warning("phone-offline telegram alert failed", exc_info=True)
        await db.commit()
        wake.notify()
        return {"alerted": True, "offline_days": days_n}
    except Exception:  # noqa: BLE001
        logger.exception("phone-offline check failed")
        await db.rollback()
        return {"alerted": False, "reason": "error"}


async def _active_device(db: AsyncSession) -> InboxDevice | None:
    rows = (await db.execute(select(InboxDevice).where(InboxDevice.revoked_at.is_(None))
                             .order_by(InboxDevice.last_seen_at.desc().nullslast()))).scalars().all()
    from app.core.device_auth import is_pc

    rows = [d for d in rows if not is_pc(d)]  # the owner's PC is never "the phone"
    return rows[0] if rows else None


_PHONE_RE = re.compile(r"^\+?\d{8,15}$")


def is_normal_phone(target: str) -> bool:
    return bool(_PHONE_RE.match(re.sub(r"[\s\-]", "", target or "")))


def _sms_daily_cap() -> int:
    try:
        return max(1, min(500, int(os.environ.get("SMS_DAILY_CAP") or SMS_DAILY_CAP)))
    except ValueError:
        return SMS_DAILY_CAP


async def _sms_sent_today(db: AsyncSession) -> int:
    """SMS commands queued since Dhaka midnight (failed/cancelled never went out, so they don't count)."""
    start = datetime.now(ZoneInfo("Asia/Dhaka")).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    n = (await db.execute(select(func.count()).select_from(InboxCommand).where(
        InboxCommand.kind == "sms", InboxCommand.created_at >= start,
        InboxCommand.status.notin_(("failed", "cancelled"))))).scalar()
    return int(n or 0)


async def queue_for_device(db: AsyncSession, *, kind: str, target: str, body: str, msg_id: uuid.UUID | None = None) -> InboxCommand:
    if kind == "sms" and not is_normal_phone(target):  # short-codes and names cannot receive a normal SMS
        raise SendError("এই প্রেরক সাধারণ ফোন নম্বর নয় (শর্ট-কোড বা নাম), তাই SMS পাঠানো হয়নি")
    dev = await _active_device(db)
    if not dev:
        raise SendError("কোনো ফোন সংযুক্ত নেই — “সুমনের ভার্চুয়াল সহকারী” অ্যাপ জোড়া লাগান")
    if _aware(dev.last_seen_at) and datetime.now(timezone.utc) - _aware(dev.last_seen_at) > ONLINE:
        raise SendError("ফোনটি অনেকদিন সংযোগ দেয়নি — অ্যাপ খুলে ইন্টারনেট চালু করুন")
    if kind == "sms" and await _sms_sent_today(db) >= _sms_daily_cap():
        raise SendError(f"আজকের SMS সীমা ({_sms_daily_cap()}টি) শেষ — নিরাপত্তার জন্য আর SMS পাঠানো হয়নি, কাল আবার যাবে")
    cmd = InboxCommand(device_id=dev.id, msg_id=msg_id, kind=kind, target=target[:80], body=body)
    db.add(cmd)
    await db.flush()
    return cmd


def email_recipient(contact_phone: str | None) -> str | None:
    """Bare recipient from an e-mail contact key. Ingest stores `mail:<addr>`
    (imap_mail.accept); older/manual rows may say `email:<addr>` — both strip.
    (Dispatch used to strip only `email:`, so real mail went to `mail:a@b.com`.)"""
    from app.core.email import valid_email_address

    raw = (contact_phone or "").strip()
    for prefix in ("mail:", "email:"):
        if raw.lower().startswith(prefix):
            raw = raw[len(prefix):].strip()
            break
    return valid_email_address(raw)


def reply_subject(original: str | None, fallback_name: str | None) -> str:
    """`Re: <original subject>` (single Re:, one line), else `Re: <name>`."""
    subj = re.sub(r"\s+", " ", str(original or "")).strip()
    while re.match(r"^(re|fw|fwd)\s*:\s*", subj, flags=re.I):
        subj = re.sub(r"^(re|fw|fwd)\s*:\s*", "", subj, flags=re.I).strip()
    if subj:
        return f"Re: {subj}"[:200]
    return f"Re: {(fallback_name or 'বার্তা').strip()[:80]}"


async def _latest_inbound_email(db: AsyncSession, contact: WaContact) -> WaMessage | None:
    return (await db.execute(select(WaMessage).where(
        WaMessage.contact_id == contact.id, WaMessage.direction == "in", WaMessage.channel == "email")
        .order_by(WaMessage.created_at.desc()))).scalars().first()


def _thread_headers(inbound: WaMessage | None) -> dict[str, str]:
    """In-Reply-To/References from the inbound Message-ID, when we have one:
    meta.message_id (new ingest) or the stored wa_id `email:<id>` (older rows)."""
    if inbound is None:
        return {}
    mid = str((inbound.meta or {}).get("message_id") or "").strip()
    if not mid and (inbound.wa_id or "").startswith("email:<"):
        mid = (inbound.wa_id or "")[len("email:"):]
    if re.fullmatch(r"<[^<>\s]+>", mid):
        return {"In-Reply-To": mid, "References": mid}
    return {}


async def deliver_other(db: AsyncSession, msg: WaMessage, contact: WaContact) -> bool:
    """Send (or hand to the phone) one claimed message; sets status/error and commits. True when it went out."""
    channel = contact.channel or "whatsapp"
    assistant_reply = (msg.reason or "") not in ("owner", "manual")
    if assistant_reply and (contact.is_blocked or contact.state == "owner"):
        msg.status, msg.error = "skipped", "আপনি নিজে নিয়েছেন বা ব্লক — পাঠানো হয়নি"
        await db.commit()
        return False
    try:
        if channel == "telegram":
            chat_id = contact.phone.removeprefix(telegram.KEY)
            msg.wa_id = f"telegram:out:{await telegram.send_text(chat_id, privacy.unseal(msg.body) or '', await telegram.business_id_for(db, contact)) or msg.id}"[:120]
        elif channel == "sms":
            await queue_for_device(db, kind="sms", target=contact.phone.removeprefix("sms:"), body=privacy.unseal(msg.body) or "", msg_id=msg.id)
            msg.delivery = "device"
        elif channel == "notif":  # a reply the owner approved himself: the phone sends it through the app's own reply box
            await queue_for_device(db, kind="reply", target=contact.phone, body=privacy.unseal(msg.body) or "", msg_id=msg.id)
            msg.delivery = "device"
        elif channel == "email":
            import html as _html
            from app.core.email import send_email

            # E-mail stays approval-only: this runs only for an already-queued
            # (owner-approved/manual) draft; nothing here auto-acks inbound mail.
            to_addr = email_recipient(contact.phone)
            if not to_addr:
                raise SendError("বৈধ ইমেইল ঠিকানা পাওয়া যায়নি — খসড়াটি কপি করে ইমেইল অ্যাপে পাঠান")
            plain = (privacy.unseal(msg.body) or "").strip()
            if not plain:
                raise SendError("ইমেইলের লেখা খালি — পাঠানো হয়নি")
            inbound = await _latest_inbound_email(db, contact)
            flags = set((inbound.meta or {}).get("flags") or []) if inbound else set()
            if assistant_reply and flags & {"no_reply", "otp", "phishing_suspect"}:
                raise SendError("এই ইমেইলে স্বয়ংক্রিয় উত্তর নিরাপদ নয় (no-reply/OTP/সন্দেহজনক) — পাঠানো হয়নি")
            subject = reply_subject((inbound.meta or {}).get("subject") if inbound else None, contact.name)
            body_html = f"<div style='font-family:sans-serif;line-height:1.6;white-space:pre-wrap'>{_html.escape(plain)}</div>"
            ok = await send_email(to_addr, subject, body_html, retries=1, headers=_thread_headers(inbound))
            if not ok:
                raise SendError("ইমেইল সেবা এখনো যুক্ত নয় বা পাঠানো যায়নি — খসড়াটি কপি করে ইমেইল অ্যাপে পাঠান")
            msg.wa_id = f"email:out:{msg.id}"[:120]
        else:
            raise SendError("এই মাধ্যমে এখান থেকে সরাসরি পাঠানো যায় না — খসড়াটি কপি করে সেই অ্যাপে পাঠান")
        if msg.delivery == "device":  # handed to the phone: it is NOT sent yet — the phone confirms (or reports failure) through /device/ack
            msg.status, msg.error = "sending", None
        else:
            msg.status, msg.sent_at, msg.error = "sent", datetime.now(timezone.utc), None
            contact.last_outbound_at = msg.sent_at
    except SendError as exc:
        msg.status, msg.error = "failed", str(exc)[:290]
    await db.commit()
    wake.notify()
    return msg.status in ("sent", "sending")
