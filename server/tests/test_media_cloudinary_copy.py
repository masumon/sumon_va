"""Owner decision 2026-12-14 ("Cloudinary করুন"): a private copy of every WhatsApp voice/photo/video/file, so old
media still plays in the app after Meta's 7-day expiry."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import media_store
from app.assistant import wa_coexist as coexist
from app.assistant import wa_send
from app.core.config import settings
from app.core.database import Base
from app.models.models import Setting  # noqa: F401
from app.models.wa import WaContact, WaMessage


async def _db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda s: Base.metadata.create_all(s, tables=[Setting.__table__, WaContact.__table__, WaMessage.__table__]))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


class _CM:
    def __init__(self, db):
        self.db = db

    async def __aenter__(self):
        return self.db

    async def __aexit__(self, *exc):
        return False


def _keys(monkeypatch, on: bool = True):
    for k, v in (("CLOUDINARY_CLOUD_NAME", "demo"), ("CLOUDINARY_API_KEY", "123"), ("CLOUDINARY_API_SECRET", "abcd")):
        monkeypatch.setattr(settings, k, v if on else "")


def test_keep_copy_is_on_by_default_and_can_be_switched_off():
    assert coexist.media_keep_copy({}) is True
    assert coexist.media_keep_copy({"coex": {"keep_copy": False}}) is False


def test_resource_type_and_safe_public_id():
    assert media_store.resource_type("audio/ogg") == "video"
    assert media_store.resource_type("image/jpeg") == "image"
    assert media_store.resource_type("application/pdf") == "raw"
    assert media_store.public_id_for("12/../x y") == "sumon_va/12____x_y"


def test_signature_and_delivery_url_match_cloudinary_rules(monkeypatch):
    _keys(monkeypatch)
    # Values verified against the official cloudinary SDK (1.45) api_sign_request / cloudinary_url(sign_url=True).
    p = {"public_id": "sumon_va/x1", "timestamp": 1700000000, "type": "authenticated", "overwrite": "false"}
    import hashlib
    assert media_store.sign(p, "abcd") == hashlib.sha1(b"overwrite=false&public_id=sumon_va/x1&timestamp=1700000000&type=authenticatedabcd").hexdigest()
    assert media_store.delivery_url({"pid": "sumon_va/x1", "rt": "video", "fmt": "ogg", "ver": "1712"}) == \
        "https://res.cloudinary.com/demo/video/authenticated/s--e31OK4hq--/v1712/sumon_va/x1.ogg"


@pytest.mark.asyncio
async def test_no_keys_means_no_upload_attempt(monkeypatch):
    _keys(monkeypatch, on=False)
    assert media_store.configured() is False
    assert await media_store.upload(b"x", "audio/ogg", "m1") is None


@pytest.mark.asyncio
async def test_download_keeps_a_cloudinary_copy_and_records_it(monkeypatch):
    db = await _db()
    c = WaContact(phone="+8801700000002", name="রহিম")
    db.add(c)
    await db.flush()
    row = WaMessage(contact_id=c.id, direction="in", wa_id="wamid.v1", kind="audio", body="[ভয়েস]", status="received",
                    meta={"media_id": "mid-v1", "media_expires_at": "2026-12-21T10:00:00+00:00"}, created_at=datetime.now(timezone.utc))
    db.add(row)
    await db.commit()

    async def fetch_ok(creds, mid):
        return "audio/ogg", b"voice-bytes"

    async def fake_upload(raw, mime, mid):
        assert raw == b"voice-bytes" and mid == "mid-v1"
        return {"pid": "sumon_va/mid-v1", "rt": "video", "fmt": "ogg", "ver": "1", "mime": mime, "at": 1}

    monkeypatch.setattr(wa_send, "fetch_media", fetch_ok)
    monkeypatch.setattr(media_store, "upload", fake_upload)
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", lambda: _CM(db))
    res = await coexist.download_and_record_media("mid-v1", row.id, {"token": "x", "phone_number_id": "1"}, keep_copy=True)
    assert res["ok"] and res["storage"] == "cloudinary"
    assert row.meta["media_archive"]["pid"] == "sumon_va/mid-v1"

    # the app is told the file never runs out, so it still offers to play it
    from app.api.v1.routes.wa_assistant import _message
    assert _message(row)["media_expires_at"] is None

    # the lookup the media endpoint uses finds the stored copy by media_id
    found = (await db.execute(select(WaMessage).where(WaMessage.meta["media_id"].as_string() == "mid-v1"))).scalars().first()
    assert found is not None and found.meta["media_archive"]["rt"] == "video"
    await db.close()


@pytest.mark.asyncio
async def test_failed_copy_changes_nothing_else(monkeypatch):
    db = await _db()
    c = WaContact(phone="+8801700000003", name="করিম")
    db.add(c)
    await db.flush()
    row = WaMessage(contact_id=c.id, direction="in", wa_id="wamid.i1", kind="image", body="[ছবি]", status="received",
                    meta={"media_id": "mid-i1", "media_expires_at": "2026-12-21T10:00:00+00:00"}, created_at=datetime.now(timezone.utc))
    db.add(row)
    await db.commit()

    async def fetch_ok(creds, mid):
        return "image/jpeg", b"img"

    async def no_upload(raw, mime, mid):
        return None

    monkeypatch.setattr(wa_send, "fetch_media", fetch_ok)
    monkeypatch.setattr(media_store, "upload", no_upload)
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", lambda: _CM(db))
    res = await coexist.download_and_record_media("mid-i1", row.id, {"token": "x", "phone_number_id": "1"}, keep_copy=True)
    assert res["ok"] and res["storage"] == "off"
    assert "media_archive" not in row.meta
    from app.api.v1.routes.wa_assistant import _message
    assert _message(row)["media_expires_at"] == "2026-12-21T10:00:00+00:00"
    await db.close()
