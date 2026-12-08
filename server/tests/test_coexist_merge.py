"""Phase 9 regression tests: a voice note arriving on BOTH paths (Meta webhook audio
row + phone notification-listener duration row) becomes ONE row, never two."""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import wa_coexist as coexist
from app.assistant.channels import ingest as ingest_mod
from app.core.database import Base
from app.models.models import Setting  # noqa: F401
from app.models.wa import WaContact, WaMessage

_ACTIVE_TABLES = [Setting.__table__, WaContact.__table__, WaMessage.__table__]
PHONE = "+8801700000001"
NOW = datetime(2026, 12, 8, 10, 0, 0)  # naive (SQLite stores naive); helpers only do arithmetic


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_ACTIVE_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


async def _webhook_audio_row(db: AsyncSession, *, at: datetime) -> WaMessage:
    c = WaContact(phone=PHONE, name="করিম")
    db.add(c)
    await db.flush()
    m = WaMessage(contact_id=c.id, direction="in", wa_id="wamid.audio1", kind="audio",
                  body="", status="received", meta={"media_id": "mid-1"}, created_at=at)
    db.add(m)
    await db.flush()
    return m


async def _listener_voice_row(db: AsyncSession, *, at: datetime, secs: int = 24) -> WaMessage:
    c = WaContact(phone=f"notif:com.whatsapp.w4b:{PHONE}", name="করিম", channel="notif")
    db.add(c)
    await db.flush()
    m = WaMessage(contact_id=c.id, direction="in", wa_id="notif:ext-1", kind="text",
                  body="🎤 ভয়েস মেসেজ (০:২৪)", status="received",
                  meta={"voice_note": True, "voice_duration_sec": secs}, created_at=at)
    db.add(m)
    await db.flush()
    return m


@pytest.mark.asyncio
async def test_webhook_audio_merges_listener_duration_and_discards_duplicate():
    db = await _make_db()
    audio = await _webhook_audio_row(db, at=NOW)
    listener = await _listener_voice_row(db, at=NOW + timedelta(seconds=5))
    res = await coexist.merge_webhook_audio(db, PHONE, audio, NOW)
    assert res == {"duration_sec": 24, "listener_row_id": str(listener.id)}
    assert audio.meta["voice_duration_sec"] == 24
    assert audio.meta["voice_merged"] is True
    assert listener.status == "discarded"
    assert listener.meta["merged_into"] == "wamid.audio1"
    assert listener.meta["voice_merged"] is True
    await db.close()


@pytest.mark.asyncio
async def test_listener_voice_attaches_to_existing_webhook_row_and_stores_nothing():
    db = await _make_db()
    audio = await _webhook_audio_row(db, at=NOW)
    mid = await ingest_mod.ingest(
        db, channel="notif", key=f"notif:com.whatsapp.w4b:{PHONE}", name="করিম",
        body="Voice message (0:24)", ext_id="ext-9",
        meta={"voice_note": True, "voice_duration_sec": 24}, at=NOW + timedelta(seconds=5))
    assert mid is None  # merged: no second row, no second reply
    assert audio.meta["voice_duration_sec"] == 24
    assert audio.meta["voice_merged"] is True
    rows = (await db.execute(select(WaMessage))).scalars().all()
    assert len(rows) == 1
    await db.close()


@pytest.mark.asyncio
async def test_listener_voice_with_no_webhook_twin_is_stored_normally():
    db = await _make_db()
    mid = await ingest_mod.ingest(
        db, channel="notif", key=f"notif:com.whatsapp.w4b:{PHONE}", name="করিম",
        body="Voice message (0:24)", ext_id="ext-9",
        meta={"voice_note": True, "voice_duration_sec": 24}, at=NOW)
    assert mid is not None
    row = await db.get(WaMessage, mid)
    assert row.meta["voice_duration_sec"] == 24
    await db.close()


@pytest.mark.asyncio
async def test_voice_rows_too_far_apart_do_not_merge():
    db = await _make_db()
    audio = await _webhook_audio_row(db, at=NOW)
    listener = await _listener_voice_row(db, at=NOW + timedelta(seconds=3600))
    assert await coexist.merge_webhook_audio(db, PHONE, audio, NOW) is None
    assert "voice_duration_sec" not in (audio.meta or {})
    assert listener.status == "received"
    await db.close()


@pytest.mark.asyncio
async def test_second_listener_twin_is_not_merged_twice():
    db = await _make_db()
    audio = await _webhook_audio_row(db, at=NOW)
    await _listener_voice_row(db, at=NOW + timedelta(seconds=5))
    first = await coexist.merge_webhook_audio(db, PHONE, audio, NOW)
    assert first is not None
    assert await coexist.merge_webhook_audio(db, PHONE, audio, NOW) is None  # already merged_into
    await db.close()
