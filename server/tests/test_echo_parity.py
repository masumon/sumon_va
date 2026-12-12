"""Owner-echo parity: smb_message_echoes get the same treatment as inbound.

Media echoes download in the background with arrival meta/expiry, rich
parsing and reply context; owner edit/revoke/reaction echoes apply to the
original row (no fake bubble, no hold, no cancelling queued replies); the
notification self_replied twin of an echo is discarded; an owner voice echo
is transcribed in the background behind the same privacy gate as inbound.
"""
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
from app.assistant import privacy
from app.assistant import wa_coexist as coexist
from app.assistant import wa_flow as flow
from app.assistant import wa_send
from app.core.database import Base
from app.models.models import AdminUser, Notification, Setting  # noqa: F401
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage  # noqa: F401

_TABLES = [AdminUser.__table__, Setting.__table__, Notification.__table__,
           WaContact.__table__, WaMessage.__table__, InboxDevice.__table__, InboxCommand.__table__]
CREDS = {"app_secret": "test-app-secret", "phone_number_id": "pid-1", "waba_id": "waba-1",
         "token": "test-token"}
PHONE = "8801700000001"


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

    async def _process(_mid):
        return None

    monkeypatch.setattr(coex_routes.wcfg, "get_secrets", _secrets)
    monkeypatch.setattr(coex_routes.wcfg, "load_config", _config)
    monkeypatch.setattr(coex_routes.flow, "process_inbound", _process)
    monkeypatch.setattr(coex_routes.wake, "notify", lambda: None)
    raw = json.dumps(payload).encode()
    background = BackgroundTasks()
    result = await coex_routes.receive_meta_webhook(_FakeRequest(raw), background, db)
    assert result == {"ok": True}
    return background


def _echo_payload(echoes, contacts=None):
    value = {"messaging_product": "whatsapp",
             "metadata": {"phone_number_id": "pid-1", "display_phone_number": "8801700000009"},
             "message_echoes": echoes}
    if contacts is not None:
        value["contacts"] = contacts
    return {"object": "whatsapp_business_account",
            "entry": [{"id": "waba-1", "changes": [{"field": "smb_message_echoes", "value": value}]}]}


def _echo(wid, mtype="text", ts=None, **extra):
    return {"id": wid, "to": PHONE, "timestamp": str(ts or int(time.time())),
            "type": mtype, **extra}


async def _rows(db: AsyncSession):
    return (await db.execute(select(WaMessage).order_by(WaMessage.created_at))).scalars().all()


async def _seed_contact(db, *, phone=PHONE, name="Karim", **kw) -> WaContact:
    c = WaContact(phone=phone, name=name, state="assistant", unread=1, **kw)
    db.add(c)
    await db.flush()
    return c


async def _seed_msg(db, contact, wa_id, *, direction="in", body="আসসালামু আলাইকুম",
                    status="received", kind="text", reason=None, created_at=None, meta=None):
    m = WaMessage(contact_id=contact.id, direction=direction, wa_id=wa_id, kind=kind,
                  body=body, status=status, reason=reason, meta=meta or {},
                  created_at=created_at or datetime.now(timezone.utc))
    db.add(m)
    await db.flush()
    return m


def _media_task_names(background: BackgroundTasks):
    return [t.func.__name__ for t in background.tasks]


# ── (1) echo media parity ────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_echo_image_gets_media_meta_reply_context_and_download_task(monkeypatch):
    db = await _make_db()
    contact = await _seed_contact(db)
    await _seed_msg(db, contact, "wamid.in1")
    await db.commit()
    bg = await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.echo-img", "image",
              image={"id": "mid-img-1", "caption": "এই ছবিটা দেখুন"},
              context={"from": PHONE, "id": "wamid.in1"}),
    ]))
    row = next(r for r in await _rows(db) if r.wa_id == "wamid.echo-img")
    assert row.direction == "out" and row.kind == "image" and row.body == "এই ছবিটা দেখুন"
    assert row.meta["media_id"] == "mid-img-1"
    assert row.meta["media_kind"] == "image"
    expires = datetime.fromisoformat(row.meta["media_expires_at"])
    assert timedelta(days=6, hours=23) < expires - datetime.now(timezone.utc) <= timedelta(days=7)
    assert row.meta["reply_to"] == "wamid.in1"
    assert row.meta["is_reply"] is True and row.meta["status_reply"] is False
    assert _media_task_names(bg) == ["download_and_record_media"]
    assert bg.tasks[0].args[0] == "mid-img-1" and bg.tasks[0].args[1] == row.id
    # A normal echo still holds + takes over, exactly as before.
    await db.refresh(contact)
    assert contact.state == "owner" and contact.hold_until is not None
    await db.close()


@pytest.mark.asyncio
async def test_echo_audio_schedules_download_and_transcribe(monkeypatch):
    db = await _make_db()
    bg = await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.echo-voice", "audio", audio={"id": "mid-voice-1", "voice": True}),
        _echo("wamid.echo-sticker", "sticker", sticker={"id": "mid-sticker-1"}),
        _echo("wamid.echo-doc", "document",
              document={"id": "mid-doc-1", "filename": "bill.pdf", "caption": "বিল"}),
    ]))
    rows = {r.wa_id: r for r in await _rows(db)}
    assert rows["wamid.echo-voice"].kind == "audio"
    assert rows["wamid.echo-voice"].meta["media_kind"] == "audio"
    assert "media_expires_at" in rows["wamid.echo-voice"].meta
    assert rows["wamid.echo-sticker"].meta["media_id"] == "mid-sticker-1"
    assert rows["wamid.echo-doc"].kind == "doc" and rows["wamid.echo-doc"].body == "বিল"
    assert _media_task_names(bg) == [
        "download_and_transcribe_owner_media", "download_and_record_media",
        "download_and_record_media"]
    # Duplicate redelivery: no second row, no second download.
    bg2 = await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.echo-voice", "audio", audio={"id": "mid-voice-1", "voice": True})]))
    assert len([r for r in await _rows(db) if r.wa_id == "wamid.echo-voice"]) == 1
    assert _media_task_names(bg2) == []
    await db.close()


@pytest.mark.asyncio
async def test_echo_contact_card_uses_rich_parsing(monkeypatch):
    db = await _make_db()
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.echo-card", "contacts", contacts=[
            {"name": {"formatted_name": "Rahim Uddin"},
             "phones": [{"phone": "+8801711111111", "type": "CELL"}]}]),
    ]))
    row = next(r for r in await _rows(db) if r.wa_id == "wamid.echo-card")
    assert "Rahim Uddin" in row.body and "[contacts]" not in row.body
    assert row.meta["contact_card"]["name"] == "Rahim Uddin"
    await db.close()


# ── (2) owner edit / revoke / reaction echoes ────────────────────────────────

async def _seed_with_queued(db):
    contact = await _seed_contact(db)
    orig_out = await _seed_msg(db, contact, "wamid.out1", direction="out",
                               body="দাম ৫০০ টাকা", status="sent", reason="owner")
    orig_in = await _seed_msg(db, contact, "wamid.in1")
    queued = await _seed_msg(db, contact, None, direction="out", body="সহকারীর উত্তর",
                             status="queued", reason="auto")
    await db.commit()
    return contact, orig_out, orig_in, queued


@pytest.mark.asyncio
async def test_owner_edit_echo_rewrites_outbound_row_without_hold_or_cancel(monkeypatch):
    db = await _make_db()
    contact, orig_out, _orig_in, queued = await _seed_with_queued(db)
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.edit1", "edit", edit={
            "original_message_id": "wamid.out1",
            "message": {"type": "text", "text": {"body": "দাম ৪৫০ টাকা"}}}),
    ]))
    rows = await _rows(db)
    assert len(rows) == 3  # no fake [edit] bubble
    assert orig_out.body == "দাম ৪৫০ টাকা" and orig_out.meta["edited"] is True
    assert queued.status == "queued"  # not cancelled by an edit
    await db.refresh(contact)
    assert contact.state == "assistant" and contact.hold_until is None and contact.unread == 1
    await db.close()


@pytest.mark.asyncio
async def test_owner_revoke_echo_marks_outbound_row_deleted(monkeypatch):
    db = await _make_db()
    contact, orig_out, _orig_in, queued = await _seed_with_queued(db)
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.revoke1", "revoke", revoke={"original_message_id": "wamid.out1"}),
    ]))
    assert len(await _rows(db)) == 3
    assert orig_out.body == coexist.DELETED_TEXT and orig_out.meta["revoked"] is True
    assert queued.status == "queued"
    await db.refresh(contact)
    assert contact.state == "assistant" and contact.hold_until is None
    await db.close()


@pytest.mark.asyncio
async def test_owner_edit_echo_never_touches_inbound_row(monkeypatch):
    db = await _make_db()
    _contact, _out, orig_in, _queued = await _seed_with_queued(db)
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.edit2", "edit", edit={
            "original_message_id": "wamid.in1",  # a contact's message, not the owner's
            "message": {"type": "text", "text": {"body": "বদলে দেওয়া"}}}),
    ]))
    assert orig_in.body == "আসসালামু আলাইকুম"
    assert len(await _rows(db)) == 3
    await db.close()


@pytest.mark.asyncio
async def test_owner_reaction_echo_links_to_original_without_hold_or_cancel(monkeypatch):
    db = await _make_db()
    contact, _out, orig_in, queued = await _seed_with_queued(db)
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.react1", "reaction",
              reaction={"message_id": "wamid.in1", "emoji": "❤️"}),
    ]))
    assert len(await _rows(db)) == 3  # no standalone reaction bubble
    assert orig_in.meta["reaction"] == "❤️"
    assert orig_in.meta["reactions"][0]["by"] == "owner"
    assert queued.status == "queued"
    await db.refresh(contact)
    assert contact.state == "assistant" and contact.hold_until is None
    # Removing the reaction (empty emoji) clears the owner's entry.
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.react2", "reaction",
              reaction={"message_id": "wamid.in1", "emoji": ""}),
    ]))
    assert orig_in.meta["reactions"] == [] and orig_in.meta["reaction"] == ""
    assert len(await _rows(db)) == 3
    await db.close()


@pytest.mark.asyncio
async def test_unknown_reaction_echo_creates_nothing(monkeypatch):
    db = await _make_db()
    await _post(db, monkeypatch, _echo_payload([
        _echo("wamid.react-x", "reaction",
              reaction={"message_id": "wamid.nope", "emoji": "👍"}),
    ]))
    assert await _rows(db) == []
    assert (await db.execute(select(WaContact))).scalars().all() == []
    await db.close()


# ── (3) cross-path dedup with notification self_replied ──────────────────────

async def _seed_self_reply(db, *, sender="Karim", body="ঠিক আছে, কাল পাঠিয়ে দেব",
                           minutes_ago=1, wa_id="self:ext-1"):
    notif = await _seed_contact(db, phone=f"notif:com.whatsapp.w4b:{sender}", name=sender)
    twin = await _seed_msg(
        db, notif, wa_id, direction="out", body=body, status="sent", reason="owner",
        meta={"via": "phone-self"},
        created_at=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago))
    await db.commit()
    return twin


@pytest.mark.asyncio
async def test_echo_discards_notification_self_reply_twin(monkeypatch):
    db = await _make_db()
    twin = await _seed_self_reply(db)
    await _post(db, monkeypatch, _echo_payload(
        [_echo("wamid.echo-text", "text", text={"body": "ঠিক আছে, কাল পাঠিয়ে দেব"})],
        contacts=[{"wa_id": PHONE, "profile": {"name": "Karim"}}],
    ))
    assert twin.status == "discarded"
    assert twin.meta["merged_into"] == "wamid.echo-text"
    assert twin.meta["deduped_by_echo"] is True
    visible = [r for r in await _rows(db) if r.status == "sent"]
    assert [r.wa_id for r in visible] == ["wamid.echo-text"]  # shown once
    await db.close()


@pytest.mark.asyncio
async def test_echo_keeps_self_reply_when_body_or_time_differs(monkeypatch):
    db = await _make_db()
    other_body = await _seed_self_reply(db, body="আরেকটা উত্তর", wa_id="self:ext-2")
    old = await _seed_self_reply(db, sender="Rahim", body="ঠিক আছে, কাল পাঠিয়ে দেব",
                                 minutes_ago=30, wa_id="self:ext-3")
    await _post(db, monkeypatch, _echo_payload(
        [_echo("wamid.echo-text2", "text", text={"body": "ঠিক আছে, কাল পাঠিয়ে দেব"})],
        contacts=[{"wa_id": PHONE, "profile": {"name": "Karim"}}],
    ))
    assert other_body.status == "sent" and old.status == "sent"
    await db.close()


@pytest.mark.asyncio
async def test_short_generic_body_not_merged_across_different_names(monkeypatch):
    db = await _make_db()
    twin = await _seed_self_reply(db, sender="Rahim", body="আচ্ছা")
    await _post(db, monkeypatch, _echo_payload(
        [_echo("wamid.echo-ok", "text", text={"body": "আচ্ছা"})],
        contacts=[{"wa_id": PHONE, "profile": {"name": "Karim"}}],
    ))
    assert twin.status == "sent"  # kept: could be a real reply to Rahim
    await db.close()


@pytest.mark.asyncio
async def test_distinctive_body_merges_despite_saved_vs_profile_name(monkeypatch):
    db = await _make_db()
    twin = await _seed_self_reply(db, sender="Karim Bhai",
                                  body="আপনার অর্ডারটা আগামীকাল সকালে পৌঁছে যাবে ইনশাআল্লাহ")
    await _post(db, monkeypatch, _echo_payload(
        [_echo("wamid.echo-long", "text",
               text={"body": "আপনার অর্ডারটা আগামীকাল সকালে পৌঁছে যাবে ইনশাআল্লাহ"})],
        contacts=[{"wa_id": PHONE, "profile": {"name": "Karim Uddin"}}],
    ))
    assert twin.status == "discarded"
    await db.close()


# ── (4) owner voice transcript ───────────────────────────────────────────────

class _FakeSessionCM:
    def __init__(self, db):
        self.db = db

    async def __aenter__(self):
        return self.db

    async def __aexit__(self, *exc):
        return False


class _FakeSessionFactory:
    def __init__(self, db):
        self.db = db

    def __call__(self):
        return _FakeSessionCM(self.db)


async def _seed_owner_voice(db, **contact_kw):
    contact = await _seed_contact(db, **contact_kw)
    row = await _seed_msg(db, contact, "wamid.echo-voice", direction="out", body="",
                          status="sent", kind="audio", reason="owner",
                          meta={"media_id": "mid-voice-1"})
    await db.commit()
    return contact, row


def _patch_media(monkeypatch, db, transcribe):
    async def fake_fetch(creds, media_id):
        return "audio/ogg", b"fake-voice-bytes"

    monkeypatch.setattr(wa_send, "fetch_media", fake_fetch)
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", _FakeSessionFactory(db))
    monkeypatch.setattr(flow, "_transcribe", transcribe)


@pytest.mark.asyncio
async def test_owner_voice_transcribed_and_masked(monkeypatch):
    db = await _make_db()
    _contact, row = await _seed_owner_voice(db, category="business")
    calls = []

    async def fake_transcribe(_db, cfg, media_id):
        calls.append(media_id)
        return "আপনার OTP 482913, কাউকে বলবেন না", ""

    _patch_media(monkeypatch, db, fake_transcribe)
    res = await coexist.download_and_transcribe_owner_media(
        "mid-voice-1", row.id, dict(CREDS), cfg={"ai": {"enabled": True, "voice": True}})
    assert res["ok"] is True and res["transcribed"] is True
    assert calls == ["mid-voice-1"]
    assert row.meta["media_downloaded"] is True
    assert row.meta["owner_voice_transcribed"] is True
    assert "482913" not in (row.transcript or "")  # spoken code masked like body text
    await db.close()


@pytest.mark.asyncio
async def test_owner_voice_to_family_never_goes_to_ai_without_family_ai(monkeypatch):
    db = await _make_db()
    _contact, row = await _seed_owner_voice(db, is_family=True)
    calls = []

    async def fake_transcribe(_db, cfg, media_id):
        calls.append(media_id)
        return "ব্যক্তিগত কথা", ""

    _patch_media(monkeypatch, db, fake_transcribe)
    res = await coexist.download_and_transcribe_owner_media(
        "mid-voice-1", row.id, dict(CREDS), cfg={"ai": {"enabled": True, "voice": True}})
    assert res["ok"] is True and res["transcribe_skipped"] == "privacy_gate"
    assert calls == [] and row.transcript is None
    assert row.meta["media_downloaded"] is True  # download/meta still happen
    await db.close()


@pytest.mark.asyncio
async def test_owner_voice_to_family_transcribed_sealed_when_family_ai_on(monkeypatch):
    db = await _make_db()
    _contact, row = await _seed_owner_voice(db, is_family=True)

    async def fake_transcribe(_db, cfg, media_id):
        return "বাসায় আসছি", ""

    _patch_media(monkeypatch, db, fake_transcribe)
    res = await coexist.download_and_transcribe_owner_media(
        "mid-voice-1", row.id, dict(CREDS),
        cfg={"ai": {"enabled": True, "voice": True, "family_ai": True}})
    assert res["transcribed"] is True
    assert row.transcript != "বাসায় আসছি"  # sealed at rest
    assert privacy.unseal(row.transcript) == "বাসায় আসছি"
    await db.close()
