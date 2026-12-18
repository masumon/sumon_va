"""Follow-up truth fixes (2026-12-11, server side, base 70291c7):

B1  smart-organize never confirms proposed tasks.
B2  clean-old marks stale tasks ABANDONED, never "done".
B3  digest/latest is app-scoped (config + task join).
B4  app digest BLUF gets the window-rescue list.
B5  digest day-slots are set only when a digest actually went out.
B6  overdue reminders never silently stop after 3 days.
B7  no invented "tomorrow 10:00" deadline.
B8  schedule-time parser needs an explicit time expression.
B9  promise detection keeps every promise in a message.
B10 brain-suggested tasks go through the proposed gate.
B12 queued-but-unsent is NOT an answer in thread_state.
+   unified GET /admin/wa/pending.
+   owner replying suggests "মনে হচ্ছে শেষ হয়েছে — নিশ্চিত করবেন?" instead of auto-closing tasks.
"""
from __future__ import annotations

import copy
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from fastapi import BackgroundTasks
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox, wa_assistant as wa
from app.assistant import assignments as asg
from app.assistant import promises as pr
from app.assistant import thread_state as ts
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow
from app.assistant.channels import alerts as al
from app.assistant.master_plan import outbound_jobs
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask, utcnow

DHAKA = timezone(timedelta(hours=6))
NOW = datetime(2026, 12, 11, 10, 0, tzinfo=DHAKA)


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


async def _person(s, name, phone, **kw):
    base = dict(phone=phone, channel="sms", name=name, category="business", priority=5, mode="inherit",
                state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    base.update(kw)
    c = WaContact(**base)
    s.add(c)
    await s.flush()
    return c


async def _add_task_columns(engine):
    async with engine.begin() as conn:
        for col, typ in (("status", "VARCHAR(12)"), ("progress", "TEXT"), ("blocker", "TEXT"), ("source_msg_id", "CHAR(32)"),
                         ("confidence", "VARCHAR(8)"), ("assigner_contact_id", "CHAR(32)"), ("updated_at", "DATETIME")):
            await conn.execute(text(f"ALTER TABLE wa_tasks ADD COLUMN {col} {typ}"))


# ── B12: queued is not an answer ─────────────────────────────────────────────

def test_queued_outbound_is_not_an_answer():
    now = datetime.now(timezone.utc)
    recent = [  # newest first, as assess() expects
        {"direction": "out", "status": "queued", "reason": "assistant", "body": "ভালো আছি", "created_at": now - timedelta(minutes=5), "id": "out1", "meta": {}},
        {"direction": "in", "status": "received", "body": "কেমন আছেন?", "created_at": now - timedelta(minutes=30), "id": "in1", "meta": {}},
    ]
    st = ts.assess(recent)
    assert st.status == "none" and st.unanswered == 1 and st.owner_replied is False  # queued ≠ answered: no answer found
    recent[0]["status"] = "sent"
    st = ts.assess(recent)
    assert st.status == "assistant_only" and st.owner_replied is False  # sent counts (assistant answered)


# ── B7 + B9: deadlines and multi-promise ─────────────────────────────────────

def test_no_deadline_is_invented_for_a_vague_promise():
    assert pr._due("দেখে বলছি", NOW) == (None, False)
    assert pr.detect_promise("দেখে বলছি", NOW)["due_at"] is None
    assert pr.detect_promise("কাল পাঠাব", NOW)["due_at"] == datetime(2026, 12, 12, 10, 0, tzinfo=DHAKA)


def test_all_promises_in_one_message_are_detected():
    found = pr.detect_promises("কাল টাকা পাঠাব, আর পরশু ফোন দেব", NOW)
    assert len(found) == 2
    assert found[0]["kind"] == "money" and found[1]["kind"] == "reply"
    assert found[0]["due_at"].day == 12 and found[1]["due_at"].day == 13
    assert len(pr.detect_promises("কাল পাঠাব। পরশু জানাব। আজই করে দিচ্ছি। কাল দেখা করব।", NOW)) == 3  # capped


@pytest.mark.asyncio
async def test_track_promise_creates_one_task_per_promise(Session):
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "sms:+8801711000010")
        await s.commit()
        first = await pr.track_promise(s, c, "কাল টাকা পাঠাব, আর পরশু ফোন দেব", NOW)
        assert first is not None and first.title.startswith("রহিম: টাকা দেওয়া:")
        titles = [t for (t,) in (await s.execute(select(WaTask.title))).all()]
        assert len(titles) == 2 and any("জানানো:" in t or "ফোন" in t for t in titles)
        assert await pr.track_promise(s, c, "কাল টাকা পাঠাব, আর পরশু ফোন দেব", NOW) is None  # no duplicates


# ── B8: schedule-time parser ─────────────────────────────────────────────────

def test_schedule_parser_ignores_bare_numbers():
    assert outbound_jobs.parse_schedule_time_dhaka("2 জনকে কাল কল করো", NOW) is None
    assert outbound_jobs.parse_schedule_time_dhaka("5 জনকে জানাও", NOW) is None
    assert outbound_jobs.parse_schedule_time_dhaka("কাল কল করো", NOW) is None


def test_schedule_parser_accepts_explicit_times():
    assert outbound_jobs.parse_schedule_time_dhaka("কাল সকাল ১০টায় কল করো", NOW) == datetime(2026, 12, 12, 10, 0, tzinfo=DHAKA)
    assert outbound_jobs.parse_schedule_time_dhaka("আগামীকাল 10:30", NOW) == datetime(2026, 12, 12, 10, 30, tzinfo=DHAKA)
    assert outbound_jobs.parse_schedule_time_dhaka("tomorrow 10am call him", NOW) == datetime(2026, 12, 12, 10, 0, tzinfo=DHAKA)
    assert outbound_jobs.parse_schedule_time_dhaka("আজ বিকেল ৫টা", NOW) == datetime(2026, 12, 11, 17, 0, tzinfo=DHAKA)
    assert outbound_jobs.parse_schedule_time_dhaka("call him at 5 tomorrow", NOW) == datetime(2026, 12, 12, 5, 0, tzinfo=DHAKA)


# ── B1 + B2: smart-organize and clean-old ────────────────────────────────────

@pytest.mark.asyncio
async def test_smart_organize_never_confirms(Session):
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "sms:+8801711000011")
        s.add(WaTask(contact_id=c.id, title="লোগো পাঠান", source="proposed"))
        s.add(WaTask(contact_id=c.id, title="বিল দিন", source="confirmed", due_at=utcnow() - timedelta(hours=1)))
        await s.commit()
        res = await wa.smart_organize_tasks(db=s, _a="owner")
        assert res.data["confirmed"] == 0 and res.data["proposed"] == 1 and res.data["total_open"] == 2
        assert "নিশ্চিত করা হয়নি" in (res.message or "")
        rows = (await s.execute(select(WaTask))).scalars().all()
        assert {t.source for t in rows} == {"proposed", "confirmed"}  # untouched


@pytest.mark.asyncio
async def test_clean_old_marks_abandoned_never_done(Session):
    (mk, _engine) = Session
    async with mk() as s:
        old = WaTask(title="পুরোনো", due_at=utcnow() - timedelta(days=10), source="confirmed")
        fresh = WaTask(title="নতুন", due_at=utcnow() - timedelta(days=1), source="confirmed")
        s.add_all([old, fresh])
        await s.commit()
        res = await wa.clean_old_tasks(days=7, db=s, _a="owner")
        assert res.data["abandoned"] == 1
        await s.refresh(old)
        assert old.source == "abandoned" and old.is_done is False and old.done_at is None
        assert (await wa.clean_old_tasks(days=7, db=s, _a="owner")).data["abandoned"] == 0  # not counted twice
        assert len((await wa.tasks("open", db=s, _a="owner")).data) == 1  # abandoned is not open work
        done = (await wa.tasks("done", db=s, _a="owner")).data
        assert len(done) == 1 and done[0]["abandoned"] is True


# ── B3: digest/latest scoping ────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_digest_latest_uses_app_config_and_app_tasks_only(Session):
    wcfg.invalidate()
    (mk, _engine) = Session
    async with mk() as s:
        await wcfg.save_config(s, {"notify": {"digest_time": "09:00"}}, scope="web")
        await wcfg.save_config(s, {"notify": {"digest_time": "07:30"}}, scope="app")
        web_c = await _person(s, "ওয়েববন্ধু", "8801711000020", channel="whatsapp", unread=2, priority=1)
        app_c = await _person(s, "অ্যাপবন্ধু", "sms:+8801711000021", unread=1, priority=2)
        s.add(WaTask(contact_id=web_c.id, title="ওয়েব কাজ", due_at=utcnow() + timedelta(hours=1), source="confirmed"))
        s.add(WaTask(contact_id=app_c.id, title="অ্যাপ কাজ", due_at=utcnow() + timedelta(hours=1), source="confirmed"))
        await s.commit()
        d = (await wa.digest_latest(db=s, _a="owner")).data
        assert d["time"] == "07:30"  # app's time, not the website's 09:00
        text = "\n".join(d["lines"])
        assert "অ্যাপবন্ধু" in text and "অ্যাপ কাজ" in text
        assert "ওয়েববন্ধু" not in text and "ওয়েব কাজ" not in text
        assert "১ জন" in d["lines"][0] and "১টি" in d["lines"][0]


# ── B4: app digest BLUF rescue ───────────────────────────────────────────────

@pytest.mark.asyncio
async def test_app_digest_bluf_names_the_closing_window(Session, monkeypatch):
    monkeypatch.setattr(al.telegram, "configured", lambda: False)

    async def _no_ai(_db):
        return {"connections": [], "working": 0}

    from app.assistant import ai_hub

    monkeypatch.setattr(ai_hub, "summary", _no_ai)
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "sms:+8801711000022", unread=1, priority=2,
                          last_inbound_at=utcnow() - timedelta(hours=23))
        await s.commit()
        assert await al.send_app_digest(s) is True
        body = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().one().body
        # the app digest has no other rescue line: the BLUF block is the only
        # place it can come from — before the fix it was never there at all.
        assert body.count("WhatsApp ফ্রি সময় শেষের পথে") == 1
        assert "রহিম" in body


# ── B5: digest day-slots ─────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_cron_sets_digest_slots_only_when_something_was_sent(Session, monkeypatch):
    wcfg.invalidate()
    monkeypatch.setattr(al.telegram, "configured", lambda: False)
    monkeypatch.setattr(al, "in_quiet_hours", lambda limits, now: False)

    async def _no_ai(_db):
        return {"connections": [], "working": 0}

    from app.assistant import ai_hub

    monkeypatch.setattr(ai_hub, "summary", _no_ai)
    (mk, _engine) = Session
    async with mk() as s:
        # digest time earlier today (Dhaka): clamp to 00:01 during the midnight hour so it never wraps to 23:xx or 0-falsy.
        _now_d = wa_flow.brain.now_dhaka()
        past = "00:01" if _now_d.hour == 0 else (_now_d - timedelta(hours=1)).strftime("%H:%M")
        for scope in ("web", "app"):
            await wcfg.save_config(s, {"enabled": True, "notify": {"digest": True, "digest_time": past}}, scope=scope)
        await s.commit()
        out = await wa_flow.run_cron(s)
        await s.commit()
        assert not out.get("digest") and not out.get("app_digest")
        assert await wa_flow._get_val(s, "wa_digest_last") == ""  # quiet day: slot NOT consumed
        assert await wa_flow._get_val(s, "va_app_digest_last") == ""
        await _person(s, "ওয়েববন্ধু", "8801711000023", channel="whatsapp", unread=1, last_inbound_at=utcnow())
        await _person(s, "অ্যাপবন্ধু", "sms:+8801711000024", unread=1, last_inbound_at=utcnow())
        await s.commit()
        out = await wa_flow.run_cron(s)
        await s.commit()
        assert out.get("digest") is True and out.get("app_digest") is True
        today = wa_flow.brain.now_dhaka().date().isoformat()
        assert await wa_flow._get_val(s, "wa_digest_last") == today
        assert await wa_flow._get_val(s, "va_app_digest_last") == today


@pytest.mark.asyncio
async def test_send_digest_returns_false_when_quiet(Session):
    (mk, _engine) = Session
    async with mk() as s:
        assert await wa_flow.send_digest(s, {}) is False


# ── B10: brain tasks go through proposed ─────────────────────────────────────

@pytest.mark.asyncio
async def test_brain_suggested_task_is_proposed_not_live(Session, monkeypatch):
    (mk, engine) = Session
    await _add_task_columns(engine)

    async def fake_cfg(db, force=False, scope=None):
        k = copy.deepcopy(wcfg.DEFAULT_CONFIG)
        k.update(enabled=True, ai={"enabled": False, "voice": False})
        return k

    async def fake_presence(db, c):
        return c

    async def fake_push(*a, **k):
        return True

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.presence, "apply", fake_presence)
    monkeypatch.setattr(al, "push_owner", fake_push)
    async with mk() as s:
        c = await _person(s, "ভিআইপি", "sms:+8801711000025", is_vip=True, priority=1, unread=1)
        m = WaMessage(contact_id=c.id, direction="in", channel="sms", kind="text", body="জরুরি কাজটা দেখবেন", status="received")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        tasks = (await s.execute(select(WaTask))).scalars().all()
        assert tasks and all(t.source == "proposed" for t in tasks)  # never direct source="ai"
        from app.assistant import task_details as td

        d = (await td.get_details(s, [tasks[0].id]))[tasks[0].id]
        assert d["status"] == "proposed"


# ── unified pending endpoint ─────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_pending_combines_everything_and_uses_the_held_truth(Session):
    (mk, _engine) = Session
    async with mk() as s:
        a = await _person(s, "রহিম", "sms:+8801711000030", unread=2, priority=2)
        b = await _person(s, "করিম", "sms:+8801711000031", unread=1, priority=5)
        await al._record_held(s, "রহিম", 2, "নীরব সময়", str(a.id))
        s.add(WaMessage(contact_id=b.id, direction="out", kind="text", body="খসড়া উত্তর", status="draft"))
        s.add(WaMessage(contact_id=a.id, direction="out", kind="text", body="ব্যর্থ উত্তর", status="failed", error="নেটওয়ার্ক"))
        s.add_all([
            WaTask(contact_id=a.id, title="খোলা কাজ", due_at=utcnow() + timedelta(days=1), source="confirmed"),
            WaTask(contact_id=a.id, title="প্রস্তাবিত কাজ", source="proposed"),
            WaTask(contact_id=b.id, title="দেরি কাজ", due_at=utcnow() - timedelta(days=1), source="confirmed"),
            WaTask(contact_id=b.id, title="অনেক দেরি", due_at=utcnow() - timedelta(days=10), source="confirmed"),
            WaTask(contact_id=b.id, title="পরিত্যক্ত", due_at=utcnow() - timedelta(days=10), source="abandoned"),
        ])
        s.add(Notification(type=wa_flow.TASK_MAYBE_DONE_TYPE, severity="info", title="মনে হচ্ছে শেষ হয়েছে — নিশ্চিত করবেন?",
                           body="করিম-কে উত্তর দিয়েছেন।", meta={"contact_id": str(b.id)}))
        await s.commit()
        d = (await wa.pending_work(db=s, _a="owner")).data
        counts = d["counts"]
        assert (counts["waiting"], counts["urgent"], counts["held"], counts["drafts"], counts["failed_24h"]) == (2, 1, 1, 1, 1)
        assert (counts["tasks_open"], counts["tasks_proposed"], counts["tasks_late"], counts["tasks_long_overdue"]) == (4, 1, 2, 1)
        assert counts["tasks_abandoned"] == 1 and counts["suggestions"] == 1
        kinds = {i["kind"] for i in d["items"]}
        assert {"failed", "waiting", "held", "draft", "task", "suggestion"} <= kinds
        assert not any(i["title"] == "পরিত্যক্ত" for i in d["items"])
        late = next(i for i in d["items"] if i["title"] == "অনেক দেরি")
        assert late["late"] is True and late["long_overdue"] is True
        held = next(i for i in d["items"] if i["kind"] == "held")
        assert held["contact_id"] == str(a.id) and held["title"] == "রহিম"


# ── auto-complete: suggest, never close ──────────────────────────────────────

@pytest.mark.asyncio
async def test_owner_self_reply_suggests_instead_of_closing(Session):
    (mk, _engine) = Session
    async with mk() as s:
        dev = InboxDevice(name="t", token_hash=uuid.uuid4().hex + uuid.uuid4().hex, last_seen_at=utcnow())
        s.add(dev)
        c = await _person(s, "রহিম", "sms:+8801711000040", channel="sms", unread=1, state="assistant")
        task = WaTask(contact_id=c.id, title="লোগো পাঠান", source="confirmed")
        s.add(task)
        await s.commit()
        body = inbox.IngestIn(items=[inbox.IngestItem(type="self_replied", channel="sms", sender="+8801711000040",
                                                       body="পাঠিয়ে দিলাম", ext_id="e9")])
        r = await inbox.device_ingest(body, BackgroundTasks(), dev, s)
        await s.commit()
        await s.refresh(task)
        assert task.is_done is False  # never auto-closed
        notes = (await s.execute(select(Notification).where(Notification.type == wa_flow.TASK_MAYBE_DONE_TYPE))).scalars().all()
        assert len(notes) == 1 and "নিশ্চিত করবেন" in notes[0].title and "লোগো পাঠান" in (notes[0].body or "")
        # a second reply the same day does not spam a second suggestion
        await inbox.device_ingest(inbox.IngestIn(items=[inbox.IngestItem(type="self_replied", channel="sms", sender="+8801711000040",
                                                                          body="আবার বললাম", ext_id="e10")]), BackgroundTasks(), dev, s)
        await s.commit()
        notes = (await s.execute(select(Notification).where(Notification.type == wa_flow.TASK_MAYBE_DONE_TYPE))).scalars().all()
        assert len(notes) == 1
