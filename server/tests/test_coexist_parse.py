"""Phase 9 regression tests: contact cards, polls, reactions, status replies,
webhook group tagging, echo-hold alignment, and the history-import OTP gap."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.v1.routes import coex as coex_routes
from app.assistant import wa_coexist as coexist
from app.core.database import Base
from app.models.models import Setting  # noqa: F401
from app.models.wa import WaContact, WaMessage

_ACTIVE_TABLES = [Setting.__table__, WaContact.__table__, WaMessage.__table__]
NOW = datetime(2026, 12, 8, 10, 0, 0, tzinfo=timezone.utc)


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_ACTIVE_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


async def _contact_with_message(db: AsyncSession, wa_id: str = "wamid.1") -> WaMessage:
    c = WaContact(phone="+8801700000001", name="করিম")
    db.add(c)
    await db.flush()
    m = WaMessage(contact_id=c.id, direction="in", wa_id=wa_id, kind="text",
                  body="আসসালামু আলাইকুম", status="received", meta={}, created_at=NOW)
    db.add(m)
    await db.flush()
    return m


def test_contact_card_parsed_not_dropped():
    m = {"type": "contacts", "contacts": [
        {"name": {"formatted_name": "Rahim Uddin", "first_name": "Rahim"},
         "phones": [{"phone": "+8801711111111", "type": "CELL", "wa_id": "8801711111111"}],
         "org": {"company": "ABO Enterprise"}}]}
    body, meta = coexist.parse_contact_card(m)
    assert "Rahim Uddin" in body and "+8801711111111" in body
    assert "[contacts]" not in body
    assert meta["contact_card"]["name"] == "Rahim Uddin"
    assert meta["contact_card"]["phones"] == ["+8801711111111"]
    assert meta["contact_card"]["company"] == "ABO Enterprise"
    kind, text, _ = coex_routes._text_of(m)
    assert kind == "other" and "Rahim Uddin" in text


def test_poll_parsed_with_question_options_and_votes():
    m = {"type": "poll", "poll": {
        "question": {"text": "কখন মিটিং হবে?"},
        "options": [{"text": "সকাল ১০টা"}, {"text": "বিকেল ৪টা"}]}}
    body, meta = coexist.parse_poll(m)
    assert "কখন মিটিং হবে?" in body and "সকাল ১০টা" in body and "বিকেল ৪টা" in body
    assert "[poll]" not in body
    assert meta["poll"]["question"] == "কখন মিটিং হবে?"
    assert [o["text"] for o in meta["poll"]["options"]] == ["সকাল ১০টা", "বিকেল ৪টা"]
    kind, text, _ = coex_routes._text_of(m)
    assert kind == "other" and "কখন মিটিং হবে?" in text


@pytest.mark.asyncio
async def test_poll_update_refreshes_original_poll_row():
    db = await _make_db()
    orig = await _contact_with_message(db, wa_id="wamid.poll1")
    orig.meta = {"poll": {"question": "কখন?", "options": [{"text": "সকাল", "votes": None}], "poll_id": "poll-9", "is_update": False}}
    await db.flush()
    body, meta = coexist.parse_poll({"type": "poll_update", "poll_update": {
        "poll_id": "poll-9",
        "poll": {"question": {"text": "কখন?"},
                 "options": [{"text": "সকাল", "votes": 3}, {"text": "বিকেল", "votes": 1}]}}})
    assert meta["poll"]["is_update"] is True
    assert "(৩ ভোট)" in body or "3" in body
    await coexist.refresh_poll_original(db, orig.contact_id, meta)
    assert orig.meta["poll"]["options"][0]["votes"] == 3
    await db.close()


@pytest.mark.asyncio
async def test_reaction_linked_to_original_not_a_standalone_line():
    db = await _make_db()
    orig = await _contact_with_message(db)
    n_before = len((await db.execute(select(WaMessage))).scalars().all())
    handled = await coexist.link_reaction(
        db, {"type": "reaction", "reaction": {"message_id": "wamid.1", "emoji": "👍"}},
        "+8801700000001", NOW)
    assert handled is True
    assert orig.meta["reaction"] == "👍"
    assert orig.meta["reactions"][0]["emoji"] == "👍"
    assert len((await db.execute(select(WaMessage))).scalars().all()) == n_before  # no new row
    # empty emoji removes the reaction
    await coexist.link_reaction(
        db, {"type": "reaction", "reaction": {"message_id": "wamid.1", "emoji": ""}},
        "+8801700000001", NOW)
    assert orig.meta["reaction"] == ""
    assert orig.meta["reactions"] == []
    # unknown original: handled (dropped), still no row
    assert await coexist.link_reaction(
        db, {"type": "reaction", "reaction": {"message_id": "wamid.nope", "emoji": "❤️"}},
        "+8801700000001", NOW) is True
    assert len((await db.execute(select(WaMessage))).scalars().all()) == n_before
    await db.close()


@pytest.mark.asyncio
async def test_status_reply_marked_and_plain_reply_not():
    db = await _make_db()
    await _contact_with_message(db, wa_id="wamid.1")
    known = await coexist.reply_context_meta(db, {"context": {"from": "+8801700000001", "id": "wamid.1"}})
    assert known == {"reply_to": "wamid.1", "is_reply": True, "status_reply": False}
    status = await coexist.reply_context_meta(db, {"context": {"from": "+8801700000001", "id": "wamid.status-xyz"}})
    assert status["reply_to"] == "wamid.status-xyz"
    assert status["status_reply"] is True  # quoted id is no stored message → a status reply
    assert await coexist.reply_context_meta(db, {}) == {}
    await db.close()


def test_webhook_group_detection():
    assert coexist.is_group_message({"type": "text", "group_id": "120363025-abc"}) is True
    assert coexist.is_group_message({"type": "text", "is_group": True}) is True
    assert coexist.is_group_message({"type": "text"}, {"group_id": "g1"}) is True
    assert coexist.is_group_message({"type": "text", "from": "+8801700000001"}) is False


def test_echo_hold_aligned_to_12h():
    assert coex_routes.OWNER_TAKEOVER_HOLD_HOURS == 12.0
    assert coexist.OWNER_TAKEOVER_HOLD_HOURS == 12.0
    assert coex_routes._owner_hold_hours({}) == 12.0  # was 0.25h before Phase 9
    assert coex_routes._owner_hold_hours({"hold_hours": 12}) == 12.0


@pytest.mark.asyncio
async def test_history_import_masks_otp():
    db = await _make_db()
    ts = int(NOW.timestamp())
    val = {
        "metadata": {"display_phone_number": "+8801700000009"},
        "history": [{"threads": [{"id": "+8801700000001", "messages": [
            {"id": "wamid.h1", "type": "text", "timestamp": ts, "to": "+8801700000001",
             "text": {"body": "আপনার OTP 123456, কাউকে বলবেন না"}}]}]}],
    }
    added = await coexist.history(db, {"retention_days": 180}, val, coex_routes._text_of)
    assert added == 1
    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == "wamid.h1"))).scalar_one()
    assert "123456" not in (row.body or "")
    await db.close()
