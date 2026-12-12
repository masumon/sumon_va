"""Notification deep links: every phone alert carries where a tap lands.

Chat alert → that chat; task reminder → tasks; morning digest → digest;
held digest → inbox waiting; AI broken → ai; ABO alert/lead → alerts
(notification centre); app problem → its page (phone side). Unknown or
hostile destinations are invalid everywhere, so the phone opens home.
"""
from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox as inbox_routes
from app.assistant import wa_config as wc
from app.assistant.channels import alerts
from app.models.models import ActivityLog, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask

CID = uuid.UUID("123e4567-e89b-12d3-a456-426614174000")


def test_valid_open_path_allowlist():
    for ok in ("tasks", "digest", "alerts", "health", "ai", "login", "setup",
               "inbox?view=waiting", "inbox?view=urgent", f"contact?id={CID}", "/tasks"):
        assert alerts.valid_open_path(ok) == ok.lstrip("/")
    for bad in ("", None, "no-such-page", "../settings", "sumonva://tasks",
                "https://example.com", "contact?id=short", "contact",
                "tasks?x=1", "inbox?view=nope", "inbox?view=waiting&x=1", "TASKS"):
        assert alerts.valid_open_path(bad) is None


def test_marker_roundtrip_and_malformed_marker_dropped():
    body = alerts.with_open_marker("☀ সকালের সারাংশ", "digest")
    assert alerts.split_open_marker(body) == ("digest", "☀ সকালের সারাংশ")
    assert alerts.with_open_marker("x", "evil-page") == "x"  # invalid stamps nothing
    dest, clean = alerts.split_open_marker("[[va-open:evil]]\nআসল লেখা")
    assert dest is None and clean == "আসল লেখা"  # marker never shown
    assert alerts.split_open_marker("সাধারণ লেখা") == (None, "সাধারণ লেখা")
    assert alerts.split_open_marker(None) == (None, None)


def test_infer_open_path_for_alerts_queued_before_markers():
    assert alerts.infer_open_path("☀ সকালের সারাংশ: …") == "digest"
    assert alerts.infer_open_path("⏸ ২টি জরুরি বার্তা অপেক্ষায় ছিল") == "inbox?view=waiting"
    assert alerts.infer_open_path("⚠ AI সংযোগ কাজ করছে না: Gemini") == "ai"
    assert alerts.infer_open_path("💬 ফোনের অ্যাপ · ABO Enterprise · ABO\n🔥 নতুন হট লিড — রহিম") == "alerts"
    assert alerts.infer_open_path("💬 ফোনের অ্যাপ · আপনার কাজ · কাজের সময়\n⏰ কাজের সময় ঘনিয়েছে: x") == "tasks"
    assert alerts.infer_open_path("💬 WhatsApp · রহিম · জরুরি\nসালাম", CID) == f"contact?id={CID}"
    # a chat summary that merely mentions a lead/task still opens that chat
    assert alerts.infer_open_path("💬 WhatsApp · রহিম · জরুরি\nহট লিড নিয়ে কথা", CID) == f"contact?id={CID}"
    assert alerts.infer_open_path("অন্য কিছু") == "alerts"


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.mark.asyncio
async def test_device_poll_stamps_open_and_strips_marker(Session, monkeypatch):
    async def fake_cfg(db, force=False, scope=None):
        cfg = copy.deepcopy(wc.DEFAULT_CONFIG)
        cfg.update(enabled=True, mode="auto")
        return cfg

    monkeypatch.setattr(inbox_routes.wcfg, "load_config", fake_cfg)
    async with Session() as s:
        dev = InboxDevice(name="ফোন", token_hash="x" * 64, last_seen_at=datetime.now(timezone.utc))
        s.add(dev)
        await s.flush()
        s.add_all([
            InboxCommand(device_id=None, kind="alert", target="p2", msg_id=CID,
                         body=alerts.with_open_marker("💬 WhatsApp · রহিম · জরুরি", f"contact?id={CID}")),
            InboxCommand(device_id=None, kind="alert", target="p3",
                         body=alerts.with_open_marker("☀ সকালের সারাংশ", "digest")),
            InboxCommand(device_id=None, kind="alert", target="p3",
                         body=alerts.with_open_marker("⏰ কাজের সময়", "tasks")),
            InboxCommand(device_id=None, kind="alert", target="p2", body="⏸ অপেক্ষায় ছিল"),  # legacy, no marker
            InboxCommand(device_id=None, kind="alert", target="p3", body="[[va-open:evil]]\nলেখা"),
        ])
        await s.commit()
        out = await inbox_routes.device_poll(wait=0, dev=dev, db=s)
        got = [(c["open"], c["body"]) for c in out["commands"]]
        assert got == [
            (f"contact?id={CID}", "💬 WhatsApp · রহিম · জরুরি"),
            ("digest", "☀ সকালের সারাংশ"),
            ("tasks", "⏰ কাজের সময়"),
            ("inbox?view=waiting", "⏸ অপেক্ষায় ছিল"),
            ("alerts", "লেখা"),  # hostile marker dropped, safe page, clean body
        ]
