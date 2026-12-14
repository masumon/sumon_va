"""Owner request 2026-12-14: ABO customers on the Business number — links understood, buying handled in the chat."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import shop_chat
from app.assistant import wa_brain as brain
from app.core.database import Base
from app.models.models import Setting  # noqa: F401
from app.models.wa import WaContact, WaMessage

NOW = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
CACHE = {"products": [{"id": "p1", "slug": "solar-panel-100w", "name_bn": "সোলার প্যানেল ১০০ওয়াট", "price": 5500.0,
                       "flash_sale_price": None, "in_stock": True, "short_desc": "ছাদে বসানোর উপযোগী"}],
         "services": [], "combos": []}


def test_buy_intent_bangla_banglish_english():
    for t in ("এটা অর্ডার করতে চাই", "২টা নিবো ভাই", "kinte chai", "I want to buy this", "ক্যাশ অন ডেলিভারি হবে?"):
        assert shop_chat.has_buy_intent(t), t
    for t in ("দাম কত?", "আসসালামু আলাইকুম", "নিবন্ধন কবে", "ডেলিভারিতে কত দিন লাগবে?", "lagbe koto din"):
        assert not shop_chat.has_buy_intent(t), t


def test_abo_link_is_matched_by_slug_and_price_only_with_the_switch():
    url = "https://aboenterprise.com/products/solar-panel-100w?ref=fb"
    f = shop_chat.abo_link_fact(url, CACHE, include_prices=False)
    assert f.startswith("[LINK]") and "সোলার প্যানেল" in f and "স্টকে আছে" in f and "৳" not in f
    assert "৳5,500" in shop_chat.abo_link_fact(url, CACHE, include_prices=True)
    assert "মেলেনি" in shop_chat.abo_link_fact("https://aboenterprise.com/products/unknown", CACHE, False)
    assert shop_chat.abo_link_fact("https://example.com/x", CACHE, False) is None


@pytest.mark.asyncio
async def test_other_link_reads_only_the_page_title():
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/html"},
                              html='<html><head><meta property="og:title" content="Rice Cooker 2L"><title>x</title></head></html>')
    facts = await shop_chat.link_facts("দেখুন https://shop.example.com/item/9", CACHE, False, transport=httpx.MockTransport(handler))
    assert facts == ["[LINK] গ্রাহকের দেওয়া লিংক (shop.example.com): Rice Cooker 2L"]


@pytest.mark.asyncio
async def test_private_network_links_are_never_fetched():
    assert await shop_chat.page_title("http://127.0.0.1/admin") == ""
    assert await shop_chat.page_title("http://10.0.0.5/") == ""
    assert await shop_chat.page_title("file:///etc/passwd") == ""
    assert await shop_chat.page_title("http://example.com:8080/") == ""


def test_order_state_opens_for_24_hours_and_closes():
    c = WaContact(phone="8801711000000", name="রাকিব")
    shop_chat.open_order(c, NOW)
    assert shop_chat.order_open(c.profile, NOW + timedelta(hours=23))
    assert not shop_chat.order_open(c.profile, NOW + timedelta(hours=25))
    shop_chat.close_order(c, "abc", NOW)
    assert not shop_chat.order_open(c.profile, NOW)
    assert c.profile[shop_chat.ORDER_KEY]["last_sig"] == "abc"


@pytest.mark.asyncio
async def test_read_order_needs_every_field(monkeypatch):
    from app.assistant import ai_hub

    async def fake_run(db, task, system, user, **kw):
        return '{"complete": true, "items": "সোলার প্যানেল ২টি", "name": "রাকিব", "address": "", "phone": "01711000000"}'
    monkeypatch.setattr(ai_hub, "run", fake_run)
    o = await shop_chat.read_order(None, [{"direction": "in", "body": "২টা নিবো"}])
    assert o["complete"] is False  # no address: not complete, whatever the AI said
    o2 = {"items": "সোলার প্যানেল ২টি", "name": "রাকিব", "address": "বিয়ানীবাজার, সিলেট", "phone": "01711000000"}
    assert shop_chat.order_task_title(o2).startswith("🛒 নতুন অর্ডার: সোলার প্যানেল ২টি — রাকিব")


def test_guide_lines_are_internal_and_never_sent_as_a_note():
    # wa_brain's verbatim note-reply must skip them (they are instructions for the AI, not words for the customer)
    import inspect
    src = inspect.getsource(brain)
    assert '"[ORDER]", "[LINK]"' in src


def test_order_confirmation_may_repeat_the_customers_own_digits_but_never_a_new_price():
    facts = "ক্যাটালগ: সোলার প্যানেল (পণ্য · স্টকে আছে)\n" + shop_chat.ORDER_GUIDE + "\n01711000000 2"
    assert brain.guard_text("ধন্যবাদ, ২টি প্যানেল, নম্বর 01711000000 — অর্ডারটি নেওয়া হয়েছে।", facts)
    assert brain.guard_text("২টির দাম ৳9000।", facts) is None


async def _db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda s: Base.metadata.create_all(s, tables=[Setting.__table__, WaContact.__table__, WaMessage.__table__]))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


@pytest.mark.asyncio
async def test_flow_facts_open_the_order_and_keep_the_guide_on_later_messages(monkeypatch):
    from app.assistant import abo_store_sync
    from app.assistant import wa_flow as flow

    async def cache(db, **kw):
        return CACHE
    monkeypatch.setattr(abo_store_sync, "get_cached_store", cache)
    db = await _db()
    cfg = {"abo": {"enabled": True, "info": True, "prices": False, "auto_sync": False}}
    c = WaContact(phone="8801711000000", name="রাকিব", channel="whatsapp", category="business")
    db.add(c)
    await db.flush()
    lines = await flow.abo_order_facts(db, cfg, c, "সোলার প্যানেল অর্ডার করতে চাই")
    assert shop_chat.ORDER_GUIDE in lines
    later = await flow.abo_order_facts(db, cfg, c, "রাকিব, বিয়ানীবাজার")  # no shop word, the order is still open
    assert shop_chat.ORDER_GUIDE in later
    # family never enters it
    fam = WaContact(phone="8801900000000", name="মা", channel="whatsapp", is_family=True)
    db.add(fam)
    await db.flush()
    assert shop_chat.ORDER_GUIDE not in await flow.abo_order_facts(db, cfg, fam, "অর্ডার করতে চাই")
    # ABO switch off: nothing
    c2 = WaContact(phone="8801722000000", name="করিম", channel="whatsapp", category="business")
    db.add(c2)
    await db.flush()
    assert shop_chat.ORDER_GUIDE not in await flow.abo_order_facts(db, {"abo": {"enabled": False}}, c2, "অর্ডার করতে চাই")
    await db.close()
