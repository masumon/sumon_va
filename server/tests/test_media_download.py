"""Phase 9 regression tests: media metadata + 7-day expiry persisted on arrival,
and the prompt-download path (bytes fetched, metadata only, storage OFF by default)."""
from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import wa_coexist as coexist
from app.assistant import wa_send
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


async def _message_row(db: AsyncSession) -> WaMessage:
    c = WaContact(phone="+8801700000001", name="করিম")
    db.add(c)
    await db.flush()
    m = WaMessage(contact_id=c.id, direction="in", wa_id="wamid.img1", kind="image",
                  body="[ছবি]", status="received", meta={"media_id": "mid-9"}, created_at=NOW)
    db.add(m)
    await db.flush()
    return m


def test_media_arrival_meta_records_7_day_expiry():
    meta = coexist.media_arrival_meta({}, "mid-9", "image", NOW)
    assert meta["media_id"] == "mid-9"
    assert meta["media_kind"] == "image"
    expires = datetime.fromisoformat(meta["media_expires_at"])
    assert expires - NOW == timedelta(days=7)


def test_media_storage_switch_defaults_off():
    assert coexist.media_storage_enabled({}) is False
    assert coexist.media_storage_enabled(None) is False
    assert coexist.media_storage_enabled({"coex": {"media_storage": True}}) is True


class _FakeSessionCM:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def __aenter__(self):
        return self.db

    async def __aexit__(self, *exc):
        return False


class _FakeSessionFactory:
    def __init__(self, db: AsyncSession):
        self.db = db

    def __call__(self):
        return _FakeSessionCM(self.db)


@pytest.mark.asyncio
async def test_download_records_metadata_only_and_no_storage_by_default(monkeypatch):
    db = await _make_db()
    row = await _message_row(db)
    await db.commit()

    async def fake_fetch(creds, media_id):
        assert media_id == "mid-9"
        return "image/jpeg", b"fake-image-bytes"

    monkeypatch.setattr(wa_send, "fetch_media", fake_fetch)
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", _FakeSessionFactory(db))
    res = await coexist.download_and_record_media("mid-9", row.id, {"token": "x", "phone_number_id": "1"})
    assert res["ok"] is True
    assert res["size"] == len(b"fake-image-bytes")
    assert res["storage"] == "off"
    assert row.meta["media_downloaded"] is True
    assert row.meta["media_size"] == len(b"fake-image-bytes")
    assert row.meta["media_mime"] == "image/jpeg"
    assert row.meta["media_sha256"] == hashlib.sha256(b"fake-image-bytes").hexdigest()
    assert "media_downloaded_at" in row.meta
    await db.close()


@pytest.mark.asyncio
async def test_download_failure_is_recorded_not_raised(monkeypatch):
    db = await _make_db()
    row = await _message_row(db)
    await db.commit()

    async def failing_fetch(creds, media_id):
        raise wa_send.SendError("ছবিটি আর পাওয়া যাচ্ছে না")

    monkeypatch.setattr(wa_send, "fetch_media", failing_fetch)
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", _FakeSessionFactory(db))
    res = await coexist.download_and_record_media("mid-9", row.id, {"token": "x", "phone_number_id": "1"})
    assert res["ok"] is False
    assert "media_download_failed" in (row.meta or {})
    await db.close()


@pytest.mark.asyncio
async def test_storage_on_without_bucket_records_not_configured(monkeypatch):
    db = await _make_db()
    row = await _message_row(db)
    await db.commit()
    monkeypatch.setattr(wa_send, "fetch_media", lambda c, m: _fake_fetch_ok())
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", _FakeSessionFactory(db))
    monkeypatch.delenv("VA_COEX_MEDIA_BUCKET", raising=False)
    res = await coexist.download_and_record_media("mid-9", row.id, {"token": "x", "phone_number_id": "1"},
                                                  allow_storage=True)
    assert res["ok"] is True
    assert res["storage"] == "not_configured"
    assert row.meta["media_storage"] == "not_configured"
    await db.close()


async def _fake_fetch_ok():
    return "image/jpeg", b"fake-image-bytes"


def test_message_payload_carries_media_expiry_mime_size():
    """অ্যাপ যাতে মেয়াদ-শেষ অবস্থা আগেই সৎভাবে দেখাতে পারে — meta-র তথ্যই পাঠানো হয়।"""
    from types import SimpleNamespace

    from app.api.v1.routes.wa_assistant import _message

    m = SimpleNamespace(
        id="m-1", wa_id="wamid.1", direction="in", kind="video", body=None,
        transcript="ভিডিওর কথা", status="received", reason=None, delivery=None,
        error=None, feedback=None, created_at=None, send_after=None,
        meta={"media_id": "mid-9", "media_expires_at": "2026-12-19T00:00:00+00:00",
              "media_mime": "video/mp4", "media_size": 12345},
    )
    out = _message(m)
    assert out["media_id"] == "mid-9"
    assert out["media_expires_at"] == "2026-12-19T00:00:00+00:00"
    assert out["media_mime"] == "video/mp4"
    assert out["media_size"] == 12345
    # পুরনো বার্তায় তথ্য না থাকলে None — বানানো মান নয়।
    m.meta = {}
    out = _message(m)
    assert out["media_expires_at"] is None and out["media_size"] is None
