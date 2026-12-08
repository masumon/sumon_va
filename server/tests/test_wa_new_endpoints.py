"""The 3 endpoints the app UI already expects (Phase 0/1/3/7 follow-ups):
GET /admin/wa/privacy/ai-audit, GET /admin/wa/digest/latest and
PATCH /admin/wa/contacts/{id}/profile.

A real FastAPI app over httpx ASGITransport + SQLite: no network, no Meta.
Auth is overridden at the dependency level (the same owner_or_device
callables the routes use), so the tests prove the handlers, not the login.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import wa_assistant as wa
from app.assistant import privacy
from app.core.database import get_db
from app.models.models import ActivityLog, Setting
from app.models.wa import WaContact, WaTask

ADMIN_ID = "00000000-0000-0000-0000-000000000000"


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, WaContact, WaTask, ActivityLog):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


def make_client(Session):
    Sess, _ = Session
    app = FastAPI()
    app.include_router(wa.router, prefix="/api/v1")

    async def _db():
        async with Sess() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    # Auth: override the exact owner_or_device dependency objects the routes
    # were built with. They live in the endpoint signatures' defaults
    # (`_a: str = Depends(owner_or_device(OWNER))`), not in route.dependencies.
    import inspect

    from fastapi.params import Depends as _Depends

    for route in wa.router.routes:
        endpoint = getattr(route, "endpoint", None)
        if endpoint is None:
            continue
        for param in inspect.signature(endpoint).parameters.values():
            default = param.default
            if isinstance(default, _Depends):
                fn = default.dependency
                if getattr(fn, "_abo_required_permission", None) == "wa.manage":
                    app.dependency_overrides[fn] = lambda: ADMIN_ID
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


def _now_iso(days_ago: float = 0.0) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat(timespec="seconds")


async def _seed_audit(Session, entries: list[dict]):
    Sess, _ = Session
    async with Sess() as s:
        s.add(Setting(key=privacy.AI_AUDIT_KEY, value=json.dumps(entries, ensure_ascii=False),
                      data_type="json", is_secret=False, is_editable=False))
        await s.commit()


async def _seed_contact(Session, **kw) -> uuid.UUID:
    Sess, _ = Session
    base = dict(phone="8801700000001", channel="sms", name="রহিম", category="personal",
                state="assistant", priority=5, unread=0, is_family=False, is_blocked=False)
    base.update(kw)
    async with Sess() as s:
        c = WaContact(**base)
        s.add(c)
        await s.commit()
        return c.id


# ── GET /admin/wa/privacy/ai-audit ────────────────────────────────────────────

@pytest.mark.asyncio
async def test_ai_audit_maps_stored_entries_and_filters_by_days(Session):
    entries = [
        privacy.audit_entry(provider="gemini", tier=1, pseudonymized=True, message_id="m1", now=_now_iso(1)),
        privacy.audit_entry(provider="mistral", tier=2, pseudonymized=False, message_id="m2", now=_now_iso(2)),
        privacy.audit_entry(provider="gemini", tier=0, pseudonymized=True, message_id="m3", now=_now_iso(10)),  # too old for days=7
        privacy.audit_entry(provider="brain", tier=0, pseudonymized=False, message_id="m4",
                            event="stayed_silent:quiet_hours", now=_now_iso(0)),  # silence log, not an AI call
        privacy.audit_entry(provider="blocked", tier=0, pseudonymized=False, message_id="m5",
                            event="blocked_tier0", now=_now_iso(0)),
    ]
    await _seed_audit(Session, entries)
    async with make_client(Session) as client:
        r = await client.get("/api/v1/admin/wa/privacy/ai-audit?days=7")
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["days"] == 7 and data["total"] == 3
    by_provider = {it["provider"]: it for it in data["items"]}
    assert by_provider["gemini"]["tier"] == "tier1-masked" and by_provider["gemini"]["pseudonymized"] is True
    assert by_provider["mistral"]["tier"] == "tier2-pass" and by_provider["mistral"]["pseudonymized"] is False
    assert by_provider["blocked"]["tier"] == "tier0-local"
    # The stored log never recorded content, a model or a char count — the
    # endpoint must not invent them.
    for it in data["items"]:
        assert it["model"] is None and it["chars"] == 0 and it["kind"] == "chat"
        assert "body" not in it and "text" not in it and "content" not in it
    assert data["items"][0]["at"] >= data["items"][-1]["at"]  # newest first


@pytest.mark.asyncio
async def test_ai_audit_empty_when_no_log(Session):
    async with make_client(Session) as client:
        r = await client.get("/api/v1/admin/wa/privacy/ai-audit")
    assert r.status_code == 200
    assert r.json()["data"] == {"days": 7, "total": 0, "items": []}


# ── GET /admin/wa/digest/latest ──────────────────────────────────────────────

@pytest.mark.asyncio
async def test_digest_latest_counts_waiting_and_tasks_and_cost_note(Session):
    urgent_id = await _seed_contact(Session, phone="8801700000002", name="জরুরি বন্ধু", priority=1,
                                    unread=3, need="টাকা পাঠাতে হবে", category="business")
    await _seed_contact(Session, phone="8801700000003", name="স্ত্রী", priority=2, unread=1,
                        is_family=True, need="গোপন কথা", category="personal")
    await _seed_contact(Session, phone="8801700000004", name="স্প্যাম", priority=5, unread=9, category="spam")
    await _seed_contact(Session, phone="8801700000005", name="শেষ", priority=5, unread=2, state="done")
    Sess, _ = Session
    async with Sess() as s:
        s.add(WaTask(title="বিল দেওয়া", due_at=datetime.now(timezone.utc) + timedelta(hours=2),
                     is_done=False, source="confirmed", contact_id=urgent_id))
        s.add(WaTask(title="প্রস্তাবিত কাজ", due_at=datetime.now(timezone.utc) + timedelta(hours=2),
                     is_done=False, source="proposed", contact_id=urgent_id))
        s.add(WaTask(title="শেষ কাজ", due_at=datetime.now(timezone.utc) + timedelta(hours=2),
                     is_done=True, source="confirmed", contact_id=urgent_id))
        await s.commit()
    async with make_client(Session) as client:
        r = await client.get("/api/v1/admin/wa/digest/latest")
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["time"] == "08:00" and data["at"] is None
    text = "\n".join(data["lines"])
    assert "২ জন উত্তরের অপেক্ষায়" in text and "জরুরি ২ জন" in text  # spam + done excluded
    assert "জরুরি বন্ধু: টাকা পাঠাতে হবে" in text
    assert "স্ত্রী" in text and "গোপন কথা" not in text  # family: name only, never their words
    assert "স্প্যাম" not in text and "প্রস্তাবিত কাজ" not in text and "শেষ কাজ" not in text
    assert "বিল দেওয়া" in text
    assert "ফ্রি বাকি আনুমানিক" in data["cost_note"] and "আনুমানিক খরচ" in data["cost_note"]


@pytest.mark.asyncio
async def test_digest_latest_empty_when_nothing_waiting(Session):
    async with make_client(Session) as client:
        r = await client.get("/api/v1/admin/wa/digest/latest")
    assert r.status_code == 200
    assert r.json()["data"]["lines"] == []


# ── PATCH /admin/wa/contacts/{id}/profile ────────────────────────────────────

FULL = {"lang": "sylheti", "tone": "warm", "reply_length": "detailed",
        "address": "ভাই", "sensitive_topics": ["money", "family"], "reply_timing": "later"}


@pytest.mark.asyncio
async def test_profile_patch_saves_app_fields_and_syncs_teach_store(Session):
    cid = await _seed_contact(Session, calls_him="রহিম ভাই")
    async with make_client(Session) as client:
        r = await client.patch(f"/api/v1/admin/wa/contacts/{cid}/profile", json=FULL)
    assert r.status_code == 200, r.text
    assert r.json()["message"] == "প্রোফাইল সংরক্ষণ হয়েছে"
    Sess, _ = Session
    async with Sess() as s:
        c = await s.get(WaContact, cid)
        assert c.calls_him == "রহিম ভাই"  # address lives in profile only; calls_him is the app's separate call
        assert c.profile["lang"] == "sylheti" and c.profile["tone"] == "warm"
        assert c.profile["reply_length"] == "detailed" and c.profile["address"] == "ভাই"
        assert c.profile["sensitive_topics"] == ["money", "family"] and c.profile["reply_timing"] == "later"
        row = (await s.execute(select(Setting).where(Setting.key == "va_person_profiles"))).scalar_one_or_none()
    stored = json.loads(row.value)
    assert len(stored) == 1 and stored[0]["contact_id"] == str(cid)
    assert stored[0]["language"] == "sylheti" and stored[0]["style"] == "detailed" and stored[0]["timing"] == "later"


@pytest.mark.asyncio
async def test_profile_patch_partial_merge_keeps_other_fields(Session):
    cid = await _seed_contact(Session, profile={"lang": "bn", "tone": "short", "address": "আপা"})
    async with make_client(Session) as client:
        r = await client.patch(f"/api/v1/admin/wa/contacts/{cid}/profile", json={"tone": "formal"})
    assert r.status_code == 200
    Sess, _ = Session
    async with Sess() as s:
        c = await s.get(WaContact, cid)
    assert c.profile == {"lang": "bn", "tone": "formal", "address": "আপা"}


@pytest.mark.asyncio
async def test_profile_patch_rejects_politics_and_unknown_topics(Session):
    cid = await _seed_contact(Session)
    async with make_client(Session) as client:
        r = await client.patch(f"/api/v1/admin/wa/contacts/{cid}/profile", json={"address": "রাজনীতি নিয়ে বলো"})
        assert r.status_code == 400 and "রাজনৈতিক" in r.json()["detail"]
        r = await client.patch(f"/api/v1/admin/wa/contacts/{cid}/profile", json={"sensitive_topics": ["politics"]})
        assert r.status_code == 400
        r = await client.patch(f"/api/v1/admin/wa/contacts/{cid}/profile", json={"tone": "rude"})
        assert r.status_code == 422
        r = await client.patch(f"/api/v1/admin/wa/contacts/{cid}/profile", json={})
    assert r.status_code == 200 and r.json()["message"] == "কিছু বদলানো হয়নি"
    Sess, _ = Session
    async with Sess() as s:
        c = await s.get(WaContact, cid)
    assert not c.profile  # the rejected saves stored nothing


@pytest.mark.asyncio
async def test_profile_patch_unknown_contact_404(Session):
    async with make_client(Session) as client:
        r = await client.patch(f"/api/v1/admin/wa/contacts/{uuid.uuid4()}/profile", json={"tone": "warm"})
    assert r.status_code == 404 and r.json()["detail"] == "ব্যক্তি পাওয়া যায়নি"
