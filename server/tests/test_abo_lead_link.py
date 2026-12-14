"""Owner request 2026-12-14: an ABO hot lead becomes a known customer with a first-message draft — never an auto-send."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.v1.routes import integrations_abo as abo
from app.core.database import Base
from app.models.models import Setting  # noqa: F401
from app.models.wa import WaContact, WaMessage

LEAD = {"type": "lead", "lead_id": "L-77", "name": "রাকিব", "phone": "01711-223344", "interest": "সোলার প্যানেল",
        "summary_bn": "বাড়ির ছাদের জন্য"}


async def _db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda s: Base.metadata.create_all(s, tables=[Setting.__table__, WaContact.__table__, WaMessage.__table__]))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


def test_first_message_is_polite_and_promises_nothing():
    t = abo.lead_first_message(LEAD)
    assert t.startswith("আসসালামু আলাইকুম রাকিব।") and "সোলার প্যানেল" in t
    assert "৳" not in t and "টাকা" not in t


@pytest.mark.asyncio
async def test_new_lead_becomes_a_customer_with_one_draft_and_memory():
    db = await _db()
    r = await abo.link_lead(db, LEAD)
    assert r["linked"] and r["created"] and r["drafted"]
    c = (await db.execute(select(WaContact))).scalar_one()
    assert c.phone == "8801711223344" and c.category == "business"
    assert any("সোলার প্যানেল" in f["value"] for f in c.profile["crm_facts"])
    msgs = (await db.execute(select(WaMessage))).scalars().all()
    assert len(msgs) == 1 and msgs[0].status == "draft" and msgs[0].direction == "out"
    assert "২৪ ঘণ্টা" in msgs[0].meta["note"]  # never wrote on WhatsApp: the owner is told a plain message may not go
    # the same lead again never makes a second draft
    r2 = await abo.link_lead(db, LEAD)
    assert r2["drafted"] is False
    assert len((await db.execute(select(WaMessage))).scalars().all()) == 1
    await db.close()


@pytest.mark.asyncio
async def test_existing_customer_is_linked_by_number_and_family_is_never_touched():
    db = await _db()
    known = WaContact(phone="8801711223344", name="রাকিব ভাই", channel="whatsapp",
                      last_inbound_at=datetime.now(timezone.utc) - timedelta(hours=2))
    fam = WaContact(phone="8801900000000", name="মা", channel="whatsapp", is_family=True)
    db.add_all([known, fam])
    await db.commit()
    r = await abo.link_lead(db, LEAD)
    assert r["linked"] and not r["created"]
    d = (await db.execute(select(WaMessage).where(WaMessage.contact_id == known.id))).scalar_one()
    assert "২৪ ঘণ্টা" not in d.meta["note"]  # inside the window
    r3 = await abo.link_lead(db, {**LEAD, "phone": "01900000000", "lead_id": "L-78"})
    assert r3 == {"linked": False, "why": "private"}
    assert (await db.execute(select(WaMessage).where(WaMessage.contact_id == fam.id))).first() is None
    await db.close()
