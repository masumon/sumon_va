"""WhatsApp (Coexistence) sweep recovery + handled guard.

A lost webhook background task must not lose the owner's main channel:
unprocessed WhatsApp messages are recovered once, handled/grouped/promo/self
messages never are, and a switched-off scope is left untouched (not marked).
"""
from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wc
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
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


async def person(s, name, phone, channel="whatsapp", **kw):
    base = dict(phone=phone, channel=channel, name=name, category="business", priority=5, mode="inherit",
                state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=1)
    c = WaContact(**{**base, **kw})
    s.add(c)
    await s.flush()
    return c


def patch_flow(monkeypatch, *, app_enabled=True, web_enabled=True, mode="shadow"):
    async def fake_cfg(db, force=False, scope=None):
        k = copy.deepcopy(wc.DEFAULT_CONFIG)
        k.update(enabled=web_enabled if scope == "web" else app_enabled, mode=mode,
                 ai={"enabled": False, "voice": False})
        return k

    async def fake_presence(db, c):
        return c

    async def fake_push(*a, **k):
        return True

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.presence, "apply", fake_presence)
    monkeypatch.setattr(alerts, "push_owner", fake_push)


def msg(c, body, mins_ago, **kw):
    return WaMessage(contact_id=c.id, direction="in", channel=kw.pop("channel", c.channel), kind="text", body=body,
                     status=kw.pop("status", "received"),
                     created_at=datetime.now(timezone.utc) - timedelta(minutes=mins_ago), meta=kw.pop("meta", None))


@pytest.mark.asyncio
async def test_sweep_recovers_whatsapp_once_and_skips_handled_grouped_promo_self(Session, monkeypatch):
    patch_flow(monkeypatch)
    async with Session() as s:
        wa = await person(s, "রহিম", "8801711000101")
        handled_c = await person(s, "করিম", "8801711000102")
        self_c = await person(s, "নিজে", "8801711000103", unread=0, state="done")
        lost = msg(wa, "ভাই দোকান কখন খোলে?", 30)
        handled = msg(handled_c, "আগেই হয়েছে", 31, meta={"priority": 5})
        grouped = msg(handled_c, "ব্যাচের অংশ", 32, meta={"grouped": True})
        promo = msg(handled_c, "অফার অফার", 33, meta={"promo": True})
        own = msg(self_c, "নিজের নম্বর থেকে", 34)
        fresh = msg(wa, "এইমাত্র", 1)
        s.add_all([lost, handled, grouped, promo, own, fresh])
        await s.commit()

        assert await wa_flow.sweep_unprocessed(s, datetime.now(timezone.utc)) == 1
        for m in (lost, handled, grouped, promo, own, fresh):
            await s.refresh(m)
        assert "priority" in lost.meta and "swept" in lost.meta
        # decision trace is recorded (metadata only)
        trace = lost.meta.get("decision") or {}
        assert "confidence" in trace and "gate" in trace and "role" in trace
        for untouched in (handled, grouped, promo, own, fresh):
            assert "swept" not in (untouched.meta or {})
        assert await wa_flow.sweep_unprocessed(s, datetime.now(timezone.utc)) == 0  # never twice


@pytest.mark.asyncio
async def test_sweep_leaves_disabled_scope_unmarked(Session, monkeypatch):
    patch_flow(monkeypatch, web_enabled=False, app_enabled=True)
    async with Session() as s:
        wa = await person(s, "রহিম", "8801711000111")
        sms = await person(s, "করিম", "sms:+8801711000112", channel="sms")
        wa_msg, sms_msg = msg(wa, "ওয়েব বন্ধ", 30), msg(sms, "অ্যাপ চালু", 30)
        s.add_all([wa_msg, sms_msg])
        await s.commit()
        assert await wa_flow.sweep_unprocessed(s, datetime.now(timezone.utc)) == 1
        await s.refresh(wa_msg)
        await s.refresh(sms_msg)
        assert "swept" not in (wa_msg.meta or {})  # recoverable once web is back on
        assert "priority" in sms_msg.meta


@pytest.mark.asyncio
async def test_process_handled_guard_never_decides_twice(Session, monkeypatch):
    patch_flow(monkeypatch)
    calls = {"n": 0}

    async def fake_decide(db, cfg, contact, text, kind, transcript, recent, notes):
        calls["n"] += 1
        return brain.Decision(reply="ঠিক আছে ভাই", reason="answer", priority=5, kind="other",
                              category="business", confidence=0.95, role="shop")

    monkeypatch.setattr(wa_flow.brain, "decide", fake_decide)
    async with Session() as s:
        c = await person(s, "রহিম", "8801711000121")
        m = msg(c, "ভাই আসবেন?", 5)
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        await wa_flow._process(s, m.id)  # webhook retry / sweep race
        assert calls["n"] == 1
        outs = (await s.execute(select(WaMessage).where(WaMessage.direction == "out"))).scalars().all()
        assert len(outs) == 1
        assert outs[0].status == "draft"  # shadow mode
        assert (outs[0].meta or {}).get("decision", {}).get("confidence") == 0.95
        assert (outs[0].meta or {}).get("held_reason")


@pytest.mark.asyncio
async def test_draft_mutation_clears_telegram_card_meta(Session, monkeypatch):
    patch_flow(monkeypatch)

    async def fake_decide(db, cfg, contact, text, kind, transcript, recent, notes):
        return brain.Decision(reply="নতুন খসড়া", reason="answer", priority=5, kind="other",
                              category="business", confidence=0.95)

    monkeypatch.setattr(wa_flow.brain, "decide", fake_decide)
    async with Session() as s:
        c = await person(s, "রহিম", "8801711000131")
        draft = WaMessage(contact_id=c.id, direction="out", kind="text", body="পুরোনো খসড়া",
                          reason="answer", status="draft", meta={"tg_mid": 4242, "note": "old"})
        m = msg(c, "আবার লিখলাম", 5)
        s.add_all([draft, m])
        await s.commit()
        await wa_flow._process(s, m.id)
        await s.refresh(draft)
        assert draft.body.endswith("নতুন খসড়া") and draft.body != "পুরোনো খসড়া"
        assert "tg_mid" not in (draft.meta or {})  # old card must not approve unseen words
