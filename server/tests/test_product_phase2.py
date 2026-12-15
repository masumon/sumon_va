"""Product roadmap phase 2 (2026-12-16): trust ladder — counted honestly, switched on only where it was earned."""
from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import wa_assistant as wa_routes
from app.assistant import memory, trust
from app.assistant import wa_config as wcfg
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


def test_outcomes_are_read_from_what_is_stored():
    assert trust.outcome("sent", {"owner_approved": True}) == "as_is"
    assert trust.outcome("sent", {"owner_approved": True, "edited": True}) == "edited"
    assert trust.outcome("discarded", {}) == "rejected"
    assert trust.outcome("discarded", {"stale": True}) == "stale"
    assert trust.outcome("sent", {}) == "auto"
    assert trust.outcome("draft", None) == "waiting"


def test_ready_needs_enough_decisions_and_95_percent_unchanged():
    rows = [("business", "sent", {"owner_approved": True})] * 19 + [("business", "discarded", {})]
    rows += [("friend", "sent", {"owner_approved": True})] * 5
    rep = {r["category"]: r for r in trust.summarize(rows, {})["by_category"]}
    assert rep["business"]["as_is_pct"] == 95 and rep["business"]["ready"] is True
    assert rep["friend"]["as_is_pct"] == 100 and rep["friend"]["ready"] is False  # only 5 decided
    assert rep["business"]["label_bn"] == "ব্যবসা"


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


def _c(phone: str, cat: str) -> WaContact:
    return WaContact(phone=phone, channel="whatsapp", name="করিম", category=cat, priority=5, mode="inherit", state="assistant",
                     is_vip=False, is_family=False, is_blocked=False, unread=0)


@pytest.mark.asyncio
async def test_start_is_refused_without_proof_and_turns_on_only_the_earned_kind(db, monkeypatch):
    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    cfg.update(enabled=False, mode="draft")
    saved: list[dict] = []

    async def fake_load(_db, force=False, scope=None):
        return copy.deepcopy(cfg)

    async def fake_save_all(_db, patch):
        saved.append(patch)
        return patch

    monkeypatch.setattr(wa_routes.wcfg, "load_config", fake_load)
    monkeypatch.setattr(wa_routes.wcfg, "save_config_all", fake_save_all)
    biz, fr = _c("+8801711000401", "business"), _c("+8801711000402", "friend")
    db.add_all([biz, fr])
    await db.flush()
    now = datetime.now(timezone.utc)
    for i in range(12):
        db.add(WaMessage(contact_id=biz.id, direction="out", kind="text", body="দাম ৫০০", status="sent", reason="price",
                         meta={"owner_approved": True}, created_at=now - timedelta(hours=i + 1)))
    db.add(WaMessage(contact_id=fr.id, direction="out", kind="text", body="ঠিক আছে", status="sent", reason="ai",
                     meta={"owner_approved": True}, created_at=now - timedelta(hours=1)))
    await db.commit()
    with pytest.raises(HTTPException):
        await wa_routes.trust_start(wa_routes.TrustStartIn(category="friend"), db=db, _a="owner")
    assert saved == []
    res = await wa_routes.trust_start(wa_routes.TrustStartIn(category="business"), db=db, _a="owner")
    patch = saved[-1]
    assert patch["enabled"] is True and patch["mode"] == "auto"
    assert patch["categories"]["business"]["auto"] is True
    assert all(not v["auto"] for k, v in patch["categories"].items() if k != "business")
    assert "ব্যবসা" in res.message


@pytest.mark.asyncio
async def test_a_forgotten_example_is_never_reused(db):
    c = _c("+8801711000403", "business")
    prof, ex, _ = memory.add_example(None, inbound="দাম কত?", reply="৫০০ টাকা", source="owner_approved")
    c.profile = prof
    db.add(c)
    await db.commit()
    assert memory.find_examples(c.profile, "দাম কত?")
    got = (await wa_routes.learned_examples(db=db, _a="owner")).data
    assert got and got[0]["output"] == "৫০০ টাকা"
    await wa_routes.forget_example(wa_routes.ForgetIn(contact_id=c.id, example_id=ex["id"]), db=db, _a="owner")
    await db.refresh(c)
    assert memory.find_examples(c.profile, "দাম কত?") == []
