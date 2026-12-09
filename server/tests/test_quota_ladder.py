"""Phase 2 — quota state + cache + degradation ladder: reset-aware retry,
all-AI-down still answers with the honest note."""
from __future__ import annotations

import asyncio
import copy
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import ai_hub as hub
from app.assistant import wa_config as wc
from app.assistant import wa_flow
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest.fixture(autouse=True)
def _clear_hub(monkeypatch):
    async def no_load(db, force=False):
        return None

    async def no_flush(force=False):
        return None

    monkeypatch.setattr(hub, "_load", no_load)
    monkeypatch.setattr(hub, "_flush_stats", no_flush)
    hub._rest.clear()
    hub._quota.clear()
    hub._exact_cache.clear()
    hub._semantic_cache.clear()
    hub._media_cache.clear()
    hub._audit_mem.clear()
    hub._state.update(conns=[], prefs=dict(hub.DEFAULT_PREFS), stats=hub._fresh_stats())
    yield


def _conn(cid, provider="groq", tier="free"):
    return {"id": cid, "provider": provider, "label": cid, "key": "k" * 20, "base_url": "", "auth": "header",
            "enabled": True, "tier": tier, "status": "ok", "note": "",
            "models": [{"id": "m1", "vision": False, "score": 2, "ms": 500}]}


def _err(code, body=""):
    req = httpx.Request("POST", "https://x")
    return httpx.HTTPStatusError("e", request=req, response=httpx.Response(code, request=req, text=body))


def test_quota_reset_is_reset_aware_not_fixed_15_min():
    now = datetime(2026, 12, 8, 10, 30, tzinfo=timezone.utc)
    assert hub.quota_reset_at("gemini", now) == datetime(2026, 12, 9, 0, 0, tzinfo=timezone.utc)
    assert hub.quota_reset_at("groq", now) == now + timedelta(seconds=60)
    assert hub.quota_reset_at("sambanova", now) is None  # credit: no auto reset
    reset = hub.rest_until_for("quota", "gemini", now.timestamp())
    assert reset - now.timestamp() > 15 * 60  # until midnight, NOT 15 minutes
    assert hub.rest_until_for("rate", "gemini", now.timestamp()) - now.timestamp() == 60


def test_quota_state_persists_rest_until(monkeypatch):
    hub._set_quota({"id": "c1", "provider": "gemini"}, "quota")
    assert hub._quota["c1"]["kind"] == "quota"
    assert hub._quota["c1"]["reset_at"]  # reset time recorded, not just a duration
    assert hub.next_retry_at("c1") is not None
    hub._clear_quota("c1")
    assert hub.next_retry_at("c1") is None


def test_run_records_quota_on_429_and_recovers(monkeypatch):
    hub._state["conns"] = [_conn("a", "gemini")]

    async def fake_call(conn, model, *a, **k):
        if conn["id"] == "a":
            raise _err(429, '{"error": {"message": "quota exceeded for daily limit"}}')
        return "ok"

    monkeypatch.setattr(hub, "_call", fake_call)
    with pytest.raises(hub.HubError):
        asyncio.run(hub.run(None, "json", "s", "u"))
    assert hub._quota["a"]["kind"] == "quota" and hub._quota["a"]["reset_at"]
    # A healthy second connection answers while the quota-hit one rests;
    # the other provider's success does not clear the first one's rest.
    hub._state["conns"].append(_conn("b", "groq"))
    assert asyncio.run(hub.run(None, "json", "s", "u")) == "ok"
    assert hub._quota["a"]["kind"] == "quota"


def test_exact_cache_serves_repeat_without_provider(monkeypatch):
    hub._state["conns"] = [_conn("a")]
    calls = []

    async def fake_call(conn, model, *a, **k):
        calls.append(1)
        return "একই উত্তর"

    monkeypatch.setattr(hub, "_call", fake_call)
    assert asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?")) == "একই উত্তর"
    assert asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?")) == "একই উত্তর"
    assert len(calls) == 1  # second identical question never called the provider


def test_all_ai_down_raises_hub_error(monkeypatch):
    hub._state["conns"] = [_conn("a")]

    async def fake_call(conn, model, *a, **k):
        raise _err(503, "down")

    monkeypatch.setattr(hub, "_call", fake_call)
    with pytest.raises(hub.HubError):
        asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?"))


# ── degradation ladder end-to-end: AI down → brain reply + honest note ───────

@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


@pytest.mark.asyncio
async def test_all_ai_down_brain_answers_with_honest_note(Session, monkeypatch):
    Sess, _ = Session
    cfg = copy.deepcopy(wc.DEFAULT_CONFIG)
    cfg.update(mode="shadow", enabled=True, ai={"enabled": True, "voice": False, "family_ai": False})
    cfg["delay"] = {"min": 0, "max": 0}

    async def fake_cfg(db, force=False, scope=None):
        return cfg

    async def fake_presence(db, c):
        return c

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.presence, "apply", fake_presence)
    async with Sess() as s:
        c = WaContact(phone="8801711000020", channel="whatsapp", name="রহিম", category="business",
                      priority=5, mode="inherit", state="assistant", is_vip=False, is_family=False,
                      is_blocked=False, unread=0, profile={})
        s.add(c)
        await s.flush()
        m = WaMessage(contact_id=c.id, direction="in", kind="text", body="আপনার দোকান কখন খোলে?",
                      status="received", created_at=datetime.now(timezone.utc))
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        outs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out"))).scalars().all()
        assert len(outs) == 1
        assert outs[0].status == "draft"
        assert "AI এখন ব্যস্ত — ব্রেইন নিজে উত্তর দিচ্ছে" in (outs[0].meta or {}).get("note", "")


def test_quota_profiles_cover_new_free_providers():
    for prov in ("zai", "siliconflow", "opencode", "llm7", "ovh"):
        prof = hub.QUOTA_PROFILES[prov]
        assert prof["window"] in ("daily", "monthly", "minute", "credit") and prof["bn"] and prof["reset"]
    now = datetime(2026, 12, 8, 10, 30, tzinfo=timezone.utc)
    assert hub.quota_reset_at("zai", now) == datetime(2026, 12, 9, 0, 0, tzinfo=timezone.utc)
    assert hub.quota_reset_at("llm7", now) == now + timedelta(seconds=60)
    assert hub.quota_reset_at("ovh", now) == now + timedelta(seconds=60)
    assert hub.quota_reset_at("siliconflow", now) is None  # credit: no auto reset
    assert hub.quota_reset_at("opencode", now) is None


def test_run_429_retry_after_is_persisted_reset_aware(monkeypatch):
    import time as _t

    hub._state["conns"] = [_conn("a", "gemini")]
    req = httpx.Request("POST", "https://x")
    err = httpx.HTTPStatusError("e", request=req, response=httpx.Response(
        429, request=req, text='{"error": {"message": "quota exceeded"}}',
        headers={"Retry-After": "7200"}))

    async def fake_call(conn, model, *a, **k):
        raise err

    monkeypatch.setattr(hub, "_call", fake_call)
    with pytest.raises(hub.HubError):
        asyncio.run(hub.run(None, "json", "s", "u"))
    q = hub._quota["a"]
    assert q["kind"] == "quota" and q["reset_at"]
    assert 7100 < hub.next_retry_at("a") - _t.time() <= 7200  # provider's wait, not midnight, not 15 min
    assert "120 মিনিট" in hub._state["conns"][0]["note"]
