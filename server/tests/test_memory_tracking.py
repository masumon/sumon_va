"""Memory + Tracking: per-person decisions (recall, never training data),
one honest status per task, and the cron hook that leaves one local note
per stuck/overdue task — never a push, never a message to anyone.

Pure-function tests + async DB tests (SQLite in-memory) + HTTP tests over
httpx ASGITransport with auth overridden at the dependency level.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import memory_tracking as mt_routes
from app.assistant import memory_tracking as mt
from app.core.database import get_db
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import WaContact, WaTask

ADMIN_ID = "00000000-0000-0000-0000-000000000000"
NOW = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaTask):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


async def _person(s, name, phone, **kw):
    base = dict(phone=phone, channel="whatsapp", name=name, category="business", priority=5, mode="inherit",
                state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    base.update(kw)
    c = WaContact(**base)
    s.add(c)
    await s.flush()
    return c


async def _task(s, title, contact=None, due=None, done=False, source="manual"):
    t = WaTask(contact_id=contact.id if contact else None, title=title, due_at=due, is_done=done, source=source)
    s.add(t)
    await s.flush()
    return t


def _wcfg_key():
    from app.assistant import wa_config
    return wa_config.SCOPES["app"]  # one main settings row since 2026-12-22


async def _enable(s):
    s.add(Setting(key=_wcfg_key(), value=json.dumps({"enabled": True})))
    await s.commit()


# ── decisions (pure) ────────────────────────────────────────────────────────

def test_add_decision_dedupes_and_caps():
    prof, d, why = mt.add_decision(None, "আগামী সপ্তাহে দোকানে দেখা করব", now=NOW)
    assert d and why == "" and d["status"] == "open"
    prof2, d2, why2 = mt.add_decision(prof, "আগামী সপ্তাহে দোকানে দেখা করব!", now=NOW)
    assert d2 is None and "আগেই আছে" in why2
    assert prof2 == prof
    prof3, d3, why3 = mt.add_decision(None, "না", now=NOW)
    assert d3 is None and why3 == "খুব ছোট"


def test_complete_and_remove_decision():
    prof, d, _ = mt.add_decision(None, "দাম নিয়ে পরে কথা হবে", now=NOW)
    prof, done = mt.complete_decision(prof, d["id"], now=NOW)
    assert done and done["status"] == "done" and done["done_at"] is not None
    prof, gone = mt.complete_decision(prof, d["id"], now=NOW)
    assert gone is None  # already done: cannot complete twice
    prof, removed = mt.remove_decision(prof, d["id"])
    assert removed and mt.decisions_of(prof) == []
    _, removed2 = mt.remove_decision(prof, "nope")
    assert removed2 is False


# ── privacy: memory is recall, never training ───────────────────────────────

def test_ai_rules_same_person_only_and_never_training():
    class C:
        id = uuid.uuid4()
        is_family = True
        category = "family"

    c = C()
    ok, _ = mt.ai_context_allowed(c, c.id)
    assert ok is True
    ok2, why2 = mt.ai_context_allowed(c, uuid.uuid4())
    assert ok2 is False and "আরেকজনের" in why2
    ok3, why3 = mt.ai_training_allowed(c)
    assert ok3 is False and "কখনো" in why3
    plain = C()
    plain.is_family = False
    plain.category = "business"
    ok4, why4 = mt.ai_training_allowed(plain)
    assert ok4 is False and "শেখার উপাদান নয়" in why4


# ── tracking statuses (pure) ────────────────────────────────────────────────

class _T:
    def __init__(self, due=None, done=False, cid=None, source="manual"):
        self.id = uuid.uuid4()
        self.title = "কাজ"
        self.due_at = due
        self.is_done = done
        self.source = source
        self.contact_id = cid


def test_task_status_boundaries():
    assert mt.task_status(_T(done=True), NOW) == "done"
    assert mt.task_status(_T(due=NOW - timedelta(days=8)), NOW) == "stuck"
    assert mt.task_status(_T(due=NOW - timedelta(days=7)), NOW) == "overdue"  # exactly 7 days: not yet stuck
    assert mt.task_status(_T(due=NOW - timedelta(hours=1)), NOW) == "overdue"
    assert mt.task_status(_T(due=NOW + timedelta(hours=23)), NOW) == "due_soon"
    assert mt.task_status(_T(due=NOW + timedelta(days=3)), NOW) == "open"
    assert mt.task_status(_T(due=None), NOW) == "no_due"
    # Abandoned is closed, not open work — even a long-overdue one is never "stuck".
    assert mt.task_status(_T(due=NOW - timedelta(days=30), source="abandoned"), NOW) == "abandoned"


def test_tracking_overview_counts_match_lists():
    rahim_id, karim_id = uuid.uuid4(), uuid.uuid4()
    rows = [(_T(due=NOW - timedelta(days=9), cid=rahim_id), "রহিম"),
            (_T(due=NOW - timedelta(days=2), cid=rahim_id), "রহিম"),
            (_T(due=NOW + timedelta(hours=5), cid=karim_id), "করিম"),
            (_T(due=NOW + timedelta(days=4)), None),
            (_T(due=None, cid=karim_id), "করিম"),
            (_T(done=True, cid=rahim_id), "রহিম"),
            (_T(due=NOW - timedelta(days=30), cid=rahim_id, source="abandoned"), "রহিম")]
    ov = mt.tracking_overview(rows, NOW)
    c = ov["counts"]
    assert (c["total"], c["stuck"], c["overdue"], c["due_soon"], c["open"], c["no_due"], c["done"], c["abandoned"]) == (7, 1, 1, 1, 1, 1, 1, 1)
    assert len(ov["lists"]["stuck"]) == c["stuck"] and len(ov["lists"]["overdue"]) == c["overdue"]
    assert len(ov["lists"]["due_soon"]) == c["due_soon"] and len(ov["lists"]["done"]) == c["done"]
    assert len(ov["lists"]["abandoned"]) == c["abandoned"]
    rahim = next(b for b in ov["by_contact"] if b["who"] == "রহিম")
    assert (rahim["open"], rahim["stuck"], rahim["overdue"], rahim["done"], rahim["abandoned"]) == (2, 1, 1, 1, 1)


# ── cron hook (DB) ──────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_check_tracking_silent_while_master_switch_off(Session):
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "8801711000020")
        await _task(s, "পুরোনো কাজ", c, due=NOW - timedelta(days=10))
        res = await mt.check_tracking(s, NOW)
        assert res == {"enabled": False, "checked": 0, "stuck": 0, "overdue": 0}
        assert (await s.execute(select(Notification))).scalars().all() == []


@pytest.mark.asyncio
async def test_check_tracking_one_note_per_task_per_stage_no_duplicates(Session):
    (mk, _engine) = Session
    async with mk() as s:
        await _enable(s)
        c = await _person(s, "রহিম", "8801711000020")
        stuck = await _task(s, "আটকে থাকা", c, due=NOW - timedelta(days=10))
        late = await _task(s, "দেরি", c, due=NOW - timedelta(days=2))
        await _task(s, "শিগগির", c, due=NOW + timedelta(hours=5))
        await _task(s, "শেষ", c, due=NOW - timedelta(days=3), done=True)
        # Closed (abandoned) and merely proposed tasks are never chased.
        await _task(s, "পরিত্যক্ত", c, due=NOW - timedelta(days=30), source="abandoned")
        await _task(s, "প্রস্তাব", c, due=NOW - timedelta(days=2), source="proposed")
        res = await mt.check_tracking(s, NOW)
        assert res == {"enabled": True, "checked": 3, "stuck": 1, "overdue": 1}
        notes = (await s.execute(select(Notification))).scalars().all()
        assert {n.type for n in notes} == {"tracking_stuck", "tracking_overdue"}
        assert notes[0].link == "/tracking"
        assert (notes[0].meta or {}).get("task_id") in (str(stuck.id), str(late.id))
        # Second minute: nothing new — one note per task per stage.
        res2 = await mt.check_tracking(s, NOW)
        assert res2 == {"enabled": True, "checked": 3, "stuck": 0, "overdue": 0}
        assert len((await s.execute(select(Notification))).scalars().all()) == 2


# ── HTTP ────────────────────────────────────────────────────────────────────

def make_client(Session):
    Sess, _ = Session
    app = FastAPI()
    app.include_router(mt_routes.router, prefix="/api/v1")

    async def _db():
        async with Sess() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    import inspect

    from fastapi.params import Depends as _Depends

    for route in mt_routes.router.routes:
        endpoint = getattr(route, "endpoint", None)
        if endpoint is None:
            continue
        for param in inspect.signature(endpoint).parameters.values():
            default = param.default
            if isinstance(default, _Depends):
                fn = default.dependency
                if getattr(fn, "_abo_required_permission", None) == "wa.manage":
                    app.dependency_overrides[fn] = lambda: ADMIN_ID
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


@pytest.mark.asyncio
async def test_http_tracking_overview_and_memory_endpoints(Session):
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "8801711000020")
        await _task(s, "আটকে থাকা", c, due=NOW - timedelta(days=10))
        await _task(s, "শেষ কাজ", c, due=NOW - timedelta(days=1), done=True)
        await s.commit()
        cid = str(c.id)
    async with make_client(Session) as cl:
        r = await cl.get("/api/v1/admin/wa/tracking")
        assert r.status_code == 200, r.text
        counts = r.json()["data"]["counts"]
        assert (counts["stuck"], counts["done"], counts["total"]) == (1, 1, 2)
        assert r.json()["data"]["lists"]["stuck"][0]["who"] == "রহিম"

        r = await cl.get(f"/api/v1/admin/wa/memory/{cid}")
        assert r.status_code == 200, r.text
        data = r.json()["data"]
        assert data["name"] == "রহিম" and data["counts"]["tasks_open"] == 1
        assert "শুধু এই মানুষের প্রসঙ্গে" in data["ai_note"] and "শেখার উপাদান নয়" in data["ai_note"]

        r = await cl.post(f"/api/v1/admin/wa/memory/{cid}/decisions", json={"text": "দাম নিয়ে পরে কথা হবে"})
        assert r.status_code == 200, r.text
        did = r.json()["data"]["id"]
        r = await cl.post(f"/api/v1/admin/wa/memory/{cid}/decisions", json={"text": "দাম নিয়ে পরে কথা হবে"})
        assert r.json()["data"] is None  # duplicate decision is refused
        r = await cl.post(f"/api/v1/admin/wa/memory/{cid}/decisions/{did}/done")
        assert r.status_code == 200, r.text
        r = await cl.get(f"/api/v1/admin/wa/memory/{cid}")
        assert r.json()["data"]["counts"] == {"facts": 0, "decisions_open": 0, "decisions_done": 1,
                                              "examples": 0, "tasks_open": 1, "tasks_done": 1}
        r = await cl.delete(f"/api/v1/admin/wa/memory/{cid}/decisions/{did}")
        assert r.status_code == 200, r.text
        r = await cl.get(f"/api/v1/admin/wa/memory/{cid}")
        assert r.json()["data"]["counts"]["decisions_done"] == 0
        r = await cl.get("/api/v1/admin/wa/memory/00000000-0000-0000-0000-000000000000")
        assert r.status_code == 404


@pytest.mark.asyncio
async def test_http_private_contact_decision_is_sealed_and_readable(Session):
    """A family contact's decision is stored sealed (like facts) and still
    reads back in plain words for the owner."""
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "আব্বা", "8801711000030", is_family=True, category="family")
        await s.commit()
        cid = str(c.id)
    async with make_client(Session) as cl:
        r = await cl.post(f"/api/v1/admin/wa/memory/{cid}/decisions", json={"text": "বাড়ির কথা পরে হবে"})
        assert r.status_code == 200, r.text
        r = await cl.get(f"/api/v1/admin/wa/memory/{cid}")
        assert r.json()["data"]["decisions"][0]["text"] == "বাড়ির কথা পরে হবে"
        assert "AI-কে শেখানো হয় না" in r.json()["data"]["ai_note"]
    async with mk() as s:
        stored = (await s.execute(select(WaContact).where(WaContact.id == uuid.UUID(cid)))).scalar_one()
        raw = (stored.profile or {}).get("decisions", [{}])[0].get("text", "")
        assert raw.startswith("enc1:") and "বাড়ির কথা" not in raw
