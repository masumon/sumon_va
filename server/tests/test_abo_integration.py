"""ABO → Sumon VA integration receiver (spec Sumon_VA_ABO_Integration_Specification_BN.md, 2026-12-06).

A real FastAPI app over httpx ASGITransport + SQLite: no network, no ABO, no Meta. The owner-notify
background task is spied (alerts.push_owner), so the tests prove it fires — with the right priority —
only for genuinely new events. The webhook token used here is a test value, never the real one.
"""
from __future__ import annotations

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import integrations_abo as abo
from app.assistant import wa_config as wc
from app.assistant.channels import alerts
from app.core.database import get_db
from app.models.models import Notification, Setting
from app.models.wa import InboxCommand, WaContact

TOKEN = "ab" * 24  # 48 hex chars, the same shape as the generated token

ALERT = {"automation": "backup", "severity": "warning", "reason_bn": "টেস্ট: ব্যাকআপ ব্যর্থ হয়েছে",
         "action_bn": "টেস্ট বার্তা — কিছু করতে হবে না", "at": "2026-12-06T06:00:00+00:00"}
LEAD = {"type": "lead", "lead_id": "test-0001", "name": "টেস্ট লিড", "phone": "01000000000",
        "interest": "টেস্ট", "score": "hot", "summary_bn": "টেস্ট লিড — মুছে ফেলুন",
        "at": "2026-12-06T06:00:00+00:00"}
URL = f"/api/v1/integrations/abo/webhook/{TOKEN}"


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, Notification, WaContact, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


def make_client(Session, monkeypatch, calls: list):
    """The app under test + a push_owner spy recording (priority, summary, who)."""
    Sess, _ = Session

    async def spy(db, cfg, contact, d, label=None, open_path=None):
        calls.append({"priority": d.priority, "summary": d.summary, "who": contact.name, "label": label, "open_path": open_path})
        return True

    monkeypatch.setattr(alerts, "push_owner", spy)
    monkeypatch.setattr(abo, "AsyncSessionLocal", Sess)  # the background task's own session → test DB

    app = FastAPI()
    app.include_router(abo.router, prefix="/api/v1")

    async def _db():
        async with Sess() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def seed_token(Session):
    Sess, _ = Session
    async with Sess() as s:
        await wc.save_abo_secrets(s, {"webhook_token": TOKEN})


async def rows(Session, type_: str):
    Sess, _ = Session
    async with Sess() as s:
        return (await s.execute(select(Notification).where(Notification.type == type_))).scalars().all()


@pytest.mark.asyncio
async def test_alert_stored_with_bangla_text_and_owner_notified(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(URL, json=ALERT)
    assert r.status_code == 200 and r.json() == {"ok": True}
    got = await rows(Session, abo.ALERT_TYPE)
    assert len(got) == 1
    n = got[0]
    assert n.severity == "warning"
    assert n.title == "⚠️ ABO-র নিজে চলা কাজে সমস্যা — তথ্যের কপি (Drive)"
    assert "কেন: টেস্ট: ব্যাকআপ ব্যর্থ হয়েছে" in n.body
    assert "করণীয়: টেস্ট বার্তা — কিছু করতে হবে না" in n.body
    assert "সময়: 2026-12-06T06:00:00+00:00" in n.body
    assert n.meta["payload"] == ALERT and n.meta["automation"] == "backup" and n.is_read is False
    # background notify fired once, at normal priority for a warning, with the full Bangla text
    assert len(calls) == 1 and calls[0]["priority"] == abo.PRIO_WARNING
    assert calls[0]["open_path"] == "alerts"  # tap lands in the notification centre
    assert calls[0]["who"] == "ABO Enterprise" and "⚠️ ABO-র নিজে চলা কাজে সমস্যা" in calls[0]["summary"]


@pytest.mark.asyncio
async def test_critical_alert_notifies_at_urgent_priority(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(URL, json={**ALERT, "automation": "database", "severity": "critical"})
    assert r.status_code == 200
    got = await rows(Session, abo.ALERT_TYPE)
    assert len(got) == 1 and got[0].severity == "critical"
    assert "তথ্যভাণ্ডারের সংযোগ" in got[0].title
    assert len(calls) == 1 and calls[0]["priority"] == abo.PRIO_CRITICAL


@pytest.mark.asyncio
async def test_lead_stored_with_bangla_text_and_owner_notified(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(URL, json=LEAD)
    assert r.status_code == 200
    got = await rows(Session, abo.LEAD_TYPE)
    assert len(got) == 1
    n = got[0]
    assert n.title == "🔥 নতুন হট লিড — টেস্ট লিড (01000000000)"
    assert "আগ্রহ: টেস্ট" in n.body and "টেস্ট লিড — মুছে ফেলুন" in n.body
    assert n.meta["lead_id"] == "test-0001" and n.meta["payload"] == LEAD
    assert len(calls) == 1 and calls[0]["priority"] == abo.PRIO_LEAD


@pytest.mark.asyncio
async def test_duplicate_lead_id_creates_no_second_row_and_no_second_notify(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        assert (await client.post(URL, json=LEAD)).status_code == 200
        assert (await client.post(URL, json=LEAD)).status_code == 200  # ABO re-sent the same lead
    assert len(await rows(Session, abo.LEAD_TYPE)) == 1
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_realert_resurfaces_existing_row_instead_of_spamming(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        assert (await client.post(URL, json=ALERT)).status_code == 200
        # the owner has seen (read) the first alert; the problem persists, ABO re-alerts 6h later
        Sess, _ = Session
        async with Sess() as s:
            row = (await s.execute(select(Notification))).scalars().one()
            row.is_read = True
            await s.commit()
        again = {**ALERT, "reason_bn": "এখনো ব্যর্থ", "at": "2026-12-06T12:00:00+00:00"}
        assert (await client.post(URL, json=again)).status_code == 200
    got = await rows(Session, abo.ALERT_TYPE)
    assert len(got) == 1  # still ONE row — resurfaced, not duplicated
    n = got[0]
    assert n.is_read is False and "এখনো ব্যর্থ" in n.body and n.meta["repeats"] == 2
    assert len(calls) == 1  # the owner is not alarmed a second time for the same problem


@pytest.mark.asyncio
async def test_wrong_token_is_404_and_stores_nothing(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(f"/api/v1/integrations/abo/webhook/{'cd' * 24}", json=ALERT)
        r2 = await client.post("/api/v1/integrations/abo/webhook/short", json=LEAD)
    assert r.status_code == 404 and r2.status_code == 404
    assert not await rows(Session, abo.ALERT_TYPE) and not await rows(Session, abo.LEAD_TYPE)
    assert not calls


@pytest.mark.asyncio
async def test_no_token_configured_is_404(Session, monkeypatch):
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(URL, json=ALERT)  # nobody has generated a token yet
    assert r.status_code == 404
    assert not await rows(Session, abo.ALERT_TYPE) and not calls


@pytest.mark.asyncio
async def test_invalid_json_is_400(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(URL, content=b"{not json", headers={"Content-Type": "application/json"})
        r2 = await client.post(URL, json=["not", "an", "object"])
        r3 = await client.post(URL, json={"type": "lead", "name": "আইডি ছাড়া লিড"})
    assert r.status_code == 400 and r2.status_code == 400 and r3.status_code == 400
    assert not await rows(Session, abo.ALERT_TYPE) and not await rows(Session, abo.LEAD_TYPE)
    assert not calls


@pytest.mark.asyncio
async def test_unknown_automation_key_shows_the_key_itself(Session, monkeypatch):
    await seed_token(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        r = await client.post(URL, json={**ALERT, "automation": "brand_new_key"})
    assert r.status_code == 200
    got = await rows(Session, abo.ALERT_TYPE)
    assert len(got) == 1 and "brand_new_key" in got[0].title


@pytest.mark.asyncio
async def test_status_endpoint_generates_token_counts_events_and_keeps_token_secret(Session, monkeypatch):
    Sess, _ = Session
    async with Sess() as s:
        res = await abo.abo_integration_status("owner", s)
    d = res.data
    assert d["configured"] is True and d["total"] == 0 and d["unread"] == 0 and d["last_received_at"] is None
    url = d["webhook_url"]
    assert url.startswith("https://va-api.aboenterprise.com/api/v1/integrations/abo/webhook/")
    token = url.rsplit("/", 1)[-1]
    assert len(token) == 48  # secrets.token_hex(24)

    # the token lives ONLY in the encrypted secrets row — never in any plain settings row
    async with Sess() as s:
        plain = " ".join(r.value or "" for r in (await s.execute(select(Setting))).scalars().all() if not r.is_secret)
        assert token not in plain
        assert (await wc.get_abo_secrets(s)).get("webhook_token") == token

    # events sent to the generated URL are counted by the same status endpoint
    calls: list = []
    path = "/api/v1" + url.split("va-api.aboenterprise.com", 1)[-1].removeprefix("/api/v1")
    async with make_client(Session, monkeypatch, calls) as client:
        assert (await client.post(path, json=ALERT)).status_code == 200
        assert (await client.post(path, json=LEAD)).status_code == 200
    async with Sess() as s:
        d2 = (await abo.abo_integration_status("owner", s)).data
    assert d2["total"] == 2 and d2["unread"] == 2 and d2["last_received_at"]
    assert d2["webhook_url"] == url  # stable: the token is generated once, not per call
