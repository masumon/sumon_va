"""Route-level WhatsApp webhook tests: poison-item isolation, monotonic
delivery statuses + pricing meta, record-only unsupported/system handling,
BSUID interim identity, account_update identifier validation, and owner-echo
cancellation of queued assistant replies."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.v1.routes import coex as coex_routes
from app.core.database import Base
from app.models.models import AdminUser, Notification, Setting  # noqa: F401
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage  # noqa: F401

_TABLES = [AdminUser.__table__, Setting.__table__, Notification.__table__,
           WaContact.__table__, WaMessage.__table__, InboxDevice.__table__, InboxCommand.__table__]
CREDS = {"app_secret": "test-app-secret", "phone_number_id": "pid-1", "waba_id": "waba-1",
         "token": "test-token"}
PHONE = "8801700000001"
BSUID = "1234567890abcdef1234567890abcdef-extra-long-id"  # >20 chars: must never truncate


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


class _FakeRequest:
    def __init__(self, raw: bytes):
        sig = hmac.new(CREDS["app_secret"].encode(), raw, hashlib.sha256).hexdigest()
        self.headers = {"content-length": str(len(raw)), "x-hub-signature-256": f"sha256={sig}"}
        self._raw = raw

    async def body(self) -> bytes:
        return self._raw


async def _post(db: AsyncSession, monkeypatch, payload) -> BackgroundTasks:
    async def _secrets(_db):
        return dict(CREDS)

    async def _config(_db):
        return {"hold_hours": 12}

    async def _process(_mid):  # sentinel: queued automation is inspected, never run
        return None

    monkeypatch.setattr(coex_routes.wcfg, "get_secrets", _secrets)
    monkeypatch.setattr(coex_routes.wcfg, "load_config", _config)
    monkeypatch.setattr(coex_routes.flow, "process_inbound", _process)
    monkeypatch.setattr(coex_routes.wake, "notify", lambda: None)
    raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    background = BackgroundTasks()
    result = await coex_routes.receive_meta_webhook(_FakeRequest(raw), background, db)
    assert result == {"ok": True}
    return background


def _payload(changes, entry_id="waba-1"):
    return {"object": "whatsapp_business_account",
            "entry": [{"id": entry_id, "changes": changes}]}


def _messages_change(messages=None, statuses=None, contacts=None):
    value = {"messaging_product": "whatsapp",
             "metadata": {"phone_number_id": "pid-1", "display_phone_number": "8801700000009"}}
    if messages is not None:
        value["messages"] = messages
    if statuses is not None:
        value["statuses"] = statuses
    if contacts is not None:
        value["contacts"] = contacts
    return {"field": "messages", "value": value}


def _text_msg(wid, body="আসসালামু আলাইকুম", ts=None, **extra):
    return {"id": wid, "from": PHONE, "timestamp": str(ts or int(time.time())),
            "type": "text", "text": {"body": body}, **extra}


def _process_task_ids(background: BackgroundTasks):
    return [t.args[0] for t in background.tasks if t.func.__name__ == "_process"]


async def _rows(db: AsyncSession):
    return (await db.execute(select(WaMessage).order_by(WaMessage.wa_id))).scalars().all()


@pytest.mark.asyncio
async def test_poison_items_do_not_lose_valid_siblings(monkeypatch):
    db = await _make_db()
    now = int(time.time())
    payload = {"entry": [
        "junk-entry",
        {"id": "waba-1", "changes": [
            "junk-change",
            {"field": "messages", "value": "junk-value"},
            _messages_change(messages=[
                None,
                "junk-message",
                {"id": {"nested": 1}, "from": PHONE, "type": "text", "text": {"body": "x"}},
                {"id": "wamid.no-from", "from": {"x": 1}, "type": "text", "text": {"body": "x"}},
                # Wrong nested shapes + absurd timestamp: stored empty, still handled.
                {"id": "wamid.bad-shape", "from": PHONE, "timestamp": "not-a-time",
                 "type": "text", "text": "junk"},
                _text_msg("wamid.good", ts=now),
                _text_msg("wamid.good", ts=now),  # duplicate delivery
            ], statuses=[
                "junk-status",
                {"id": {"x": 1}, "status": "read"},
                {"id": "wamid.good", "status": {"x": 1}, "errors": "junk"},
            ], contacts="junk-contacts"),
            {"field": "smb_message_echoes", "value": {
                "metadata": {"phone_number_id": "pid-1"},
                "message_echoes": [None, {"id": "wamid.echo-poison", "to": {"x": 1}, "type": "text"}]}},
        ]},
        {"id": "waba-1", "changes": "junk-changes"},
    ]}
    background = await _post(db, monkeypatch, payload)
    rows = await _rows(db)
    assert [r.wa_id for r in rows] == ["wamid.bad-shape", "wamid.good"]
    bad = next(r for r in rows if r.wa_id == "wamid.bad-shape")
    assert bad.body == "" and bad.meta["timestamp_invalid"] is True
    assert len(_process_task_ids(background)) == 2  # each valid message queued exactly once
    await db.close()


@pytest.mark.asyncio
async def test_future_timestamp_clamped_not_poisoning_window(monkeypatch):
    db = await _make_db()
    future = int(time.time()) + 7200
    background = await _post(db, monkeypatch, _payload([
        _messages_change(messages=[_text_msg("wamid.future", ts=future)])]))
    row = (await _rows(db))[0]
    created = row.created_at if row.created_at.tzinfo else row.created_at.replace(tzinfo=timezone.utc)
    assert created <= datetime.now(timezone.utc) + timedelta(seconds=30)
    assert len(_process_task_ids(background)) == 1
    await db.close()


@pytest.mark.asyncio
async def test_statuses_monotonic_with_pricing_meta(monkeypatch):
    db = await _make_db()
    contact = WaContact(phone=PHONE, name="করিম")
    db.add(contact)
    await db.flush()
    out1 = WaMessage(contact_id=contact.id, direction="out", wa_id="wamid.out1", kind="text",
                     body="উত্তর", status="sent", delivery="sent", meta={})
    out2 = WaMessage(contact_id=contact.id, direction="out", wa_id="wamid.out2", kind="text",
                     body="উত্তর ২", status="sent", delivery="sent", meta={})
    db.add_all([out1, out2])
    await db.commit()
    now = int(time.time())
    await _post(db, monkeypatch, _payload([_messages_change(statuses=[
        {"id": "wamid.out1", "status": "read", "timestamp": str(now),
         "recipient_user_id": BSUID,
         "pricing": {"billable": True, "pricing_model": "PMP", "category": "utility"},
         "conversation": {"id": "conv-1", "origin": {"type": "user_initiated"},
                          "expiration_timestamp": str(now + 86400)}},
        # Regressions: none of these may move delivery backwards.
        {"id": "wamid.out1", "status": "delivered", "timestamp": str(now + 10),
         "pricing": {"category": "marketing"}},
        {"id": "wamid.out1", "status": "failed", "timestamp": str(now + 20),
         "errors": [{"code": 131047, "title": "late failure"}]},
        {"id": "wamid.out1", "status": "bogus", "pricing": {"category": "hack"}},
        # Failure first, then a success supersedes it.
        {"id": "wamid.out2", "status": "failed", "timestamp": str(now),
         "errors": [{"code": 131026, "title": "undeliverable"}]},
        {"id": "wamid.out2", "status": "delivered", "timestamp": str(now + 5),
         "pricing": {"billable": False, "pricing_model": "CBP", "category": "service"}},
    ])]))
    await db.refresh(out1)
    await db.refresh(out2)
    assert out1.delivery == "read" and out1.status == "sent" and not out1.error
    assert out1.meta["pricing"] == {"billable": True, "pricing_model": "PMP", "category": "marketing"}
    assert out1.meta["conversation"]["id"] == "conv-1"
    assert out1.meta["conversation"]["origin_type"] == "user_initiated"
    assert out1.meta["recipient_bsuid"] == BSUID
    assert out1.meta["delivery_status_at"] == datetime.fromtimestamp(now, tz=timezone.utc).isoformat(timespec="seconds")
    assert out2.delivery == "delivered" and out2.status == "sent" and out2.error is None
    assert "delivery_errors" not in out2.meta
    assert out2.meta["pricing"]["category"] == "service"
    await db.close()


@pytest.mark.asyncio
async def test_unsupported_and_system_record_only_dedup_no_automation(monkeypatch):
    db = await _make_db()
    now = str(int(time.time()))
    messages = [
        {"id": "wamid.unsup", "from": PHONE, "timestamp": now, "type": "unsupported",
         "unsupported": {"type": "poll_creation", "details": "not supported"}},
        {"id": "wamid.sys", "from": PHONE, "timestamp": now, "type": "system",
         "system": {"type": "user_changed_number", "body": "নম্বর বদলেছে"}},
        {"id": "wamid.err", "from": PHONE, "timestamp": now, "type": "errors",
         "errors": [{"code": 123, "title": "x"}]},
    ]
    payload = _payload([_messages_change(messages=messages + messages)])  # duplicates inline
    background = await _post(db, monkeypatch, payload)
    background2 = await _post(db, monkeypatch, payload)  # redelivery
    rows = await _rows(db)
    assert [r.wa_id for r in rows] == ["wamid.err", "wamid.sys", "wamid.unsup"]
    assert all(r.status == "skipped" and r.meta["record_only"] is True for r in rows)
    assert next(r for r in rows if r.wa_id == "wamid.sys").body == "নম্বর বদলেছে"
    assert _process_task_ids(background) == [] and _process_task_ids(background2) == []
    contact = (await db.execute(select(WaContact))).scalar_one()
    assert contact.unread == 0
    notes = (await db.execute(select(Notification))).scalars().all()
    assert len(notes) == 1  # unsupported alerted once despite 4 deliveries
    await db.close()


@pytest.mark.asyncio
async def test_bsuid_inbound_echo_name_lookup_and_queued_cancel(monkeypatch):
    db = await _make_db()
    now = str(int(time.time()))
    contacts = [{"user_id": BSUID, "profile": {"name": "বন্ধু", "username": "friend.username"}}]
    background = await _post(db, monkeypatch, _payload([_messages_change(
        contacts=contacts,
        messages=[{"id": "wamid.bsuid-in", "from_user_id": BSUID, "timestamp": now,
                   "type": "text", "text": {"body": "হ্যালো"}}])]))
    contact = (await db.execute(select(WaContact))).scalar_one()
    assert contact.phone == f"bsuid:{BSUID}"  # full id, never truncated to 20 chars
    assert contact.name == "বন্ধু"
    assert contact.profile["bsuid"] == BSUID
    assert contact.profile["username"] == "friend.username"
    assert contact.profile["identity_type"] == "bsuid"
    inbound = (await _rows(db))[0]
    assert inbound.meta["bsuid"] == BSUID and inbound.meta["username"] == "friend.username"
    assert len(_process_task_ids(background)) == 1

    queued = WaMessage(contact_id=contact.id, direction="out", kind="text", body="সহকারীর উত্তর",
                       status="queued", reason="answer", meta={})
    owner_queued = WaMessage(contact_id=contact.id, direction="out", kind="text", body="মালিকের লেখা",
                             status="queued", reason="owner", meta={})
    scheduled = WaMessage(contact_id=contact.id, direction="out", kind="text", body="নির্ধারিত",
                          status="queued", reason="scheduled_job", meta={})
    db.add_all([queued, owner_queued, scheduled])
    await db.commit()

    echo_payload = _payload([{"field": "smb_message_echoes", "value": {
        "metadata": {"phone_number_id": "pid-1"},
        "contacts": contacts,
        "message_echoes": [{"id": "wamid.bsuid-echo", "to_user_id": BSUID, "timestamp": now,
                            "type": "text", "text": {"body": "আমি নিজে উত্তর দিলাম"}}]}}])
    await _post(db, monkeypatch, echo_payload)
    for row in (queued, owner_queued, scheduled):
        await db.refresh(row)
    assert queued.status == "discarded" and queued.meta["cancelled_by_owner_echo"] is True
    assert owner_queued.status == "queued" and scheduled.status == "queued"
    echo = next(r for r in await _rows(db) if r.wa_id == "wamid.bsuid-echo")
    assert echo.contact_id == contact.id and echo.meta["bsuid"] == BSUID
    await db.refresh(contact)
    assert contact.state == "owner" and contact.hold_until is not None

    # A duplicate echo must not cancel a reply queued after it.
    newer = WaMessage(contact_id=contact.id, direction="out", kind="text", body="নতুন উত্তর",
                      status="queued", reason="answer", meta={})
    db.add(newer)
    await db.commit()
    await _post(db, monkeypatch, echo_payload)
    await db.refresh(newer)
    assert newer.status == "queued"
    assert len([r for r in await _rows(db) if r.wa_id == "wamid.bsuid-echo"]) == 1
    await db.close()


@pytest.mark.asyncio
async def test_phone_plus_bsuid_keeps_phone_key_and_profile_meta(monkeypatch):
    db = await _make_db()
    contacts = [{"user_id": BSUID, "profile": {"name": "করিম", "username": "karim"}}]
    msg = _text_msg("wamid.both")
    msg["from_user_id"] = BSUID
    await _post(db, monkeypatch, _payload([_messages_change(messages=[msg], contacts=contacts)]))
    contact = (await db.execute(select(WaContact))).scalar_one()
    assert contact.phone == PHONE and contact.name == "করিম"  # name found via user_id
    assert contact.profile["bsuid"] == BSUID
    assert contact.profile["identity_type"] == "phone+bsuid"
    await db.close()


@pytest.mark.asyncio
async def test_account_update_identifier_validation(monkeypatch):
    db = await _make_db()

    def _account(event, entry_id="waba-1", **value):
        return _payload([{"field": "account_update", "value": {"event": event, **value}}],
                        entry_id=entry_id)

    async def _lost():
        row = (await db.execute(select(Setting).where(Setting.key == "wa_connection_lost"))).scalar_one_or_none()
        return row.value if row else None

    # Mismatched WABA (entry id + value): another account's event, ignored.
    await _post(db, monkeypatch, _account("PARTNER_REMOVED", entry_id="waba-other",
                                          waba_id="waba-other", phone_number_id="pid-1",
                                          disconnection_info={"reason": "ACCOUNT_DISCONNECTED"}))
    assert not await _lost()
    # Mismatched phone_number_id: ignored too.
    await _post(db, monkeypatch, _account("PARTNER_REMOVED", phone_number_id="pid-other"))
    assert not await _lost()
    # Matching identifiers: applied.
    await _post(db, monkeypatch, _account("PARTNER_REMOVED", waba_id="waba-1",
                                          phone_number_id="pid-1",
                                          disconnection_info={"reason": "ACCOUNT_DISCONNECTED"}))
    assert await _lost()
    # A reconnect for another account must not clear it; one without identifiers
    # (old payload shape) still applies.
    await _post(db, monkeypatch, _account("ACCOUNT_RECONNECTED", entry_id="waba-other"))
    assert await _lost()
    await _post(db, monkeypatch, _account("ACCOUNT_RECONNECTED"))
    assert not await _lost()
    await db.close()
