"""Phase 7 (proactive silence log) + Phase 10b (FCM sender) regression tests."""
from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import wa_brain as brain
from app.assistant import wa_flow as flow
from app.assistant.channels import alerts as alerts_mod
from app.core.database import Base
from app.models.models import Notification, Setting  # noqa: F401
from app.models.wa import InboxDevice, WaContact, WaMessage  # noqa: F401

_ACTIVE_TABLES = [Setting.__table__, Notification.__table__, InboxDevice.__table__,
                  WaContact.__table__, WaMessage.__table__]


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_ACTIVE_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


@pytest.mark.asyncio
async def test_record_silence_is_metadata_only_row():
    db = await _make_db()
    await alerts_mod.record_silence(db, reason="platform_policy", who="করিম",
                                    contact_id="cid-1", channel="whatsapp")
    rows = (await db.execute(select(Notification).where(Notification.type == "proactive_silence"))).scalars().all()
    assert len(rows) == 1
    assert rows[0].meta["reason"] == "platform_policy"
    assert rows[0].meta["who"] == "করিম"
    assert rows[0].meta["cid"] == "cid-1"
    assert "গোপন" not in (rows[0].body or "")  # no message text, only the reason label
    await db.close()


@pytest.mark.asyncio
async def test_push_owner_silence_is_logged_when_platform_alerts_off():
    db = await _make_db()
    c = WaContact(phone="+8801700000001", name="করিম", channel="whatsapp", is_family=False)
    db.add(c)
    await db.commit()
    cfg = {"platforms": {"whatsapp": {"alerts": "off"}}, "limits": {}}
    sent = await alerts_mod.push_owner(db, cfg, c, brain.Decision(priority=3, summary="x"))
    assert sent is False
    rows = (await db.execute(select(Notification).where(Notification.type == "proactive_silence"))).scalars().all()
    assert len(rows) == 1
    assert rows[0].meta["reason"] == "platform_policy"
    await db.close()


@pytest.mark.asyncio
async def test_muted_risk_line_is_digest_only_and_weekly():
    db = await _make_db()
    first = await alerts_mod.muted_chat_risk_line(db)
    assert first is not None and "মিউট" in first
    assert await alerts_mod.muted_chat_risk_line(db) is None  # not again within 7 days
    await db.close()


@pytest.mark.asyncio
async def test_fcm_off_by_default_and_degrades_gracefully(monkeypatch):
    db = await _make_db()
    assert await alerts_mod.fcm_enabled(db) is False
    assert (await alerts_mod.send_fcm_wake(db, title="t", body="b"))["reason"] == "fcm_off"
    # switched on but no Firebase credentials configured → graceful, no send
    await flow._set_val(db, alerts_mod.FCM_SETTING_KEY, "1")
    await db.commit()
    assert await alerts_mod.fcm_enabled(db) is True
    monkeypatch.delenv("FCM_PROJECT_ID", raising=False)
    monkeypatch.delenv("FCM_SERVICE_ACCOUNT_JSON", raising=False)
    assert (await alerts_mod.send_fcm_wake(db, title="t", body="b"))["reason"] == "fcm_not_configured"
    # credentials named but no paired device carries an FCM token → graceful, no send
    monkeypatch.setenv("FCM_PROJECT_ID", "demo-project")
    monkeypatch.setenv("FCM_SERVICE_ACCOUNT_JSON", "/nonexistent/sa.json")
    assert (await alerts_mod.send_fcm_wake(db, title="t", body="b"))["reason"] == "fcm_no_device_token"
    await db.close()


def test_notification_policy_keeps_5_per_day_budget():
    assert alerts_mod.NOTIFICATION_POLICY["urgent_per_day"] == 5
    assert alerts_mod.NOTIFICATION_POLICY["default"] == "silence"
    assert alerts_mod.NOTIFICATION_POLICY["digest"] == "batch"
