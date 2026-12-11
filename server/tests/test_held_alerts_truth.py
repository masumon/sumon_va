"""Held-alerts truth: the Home count and the held list must be the SAME list.

Bug (2026-12-11, owner's screenshot): Home showed "157 urgent alerts held"
but "See urgent" opened an empty inbox — the count came from raw held rows
(every row, 24h window) while the button opened the urgent contacts view
(priorities 1/2/4, unread>0, not done), which never shows P5 digest-only
alerts. `active_held_alerts` is the single source of truth both use.
"""
from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant.channels import alerts as al
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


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
    base = dict(phone=phone, channel="whatsapp", name=name, category="business", priority=5, mode="inherit",
                state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    base.update(kw)
    c = WaContact(**base)
    s.add(c)
    await s.flush()
    return c


@pytest.mark.asyncio
async def test_p5_held_alert_is_active_and_deduped_per_contact(Session):
    """P5 (digest-only) held alerts count too, and 3 rows for one person = 1 item."""
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "8801711000020", unread=2, priority=5)
        for _ in range(3):
            await al._record_held(s, "রহিম", 5, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(c.id))
        active = await al.active_held_alerts(s)
        assert len(active) == 1  # count == list: one waiting person, not three rows
        assert active[0]["who"] == "রহিম" and active[0]["p"] == 5
        assert active[0]["contact_id"] == str(c.id)


@pytest.mark.asyncio
async def test_answered_and_done_contacts_drop_out_of_active_held(Session):
    """A held row stops being active once the contact was answered or done —
    the old raw count kept showing it for 24h."""
    (mk, _engine) = Session
    async with mk() as s:
        waiting = await _person(s, "রহিম", "8801711000020", unread=1, priority=5)
        answered = await _person(s, "করিম", "8801711000021", unread=1, priority=2)
        done = await _person(s, "সালাম", "8801711000022", unread=1, priority=1, state="done")
        for c, p in ((waiting, 5), (answered, 2), (done, 1)):
            await al._record_held(s, c.name, p, "নীরব সময়", str(c.id))
        # Done contact (সালাম) is already inactive even before anyone answers.
        assert len(await al.active_held_alerts(s)) == 2
        # Owner replied to করিম: unread cleared (as contact_detail does).
        answered.unread = 0
        await s.commit()
        active = await al.active_held_alerts(s)
        assert [a["who"] for a in active] == ["রহিম"]
        # And a done contact never comes back even with unread>0.
        assert all(a["who"] != "সালাম" for a in active)


@pytest.mark.asyncio
async def test_orphan_and_spam_rows_do_not_inflate_the_count(Session):
    """A held row whose contact was deleted (spam-clear deletes the contact
    but not its held rows) and a row for a spam-category contact must not
    count: the contact-based inbox list can never show them, so counting
    them would reopen the count != list bug. The raw digest still keeps
    every row — only the active truth drops them."""
    (mk, _engine) = Session
    async with mk() as s:
        waiting = await _person(s, "রহিম", "8801711000020", unread=1, priority=5)
        spam = await _person(s, "স্প্যামার", "8801711000021", unread=3, priority=1, category="spam")
        await al._record_held(s, "রহিম", 5, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(waiting.id))
        await al._record_held(s, "স্প্যামার", 1, "নীরব সময়", str(spam.id))
        # Orphan: a held row for a contact id that no longer exists.
        await al._record_held(s, "মুছে যাওয়া", 1, "নীরব সময়", "11111111-2222-3333-4444-555555555555")
        assert len(await al.held_alerts(s)) == 3  # digest still sees every row
        active = await al.active_held_alerts(s)
        assert [a["who"] for a in active] == ["রহিম"]


@pytest.mark.asyncio
async def test_raw_held_still_keeps_every_row_for_the_digest(Session):
    """The digest still sees every raw row (its job); only the Home/list
    truth uses the active list. Guard against 'fixing' held_alerts itself."""
    (mk, _engine) = Session
    async with mk() as s:
        c = await _person(s, "রহিম", "8801711000020", unread=1, priority=5)
        await al._record_held(s, "রহিম", 5, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(c.id))
        await al._record_held(s, "রহিম", 5, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(c.id))
        assert len(await al.held_alerts(s)) == 2
        assert len(await al.active_held_alerts(s)) == 1
