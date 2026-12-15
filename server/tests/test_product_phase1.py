"""Product roadmap phase 1 (2026-12-16): machine senders make no tasks, honest counts, stale drafts, reversible cleanup."""
from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import wa_assistant as wa_routes
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow
from app.assistant.channels import alerts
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


def _c(phone: str, channel: str, name: str) -> WaContact:
    return WaContact(phone=phone, channel=channel, name=name, category="business", priority=5, mode="inherit", state="assistant",
                     is_vip=False, is_family=False, is_blocked=False, unread=1, last_inbound_at=datetime.now(timezone.utc))


@pytest.mark.asyncio
async def test_a_bank_sms_never_becomes_a_task(Session, monkeypatch):
    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)

    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(cfg)

    async def no_push(*a, **k):
        return False

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(alerts, "push_owner", no_push)
    async with Session() as s:
        bank = _c("sms:IBBPLC", "sms", "IBBPLC iBanking Notifier")
        s.add(bank)
        await s.flush()
        m = WaMessage(contact_id=bank.id, direction="in", channel="sms", kind="text", status="received",
                      body="Please pay your card bill of Tk 5,000 by 20 Dec 2026. Call 16259 for help.")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        tasks = (await s.execute(select(WaTask).where(WaTask.contact_id == bank.id))).scalars().all()
    assert tasks == []


@pytest.mark.asyncio
async def test_pending_counts_are_real_counts_not_the_screen_list(Session):
    async with Session() as s:
        c = _c("+8801711000301", "whatsapp", "করিম")
        s.add(c)
        await s.flush()
        for i in range(60):
            s.add(WaTask(contact_id=c.id, title=f"কাজ {i}", source="manual"))
        for i in range(35):
            s.add(WaMessage(contact_id=c.id, direction="out", kind="text", body=f"খসড়া {i}", status="draft"))
        await s.commit()
        res = await wa_routes.pending_work(db=s, _a="owner")
    counts = res.data["counts"]
    assert counts["tasks_open"] == 60 and counts["drafts"] == 35


@pytest.mark.asyncio
async def test_drafts_older_than_48h_are_set_aside_not_deleted(Session):
    now = datetime.now(timezone.utc)
    async with Session() as s:
        c = _c("+8801711000302", "whatsapp", "রহিম")
        s.add(c)
        await s.flush()
        old = WaMessage(contact_id=c.id, direction="out", kind="text", body="পুরোনো", status="draft", created_at=now - timedelta(hours=50))
        new = WaMessage(contact_id=c.id, direction="out", kind="text", body="নতুন", status="draft", created_at=now - timedelta(hours=2))
        s.add_all([old, new])
        await s.commit()
        n = await wa_flow.set_aside_stale_drafts(s, now)
        await s.commit()
        await s.refresh(old)
        await s.refresh(new)
    assert n == 1
    assert old.status == "discarded" and (old.meta or {}).get("stale") is True and old.body == "পুরোনো"
    assert new.status == "draft"


@pytest.mark.asyncio
async def test_machine_task_cleanup_is_reversible_and_spares_the_owners_tasks(Session):
    async with Session() as s:
        bank = _c("sms:CITYBANK", "sms", "CITY BANK")
        person = _c("+8801711000303", "whatsapp", "সালাম")
        s.add_all([bank, person])
        await s.flush()
        junk = WaTask(contact_id=bank.id, title="CITY BANK: কাজ: বিল দিন", source="proposed")
        mine = WaTask(contact_id=bank.id, title="ব্যাংকে যাব", source="manual")
        real = WaTask(contact_id=person.id, title="সালাম: কাজ: মাল পাঠান", source="proposed")
        s.add_all([junk, mine, real])
        await s.commit()
        assert (await wa_routes.clean_machine_tasks(wa_routes.CleanMachineIn(dry_run=True), db=s, _a="owner")).data["count"] == 1
        assert (await wa_routes.clean_machine_tasks(wa_routes.CleanMachineIn(), db=s, _a="owner")).data["count"] == 1
        for t in (junk, mine, real):
            await s.refresh(t)
        assert (junk.source, mine.source, real.source) == ("abandoned", "manual", "proposed")
        assert (await wa_routes.undo_clean_machine_tasks(db=s, _a="owner")).data["count"] == 1
        await s.refresh(junk)
    assert junk.source == "proposed"
