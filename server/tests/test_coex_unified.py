"""Tests for unified WhatsApp Coexistence, ABO Local Cache, Sylheti/Teach, Payments & OTP Reset in Sumon VA."""
from __future__ import annotations

import socket

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.v1.routes import coex as coex_routes
from app.assistant import abo_store_sync as sync_mod
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow as flow
from app.assistant import wa_payments, wa_teach, wa_voice_tts
from app.core import otp_reset
from app.core.database import Base
from app.core.security import hash_password
from app.models.models import ActivityLog, AdminUser, Notification, Setting  # noqa: F401
from app.models.wa import InboxCommand, InboxDevice, InboxPairCode, WaContact, WaMessage, WaNote, WaTask  # noqa: F401

_ACTIVE_TABLES = [
    AdminUser.__table__,
    Setting.__table__,
    ActivityLog.__table__,
    Notification.__table__,
    WaContact.__table__,
    WaMessage.__table__,
    WaNote.__table__,
    WaTask.__table__,
    InboxDevice.__table__,
    InboxPairCode.__table__,
    InboxCommand.__table__,
]


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sync_conn: Base.metadata.create_all(sync_conn, tables=_ACTIVE_TABLES))
    Session = async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)
    return Session()


def _mock_abo_api(calls: list[str]) -> httpx.MockTransport:
    def _handler(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        p = req.url.path
        if p.endswith("/products"):
            return httpx.Response(200, json={"data": [{"id": "p1", "name_en": "Anker Charger", "name_bn": "অ্যাঙ্কার চার্জার", "price": 1200, "stock_quantity": 8}], "meta": {"total_pages": 1}})
        if p.endswith("/services"):
            return httpx.Response(200, json={"data": [{"id": "s1", "name_en": "Banner Print", "name_bn": "ব্যানার প্রিন্ট", "base_price": 450}], "meta": {"total_pages": 1}})
        if p.endswith("/categories"):
            return httpx.Response(200, json={"data": []})
        if p.endswith("/combos"):
            return httpx.Response(200, json={"data": []})
        if p.endswith("/delivery-zones"):
            return httpx.Response(200, json={"data": [{"name_en": "Sylhet", "name_bn": "সিলেট", "districts": ["সিলেট"], "charge": 50, "free_threshold": 1500}]})
        if p.endswith("/settings"):
            return httpx.Response(200, json={"data": [{"key": "site_name", "value": "ABO Enterprise"}]})
        if p.endswith("/public/stats"):
            return httpx.Response(200, json={"data": {"products": 1, "services": 1}})
        return httpx.Response(404, json={})

    return httpx.MockTransport(_handler)


@pytest.mark.asyncio
async def test_unified_abo_cache_context_firewall_teach_and_payments(monkeypatch):
    # The ABO sync validates its base URL through the SSRF guard, which resolves
    # hostnames; this sandbox's DNS answers every name with a 198.18.0.0/15
    # (CGNAT) address, which the guard correctly rejects. Fake DNS so the test
    # asserts the sync logic, not the sandbox resolver.
    monkeypatch.setattr(socket, "getaddrinfo",
                        lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))])
    sync_mod.invalidate_memory_cache()
    wcfg.invalidate()
    db = await _make_db()
    calls: list[str] = []

    res = await sync_mod.sync_abo_store(db, api_base_url="https://api.aboenterprise.com", transport=_mock_abo_api(calls))
    assert res["ok"] is True
    assert res["counts"]["products"] == 1

    await wcfg.save_config(db, {"abo": {"enabled": True, "info": True, "prices": True}})
    cfg = await wcfg.load_config(db)

    # Business contact gets cached ABO price without hitting remote API again
    calls_before = len(calls)
    biz_c = WaContact(phone="8801700000001", name="করিম ট্রেডার্স", category="business", is_family=False)
    db.add(biz_c)
    # Family contact MUST NEVER receive ABO shop prices (Context Firewall!)
    fam_c = WaContact(phone="8801700000002", name="বড় মামা", category="personal", is_family=True)
    db.add(fam_c)
    await db.commit()

    biz_facts = await flow.abo_order_facts(db, cfg, biz_c, "ভাই অ্যাঙ্কার চার্জার দাম কত?")
    assert any("অ্যাঙ্কার চার্জার" in f and "৳1,200" in f for f in biz_facts)
    assert len(calls) == calls_before

    fam_facts = await flow.abo_order_facts(db, cfg, fam_c, "অ্যাঙ্কার চার্জার দাম কত?")
    assert not any("অ্যাঙ্কার চার্জার" in f for f in fam_facts)

    # Teach rule & Sylheti glossary
    await wa_teach.add_rule(db, category="owner_preference", title="সংক্ষিপ্ত উত্তর", rule_text="সবসময় ২ লাইনে উত্তর দেবে")
    syl_facts = await flow.abo_order_facts(db, cfg, biz_c, "ভাই kita korlay?")
    assert any("kita korlay=" in f for f in syl_facts)

    # Payment verification lifecycle
    pay = await wa_payments.initiate_payment_check(db, target_query="করিম ট্রেডার্স", amount=2500, method="বিকাশ")
    assert pay["state"] == "PENDING_APPROVAL"
    await db.close()


def test_voice_speech_sanitizer_and_pair_token_signature():
    cleaned = wa_voice_tts.sanitize_for_speech("📦 দাম ৳১,৫০০! বিস্তারিত https://wa.aboenterprise.com [সিস্টেম]")
    assert "টাকা" in cleaned and "https" not in cleaned and "সিস্টেম" not in cleaned

    tok = coex_routes._pair_token_sign(9_999_999_999)
    assert coex_routes._pair_token_verify(tok) is True
    assert coex_routes._pair_token_verify(tok + "x") is False


@pytest.mark.asyncio
async def test_otp_password_reset_flow(monkeypatch):
    db = await _make_db()
    db.add(AdminUser(email="m.a.sumon92@gmail.com", password_hash=hash_password("OldPass99"), name="Sumon", role="super_admin", is_active=True))
    await db.commit()

    got: dict[str, str] = {}

    async def _fake_send(_db, code: str) -> bool:
        got["code"] = code
        return True

    monkeypatch.setattr(otp_reset, "_send_messenger_otp", _fake_send)
    r = await otp_reset.request_password_reset_otp(db, "m.a.sumon92@gmail.com", "messenger")
    assert r["sent"] is True
    user = await otp_reset.verify_and_consume_otp(db, "m.a.sumon92@gmail.com", got["code"])
    assert user is not None
    await db.close()


@pytest.mark.asyncio
async def test_combined_15_categories_legal_words_and_clone_dna_across_channels():
    from app.assistant import wa_ai, wa_brain as brain

    cfg = {**wcfg.DEFAULT_CONFIG, "ai": {"enabled": False, "voice": False}}
    messenger_contact = WaContact(phone="notif:com.facebook.orca:expat1", name="লন্ডন ভাই", channel="notif", is_family=False)
    assert brain.category_for("লন্ডন থেকে রেমিট্যান্স পাঠিয়েছি", cfg, messenger_contact, "other", channel="notif") == "expat"
    assert brain.category_for("ডাক্তার প্রেসক্রিপশন দিয়েছেন", cfg, messenger_contact, "other", channel="notif") == "medical"
    assert brain.category_for("ব্যাংক ম্যানেজার কিস্তি চেয়েছে", cfg, messenger_contact, "other", channel="sms") == "finance"

    dec = await brain.decide(None, cfg, messenger_contact, "কোর্ট থেকে আইনি নোটিশ এসেছে", "text", None, [], [])
    assert dec.handoff is True and dec.notify is True and dec.priority <= 2

    dna = wa_ai._clone_dna_block(cfg, messenger_contact)
    assert "মালিকের কথার ধরন" in dna

