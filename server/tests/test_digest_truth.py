"""Digest truth: yesterday sent/decisions + real AI status in the morning
digest, P4/P5 held items surfacing there (never as phone alerts), and the
alarm-count exposure helper."""
from __future__ import annotations

from datetime import timedelta, timezone

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import ai_hub
from app.assistant import wa_brain as brain
from app.assistant.channels import alerts as alerts_mod
from app.core.database import Base
from app.models.models import Notification, Setting  # noqa: F401
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaTask  # noqa: F401

_TABLES = [Setting.__table__, Notification.__table__, InboxDevice.__table__, InboxCommand.__table__,
           WaContact.__table__, WaMessage.__table__, WaTask.__table__]


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


def _yesterday_noon_utc():
    local = brain.now_dhaka() - timedelta(days=1)
    return local.replace(hour=12, minute=0, second=0, microsecond=0).astimezone(timezone.utc)


async def _seed_yesterday(db: AsyncSession, contact: WaContact) -> None:
    at = _yesterday_noon_utc()
    db.add_all([
        WaMessage(contact_id=contact.id, direction="out", status="sent", body="a",
                  meta={"ai": True}, created_at=at),
        WaMessage(contact_id=contact.id, direction="out", status="sent", body="b",
                  meta={"ai": False}, created_at=at),
        WaMessage(contact_id=contact.id, direction="out", status="failed", body="c",
                  meta={}, created_at=at),
        WaMessage(contact_id=contact.id, direction="out", status="sent", body="today, not yesterday",
                  meta={"ai": True}),  # created now: must not count
        Notification(type="proactive_silence", severity="info", title="চুপ থাকা: x",
                     body="কারণ: x", meta={"reason": "x"}, created_at=at),
        Notification(type="held_alert", severity="info", title="পুরনো", body="নীরব সময়",
                     meta={"cid": "", "p": 3}, created_at=at, is_deleted=True),  # consumed, still happened
    ])
    await db.commit()


@pytest.mark.asyncio
async def test_yesterday_counts_and_truth_lines(monkeypatch):
    db = await _make_db()
    c = WaContact(phone="sms:+8801700000010", name="করিম", channel="sms", is_family=False)
    db.add(c)
    await db.commit()
    await _seed_yesterday(db, c)
    counts = await alerts_mod.yesterday_counts(db)
    assert counts == {"sent": 2, "sent_ai": 1, "failed": 1,
                      "silence_decisions": 1, "held_alerts": 1}

    async def _no_ai(_db):
        return {"connections": [], "working": 0}

    monkeypatch.setattr(ai_hub, "summary", _no_ai)
    lines, _ = await alerts_mod.digest_truth_lines(db)
    assert "গতকাল: উত্তর গেছে ২টি (AI দিয়ে ১টি), ব্যর্থ ১টি" in lines[0]
    assert "চুপ থাকার সিদ্ধান্ত ১টি" in lines[0] and "আটকে থাকা অ্যালার্ট ১টি" in lines[0]
    assert "কোনো সংযোগ বসানো নেই" in lines[1]  # AI absence is stated, not implied live

    async def _some_ai(_db):
        return {"connections": [{}, {}, {}], "working": 2}

    monkeypatch.setattr(ai_hub, "summary", _some_ai)
    lines, _ = await alerts_mod.digest_truth_lines(db)
    assert "AI সংযোগ চলছে: ২/৩টি" in lines[1]
    await db.close()


@pytest.mark.asyncio
async def test_app_digest_includes_truth_and_consumes_p4_held(monkeypatch):
    monkeypatch.setattr(alerts_mod.telegram, "configured", lambda: False)

    async def _no_ai(_db):
        return {"connections": [{}], "working": 0}

    monkeypatch.setattr(ai_hub, "summary", _no_ai)
    db = await _make_db()
    waiting = WaContact(phone="sms:+8801700000011", name="রহিম", channel="sms", category="business",
                        priority=2, state="assistant", is_family=False, is_blocked=False,
                        unread=1, need="দাম জানতে চান")
    p4 = WaContact(phone="sms:+8801700000012", name="সাকিব", channel="sms", category="social",
                   priority=4, state="assistant", is_family=False, is_blocked=False, unread=1)
    db.add_all([waiting, p4])
    await db.commit()
    await _seed_yesterday(db, waiting)
    await alerts_mod._record_held(db, "সাকিব", 4, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(p4.id))

    assert await alerts_mod.send_app_digest(db) is True
    body = (await db.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().one().body
    assert "গতকাল: উত্তর গেছে ২টি" in body
    assert "একটাও চলছে না" in body  # AI broken is named in the digest
    assert "কম জরুরি বার্তা" in body and "সাকিব" in body
    held = await alerts_mod.held_alerts(db)
    assert all(h["p"] != 4 for h in held)  # digested = consumed, not repeated tomorrow
    await db.close()


@pytest.mark.asyncio
async def test_app_digest_sends_on_yesterday_activity_alone(monkeypatch):
    monkeypatch.setattr(alerts_mod.telegram, "configured", lambda: False)

    async def _no_ai(_db):
        return {"connections": [], "working": 0}

    monkeypatch.setattr(ai_hub, "summary", _no_ai)
    db = await _make_db()
    assert await alerts_mod.send_app_digest(db) is False  # truly nothing: still silent
    c = WaContact(phone="sms:+8801700000013", name="করিম", channel="sms", is_family=False, unread=0)
    db.add(c)
    await db.commit()
    await _seed_yesterday(db, c)
    assert await alerts_mod.send_app_digest(db) is True  # yesterday happened: report it
    await db.close()


@pytest.mark.asyncio
async def test_held_digest_phone_alerts_p2_but_keeps_p4_for_morning(monkeypatch):
    monkeypatch.setattr(alerts_mod.telegram, "configured", lambda: False)
    monkeypatch.setattr(alerts_mod, "in_quiet_hours", lambda limits, now: False)
    db = await _make_db()
    urgent = WaContact(phone="sms:+8801700000014", name="রহিম", channel="sms",
                       state="assistant", is_blocked=False, unread=1)
    social = WaContact(phone="sms:+8801700000015", name="সাকিব", channel="sms",
                       state="assistant", is_blocked=False, unread=1)
    db.add_all([urgent, social])
    await db.commit()
    await alerts_mod._record_held(db, "রহিম", 2, "নীরব সময়", str(urgent.id))
    await alerts_mod._record_held(db, "সাকিব", 4, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(social.id))

    assert await alerts_mod.send_held_digest(db, {"limits": {}}) == 1  # only P2 rings
    cmds = (await db.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().all()
    assert len(cmds) == 1 and "রহিম" in cmds[0].body and "সাকিব" not in cmds[0].body
    held = await alerts_mod.held_alerts(db)
    assert [h["who"] for h in held] == ["সাকিব"]  # P4 kept for the morning digest
    await db.close()


@pytest.mark.asyncio
async def test_alarm_counts_exposure():
    db = await _make_db()
    await alerts_mod._record_held(db, "সাকিব", 4, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে")
    db.add(InboxCommand(device_id=None, kind="alert", target="p1", body="x"))
    await db.commit()
    counts = await alerts_mod.alarm_counts(db, {"limits": {"urgent_per_day": 5}})
    assert counts["daily_cap"] == 5 and counts["sent_today"] == 0
    assert counts["remaining_today"] == 5
    assert counts["priority1_extra_remaining"] == 5 + alerts_mod.HARD_CEILING_EXTRA
    assert counts["held_for_digest"] == 1 and counts["pending_phone_alerts"] == 1
    assert counts["date"] == brain.now_dhaka().strftime("%Y-%m-%d")
    await db.close()
