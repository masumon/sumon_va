"""GET /admin/wa/digest/latest `pending` — the app digest screen's "আজ বাকি"
card list (window-rescue first, then waiting people, then due confirmed
tasks), built from the same app-scoped waiting/tasks as the digest lines:
the website's WhatsApp people/tasks never leak in, family/private chats are
name-only, and an empty day is an honest empty list. Lines/cost_note/at/time
are unchanged.
"""
from __future__ import annotations

from datetime import timedelta

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import wa_assistant as wa
from app.assistant import wa_config as wcfg
from app.models.models import ActivityLog, Setting
from app.models.wa import WaContact, WaTask, utcnow


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, WaContact, WaTask):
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


@pytest.mark.asyncio
async def test_digest_pending_rescue_waiting_task_app_scoped(Session):
    wcfg.invalidate()
    (mk, _engine) = Session
    async with mk() as s:
        # window closing in ~60 min (last inbound 23h ago) — rescue, not repeated as waiting
        rescue_c = await _person(s, "করিম", "sms:+8801711000050", unread=1, priority=2,
                                 need="দাম জানতে চেয়েছেন", last_inbound_at=utcnow() - timedelta(hours=23),
                                 last_message_at=utcnow() - timedelta(hours=23))
        waiting_c = await _person(s, "রহিম", "sms:+8801711000051", unread=2, priority=1,
                                  need="টাকা পাঠাতে হবে", last_inbound_at=utcnow() - timedelta(hours=1),
                                  last_message_at=utcnow() - timedelta(hours=1))
        family_c = await _person(s, "স্ত্রী", "sms:+8801711000052", unread=1, priority=2, is_family=True,
                                 category="personal", need="গোপন কথা",
                                 last_inbound_at=utcnow() - timedelta(hours=2),
                                 last_message_at=utcnow() - timedelta(hours=2))
        # website WhatsApp: person + task must never leak into the app digest
        web_c = await _person(s, "ওয়েববন্ধু", "8801711000053", channel="whatsapp", unread=3, priority=1,
                              need="ওয়েবের কথা", last_inbound_at=utcnow() - timedelta(hours=23, minutes=30),
                              last_message_at=utcnow() - timedelta(hours=23, minutes=30))
        s.add_all([
            WaTask(contact_id=waiting_c.id, title="বিল দেওয়া", due_at=utcnow() - timedelta(hours=2), source="confirmed"),
            WaTask(contact_id=web_c.id, title="ওয়েব কাজ", due_at=utcnow() + timedelta(hours=1), source="confirmed"),
            WaTask(contact_id=waiting_c.id, title="প্রস্তাবিত কাজ", due_at=utcnow() + timedelta(hours=1), source="proposed"),
            WaTask(contact_id=waiting_c.id, title="পরিত্যক্ত কাজ", due_at=utcnow() + timedelta(hours=1), source="abandoned"),
            WaTask(title="নিজের কাজ", due_at=utcnow() + timedelta(hours=3), source="confirmed"),
        ])
        await s.commit()
        d = (await wa.digest_latest(db=s, _a="owner")).data

    # existing fields unchanged in shape
    assert d["at"] is None and d["time"] == "08:00" and d["lines"] and "ফ্রি বাকি আনুমানিক" in d["cost_note"]

    pending = d["pending"]
    assert [p["kind"] for p in pending] == ["window_rescue", "waiting", "waiting", "task", "task"]
    rescue, first_waiting, family, late_task, own_task = pending

    assert rescue["title"] == "করিম" and rescue["contact_id"] == str(rescue_c.id)
    assert 55 <= rescue["remaining_min"] <= 60
    assert "মিনিট বাকি" in rescue["detail"] and rescue["unread"] == 1 and rescue["priority"] == 2
    # rescue person appears once only
    assert [p["title"] for p in pending].count("করিম") == 1

    assert first_waiting["title"] == "রহিম" and first_waiting["detail"] == "টাকা পাঠাতে হবে"
    assert first_waiting["contact_id"] == str(waiting_c.id) and first_waiting["unread"] == 2
    # family: name only, never their words (same rule as the digest lines)
    assert family["title"] == "স্ত্রী" and family["detail"] == ""

    assert late_task["title"] == "বিল দেওয়া" and late_task["late"] is True and late_task["long_overdue"] is False
    assert late_task["contact_id"] == str(waiting_c.id) and late_task["due_at"]
    assert own_task["title"] == "নিজের কাজ" and own_task["contact_id"] is None and own_task["late"] is False

    titles = [p["title"] for p in pending]
    assert "ওয়েববন্ধু" not in titles and "ওয়েব কাজ" not in titles  # web scope never leaks
    assert "প্রস্তাবিত কাজ" not in titles and "পরিত্যক্ত কাজ" not in titles
    # every item carries what the app normalizer needs
    for p in pending:
        assert p["title"] and p["kind"] and "detail" in p and "contact_id" in p


@pytest.mark.asyncio
async def test_digest_pending_empty_when_nothing_left(Session):
    wcfg.invalidate()
    (mk, _engine) = Session
    async with mk() as s:
        await _person(s, "শেষ", "sms:+8801711000060", unread=0, state="done")
        await s.commit()
        d = (await wa.digest_latest(db=s, _a="owner")).data
    assert d["pending"] == [] and d["lines"] == []
