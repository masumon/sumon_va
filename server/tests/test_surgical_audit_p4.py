"""Surgical audit part 4/5: backend/brain/rules/AI/master switch.

Covers: honest AI "connected"/health counts (limit != working, disabled !=
down), the shop-facts firewall agreeing with shop_context, the master switch
+ emergency stop as ONE gate (process/group/sweep/mode/toggle/status), and
raw-error + held-count honesty in the overview/coex routes.
"""
from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import coex as coex_routes
from app.api.v1.routes import wa_assistant
from app.assistant import abo_store_sync as sync_mod
from app.assistant import ai_hub as hub
from app.assistant import brain_orchestrator as bo
from app.assistant import f0
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_context
from app.assistant import wa_payments
from app.models.models import ActivityLog, AdminUser, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaTask


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, AdminUser, Notification, WaContact, WaMessage, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture
def hub_state(monkeypatch):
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
    return hub._state


def _conn(cid, status="ok", enabled=True, models=("m1",)):
    return {"id": cid, "provider": "groq", "label": cid, "key": "k" * 20, "base_url": "", "auth": "header",
            "enabled": enabled, "tier": "free", "status": status, "note": "",
            "models": [{"id": m, "vision": False, "score": 2, "ms": 500} for m in models]}


# ── AI "connected" honesty ───────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_has_connections_ignores_limit_bad_and_disabled(hub_state):
    hub_state["conns"] = [_conn("ok1"), _conn("lim", status="limit"), _conn("bad", status="bad"),
                          _conn("off", enabled=False)]
    hub._quota["lim"] = {"rest_until": time.time() + 3600, "kind": "quota", "provider": "groq"}
    assert await hub.has_connections(None) is True  # the ok one counts

    hub_state["conns"] = [_conn("lim", status="limit")]
    assert await hub.has_connections(None) is False  # resting on a limit is NOT connected

    hub_state["conns"] = [_conn("bad", status="bad")]
    assert await hub.has_connections(None) is False

    hub_state["conns"] = [_conn("off", enabled=False)]
    assert await hub.has_connections(None) is False


@pytest.mark.asyncio
async def test_has_connections_counts_limit_once_its_rest_expires(hub_state):
    hub_state["conns"] = [_conn("lim", status="limit")]
    hub._quota["lim"] = {"rest_until": time.time() - 60, "kind": "quota", "provider": "groq"}
    assert await hub.has_connections(None) is True  # quota window over: it can answer again


@pytest.mark.asyncio
async def test_summary_health_skips_disabled_connections(hub_state, monkeypatch):
    hub_state["conns"] = [_conn("ok1"), _conn("off", enabled=False), _conn("bad", status="bad")]

    async def fake_cfg(db):
        return {"enabled": True}

    monkeypatch.setattr(hub.ag, "load_config", fake_cfg)
    out = await hub.summary(None)
    assert out["health"] == {"ok": 1, "backup": 0, "down": 1}  # disabled is neither working nor broken
    assert out["working"] == 1
    assert "1টি বন্ধ/খারাপ" in out["one_line"]


# ── shop-facts firewall agrees with shop_context ─────────────────────────────

def _contact(category, *, is_family=False, tags=None, channel="whatsapp"):
    return WaContact(phone="8801700000001", name="করিম", channel=channel,
                     category=category, is_family=is_family, tags=tags or [])


def test_context_firewall_business_contact_personal_message_gets_no_shop_facts():
    dec = wa_context.resolve_context(contact=_contact("business"), text="কেমন আছেন, ভালো আছেন তো?", category="business")
    assert dec.allow_business_facts is False


def test_context_firewall_personal_contact_price_question_gets_no_shop_facts():
    dec = wa_context.resolve_context(contact=_contact("personal"), text="ভাই অ্যাঙ্কার চার্জার দাম কত?", category="personal")
    assert dec.allow_business_facts is False
    assert brain.shop_context(_contact("personal"), "personal", "ভাই অ্যাঙ্কার চার্জার দাম কত?") is False


def test_context_firewall_business_contact_shop_question_still_gets_facts():
    dec = wa_context.resolve_context(contact=_contact("business"), text="ভাই অ্যাঙ্কার চার্জার দাম কত?", category="business")
    assert dec.allow_business_facts is True


def test_context_firewall_mixed_contact_no_signal_gets_no_shop_facts():
    mixed = _contact("personal", tags=[{"label": "ক্লায়েন্ট"}])
    dec = wa_context.resolve_context(contact=mixed, text="আসসালামু আলাইকুম", category="personal")
    assert dec.allow_business_facts is False


def test_context_firewall_mixed_contact_shop_question_gets_facts():
    mixed = _contact("personal", tags=[{"label": "ক্লায়েন্ট"}])
    dec = wa_context.resolve_context(contact=mixed, text="অর্ডারটা কবে পাবো?", category="personal")
    assert dec.allow_business_facts is True


# ── master switch + emergency stop are ONE gate ──────────────────────────────

def test_resolve_mode_engine_drafts_when_emergency_stop_on():
    cfg = {"enabled": True, "master_plan": {"emergency_stop": True}}
    mode, _engine, reason = brain.resolve_mode_engine(cfg, SimpleNamespace(mode=None), "auto", "rules")
    assert mode == "draft"
    assert "জরুরি বন্ধ" in reason


def test_resolve_mode_engine_auto_when_really_on():
    cfg = {"enabled": True, "master_plan": {"emergency_stop": False}}
    mode, _engine, reason = brain.resolve_mode_engine(cfg, SimpleNamespace(mode=None), "auto", "rules")
    assert (mode, reason) == ("auto", "")


def test_resolve_mode_engine_drafts_when_master_off():
    cfg = {"enabled": False, "master_plan": {}}
    mode, _engine, reason = brain.resolve_mode_engine(cfg, SimpleNamespace(mode=None), "auto", "rules")
    assert mode == "draft"
    assert "সব চালু/বন্ধ সুইচ" in reason


@pytest.mark.asyncio
async def test_brain_status_reports_real_emergency_stop_only(Session):
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": False}, scope="app")
        st = await bo.brain_status(s)
        assert st["enabled"] is False
        assert st["emergency_stop"] is False  # merely off is NOT an emergency stop
        assert st["active"] is False

        await bo.set_emergency_stop(s, True)
        st = await bo.brain_status(s)
        assert st["emergency_stop"] is True
        assert st["active"] is False


@pytest.mark.asyncio
async def test_toggle_auto_on_clears_emergency_stop(Session):
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": True, "mode": "shadow", "master_plan": {"emergency_stop": True}}, scope="app")
        await wcfg.save_config(s, {"enabled": True, "mode": "shadow", "master_plan": {"emergency_stop": True}}, scope="web")
        res = await f0._overview_intents(s, "toggle_auto", {"msg": "on"}, datetime.now(timezone.utc))
        assert "চালু করা হয়েছে" in res["answer"]
        cfg = await wcfg.load_config(s, scope="app")
        assert cfg["master_plan"]["emergency_stop"] is False
        assert cfg["mode"] == "auto"
        assert wcfg.is_active(cfg) is True


@pytest.mark.asyncio
async def test_rules_display_names_emergency_stop(Session):
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": True, "mode": "auto", "master_plan": {"emergency_stop": True}}, scope="app")
        res = await f0._overview_intents(s, "rules", {}, datetime.now(timezone.utc))
        assert "জরুরি বন্ধ" in res["items"][0]["subtitle"]


@pytest.mark.asyncio
async def test_coex_status_master_switch_honours_emergency_stop(Session, monkeypatch):
    async def no_hub(db):
        return False

    async def no_legacy_key(db):
        return {"enabled": False, "key": ""}

    monkeypatch.setattr(hub, "has_connections", no_hub)
    monkeypatch.setattr("app.assistant.ai_gemini.load_config", no_legacy_key)
    sync_mod.invalidate_memory_cache()
    wcfg.invalidate()
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": True, "mode": "auto", "master_plan": {"emergency_stop": True}})
        out = await coex_routes.coex_status(db=s, _a="owner")
        checks = {c["key"]: c for c in out.data["health"]["checks"]}
        assert checks["master_switch"]["ok"] is False
        assert "জরুরি বন্ধ" in checks["master_switch"]["detail"]
        # the switch alone must not claim AI is ready either: no usable connection
        assert checks["ai_ready"]["ok"] is False


@pytest.mark.asyncio
async def test_coex_status_master_switch_on_when_really_on(Session, monkeypatch):
    async def yes_hub(db):
        return True

    monkeypatch.setattr(hub, "has_connections", yes_hub)
    sync_mod.invalidate_memory_cache()
    wcfg.invalidate()
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": True, "mode": "auto", "master_plan": {"emergency_stop": False}})
        out = await coex_routes.coex_status(db=s, _a="owner")
        checks = {c["key"]: c for c in out.data["health"]["checks"]}
        assert checks["master_switch"]["ok"] is True
        assert checks["ai_ready"]["ok"] is True


# ── raw errors + held counts ─────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_approve_closed_payment_returns_bangla_not_raw_code(Session):
    async with Session() as s:
        c = WaContact(phone="8801700000009", name="করিম ট্রেডার্স", category="business")
        s.add(c)
        await s.commit()
        rec = await wa_payments.initiate_payment_check(s, target_query="করিম ট্রেডার্স", amount=2500, method="বিকাশ")
        await wa_payments.verify_or_cancel(s, rec["id"], action="cancel")
        with pytest.raises(HTTPException) as exc:
            await coex_routes.approve_payment_check(rec["id"], coex_routes.PaymentApproveIn(), db=s, _a="owner")
        assert exc.value.status_code == 400
        assert "payment_already_closed" not in str(exc.value.detail)
        assert "কাজ শেষ" in str(exc.value.detail)


@pytest.mark.asyncio
async def test_overview_held_reasons_add_up_to_draft_count(Session, monkeypatch):
    async def no_hub(db):
        return False

    monkeypatch.setattr(hub, "has_connections", no_hub)
    wcfg.invalidate()
    async with Session() as s:
        c = WaContact(phone="8801700000001", name="করিম", category="business")
        s.add(c)
        await s.commit()
        for meta in ({"held_reason": "নীরব সময়"}, {"held_reason": "নীরব সময়"}, {}, {"rule": "low_confidence"}):
            s.add(WaMessage(contact_id=c.id, direction="out", status="draft", body="খসড়া", meta=meta))
        await s.commit()
        out = await wa_assistant.overview(db=s, _a="owner")
        held = out.data["held"]
        assert held["count"] == 4
        assert sum(held["reasons"].values()) == 4  # reasons cover every draft, incl. reason-less ones
        assert held["reasons"]["নীরব সময়"] == 2
        assert held["reasons"]["low_confidence"] == 1
        assert held["reasons"]["কারণ লেখা নেই"] == 1


@pytest.mark.asyncio
async def test_overview_reports_effective_active_state(Session, monkeypatch):
    async def no_hub(db):
        return False

    monkeypatch.setattr(hub, "has_connections", no_hub)
    wcfg.invalidate()
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": True, "master_plan": {"emergency_stop": True}})
        out = await wa_assistant.overview(db=s, _a="owner")
        assert out.data["enabled"] is True  # the switch position itself is unchanged
        assert out.data["active"] is False
        assert out.data["emergency_stop"] is True
