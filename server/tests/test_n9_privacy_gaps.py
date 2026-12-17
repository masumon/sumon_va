"""Step 1 (N9) — close family/personal media & text cloud-AI privacy gaps (§4.2-8 & §7ক-5)."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import ai_hub as hub
from app.assistant import media_store, privacy, wa_brain, wa_flow
from app.assistant import wa_coexist as coexist
from app.assistant import wa_send
from app.core.config import settings
from app.core.database import Base
from app.models.models import Setting
from app.models.wa import WaContact, WaMessage


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(
            lambda s: Base.metadata.create_all(
                s, tables=[Setting.__table__, WaContact.__table__, WaMessage.__table__]
            )
        )
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


class _CM:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def __aenter__(self) -> AsyncSession:
        return self.db

    async def __aexit__(self, *exc) -> bool:
        return False


@pytest.fixture
def hub_ready(monkeypatch):
    async def no_load(db, force=False):
        return None

    async def no_flush(force=False):
        return None

    monkeypatch.setattr(hub, "_load", no_load)
    monkeypatch.setattr(hub, "_flush_stats", no_flush)
    hub._rest.clear()
    hub._quota.clear()
    hub._exact_cache.clear()
    hub._semantic_cache.clear()
    hub._media_cache.clear()
    hub._audit_mem.clear()
    hub._state.update(
        conns=[
            {
                "id": "c_vis",
                "provider": "gemini",
                "label": "Gemini",
                "key": "AIza" + "x" * 24,
                "base_url": "",
                "auth": "header",
                "enabled": True,
                "tier": "free",
                "status": "ok",
                "note": "",
                "models": [{"id": "gemini-2.5-flash", "vision": True, "score": 3, "ms": 200}],
            }
        ],
        prefs=dict(hub.DEFAULT_PREFS),
        stats=hub._fresh_stats(),
    )
    return hub._state


@pytest.mark.asyncio
async def test_family_media_helpers_cannot_bypass_hub_when_switches_off(hub_ready, monkeypatch):
    """_describe_bytes, _describe_media_wa, _transcribe_bytes and brain.polish must NEVER call a cloud provider
    for a family contact when both family_ai and private_voice are off — even if invoked inside CALL_CONTEXT."""
    called = []

    async def forbidden_call(*a, **k):
        called.append((a, k))
        return "should never happen"

    monkeypatch.setattr(hub, "_call", forbidden_call)
    cfg = {"ai": {"enabled": True, "voice": True, "family_ai": False, "private_voice": False}}

    tok = privacy.set_call_context(
        is_family=True, is_private=True, family_ai=False, private_voice=False, category="family", message_id="m_fam_1"
    )
    try:
        assert await wa_flow._describe_bytes(None, cfg, "image/jpeg", b"img", "image", "আম্মার ছবি") is None
        assert await wa_flow._transcribe_bytes(None, cfg, b"ogg", "audio/ogg") == (None, "")
        assert await wa_brain.polish(None, cfg, "জি আচ্ছা", {"tone": "warm", "address": "আম্মা"}) == "জি আচ্ছা"
        # Even a raw ai_hub.run call with no kwargs inside CALL_CONTEXT is caught by the N9 floor:
        with pytest.raises(hub.HubError):
            await hub.run(None, "vision", "sys", "Analyze.", images=[("image/jpeg", b"img")])
        assert hub._audit_mem[-1]["event"] == "blocked_family_media"
    finally:
        privacy.CALL_CONTEXT.reset(tok)

    assert called == []


@pytest.mark.asyncio
async def test_private_voice_allows_masked_uncached_media_but_still_blocks_family_text(hub_ready, monkeypatch):
    """With private_voice=True and family_ai=False:
    1) Family media captions have PII pseudonymized before reaching the provider.
    2) Returned family media descriptions have cards/NIDs/OTPs/passports masked.
    3) Nothing is written to _media_cache / _exact_cache / _semantic_cache.
    4) Family TEXT calls (no images/audio) remain strictly blocked (`blocked_tier0`)."""
    seen_prompts: list[str] = []

    async def fake_call(conn, model, system, user, **kw):
        seen_prompts.append(user)
        return "পাসপোর্ট A12345678 এবং কার্ড 4111 1111 1111 1111 ও OTP 654321 দেখা যাচ্ছে"

    async def fake_fetch_media(_creds, _mid):
        return "image/jpeg", b"family-photo"

    async def fake_secrets(_db):
        return {"token": "t", "phone_number_id": "1"}

    monkeypatch.setattr(hub, "_call", fake_call)
    monkeypatch.setattr(wa_send, "fetch_media", fake_fetch_media)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", fake_secrets)

    db = await _make_db()
    cfg = {"ai": {"enabled": True, "voice": True, "family_ai": False, "private_voice": True}}
    names_tok = privacy.NAMES.set(("রহিমা বেগম",))
    ctx_tok = privacy.set_call_context(
        is_family=True, is_private=True, family_ai=False, private_voice=True, category="family", message_id="m_fam_2"
    )
    try:
        desc = await wa_flow._describe_media_wa(
            db, cfg, "mid-fam-pic", "image", "রহিমা বেগম 01711223344 পাঠিয়েছেন"
        )
        assert desc is not None
        # Outbound prompt pseudonymized name + phone:
        assert seen_prompts and "রহিমা বেগম" not in seen_prompts[0] and "01711223344" not in seen_prompts[0]
        # Inbound description masked passport, card and OTP:
        assert "A12345678" not in desc and "••••678" in desc
        assert "4111 1111 1111 1111" not in desc and "••••1111" in desc
        assert "654321" not in desc
        # Zero plaintext caching for private/family media:
        assert hub._media_cache == {}
        assert hub._exact_cache == {}
        assert hub._semantic_cache == []
        # Family TEXT (no media) is STILL blocked when family_ai=False even though private_voice=True:
        with pytest.raises(hub.HubError):
            await hub.run(None, "chat", "sys", "আম্মা কেমন আছেন?")
        assert hub._audit_mem[-1]["event"] == "blocked_tier0"
    finally:
        privacy.CALL_CONTEXT.reset(ctx_tok)
        privacy.NAMES.reset(names_tok)
        await db.close()


@pytest.mark.asyncio
async def test_separate_family_cloudinary_vault_and_coexist_routing(monkeypatch):
    """Family contacts route media to the dedicated FAMILY_CLOUDINARY_* account (or sumon_va_family/ vault)
    while business contacts keep using the standard sumon_va/ folder."""
    for k, v in (
        ("CLOUDINARY_CLOUD_NAME", "biz_cloud"),
        ("CLOUDINARY_API_KEY", "111"),
        ("CLOUDINARY_API_SECRET", "biz_sec"),
        ("FAMILY_CLOUDINARY_CLOUD_NAME", "fam_cloud"),
        ("FAMILY_CLOUDINARY_API_KEY", "222"),
        ("FAMILY_CLOUDINARY_API_SECRET", "fam_sec"),
    ):
        monkeypatch.setattr(settings, k, v)

    assert media_store.public_id_for("m1", is_family=False) == "sumon_va/m1"
    assert media_store.public_id_for("m1", is_family=True) == "sumon_va_family/m1"

    fam_arc = {"pid": "sumon_va_family/m1", "rt": "image", "fmt": "jpg", "ver": "99", "vault": "family", "dedicated_cloud": True}
    biz_arc = {"pid": "sumon_va/m1", "rt": "image", "fmt": "jpg", "ver": "99"}
    assert "res.cloudinary.com/fam_cloud/image/authenticated/" in media_store.delivery_url(fam_arc)
    assert "res.cloudinary.com/biz_cloud/image/authenticated/" in media_store.delivery_url(biz_arc)

    db = await _make_db()
    c_fam = WaContact(phone="+8801700000099", name="মা", is_family=True, category="family")
    db.add(c_fam)
    await db.flush()
    row = WaMessage(
        contact_id=c_fam.id,
        direction="in",
        wa_id="wamid.fam1",
        kind="image",
        body="[ছবি]",
        status="received",
        meta={"media_id": "mid-fam-vault"},
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    await db.commit()

    uploaded_calls = []

    async def fetch_ok(creds, mid):
        return "image/jpeg", b"fam-bytes"

    async def fake_upload(raw, mime, mid, *, is_family=False):
        uploaded_calls.append((mid, is_family))
        return {"pid": "sumon_va_family/mid-fam-vault", "rt": "image", "fmt": "jpg", "ver": "1", "vault": "family", "dedicated_cloud": True}

    monkeypatch.setattr(wa_send, "fetch_media", fetch_ok)
    monkeypatch.setattr(media_store, "upload", fake_upload)
    monkeypatch.setattr("app.core.database.AsyncSessionLocal", lambda: _CM(db))

    res = await coexist.download_and_record_media("mid-fam-vault", row.id, {"token": "x", "phone_number_id": "1"}, keep_copy=True)
    assert res["ok"] and res["storage"] == "cloudinary_family"
    assert uploaded_calls == [("mid-fam-vault", True)]
    assert row.meta["media_archive"]["vault"] == "family"
    await db.close()
