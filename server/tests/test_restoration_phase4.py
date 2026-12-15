"""Restoration phase 4 (2026-12-15): every important notice reaches the owner.

F-08 hidden bell notices now reach the phone + Telegram · F-26 urgent alarms wait a day for an offline phone ·
F-28 paused-channel messages are kept, never processed · F-10/F-29 scheduler loads Telegram and reads e-mail.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import wa_flow
from app.assistant.channels import alerts, telegram
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.mark.asyncio
async def test_a_system_notice_reaches_the_phone_and_telegram(Session, monkeypatch):
    sent = []

    async def loaded(db):
        return None

    async def tg(chat, txt, *a, **k):
        sent.append(txt)

    monkeypatch.setattr(telegram, "ensure_loaded", loaded)
    monkeypatch.setattr(telegram, "configured", lambda: True)
    monkeypatch.setattr(telegram, "owner_id", lambda: "42")
    monkeypatch.setattr(telegram, "send_text", tg)
    async with Session() as s:
        assert await alerts.owner_notice(s, "⚠ WhatsApp চাবি নষ্ট", target="p2", open_path="channels")
        cmd = (await s.execute(select(InboxCommand))).scalar_one()
        assert cmd.kind == "alert" and cmd.target == "p2" and "চাবি" in cmd.body
        assert sent and "চাবি" in sent[0]


@pytest.mark.asyncio
async def test_the_token_warning_is_no_longer_only_in_the_unread_bell(Session, monkeypatch):
    seen = []

    async def notice(db, txt, **k):
        seen.append(txt)
        return True

    monkeypatch.setattr(alerts, "owner_notice", notice)
    async with Session() as s:
        await wa_flow._alert_token(s)
        assert seen and "চাবি" in seen[0]


@pytest.mark.asyncio
async def test_urgent_alarm_survives_an_hour_offline_but_ordinary_ones_expire(Session, monkeypatch):
    import copy

    from app.assistant import wa_config as wcfg

    async def on_cfg(db, force=False, scope=None):
        c = copy.deepcopy(wcfg.DEFAULT_CONFIG)
        c["enabled"] = True
        return c

    monkeypatch.setattr(wa_flow.wcfg, "load_config", on_cfg)
    async with Session() as s:
        now = datetime.now(timezone.utc)
        old = now - timedelta(hours=5)
        s.add_all([InboxCommand(device_id=None, kind="alert", target="p1", body="জরুরি", created_at=old),
                   InboxCommand(device_id=None, kind="alert", target="p3", body="সাধারণ", created_at=old)])
        await s.commit()
        await wa_flow.run_cron(s)
        rows = {c.target: c.status for c in (await s.execute(select(InboxCommand))).scalars().all()}
        assert rows["p1"] == "pending" and rows["p3"] == "cancelled"


@pytest.mark.asyncio
async def test_a_message_kept_while_paused_is_never_processed(Session, monkeypatch):
    called = []

    async def no_decide(*a, **k):
        called.append(1)

    monkeypatch.setattr(wa_flow.brain, "decide", no_decide)
    async with Session() as s:
        c = WaContact(phone="sms:+8801711000050", channel="sms", name="রহিম", category="business", priority=5, mode="inherit",
                      state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=1)
        s.add(c)
        await s.flush()
        m = WaMessage(contact_id=c.id, direction="in", channel="sms", kind="text", body="হ্যালো", status="received",
                      meta={"paused": True})
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        assert not called and "paused" in wa_flow.HANDLED
