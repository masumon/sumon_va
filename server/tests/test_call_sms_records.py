"""Phone call/SMS + WhatsApp notification records: outgoing SMS/call, answered
calls, media kinds, dedup twins. In-memory SQLite, no network, no real messages."""
import uuid
from datetime import timedelta

import pytest
import pytest_asyncio
from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaTask, utcnow


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def ms(dt) -> int:
    return int(dt.timestamp() * 1000)


def item(**kw):
    base = dict(type="record", channel="sms", sender="+8801711000000", app=None, name="Rahim",
                group=False, body="hi", ext_id="e1", at=ms(utcnow()))
    base.update(kw)
    return inbox.IngestItem(**base)


async def make_device(s):
    d = InboxDevice(name="t", token_hash=uuid.uuid4().hex + uuid.uuid4().hex, last_seen_at=utcnow())
    s.add(d)
    await s.commit()
    return d


async def ingest(s, dev, *items):
    bg = BackgroundTasks()
    r = await inbox.device_ingest(inbox.IngestIn(items=list(items)), bg, dev, s)
    return r, bg


async def all_msgs(s):
    return (await s.execute(select(WaMessage).order_by(WaMessage.created_at, WaMessage.wa_id))).scalars().all()


# ── media placeholder parsing (pure) ─────────────────────────────────────────

def test_media_notif_kinds_and_durations():
    assert inbox._media_notif("📷 Photo")[:2] == ("image", "📷 ছবি")
    kind, label, dur = inbox._media_notif("🎥 Video (1:05)")
    assert (kind, dur) == ("video", 65) and "১:০৫" in label
    assert inbox._media_notif("Rahim: 📄 Document · invoice.pdf")[0] == "doc"
    assert "invoice.pdf" in inbox._media_notif("📄 Document · invoice.pdf")[1]
    assert inbox._media_notif("Sticker")[0] == "sticker"
    assert inbox._media_notif("📍 Location")[0] == "location"
    assert inbox._media_notif("Voice message")[0] == "audio"
    # a sentence about a photo, or a caption, is text — never reclassified
    assert inbox._media_notif("I sent you a photo yesterday, did you see it?") is None
    assert inbox._media_notif("📷 Photo of the shop front, looks good") is None
    assert inbox._talked_seconds("[কল ধরেছিলেন · কথা: ২ মিনিট ৫ সেকেন্ড]") == 125
    assert inbox._talked_seconds("[মিসড কল]") is None


# ── outgoing SMS / call records ──────────────────────────────────────────────

@pytest.mark.asyncio
async def test_outgoing_sms_record_stored_once_no_unread_no_background(Session):
    async with Session() as s:
        dev = await make_device(s)
        r, bg = await ingest(s, dev, item(body="আমি আসছি", ext_id="os:1", direction="out", kind="text"))
        assert r["records"] == 1 and r["stored"] == 0 and len(bg.tasks) == 0
        r2, _ = await ingest(s, dev, item(body="আমি আসছি", ext_id="os:1", direction="out", kind="text"))
        assert r2["records"] == 0  # same ext_id hash: resend never duplicates
        msgs = await all_msgs(s)
        assert len(msgs) == 1
        m = msgs[0]
        assert (m.direction, m.kind, m.status, m.reason, m.body) == ("out", "text", "sent", "owner", "আমি আসছি")
        c = (await s.execute(select(WaContact))).scalar_one()
        assert c.unread == 0 and c.channel == "sms"


@pytest.mark.asyncio
async def test_outgoing_sms_twin_of_app_sent_is_not_duplicated(Session):
    async with Session() as s:
        dev = await make_device(s)
        c = WaContact(phone="sms:+8801711000000", name="Rahim", channel="sms")
        s.add(c)
        await s.flush()
        now = utcnow()
        s.add(WaMessage(contact_id=c.id, direction="out", channel="sms", kind="text", body="ঠিক আছে",
                        status="sent", reason="auto", sent_at=now, created_at=now))
        await s.commit()
        # the phone's sent box reports the same send a minute later
        r, _ = await ingest(s, dev, item(body="ঠিক আছে", ext_id="os:twin", direction="out", kind="text",
                                         at=ms(now + timedelta(minutes=1))))
        assert r["records"] == 0
        assert len(await all_msgs(s)) == 1


@pytest.mark.asyncio
async def test_outgoing_call_records_honest_direction(Session):
    async with Session() as s:
        dev = await make_device(s)
        r, bg = await ingest(
            s, dev,
            item(body="[আপনি কল করেছেন · কথা: 3 মিনিট 20 সেকেন্ড]", ext_id="oc:1",
                 direction="out", kind="call", duration_sec=200),
            item(body="[আপনি কল করেছেন · কথা হয়নি]", ext_id="oc:2",
                 direction="out", kind="call", duration_sec=0, at=ms(utcnow() - timedelta(hours=1))),
        )
        assert r["records"] == 2 and len(bg.tasks) == 0
        msgs = await all_msgs(s)
        by_ext = {m.wa_id: m for m in msgs}
        talked = by_ext["sms:oc:1"]
        assert talked.direction == "out" and talked.kind == "call"
        assert talked.meta["call_kind"] == "outgoing_talked" and talked.meta["duration_sec"] == 200
        assert by_ext["sms:oc:2"].meta["call_kind"] == "outgoing_unanswered"
        c = (await s.execute(select(WaContact))).scalar_one()
        assert c.unread == 0


@pytest.mark.asyncio
async def test_whatsapp_answered_and_unknown_direction_call_records(Session):
    async with Session() as s:
        dev = await make_device(s)
        r, _ = await ingest(
            s, dev,
            item(channel="notif", app="com.whatsapp", sender="Brother", body="[WhatsApp কল ধরেছিলেন · কথা: প্রায় 2 মিনিট]",
                 ext_id="wc:1", direction="in", kind="call", duration_sec=120),
            item(channel="notif", app="com.whatsapp.w4b", sender="Customer", body="[WhatsApp ভিডিও কল হয়েছে · কথা: প্রায় 5 মিনিট]",
                 ext_id="wc:2", direction="unknown", kind="call", duration_sec=300),
        )
        assert r["records"] == 2
        msgs = await all_msgs(s)
        by_ext = {m.wa_id: m for m in msgs}
        assert by_ext["notif:wc:1"].meta["call_kind"] == "answered"
        unknown = by_ext["notif:wc:2"]
        # unknown direction is never claimed as outgoing; the truth stays in meta + label
        assert unknown.direction == "in" and unknown.meta["call_direction"] == "unknown"
        assert unknown.meta["call_media"] == "video"


@pytest.mark.asyncio
async def test_mislabeled_directions_are_refused_not_filed_backwards(Session):
    async with Session() as s:
        dev = await make_device(s)
        r, _ = await ingest(
            s, dev,
            item(type="msg", body="hello", ext_id="bad:1", direction="out"),          # incoming path, outgoing claim
            item(body="hello", ext_id="bad:2", direction="in", kind="text"),          # record of an incoming text
            item(body="hello", ext_id="bad:3", direction="unknown", kind="text"),     # unknown is calls only
        )
        assert r["records"] == 0 and r["stored"] == 0 and r["skipped"] == 3
        assert await all_msgs(s) == []


# ── call dedup across paths (receiver vs call-log sync) ─────────────────────

@pytest.mark.asyncio
async def test_missed_call_receiver_and_sync_are_one_row(Session):
    async with Session() as s:
        dev = await make_device(s)
        start = utcnow() - timedelta(minutes=2)
        r, bg = await ingest(s, dev, item(type="call", body="[মিসড কল]", ext_id="c:1",
                                          direction="in", kind="call", duration_sec=0, at=ms(start)))
        assert r["stored"] == 1 and len(bg.tasks) == 1  # fresh missed call still alerts once
        r2, bg2 = await ingest(s, dev, item(type="call", body="[মিসড কল]", ext_id="mc2:1",
                                            direction="in", kind="call", duration_sec=0, at=ms(start)))
        assert r2["stored"] == 0 and len(bg2.tasks) == 0  # sync twin: no second row, no second alert
        assert len(await all_msgs(s)) == 1


@pytest.mark.asyncio
async def test_talked_call_receiver_and_sync_record_are_one_row(Session):
    async with Session() as s:
        dev = await make_device(s)
        start = utcnow() - timedelta(minutes=10)
        # sync record first (stamped at call start, 5 minutes of talk)
        r, _ = await ingest(s, dev, item(body="[কল ধরেছিলেন · কথা: 5 মিনিট]", ext_id="ic:1",
                                         direction="in", kind="call", duration_sec=300, at=ms(start)))
        assert r["records"] == 1
        # receiver row second (stamped at hang-up): same call, must not duplicate
        r2, _ = await ingest(s, dev, item(type="call", body="[কল ধরেছিলেন · কথা: 5 মিনিট]", ext_id="cd:1",
                                          direction="in", kind="call", duration_sec=300,
                                          at=ms(start + timedelta(minutes=5))))
        assert r2["stored"] == 0
        assert len(await all_msgs(s)) == 1


@pytest.mark.asyncio
async def test_two_separate_missed_calls_are_not_merged(Session):
    async with Session() as s:
        dev = await make_device(s)
        start = utcnow() - timedelta(minutes=20)
        await ingest(s, dev, item(type="call", body="[মিসড কল]", ext_id="c:a", direction="in",
                                  kind="call", duration_sec=0, at=ms(start)))
        r, _ = await ingest(s, dev, item(type="call", body="[মিসড কল]", ext_id="c:b", direction="in",
                                         kind="call", duration_sec=0, at=ms(start + timedelta(minutes=10))))
        assert r["stored"] == 1
        assert len(await all_msgs(s)) == 2


# ── WhatsApp media notifications ─────────────────────────────────────────────

@pytest.mark.asyncio
async def test_notif_photo_and_video_kinds_stored(Session):
    async with Session() as s:
        dev = await make_device(s)
        r, _ = await ingest(
            s, dev,
            item(type="msg", channel="notif", app="com.whatsapp", sender="Brother", body="📷 Photo", ext_id="n:1"),
            item(type="msg", channel="notif", app="com.whatsapp", sender="Brother", body="🎥 Video (0:12)", ext_id="n:2"),
            item(type="msg", channel="notif", app="com.whatsapp", sender="Brother", body="Voice message (0:24)", ext_id="n:3"),
        )
        assert r["stored"] == 3
        msgs = {m.wa_id: m for m in await all_msgs(s)}
        assert msgs["notif:n:1"].kind == "image" and msgs["notif:n:1"].body == "📷 ছবি"
        assert msgs["notif:n:2"].kind == "video" and msgs["notif:n:2"].meta["duration_sec"] == 12
        assert msgs["notif:n:3"].kind == "audio" and msgs["notif:n:3"].meta["voice_duration_sec"] == 24


@pytest.mark.asyncio
async def test_whatsapp_missed_video_call_meta(Session):
    async with Session() as s:
        dev = await make_device(s)
        r, _ = await ingest(s, dev, item(type="call", channel="notif", app="com.whatsapp", sender="Brother",
                                         body="[মিসড ভিডিও কল]", ext_id="mc:1", direction="in", kind="call", duration_sec=0))
        assert r["stored"] == 1
        m = (await all_msgs(s))[0]
        assert m.kind == "call" and m.meta["call"] is True and m.meta["call_media"] == "video"
        assert m.meta["call_kind"] == "missed"


# ── handled clearing + secret masking ────────────────────────────────────────

@pytest.mark.asyncio
async def test_fresh_outgoing_sms_clears_unread_old_backfill_does_not(Session):
    async with Session() as s:
        dev = await make_device(s)
        await ingest(s, dev, item(type="msg", body="ভাই আছেন?", ext_id="in:1"))
        c = (await s.execute(select(WaContact))).scalar_one()
        assert c.unread == 1
        # a 2-day-old backfilled sent SMS must not clear today's unread
        await ingest(s, dev, item(body="পুরোনো উত্তর", ext_id="os:old", direction="out", kind="text",
                                  at=ms(utcnow() - timedelta(days=2))))
        await s.refresh(c)
        assert c.unread == 1
        # a fresh one means the owner handled them himself
        await ingest(s, dev, item(body="হ্যাঁ আছি", ext_id="os:new", direction="out", kind="text"))
        await s.refresh(c)
        assert c.unread == 0


@pytest.mark.asyncio
async def test_outgoing_otp_is_masked_in_record(Session):
    async with Session() as s:
        dev = await make_device(s)
        await ingest(s, dev, item(body="Your OTP code is 483920, do not share", ext_id="os:otp",
                                  direction="out", kind="text"))
        m = (await all_msgs(s))[0]
        assert "483920" not in m.body and m.meta.get("masked") is True


@pytest.mark.asyncio
@pytest.mark.only_wa_business
async def test_only_whatsapp_business_is_taken_from_the_phone(Session):
    """Owner 2026-12-17: SMS and every other app (Gmail, Messenger, WhatsApp Personal...) are dropped, never stored."""
    async with Session() as s:
        dev = await make_device(s)
        r, _ = await ingest(s, dev,
                            item(body="ব্যাংক বার্তা", ext_id="x:1"),
                            item(body="gmail", ext_id="x:2", channel="notif", app="com.google.android.gm"),
                            item(body="personal", ext_id="x:3", channel="notif", app="com.whatsapp"))
        assert r["skipped"] == 3
        assert await all_msgs(s) == []


@pytest.mark.asyncio
async def test_answered_incoming_call_leaves_nothing_waiting(Session):
    """Owner audit 2026-12-22: an answered call (33 s of talk) sat in "উত্তর বাকি" for hours as an unread message."""
    async with Session() as s:
        dev = await make_device(s)
        await ingest(s, dev, item(type="call", direction="in", kind="call", body="[কল ধরেছিলেন · কথা: ৩৩ সেকেন্ড]",
                                  ext_id="ic:talk", duration_sec=33))
        await s.commit()
        c = (await s.execute(select(WaContact))).scalars().first()
        assert c is not None and (c.unread or 0) == 0
