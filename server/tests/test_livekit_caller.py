"""Phase 8 regression tests: the LiveKit worker caller exists, stays OFF by default,
and never dials or spawns anything without the switch AND the SIP details."""
from __future__ import annotations

import sys
import types

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant.master_plan import live_call, livekit_worker
from app.core.database import Base
from app.models.models import Setting  # noqa: F401
from app.models.wa import WaContact, WaMessage  # noqa: F401

_ACTIVE_TABLES = [Setting.__table__, WaContact.__table__, WaMessage.__table__]

FULL_CFG = {
    "master_plan": {"live_call": True},
    "call_line": {
        "number": "+8809638652511",
        "sip_server": "sip.brilliant.example",
        "sip_username": "8809638652511",
        "livekit_url": "https://livekit.example.com",
        "livekit_api_key": "lk-key",
    },
}
FULL_SECRETS = {"livekit_api_secret": "lk-secret", "sip_password": "sip-pass"}


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_ACTIVE_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


def test_switch_off_by_default_no_spawn():
    assert livekit_worker.ensure_worker({})["reason"] == "switch_off"
    assert livekit_worker.ensure_worker(None)["reason"] == "switch_off"
    assert livekit_worker.worker_status() == {"running": False, "pid": None}
    # live_call itself also refuses while the switch is off
    assert live_call.ready({})["switch_on"] is False


@pytest.mark.asyncio
async def test_create_outbound_call_and_connect_trunk_refuse_while_off():
    assert (await live_call.create_outbound_call("+8801700000001", "room-x", cfg={}, secrets={}))["reason"] == "switch_off"
    assert (await live_call.connect_trunk(cfg={}, secrets={}))["reason"] == "switch_off"


def test_switch_on_but_details_missing_is_noop():
    res = livekit_worker.ensure_worker({"master_plan": {"live_call": True}}, {})
    assert res["ok"] is False
    assert res["reason"] == "details_missing"
    assert res["missing"]  # number, sip_server, sip_username, sip_password, livekit_*
    assert livekit_worker.worker_status()["running"] is False


def test_switch_on_details_present_but_runtime_missing_is_noop(monkeypatch):
    # Simulate the runtime being absent even though livekit-agents IS installed:
    # None in sys.modules makes `import livekit.agents` raise ImportError.
    monkeypatch.setattr(livekit_worker, "_WORKER_PROC", None)
    monkeypatch.setitem(sys.modules, "livekit.agents", None)
    res = livekit_worker.ensure_worker(FULL_CFG, FULL_SECRETS)
    assert res == {"ok": False, "reason": "livekit_not_installed",
                   "note": "দরকারি অংশ বসানো নেই — সরাসরি কলের কাজ চালানো যাবে না"}


class _FakeProc:
    pid = 4242

    def poll(self):
        return None


def test_spawn_when_ready_and_single_instance(monkeypatch):
    # Fake the livekit runtime import and the subprocess spawn: nothing real runs.
    monkeypatch.setattr(livekit_worker, "_WORKER_PROC", None)
    monkeypatch.setitem(sys.modules, "livekit", types.ModuleType("livekit"))
    monkeypatch.setitem(sys.modules, "livekit.agents", types.ModuleType("livekit.agents"))
    spawned: list[list[str]] = []

    def fake_popen(argv, **kwargs):
        spawned.append(argv)
        return _FakeProc()

    monkeypatch.setattr(livekit_worker.subprocess, "Popen", fake_popen)
    try:
        res = livekit_worker.ensure_worker(FULL_CFG, FULL_SECRETS)
        assert res == {"ok": True, "reason": "started", "pid": 4242}
        assert spawned[0][:3] == [sys.executable, "-m", "app.assistant.master_plan.livekit_worker"]
        assert spawned[0][3] == "start"
        assert livekit_worker.worker_status() == {"running": True, "pid": 4242}
        # second call: already running, no second process
        assert livekit_worker.ensure_worker(FULL_CFG, FULL_SECRETS)["reason"] == "already_running"
        assert len(spawned) == 1
    finally:
        livekit_worker._WORKER_PROC = None


@pytest.mark.asyncio
async def test_maybe_start_worker_is_noop_while_switch_off():
    db = await _make_db()
    res = await livekit_worker.maybe_start_worker(db)
    assert res["ok"] is False
    assert res["reason"] == "switch_off"
    await db.close()
