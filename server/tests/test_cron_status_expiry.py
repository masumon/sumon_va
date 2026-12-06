"""Audit S6 (2026-12-06): run_cron's status-expiry rule now lives in ONE helper for both config scopes.

Before the refactor the "timed status ends -> back to free" block was written twice in
run_cron (once per scope), so a fix in one copy silently missed the other. These tests pin
the behaviour of the shared helper and of run_cron itself for BOTH scopes: a due status
expires, a future/disabled/already-free status does not, and each scope is untouched by
the other's expiry.
"""
from datetime import timedelta

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import wa_config as wcfg
from app.assistant import wa_flow
from app.models.models import ActivityLog, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaTask, utcnow


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, WaContact, WaMessage, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def _past_status():
    return {"key": "busy", "until": (utcnow() - timedelta(hours=1)).isoformat(), "custom": ""}


async def _seed_scope(s, scope, status, enabled=True):
    await wcfg.save_config(s, {"enabled": enabled, "notify": {"digest": False}, "status": status}, scope=scope)
    await s.commit()


@pytest.mark.asyncio
async def test_helper_expires_only_when_due_and_enabled(Session):
    async with Session() as s:
        now = utcnow()
        due = {"enabled": True, "status": _past_status()}
        assert await wa_flow._expire_status_if_due(s, due, "app", now) is True
        # not enabled -> never expires
        assert await wa_flow._expire_status_if_due(s, {"enabled": False, "status": _past_status()}, "app", now) is False
        # already free -> nothing to do
        assert await wa_flow._expire_status_if_due(s, {"enabled": True, "status": {"key": "free", "until": None, "custom": ""}}, "app", now) is False
        # not yet due -> nothing to do
        future = {"key": "busy", "until": (now + timedelta(hours=1)).isoformat(), "custom": ""}
        assert await wa_flow._expire_status_if_due(s, {"enabled": True, "status": future}, "app", now) is False


@pytest.mark.asyncio
async def test_run_cron_expires_both_scopes_independently(Session):
    wcfg.invalidate()
    async with Session() as s:
        await _seed_scope(s, "app", _past_status())
        await _seed_scope(s, "web", _past_status())
        out = await wa_flow.run_cron(s)
        await s.commit()
        assert out["expired_status_app"] is True
        assert out["expired_status"] is True
        app_cfg = await wcfg.load_config(s, force=True, scope="app")
        web_cfg = await wcfg.load_config(s, force=True, scope="web")
        assert app_cfg["status"]["key"] == "free" and app_cfg["status"]["until"] is None
        assert web_cfg["status"]["key"] == "free" and web_cfg["status"]["until"] is None


@pytest.mark.asyncio
async def test_run_cron_leaves_a_future_status_alone(Session):
    wcfg.invalidate()
    async with Session() as s:
        future = {"key": "busy", "until": (utcnow() + timedelta(hours=2)).isoformat(), "custom": ""}
        await _seed_scope(s, "app", future)
        await _seed_scope(s, "web", future)
        out = await wa_flow.run_cron(s)
        await s.commit()
        assert "expired_status_app" not in out
        assert out["expired_status"] is False
        assert (await wcfg.load_config(s, force=True, scope="app"))["status"]["key"] == "busy"
        assert (await wcfg.load_config(s, force=True, scope="web"))["status"]["key"] == "busy"
