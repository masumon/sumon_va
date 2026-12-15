"""Restoration phase 2 (2026-12-15): one brain for WhatsApp Business and the app.

F-03 every owner change reaches both scopes · task 10 differences listed and aligned on request ·
F-11 one meaning for every stop/resume button · task 12 WhatsApp Business contacts' facts are learned too.
"""
from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import f0
from app.assistant import wa_config as wcfg
from app.assistant.channels import telegram
from app.assistant import brain_orchestrator as orch
from app.models.models import ActivityLog, Setting


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog):
            await conn.run_sync(model.__table__.create)
    wcfg.invalidate()
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    wcfg.invalidate()
    await engine.dispose()


async def both(db):
    return await wcfg.load_config(db, force=True, scope="web"), await wcfg.load_config(db, force=True, scope="app")


@pytest.mark.asyncio
async def test_save_all_writes_both_scopes(db):
    await wcfg.save_config_all(db, {"assistant_name": "রাহি", "owner_whatsapp": "8801711000000"})
    web, app = await both(db)
    assert web["assistant_name"] == app["assistant_name"] == "রাহি"
    assert web["owner_whatsapp"] == app["owner_whatsapp"]


@pytest.mark.asyncio
async def test_f0_role_switch_reaches_whatsapp_business(db):
    from datetime import datetime, timezone

    await wcfg.load_config(db, force=True, scope="app")  # app row exists (copy of web)
    res = await f0._overview_intents(db, "switch_role", {"msg": "urgent_only", "name": ""}, datetime.now(timezone.utc))
    assert res["intent"] == "switch_role" and "চালু" in res["answer"]
    web, app = await both(db)
    assert "urgent_only" in web.get("active_roles", []) and web.get("active_roles") == app.get("active_roles")


@pytest.mark.asyncio
async def test_differences_are_listed_and_aligned_only_on_request(db):
    await wcfg.save_config(db, {"assistant_name": "ওয়েব-নাম"}, scope="web")
    await wcfg.save_config(db, {"assistant_name": "অ্যাপ-নাম"}, scope="app")
    diff = await wcfg.scope_differences(db)
    assert any(d["key"] == "assistant_name" for d in diff)
    web, _ = await both(db)
    assert web["assistant_name"] == "ওয়েব-নাম"  # listing never changes anything
    assert await wcfg.align_scopes(db, ["assistant_name"], "app") == ["assistant_name"]
    web, app = await both(db)
    assert web["assistant_name"] == app["assistant_name"] == "অ্যাপ-নাম"
    assert not any(d["key"] == "assistant_name" for d in await wcfg.scope_differences(db))


@pytest.mark.asyncio
async def test_every_stop_and_resume_button_means_the_same(db):
    await orch.set_emergency_stop(db, True)
    for cfg in await both(db):
        assert wcfg.automation_state(cfg) == "stopped"
    reply, _ = await telegram._owner_command(db, "/resume")
    for cfg in await both(db):
        assert wcfg.automation_state(cfg) == "running"  # "/resume" really resumes (the stop is lifted)
    reply, _ = await telegram._owner_command(db, "/stop")
    for cfg in await both(db):
        assert wcfg.automation_state(cfg) == "drafts"
    await orch.set_emergency_stop(db, True)
    await telegram._owner_command(db, "/stop")
    for cfg in await both(db):
        assert wcfg.automation_state(cfg) == "stopped"  # "drafts only" never re-enables a fully stopped assistant
    await orch.set_emergency_stop(db, False)
    for cfg in await both(db):
        assert wcfg.automation_state(cfg) == "drafts"  # releasing the stop resumes safely


@pytest.mark.asyncio
async def test_f0_shows_and_aligns_the_two_settings(db):
    await wcfg.save_config(db, {"assistant_name": "ওয়েব"}, scope="web")
    await wcfg.save_config(db, {"assistant_name": "অ্যাপ"}, scope="app")
    shown = await f0.run(db, "সেটিংস অমিল দেখাও")
    assert shown["intent"] == "scope_diff" and any(i["title"] == "সহকারীর নাম" for i in shown["items"])
    done = await f0.run(db, "সেটিংস এক করো")
    assert done["intent"] == "scope_align"
    web, app = await both(db)
    assert web["assistant_name"] == app["assistant_name"] == "অ্যাপ"
