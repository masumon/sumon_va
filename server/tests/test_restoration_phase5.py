"""Restoration phase 5 (2026-12-15): one person one chat, ID documents, the owner's own questions.

F-24 Meta is the main WhatsApp Business path (no notification twins) · task 25 linked channels in one chat ·
task 26 ID numbers never sit in summaries/alerts · task 27 "ছোট ভাই গতকাল কী বলেছে?" answered (family included).
"""
from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import f0, privacy
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest.mark.parametrize("q, name, day", [
    ("ছোট ভাই গতকাল কী বলেছে?", "ছোট ভাই", "গতকাল"),
    ("আম্মা আজ কী লিখেছে", "আম্মা", "আজ"),
    ("রহিম কী বলেছে", "রহিম", ""),
])
def test_the_owner_s_question_names_the_person_and_the_day(q, name, day):
    p = f0.parse(q)
    assert p["intent"] == "search" and p["name"] == name and p["msg"] == day


def test_id_numbers_are_hidden_but_phone_numbers_are_not():
    out, hidden = privacy.hide_id_numbers("আমার NID 1990123456789, ফোন 8801711000000")
    assert hidden and "1990123456789" not in out and "8801711000000" in out and "পরিচয়পত্রের নম্বর" in out
    assert privacy.mentions_id_document("পাসপোর্ট AB1234567 দিলাম")


@pytest.mark.asyncio
async def test_an_id_document_is_told_to_the_owner_without_its_number():
    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    cfg.update(enabled=True, mode="auto")
    cfg["ai"] = {**cfg["ai"], "enabled": False}
    who = SimpleNamespace(name="করিম", phone="8801711000000", channel="whatsapp", category="business", lang=None, is_blocked=False,
                          state="assistant", hold_until=None, mode="inherit", is_family=False, is_vip=False, profile=None, tags=[],
                          relation=None, calls_him=None)
    d = await brain.decide(None, cfg, who, "ভাই আমার NID দিলাম 1990123456789", "text", None, [], [])
    assert d.notify and "1990123456789" not in d.summary and "কী করবেন" in d.note


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


@pytest.mark.asyncio
async def test_yesterday_s_words_of_a_family_member_are_answered(db):
    brother = WaContact(phone="sms:+8801711000060", channel="sms", name="রাজু", relation="ছোট ভাই", category="family", priority=2,
                        mode="inherit", state="assistant", is_vip=False, is_family=True, is_blocked=False, unread=0)
    db.add(brother)
    await db.flush()
    # "Yesterday" is the owner's (Dhaka, UTC+6) yesterday: noon there, so the test holds at any hour of the day.
    dhaka = timezone(timedelta(hours=6))
    y_noon = (datetime.now(dhaka) - timedelta(days=1)).replace(hour=12, minute=0, second=0, microsecond=0)
    db.add(WaMessage(contact_id=brother.id, direction="in", channel="sms", kind="text", body=privacy.seal("ভাই, বাজারর লাগি টেকা লাগবো"),
                     status="received", created_at=y_noon.astimezone(timezone.utc)))
    await db.commit()
    res = await f0.run(db, "ছোট ভাই গতকাল কী বলেছে?")
    assert res["intent"] == "search", res
    assert "গতকাল" in res["answer"] and "বাজার" in res["answer"]  # family included, words decrypted only for the owner


@pytest.mark.asyncio
async def test_same_name_on_gmail_and_whatsapp_is_asked_once_and_linked_people_show_as_one_row(db, monkeypatch):
    from app.api.v1.routes import wa_assistant
    from app.assistant import identity, wa_flow
    from app.assistant.channels import alerts

    told = []

    async def notice(_db, txt, **k):
        told.append(txt)
        return True

    monkeypatch.setattr(alerts, "owner_notice", notice)
    wa = WaContact(phone="8801711000101", channel="whatsapp", name="রহিম উদ্দিন", category="business", priority=5, mode="inherit",
                   state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=1,
                   last_message_at=datetime.now(timezone.utc) - timedelta(hours=2))
    mail = WaContact(phone="mail:rahim@example.com", channel="email", name="রহিম উদ্দিন", category="business", priority=5,
                     mode="inherit", state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=2,
                     last_message_at=datetime.now(timezone.utc))
    db.add_all([wa, mail])
    await db.commit()
    assert await wa_flow.suggest_same_person(db, mail) and "একই মানুষ" in told[0]
    assert not await wa_flow.suggest_same_person(db, mail)  # asked once only
    await identity.link(db, [wa, mail], "owner", "test")
    await db.commit()
    out = await wa_assistant.contacts(view="all", q="", page=1, src="", db=db, _a="x")
    rows = [i for i in out.data["items"] if "রহিম" in (i["name"] or "")]
    assert len(rows) == 1 and rows[0]["unread"] == 3 and "WhatsApp" in rows[0]["source_label"] and "ইমেইল" in rows[0]["source_label"]
