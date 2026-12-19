"""Phase 3a — PC link: pairing, token separation from phones, queued commands, ticket hand-off.
In-memory SQLite; handlers are called directly (auth dependency bypassed)."""
from __future__ import annotations

import asyncio
import json
from datetime import datetime

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox as ib, pc_link as pl
from app.assistant.channels import dispatch
from app.core.device_auth import device_from_token, hash_token
from app.core.security import hash_password
from app.models.models import ActivityLog, AdminUser, Setting
from app.models.wa import InboxCommand, InboxDevice, InboxPairCode


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, AdminUser, InboxDevice, InboxPairCode, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()
    pl.LINKS.clear()


@pytest.fixture(autouse=True)
def _naive_now(monkeypatch):
    monkeypatch.setattr(ib, "_now", lambda: datetime.utcnow())
    monkeypatch.setattr(pl, "_now", lambda: datetime.utcnow())


async def _owner(s):
    owner = AdminUser(email="o@example.com", password_hash=hash_password("x"), name="সুমন", role="super_admin", is_active=True)
    s.add(owner)
    await s.flush()
    return owner


async def _paired_pc(s):
    owner = await _owner(s)
    code = (await pl.pc_pair_code(db=s, admin_id=str(owner.id))).data["code"]
    return owner, await pl.pc_pair(pl.PcPairIn(code=code), db=s)


class FakeWS:
    def __init__(self):
        self.sent: list[dict] = []

    async def send_json(self, msg):
        self.sent.append(msg)


@pytest.mark.asyncio
async def test_pc_pair_and_token_is_not_a_phone_token(Session):
    async with Session() as s:
        owner, paired = await _paired_pc(s)
        token = paired["token"]
        assert token.startswith("pcl_")
        dev = await pl._pc_from_token(s, token)
        assert dev and pl.is_pc_device(dev)
        # a PC token can never act as the phone
        assert await device_from_token(s, token) is None
        # the PC is never chosen as "the phone" for SMS / offline checks
        assert await dispatch._active_device(s) is None


@pytest.mark.asyncio
async def test_pc_code_cannot_pair_a_phone_and_phone_code_cannot_pair_pc(Session):
    async with Session() as s:
        owner = await _owner(s)
        pc_code = (await pl.pc_pair_code(db=s, admin_id=str(owner.id))).data["code"]
        with pytest.raises(HTTPException):
            await ib.device_pair(ib.PairIn(code=pc_code), db=s)
        phone_code = (await ib.device_pair_code(db=s, admin_id=str(owner.id))).data["code"]
        with pytest.raises(HTTPException):
            await pl.pc_pair(pl.PcPairIn(code=phone_code), db=s)
        # and a PC code works only once
        await pl.pc_pair(pl.PcPairIn(code=pc_code), db=s)
        with pytest.raises(HTTPException):
            await pl.pc_pair(pl.PcPairIn(code=pc_code), db=s)


@pytest.mark.asyncio
async def test_command_queues_while_offline_then_flushes_and_acks(Session):
    async with Session() as s:
        owner, paired = await _paired_pc(s)
        with pytest.raises(HTTPException):
            await pl.pc_command(pl.PcCommandIn(action="format_disk"), db=s, admin_id=str(owner.id))
        r = await pl.pc_command(pl.PcCommandIn(action="lock"), db=s, admin_id=str(owner.id))
        assert r.data["queued"] is True
        st = (await pl.pc_status(db=s)).data
        assert st[0]["online"] is False and st[0]["pending"] == 1

        link = pl._Link(FakeWS(), (await pl._pc_from_token(s, paired["token"])).id)
        assert await pl._flush_pending(s, link) == 1
        sent = link.ws.sent[0]
        assert sent["type"] == "cmd" and sent["action"] == "lock"
        await pl._ack(s, link, {"type": "ack", "id": sent["id"], "ok": True})
        st = (await pl.pc_status(db=s)).data
        assert st[0]["pending"] == 0


@pytest.mark.asyncio
async def test_ticket_needs_online_pc_and_sends_only_its_hash(Session):
    async with Session() as s:
        owner, paired = await _paired_pc(s)
        with pytest.raises(HTTPException):
            await pl.pc_ticket(pl.TicketIn(), db=s, admin_id=str(owner.id))
        dev = await pl._pc_from_token(s, paired["token"])

        class AnsweringWS(FakeWS):
            async def send_json(self, msg):
                self.sent.append(msg)
                asyncio.get_running_loop().call_soon(lambda: link.waiters[msg["id"]].set_result({"ok": True}))

        link = pl._Link(AnsweringWS(), dev.id)
        link.status["panel_url"] = "https://mypc.example.com"
        pl.LINKS[dev.id] = link
        r = await pl.pc_ticket(pl.TicketIn(), db=s, admin_id=str(owner.id))
        ticket = r.data["ticket"]
        assert ticket.startswith("pct_") and r.data["url"] == "https://mypc.example.com"
        sent = link.ws.sent[0]
        assert sent["hash"] == hash_token(ticket) and ticket not in json.dumps(sent)
        st = (await pl.pc_status(db=s)).data
        assert st[0]["online"] is True


@pytest.mark.asyncio
async def test_telegram_pc_commands_offline(Session):
    async with Session() as s:
        assert "যুক্ত নেই" in await pl.telegram_command(s, "/pc")
        await _paired_pc(s)
        assert "অফলাইন" in await pl.telegram_command(s, "/pc")
        assert "চালু হলেই" in await pl.telegram_command(s, "/pc_lock")
        st = (await pl.pc_status(db=s)).data
        assert st[0]["pending"] == 1


@pytest.mark.asyncio
async def test_pc_approval_notice_reaches_the_phone_and_opens_approvals(Session, monkeypatch):
    from app.assistant.channels import telegram, wake

    async def _noop(*a, **k):
        return None
    monkeypatch.setattr(telegram, "ensure_loaded", _noop)
    monkeypatch.setattr(telegram, "configured", lambda: False)
    monkeypatch.setattr(wake, "notify", lambda: None)
    async with Session() as s:
        await pl._notify_owner(s, "🟡 অনুমতি দরকার (#3)", "pc-approvals")
        await pl._notify_owner(s, "সাধারণ বার্তা")              # no page → Telegram only, no phone alert
        await pl._notify_owner(s, "অজানা পাতা", "../../etc")  # unknown page → never queued
    async with Session() as s:
        rows = (await s.execute(__import__("sqlalchemy").select(InboxCommand))).scalars().all()
    assert len(rows) == 1 and rows[0].kind == "alert" and "pc-approvals" in rows[0].body and "অনুমতি" in rows[0].body


def test_pc_backup_brain_answers_only_with_real_text():
    import asyncio as _a
    from app.api.v1.routes import pc_link as pl

    class _Fake:
        def __init__(self, r):
            self.r, self.sent = r, []

        async def ask(self, msg, timeout=6.0):
            self.sent.append(msg)
            return self.r

    saved = dict(pl.LINKS)
    try:
        pl.LINKS.clear()
        assert _a.run(pl.ask_pc_ai("s", "u")) == ""          # no PC online: nothing
        bad, good = _Fake({"ok": False}), _Fake({"ok": True, "text": " উত্তর "})
        pl.LINKS.update({1: bad, 2: good})
        assert _a.run(pl.ask_pc_ai("s", "u")) == "উত্তর"     # first PC failed, next one answered
        assert good.sent[0]["type"] == "ai"
    finally:
        pl.LINKS.clear()
        pl.LINKS.update(saved)
