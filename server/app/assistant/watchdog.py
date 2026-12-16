"""Daily health alerts to the owner's Telegram (product roadmap phase 4, 2026-12-16).

Three things that fail silently today and cost the owner later:
  1. every AI connection is down → the assistant cannot write any reply;
  2. the free database is near its 500 MB limit → new messages stop being saved;
  3. WhatsApp Business has not been opened on the phone for 10+ days → Meta unlinks the shared number after 14.
Each is checked once a day and told once a day, in plain Bangla. Nothing here changes data.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.wa import WaContact, WaMessage

logger = logging.getLogger(__name__)

DB_WARN_MB = 400
BUSINESS_WARN_DAYS = 10


async def db_size_mb(db: AsyncSession) -> int | None:
    # Fix 2026-12-16: a full rollback here threw away the minute tick's other unsaved work (e.g. the "digest sent today"
    # mark, so the summary could go out twice). Only Postgres is asked, inside a savepoint that alone is undone.
    try:
        if db.get_bind().dialect.name != "postgresql":
            return None
        async with db.begin_nested():
            return int((await db.execute(text("select pg_database_size(current_database())"))).scalar_one()) // (1024 * 1024)
    except Exception:  # noqa: BLE001 - no rights / no answer: unknown, never an alarm
        return None


async def business_last_used(db: AsyncSession) -> datetime | None:
    """The last message the owner sent from the WhatsApp Business app itself (Meta echoes it back with an id)."""
    q = select(func.max(WaMessage.created_at)).join(WaContact, WaContact.id == WaMessage.contact_id).where(
        WaContact.channel == "whatsapp", WaMessage.direction == "out", WaMessage.reason == "owner", WaMessage.wa_id.is_not(None))
    return (await db.execute(q)).scalar_one_or_none()


def _bn(n: int) -> str:
    return str(n).translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))


async def problems(db: AsyncSession, now: datetime | None = None) -> list[str]:
    from app.assistant import ai_hub, wa_send
    from app.assistant import wa_config as wcfg

    now = now or datetime.now(timezone.utc)
    out: list[str] = []
    try:
        ai = await ai_hub.usable_summary(db)
        if ai["total"] and not ai["usable"]:
            out.append("🧠 কোনো এআই সংযোগ এখন কাজ করছে না — সহকারী নতুন উত্তর লিখতে পারছে না। অ্যাপের 'এআই' পাতায় দেখুন।")
    except Exception:  # noqa: BLE001
        logger.exception("watchdog ai check failed")
    mb = await db_size_mb(db)
    if mb is not None and mb >= DB_WARN_MB:
        out.append(f"🗄 তথ্যভান্ডার প্রায় ভরে গেছে ({_bn(mb)} / ৫০০ এমবি)। ভরে গেলে নতুন বার্তা জমা হবে না — পুরোনো বার্তা মুছতে বা জায়গা বাড়াতে বলুন।")
    try:
        if wa_send.ready(await wcfg.get_secrets(db)):
            last = await business_last_used(db)
            if last is not None:
                last = last if last.tzinfo else last.replace(tzinfo=timezone.utc)
                days = (now - last).days
                if days >= BUSINESS_WARN_DAYS:
                    out.append(f"📱 ফোনে হোয়াটসঅ্যাপ বিজনেস {_bn(days)} দিন খোলা হয়নি। ১৪ দিন না খুললে নম্বরটা সহকারী থেকে আলাদা হয়ে যাবে — আজই একবার খুলে একটা বার্তা পাঠান।")
    except Exception:  # noqa: BLE001
        logger.exception("watchdog business check failed")
    return out


async def run(db: AsyncSession) -> int:
    """Send today's problems (if any) to the owner's Telegram. Returns how many were told."""
    from app.assistant.channels import telegram as tg

    found = await problems(db)
    if not found:
        return 0
    await tg.ensure_loaded(db)
    if not tg.configured() or not tg.owner_id():
        return 0
    await tg.send_text(tg.owner_id(), "⚠️ সহকারীর স্বাস্থ্য-সতর্কতা\n\n" + "\n\n".join(found))
    return len(found)
