"""Restoration phase 6 (2026-12-15): true send status, owner control, safe cache.

F-05 a late phone "done" counts · F-06 stop-switch turns waiting phone sends into drafts · F-07 a failed 24h fallback
becomes a draft · F-09 F0/Telegram actions never die on the audit FK · F-15 cache only replays this person's reply.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox, wa_assistant
from app.assistant import ai_hub
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


async def _setup(db, *, msg_status="failed", cmd_status="failed", meta=None):
    dev = InboxDevice(name="ফোন", token_hash="h" * 64)
    c = WaContact(phone="sms:+8801711000070", channel="sms", name="রহিম", category="business", priority=5, mode="inherit",
                  state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    db.add_all([dev, c])
    await db.flush()
    m = WaMessage(contact_id=c.id, direction="out", channel="sms", kind="text", body="জি", status=msg_status, reason="thanks",
                  delivery="device", meta=meta or {})
    db.add(m)
    await db.flush()
    cmd = InboxCommand(device_id=dev.id, msg_id=m.id, kind="sms", target="+8801711000070", body="জি", status=cmd_status)
    db.add(cmd)
    await db.commit()
    return dev, m, cmd


@pytest.mark.asyncio
async def test_a_late_done_from_the_phone_makes_the_message_sent(db):
    dev, m, cmd = await _setup(db)
    await inbox.device_ack(inbox.AckIn(done=[cmd.id]), dev=dev, db=db)
    await db.refresh(m)
    assert m.status == "sent" and (m.meta or {}).get("late_ack")


@pytest.mark.asyncio
async def test_a_failed_24h_phone_fallback_becomes_a_visible_draft(db):
    dev, m, cmd = await _setup(db, msg_status="sending", cmd_status="fetched", meta={"phone_fallback": True})
    await inbox.device_ack(inbox.AckIn(failed=[{"id": str(cmd.id), "error": "no reply box"}]), dev=dev, db=db)
    await db.refresh(m)
    assert m.status == "draft" and "২৪ ঘণ্টা" in (m.meta or {}).get("held_reason", "")


@pytest.mark.asyncio
async def test_f0_style_calls_never_write_an_audit_row_without_a_real_owner(db):
    wa_assistant._audit(db, "00000000-0000-0000-0000-000000000000", "wa_spam_clear")
    wa_assistant._audit(db, "f0", "smart_tasks")
    await db.commit()
    assert (await db.execute(select(ActivityLog))).scalars().all() == []


def test_the_reply_cache_never_replays_someone_else_s_answer():
    store: list = []
    ai_hub.semantic_cache_put(store, "দাম কত ভাই", "অন্য কারো উত্তর", person=None, topic=None)
    assert ai_hub.semantic_cache_lookup(store, "দাম কত ভাই", person="p1", strict_person=True) is None
    ai_hub.semantic_cache_put(store, "দাম কত ভাই", "এই মানুষের উত্তর", person="p1", topic=None)
    assert ai_hub.semantic_cache_lookup(store, "দাম কত ভাই", person="p1", strict_person=True) == "এই মানুষের উত্তর"


@pytest.mark.parametrize("q, name, note", [
    ("রহিমের জন্য নোট: সোমবার মাল আসবে", "রহিম", "সোমবার মাল আসবে"),
    ("রাজুর জন্য নোট: কাল দোকান বন্ধ", "রাজু", "কাল দোকান বন্ধ"),
    ("করিমকে বলার নোট: টাকা বৃহস্পতিবার", "করিম", "টাকা বৃহস্পতিবার"),
])
def test_f0_understands_a_note_for_a_person(q, name, note):
    from app.assistant import f0

    p = f0.parse(q)
    assert p["intent"] == "note" and p["name"] == name and p["msg"] == note


@pytest.mark.asyncio
async def test_a_note_from_f0_is_saved_for_that_person(db):
    from app.assistant import f0

    c = WaContact(phone="8801711000080", channel="whatsapp", name="রহিম", category="business", priority=5, mode="inherit",
                  state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    db.add(c)
    await db.commit()
    res = await f0.run(db, "রহিমের জন্য নোট: সোমবার মাল আসবে")
    assert res["intent"] == "note" and "সোমবার" in res["answer"]
    notes = (await db.execute(select(WaNote).where(WaNote.contact_id == c.id))).scalars().all()
    assert [n.text for n in notes] == ["সোমবার মাল আসবে"]
