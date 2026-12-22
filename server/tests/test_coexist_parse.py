"""Phase 9 regression tests: contact cards, polls, reactions, status replies,
webhook group tagging, echo-hold alignment, and the history-import OTP gap."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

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


# ── Webhook hardening: defensive shapes, timestamps, BSUID, record-only ──────

def test_text_of_and_parsers_survive_poison_shapes():
    assert coex_routes._text_of({"type": "text", "text": "junk"}) == ("text", "", "")
    assert coex_routes._text_of({"type": {"x": 1}, "text": {"body": {"x": 1}}})[1] == ""
    assert coex_routes._text_of({"type": "image", "image": ["junk"]}) == ("image", "[image]", "")
    assert coex_routes._text_of({"type": "location", "location": {"name": {"x": 1}, "latitude": "junk"}})[1] == "[জায়গা: জায়গা]"
    body, meta = coexist.parse_contact_card({"contacts": [{"name": "junk", "phones": "junk", "org": []}, "junk"]})
    assert body.startswith("[পরিচিতজন") and meta["contact_card"]["phones"] == []
    body, meta = coexist.parse_poll({"type": "poll", "poll": {"question": {"text": {"x": 1}},
                                     "options": [{"text": "ক", "votes": True}, {"text": "খ", "votes": -3}, 7]}})
    assert [o["votes"] for o in meta["poll"]["options"]] == [None, None]
    assert coexist.is_group_message({"group_id": {"x": 1}}) is False
    assert coexist.is_muted_signal({"context": "junk"}) is False


def test_parse_timestamp_defensive_and_clamped():
    now = NOW
    assert coexist.parse_timestamp(str(int(now.timestamp())), now=now) == now
    assert coexist.parse_timestamp(int(now.timestamp() * 1000), now=now) == now  # milliseconds
    assert coexist.parse_timestamp(int(now.timestamp()) + 3600, now=now) == now  # skew clamped
    for bad in (None, True, "junk", {}, [], -5, 0, 99999999999999, float("nan")):
        assert coexist.parse_timestamp(bad, now=now) is None
    ts, valid = coexist.webhook_timestamp("junk", now=now)
    assert ts == now and valid is False


def test_bsuid_identity_key_full_and_phone_validation():
    uid = "1234567890abcdef1234567890abcdef-extra-long-id"
    assert coexist.identity_key("", uid) == (f"bsuid:{uid}", uid)  # full, not [:20]
    assert coexist.identity_key("+880 1700-000001", uid) == ("8801700000001", uid)
    # Letters in a phone field never become a fake digit-only number.
    assert coexist.phone_key(uid) == ""
    assert coexist.identity_key(uid, "") == ("", "")
    assert coexist.bsuid_value("x" * 100) == ""  # cannot fit the 80-char key column: refuse, never truncate
    profiles = coexist.contact_profiles({"contacts": [
        {"user_id": uid, "profile": {"name": "বন্ধু", "username": "friend"}},
        "junk", {"wa_id": {"x": 1}, "profile": "junk"}]})
    assert coexist.profile_for(profiles, "", uid)["name"] == "বন্ধু"
    assert coexist.contact_profiles({"contacts": "junk"}) == {}


def test_account_update_identifiers_when_present():
    expected = {"phone_number_id": "pid-1", "waba_id": "waba-1"}
    assert coexist.account_update_identifiers_ok({"event": "ACCOUNT_RECONNECTED"}, expected) is True
    assert coexist.account_update_identifiers_ok(
        {"event": "PARTNER_REMOVED", "phone_number_id": "pid-1", "waba_id": "waba-1"}, expected) is True
    assert coexist.account_update_identifiers_ok(
        {"event": "PARTNER_REMOVED", "phone_number_id": "pid-2"}, expected) is False
    assert coexist.account_update_identifiers_ok(
        {"event": "PARTNER_REMOVED", "metadata": {"waba_id": "waba-2"}}, expected) is False
    assert coexist.account_update_identifiers_ok(
        {"event": "PARTNER_REMOVED", "_entry_id": "waba-2"}, expected) is False
    assert coexist.account_update_identifiers_ok(
        {"event": "PARTNER_REMOVED", "waba_id": {"x": 1}}, expected) is False
    assert coexist.account_update_identifiers_ok("junk", expected) is False


@pytest.mark.asyncio
async def test_history_poison_items_isolated():
    db = await _make_db()
    ts = int(NOW.timestamp())
    val = {"metadata": {"display_phone_number": "+8801700000009"},
           "contacts": "junk",
           "history": ["junk", {"threads": ["junk",
               {"id": "+8801700000001", "messages": [
                   "junk", {"id": {"x": 1}, "timestamp": ts, "type": "text"},
                   {"id": "wamid.h-poison-ts", "timestamp": "junk", "type": "text", "text": {"body": "x"}},
                   {"id": "wamid.h-good", "timestamp": ts, "type": "text", "text": {"body": "ভালো বার্তা"}},
                   {"id": "wamid.h-good", "timestamp": ts, "type": "text", "text": {"body": "dup"}},
               ]},
               {"id": {"x": 1}, "messages": [{"id": "wamid.h-noid", "timestamp": ts, "type": "text"}]},
           ]}],
           "messages": "junk", "message_echoes": [None, {"id": "wamid.h-echo", "to": {"x": 1}}]}
    added = await coexist.history(db, {"retention_days": "junk"}, val, coex_routes._text_of)
    assert added == 1
    rows = (await db.execute(select(WaMessage))).scalars().all()
    assert [r.wa_id for r in rows] == ["wamid.h-good"]
    await db.close()


@pytest.mark.asyncio
async def test_contacts_sync_poison_and_bsuid():
    db = await _make_db()
    uid = "1234567890abcdef1234567890abcdef-extra-long-id"
    n = await coexist.contacts_sync(db, {"state_sync": [
        "junk", {"type": "contact", "action": "add", "contact": "junk"},
        {"type": "contact", "action": "add", "contact": {"user_id": uid, "full_name": "বন্ধু"}},
        {"type": "contact", "action": "add",
         "contact": {"phone_number": "+8801700000002", "full_name": "করিম"}},
        {"type": "contact", "action": "remove",
         "contact": {"phone_number": "+8801700000003", "full_name": "বাদ"}},
    ]})
    assert n == 2
    contacts = {c.phone: c for c in (await db.execute(select(WaContact))).scalars().all()}
    assert contacts[f"bsuid:{uid}"].name == "বন্ধু"
    assert contacts[f"bsuid:{uid}"].profile["bsuid"] == uid
    assert contacts["8801700000002"].name == "করিম"
    await db.close()


@pytest.mark.asyncio
async def test_cancel_queued_cutoff_and_owner_reasons():
    db = await _make_db()
    orig = await _contact_with_message(db)
    old_q = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="পুরনো",
                      status="queued", reason="answer", meta={}, created_at=NOW)
    new_q = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="নতুন",
                      status="queued", reason=None, meta={}, created_at=NOW + timedelta(hours=2))
    owner_q = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="মালিক",
                        status="queued", reason="owner", meta={}, created_at=NOW)
    sending = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="যাচ্ছে",
                        status="sending", reason="answer", meta={}, created_at=NOW)
    db.add_all([old_q, new_q, owner_q, sending])
    await db.flush()
    cancelled = await coexist.cancel_queued_assistant_replies(
        db, orig.contact_id, echo_wa_id="wamid.echo", cutoff=NOW + timedelta(hours=1))
    assert cancelled == 1
    for row in (old_q, new_q, owner_q, sending):
        await db.refresh(row)
    assert old_q.status == "discarded" and old_q.meta["owner_echo_wa_id"] == "wamid.echo"
    assert new_q.status == "queued" and owner_q.status == "queued" and sending.status == "sending"
    await db.close()


@pytest.mark.asyncio
async def test_owner_echo_also_sets_aside_the_waiting_draft():
    """Owner 2026-12-22 (Abid): he answered from the WhatsApp Business app; the draft must not stay as 'পাঠান'."""
    db = await _make_db()
    orig = await _contact_with_message(db)
    draft = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="খসড়া",
                      status="draft", reason="urgent", meta={}, created_at=NOW)
    db.add(draft)
    await db.flush()
    assert await coexist.cancel_queued_assistant_replies(db, orig.contact_id, echo_wa_id="wamid.e") == 1
    await db.refresh(draft)
    assert draft.status == "discarded" and draft.meta["discarded_why"] == "owner_replied"
    await db.close()


@pytest.mark.asyncio
async def test_deleted_message_sets_aside_its_draft_only():
    db = await _make_db()
    orig = await _contact_with_message(db, wa_id="wamid.del")
    d1 = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="এর উত্তর",
                   status="draft", reason="urgent", meta={}, created_at=NOW + timedelta(seconds=13))
    later_in = WaMessage(contact_id=orig.contact_id, direction="in", wa_id="wamid.2", kind="text", body="নতুন",
                         status="received", meta={}, created_at=NOW + timedelta(minutes=2))
    d2 = WaMessage(contact_id=orig.contact_id, direction="out", kind="text", body="নতুনের উত্তর",
                   status="draft", reason="urgent", meta={}, created_at=NOW + timedelta(minutes=3))
    db.add_all([d1, later_in, d2])
    await db.flush()
    handled = await coexist.edit_or_revoke(db, {"type": "revoke", "revoke": {"original_message_id": "wamid.del"}},
                                           lambda _m: ("text", "", None))
    assert handled
    await db.refresh(d1)
    await db.refresh(d2)
    assert d1.status == "discarded" and d1.meta["discarded_why"] == "their_message_deleted"
    assert d2.status == "draft"   # it answers a newer message that was not deleted
    await db.close()
