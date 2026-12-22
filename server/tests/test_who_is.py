"""Owner 2026-12-22: who is this person — sure → set, a hint → ask him once, never a guess written as a relation."""
import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

from app.assistant import who_is


def test_hints_are_only_hints():
    assert ("সেবা চাইছেন", "NID / জাতীয় পরিচয়পত্র নিয়ে লিখেছেন") in who_is.hints("ভাই আমার NID কার্ড ঠিক করতে চাই")
    assert who_is.hints("passport renew korte chai")[0][0] == "সেবা চাইছেন"
    assert ("গ্রাহক (দোকান/পণ্য)", "দাম বা অর্ডারের কথা লিখেছেন") in who_is.hints("এটার দাম কত?")
    assert who_is.hints("মামা কেমন আছো")[0][0] == "আত্মীয়"
    assert who_is.hints("আসসালামু আলাইকুম") == []


def test_owner_described_people_are_never_asked():
    base = dict(relation=None, is_family=False, is_vip=False, tags=None, category="business")
    assert not who_is.described_by_owner(SimpleNamespace(**base))  # the brain's own category is no word from the owner
    assert who_is.described_by_owner(SimpleNamespace(**{**base, "relation": "বন্ধু"}))
    assert who_is.described_by_owner(SimpleNamespace(**{**base, "is_family": True}))
    assert who_is.described_by_owner(SimpleNamespace(**{**base, "tags": [{"label": "ক্লায়েন্ট"}]}))


def test_website_order_number_is_hard_proof_and_a_hint_asks_once(monkeypatch):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import StaticPool

    from app.assistant import wa_flow
    from app.assistant.channels import alerts
    from app.models.models import Notification
    from app.models.wa import WaContact

    sent: list[str] = []

    async def fake_notice(db, text, **kw):
        sent.append(text)
        return True

    store: dict[str, str] = {}

    async def fake_get(db, key):
        return store.get(key)

    async def fake_set(db, key, value):
        store[key] = value

    monkeypatch.setattr(alerts, "owner_notice", fake_notice)
    monkeypatch.setattr(wa_flow, "_get_val", fake_get)
    monkeypatch.setattr(wa_flow, "_set_val", fake_set)

    async def run():
        engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        async with engine.begin() as conn:
            await conn.run_sync(WaContact.__table__.create)
            await conn.run_sync(Notification.__table__.create)
        now = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
        async with async_sessionmaker(engine, expire_on_commit=False)() as s:
            s.add(Notification(type="abo_event", severity="info", title="নতুন অর্ডার", meta={"payload": {"customer_phone": "+8801711-000111"}}))
            buyer = WaContact(phone="8801711000111", name="Buyer", channel="whatsapp")
            stranger = WaContact(phone="8801722000222", name="Someone", channel="whatsapp")
            s.add_all([buyer, stranger])
            await s.commit()
            assert await who_is.check(s, buyer, "ভাই অর্ডারটা কবে পাব?", "", now) == "set"
            assert buyer.relation == "ওয়েবসাইটের গ্রাহক" and buyer.category == "business" and not sent
            assert await who_is.check(s, stranger, "আমার পাসপোর্ট লাগবে", "পাসপোর্টের কাজ", now) == "asked"
            assert stranger.relation is None and "পাসপোর্ট" in sent[0] and "ইনি আপনার কে হন" in sent[0]
            assert await who_is.check(s, stranger, "আবার লিখছি", "", now) == ""  # once a week per person
        await engine.dispose()

    asyncio.run(run())
