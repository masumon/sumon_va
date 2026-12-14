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
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage  # noqa: F401

_ACTIVE_TABLES = [Setting.__table__, Notification.__table__, InboxDevice.__table__,
                  WaContact.__table__, WaMessage.__table__, InboxCommand.__table__]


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


@pytest.mark.asyncio
async def test_fcm_send_path_reaches_http_when_fully_configured(monkeypatch):
    """Regression: asyncio was never imported, so a fully-configured sender
    died as fcm_auth_failed (NameError) before any HTTP call."""
    import httpx
    from google.oauth2 import service_account

    db = await _make_db()
    db.add(InboxDevice(name="phone", token_hash="x" * 64, meta={"fcm_token": "tok-1"}))
    await flow._set_val(db, alerts_mod.FCM_SETTING_KEY, "1")
    await db.commit()
    monkeypatch.setenv("FCM_PROJECT_ID", "demo-project")
    monkeypatch.setenv("FCM_SERVICE_ACCOUNT_JSON", "/fake/sa.json")

    class _Creds:
        token = ""

        def refresh(self, _request):
            self.token = "access-1"

    monkeypatch.setattr(service_account.Credentials, "from_service_account_file",
                        staticmethod(lambda *a, **k: _Creds()))
    seen = {}

    class _Resp:
        status_code = 200
        text = "{}"

        def json(self):
            return {"name": "projects/demo/messages/1"}

    class _Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json=None, headers=None):
            seen["url"], seen["json"], seen["headers"] = url, json, headers
            return _Resp()

    monkeypatch.setattr(httpx, "AsyncClient", _Client)
    out = await alerts_mod.send_fcm_wake(db, title="t", body="b", data={"priority": "1"})
    assert out == {"ok": True, "message_id": "projects/demo/messages/1"}
    assert seen["json"]["message"]["token"] == "tok-1"
    assert seen["json"]["message"]["android"]["priority"] == "high"
    assert seen["headers"]["Authorization"] == "Bearer access-1"
    status = await alerts_mod.fcm_status(db)
    assert status["enabled"] and status["configured"] and status["has_device_token"]
    assert status["ready_to_send"] is True
    await db.close()


@pytest.mark.asyncio
async def test_fcm_status_names_missing_pieces(monkeypatch):
    db = await _make_db()
    monkeypatch.delenv("FCM_PROJECT_ID", raising=False)
    monkeypatch.delenv("FCM_SERVICE_ACCOUNT_JSON", raising=False)
    status = await alerts_mod.fcm_status(db)
    assert status["enabled"] is False and status["configured"] is False
    assert status["has_device_token"] is False and status["ready_to_send"] is False
    await db.close()


@pytest.mark.asyncio
async def test_push_owner_p4_p5_are_digest_only_not_phone_alerts(monkeypatch):
    monkeypatch.setattr(alerts_mod.telegram, "configured", lambda: False)
    db = await _make_db()
    c = WaContact(phone="+8801700000002", name="করিম", channel="whatsapp", is_family=False)
    db.add(c)
    await db.commit()
    cfg = {"limits": {"quiet_urgent_only": False}}
    for p in (4, 5):
        assert await alerts_mod.push_owner(db, cfg, c, brain.Decision(priority=p, summary="x")) is False
    cmds = (await db.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().all()
    assert cmds == []  # no phone alert for P4/P5
    held = await alerts_mod.held_alerts(db)
    assert [h["p"] for h in held] == [4, 5]  # held for the digest, not dropped
    counts = await alerts_mod.alarm_counts(db, cfg)
    assert counts["sent_today"] == 0 and counts["held_for_digest"] == 2  # cap not spent
    await db.close()


@pytest.mark.asyncio
async def test_push_owner_family_p5_still_alerts_and_override_reenables_p4(monkeypatch):
    monkeypatch.setattr(alerts_mod.telegram, "configured", lambda: False)
    from app.assistant.master_plan import prayer as _prayer

    monkeypatch.setattr(_prayer, "current_period", lambda now=None, *a, **k: {"in_prayer": None})  # not time-of-day dependent
    db = await _make_db()
    fam = WaContact(phone="+8801700000003", name="আম্মা", channel="sms", is_family=True)
    other = WaContact(phone="+8801700000004", name="রহিম", channel="sms", is_family=False)
    db.add_all([fam, other])
    await db.commit()
    cfg = {"limits": {"quiet_urgent_only": False, "urgent_per_day": 50}}
    assert await alerts_mod.push_owner(db, cfg, fam, brain.Decision(priority=5, summary="x")) is True
    override = {**cfg, "master_plan": {"alarm": {"4": {"break_dnd": True}}}}
    assert await alerts_mod.push_owner(db, override, other, brain.Decision(priority=4, summary="x")) is True
    cmds = (await db.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().all()
    assert len(cmds) == 2
    await db.close()
