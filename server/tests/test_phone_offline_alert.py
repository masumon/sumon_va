"""Phase 10 regression tests: phone offline >3 days alerts the owner, while
Cloud-API WhatsApp replies still work inside the 24h window."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import wa_send
from app.assistant.channels import dispatch as dispatch_mod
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


async def _device(db: AsyncSession, *, days_ago: float | None) -> InboxDevice:
    last = datetime.now(timezone.utc) - timedelta(days=days_ago) if days_ago is not None else None
    dev = InboxDevice(name="Vivo", token_hash="a" * 64, last_seen_at=last)
    db.add(dev)
    await db.commit()
    return dev


@pytest.mark.asyncio
async def test_phone_offline_over_3_days_alerts_owner_once_per_day():
    db = await _make_db()
    await _device(db, days_ago=4)
    res = await dispatch_mod.check_phone_offline_alert(db, {})
    assert res["alerted"] is True
    assert res["offline_days"] == 4
    rows = (await db.execute(select(Notification).where(Notification.type == "phone_offline"))).scalars().all()
    assert len(rows) == 1
    assert "ইন্টারনেট ছাড়া" in rows[0].title
    # second call the same day: no duplicate alert
    res2 = await dispatch_mod.check_phone_offline_alert(db, {})
    assert res2["alerted"] is False
    assert res2["reason"] == "already_alerted_today"
    assert len((await db.execute(select(Notification).where(Notification.type == "phone_offline"))).scalars().all()) == 1
    await db.close()


@pytest.mark.asyncio
async def test_phone_recent_or_missing_is_no_alert():
    db = await _make_db()
    await _device(db, days_ago=0.1)
    assert (await dispatch_mod.check_phone_offline_alert(db, {}))["alerted"] is False
    await db.close()
    db2 = await _make_db()
    assert (await dispatch_mod.check_phone_offline_alert(db2, {}))["alerted"] is False
    assert (await dispatch_mod.check_phone_offline_alert(db2, {}))["reason"] == "no_device"
    await db2.close()


@pytest.mark.asyncio
async def test_queue_for_device_refuses_offline_phone():
    db = await _make_db()
    await _device(db, days_ago=4)
    with pytest.raises(wa_send.SendError):
        await dispatch_mod.queue_for_device(db, kind="sms", target="+8801700000001", body="test")
    await db.close()


class _FakeResp:
    status_code = 200

    def json(self):
        return {"messages": [{"id": "wamid.out1"}]}


class _FakeClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url, **kwargs):
        assert '"template"' not in str(kwargs.get("json") or ""), "no template payload may ever be sent"
        assert (kwargs.get("json") or {}).get("type") == "text"
        return _FakeResp()


@pytest.mark.asyncio
async def test_cloud_api_reply_still_works_while_phone_is_off(monkeypatch):
    db = await _make_db()
    await _device(db, days_ago=4)  # phone offline: SMS queue refuses, but Cloud API does not need the phone
    monkeypatch.setattr(httpx, "AsyncClient", _FakeClient)
    msg_id = await wa_send.send_text({"token": "tok", "phone_number_id": "123"}, "+8801700000001", "আসসালামু আলাইকুম")
    assert msg_id == "wamid.out1"
    await db.close()


def test_fetch_media_docstring_matches_18mb_cap():
    assert "18 MB" in (wa_send.fetch_media.__doc__ or "")
    assert wa_send.MAX_MEDIA == 18 * 1024 * 1024
