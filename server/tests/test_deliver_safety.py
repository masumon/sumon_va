"""Deliver safety: bounded retryable backoff, send-time kill recheck with the
owner_approved marker, BSUID-only held drafts, device_poll withholding."""
from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox as inbox_routes
from app.assistant import wa_config as wc
from app.assistant import wa_flow, wa_send
from app.models.models import ActivityLog, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def cfg(**over):
    k = copy.deepcopy(wc.DEFAULT_CONFIG)
    k.update(enabled=True, mode="auto", ai={"enabled": False, "voice": False})
    k.update(over)
    return k


def patch_deliver(monkeypatch, config, send):
    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(config)

    async def fake_secrets(db):
        return {"token": "t", "phone_number_id": "1"}

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", fake_secrets)
    monkeypatch.setattr(wa_flow.wa_send, "send_text", send)


async def queued(s, phone="8801711000201", channel="whatsapp", meta=None, reason="answer", **ckw):
    base = dict(phone=phone, channel=channel, name="রহিম", category="business", priority=5, mode="inherit",
                state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0,
                last_inbound_at=datetime.now(timezone.utc))
    c = WaContact(**{**base, **ckw})
    s.add(c)
    await s.flush()
    m = WaMessage(contact_id=c.id, direction="out", kind="text", body="উত্তর", reason=reason,
                  status="queued", send_after=datetime.now(timezone.utc), meta=meta or {})
    s.add(m)
    await s.commit()
    return c, m


@pytest.mark.asyncio
async def test_retryable_failure_backs_off_bounded_then_fails(Session, monkeypatch):
    sent = {"n": 0}

    async def flaky(creds, to, body):
        sent["n"] += 1
        raise wa_send.SendError("নেটওয়ার্ক ত্রুটি: ConnectError", retryable=True)

    patch_deliver(monkeypatch, cfg(), flaky)
    async with Session() as s:
        _c, m = await queued(s)
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "queued" and m.meta["send_tries"] == 1
        assert m.send_after.replace(tzinfo=timezone.utc) > datetime.now(timezone.utc)
        # retries exhausted -> plain failure, no infinite loop
        m.meta = {**m.meta, "send_tries": wa_flow.MAX_SEND_RETRIES}
        m.status = "queued"
        await s.commit()
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "failed" and sent["n"] == 2


@pytest.mark.asyncio
async def test_non_retryable_failure_is_terminal(Session, monkeypatch):
    async def bad(creds, to, body):
        raise wa_send.SendError("নম্বরটি WhatsApp-এ নেই (#131026)", code=131026)

    patch_deliver(monkeypatch, cfg(), bad)
    async with Session() as s:
        _c, m = await queued(s, phone="8801711000202")
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "failed"


@pytest.mark.asyncio
async def test_send_time_kill_holds_draft_but_owner_approved_sends(Session, monkeypatch):
    sent = []

    async def ok(creds, to, body):
        sent.append(to)
        return "wamid.1"

    patch_deliver(monkeypatch, cfg(mode="shadow"), ok)  # killed after queueing
    async with Session() as s:
        _c, m = await queued(s, phone="8801711000203")
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "draft" and m.meta.get("held_reason") and not sent
        # the owner approves that exact draft: the kill must not second-guess him
        m.meta = {**m.meta, "owner_approved": True}
        m.status = "queued"
        await s.commit()
        assert await wa_flow.deliver(s, m.id) is True
        await s.refresh(m)
        assert m.status == "sent" and sent == ["8801711000203"]


@pytest.mark.asyncio
async def test_master_switch_still_blocks_owner_approved(Session, monkeypatch):
    async def ok(creds, to, body):
        return "wamid.1"

    patch_deliver(monkeypatch, cfg(enabled=False), ok)
    async with Session() as s:
        _c, m = await queued(s, phone="8801711000204", meta={"owner_approved": True})
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "queued"  # held, not lost, not sent


@pytest.mark.asyncio
async def test_platform_and_channel_kill_rechecked_at_send(Session, monkeypatch):
    async def ok(creds, to, body):
        return "wamid.1"

    killed_plat = cfg()
    killed_plat["platforms"]["whatsapp"]["enabled"] = False
    patch_deliver(monkeypatch, killed_plat, ok)
    async with Session() as s:
        _c, m = await queued(s, phone="8801711000205")
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "draft" and "মাধ্যম" in (m.meta.get("held_reason") or "")

    killed_chan = cfg(channels={"telegram": {"enabled": False, "auto": True},
                                "device": {"enabled": True, "auto_sms": True}, "email": {"enabled": False}})
    patch_deliver(monkeypatch, killed_chan, ok)
    async with Session() as s:
        _c, m = await queued(s, phone="tg:99", channel="telegram")
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "draft" and "Telegram" in (m.meta.get("held_reason") or "")


@pytest.mark.asyncio
async def test_bsuid_only_is_held_draft_not_failed(Session, monkeypatch):
    async def ok(creds, to, body):
        return "wamid.1"

    patch_deliver(monkeypatch, cfg(), ok)
    async with Session() as s:
        _c, m = await queued(s, phone="bsuid-abc123")
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "draft" and m.meta.get("bsuid_only") is True and m.meta.get("held_reason")


@pytest.mark.asyncio
async def test_device_poll_withholds_sms_reply_when_killed(Session, monkeypatch):
    async def fake_cfg(db, force=False, scope=None):
        return cfg(mode="shadow")

    monkeypatch.setattr(inbox_routes.wcfg, "load_config", fake_cfg)
    async with Session() as s:
        dev = InboxDevice(name="ফোন", token_hash="x" * 64, last_seen_at=datetime.now(timezone.utc))
        c = WaContact(phone="sms:+8801711000206", channel="sms", name="রহিম", category="business",
                      priority=5, mode="inherit", state="assistant", unread=0)
        s.add_all([dev, c])
        await s.flush()
        auto_m = WaMessage(contact_id=c.id, direction="out", kind="text", body="অটো", reason="answer",
                           status="sending", meta={})
        appr_m = WaMessage(contact_id=c.id, direction="out", kind="text", body="অনুমোদিত", reason="answer",
                           status="sending", meta={"owner_approved": True})
        s.add_all([auto_m, appr_m])
        await s.flush()
        cmds = [InboxCommand(device_id=dev.id, msg_id=auto_m.id, kind="sms", target="+8801711000206", body="অটো"),
                InboxCommand(device_id=dev.id, msg_id=appr_m.id, kind="reply", target="x", body="অনুমোদিত"),
                InboxCommand(device_id=dev.id, msg_id=None, kind="alert", target="owner", body="জরুরি")]
        s.add_all(cmds)
        await s.commit()

        out = await inbox_routes.device_poll(wait=0, dev=dev, db=s)
        kinds = [c_["kind"] for c_ in out["commands"]]
        assert kinds == ["reply", "alert"]  # auto SMS withheld, approved + alert pass
        await s.refresh(cmds[0])
        assert cmds[0].status == "cancelled"  # F-06 (restoration 2026-12-15): withheld → never sent, never lost:
        await s.refresh(auto_m)
        assert auto_m.status == "draft" and "খসড়া" in (auto_m.meta or {}).get("held_reason", "")  # a visible draft instead
