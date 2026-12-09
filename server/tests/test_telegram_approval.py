"""Telegram approval cards: hash+timestamp integrity (24 h), mutated/stale
refusal, and private/family redaction in send_approval."""
from __future__ import annotations

import time
import uuid

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import privacy
from app.assistant.channels import telegram as tg
from app.models.wa import WaContact, WaMessage


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool,
                                 connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (WaContact, WaMessage):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture
def sent(monkeypatch):
    box: dict = {}

    async def fake_send(chat_id, text, business_connection_id=None, reply_markup=None):
        box.update(chat_id=chat_id, text=text, reply_markup=reply_markup)
        return "777"

    monkeypatch.setattr(tg, "send_text", fake_send)
    monkeypatch.setattr(tg, "configured", lambda: True)
    monkeypatch.setattr(tg.settings, "TELEGRAM_OWNER_ID", "42")
    return box


async def _seed(Session, *, category="business", is_family=False,
                incoming_body="দোকান কখন খোলে?", draft_body="সকাল ৯টায় খোলে।"):
    async with Session() as s:
        c = WaContact(phone=f"88017{uuid.uuid4().hex[:8]}", channel="whatsapp", name="রহিম",
                      category=category, is_family=is_family, profile={})
        s.add(c)
        await s.flush()
        inc = WaMessage(contact_id=c.id, direction="in", kind="text",
                        body=privacy.seal(incoming_body) if privacy.is_private(c) else incoming_body,
                        status="received", meta={})
        draft = WaMessage(contact_id=c.id, direction="out", kind="text",
                          body=privacy.seal(draft_body) if privacy.is_private(c) else draft_body,
                          status="draft", meta={})
        s.add_all([inc, draft])
        await s.commit()
        return c.id, inc.id, draft.id


@pytest.mark.asyncio
async def test_card_stores_hash_and_timestamp_and_verifies(Session, sent):
    cid, iid, did = await _seed(Session)
    async with Session() as s:
        c, inc, draft = await s.get(WaContact, cid), await s.get(WaMessage, iid), await s.get(WaMessage, did)
        await tg.send_approval(s, c, inc, "দোকান কখন খোলে?", draft)
        assert "দোকান কখন খোলে?" in sent["text"] and "সকাল ৯টায়" in sent["text"]
        card = (draft.meta or {})["tg_card"]
        assert card["hash"] and abs(card["at"] - time.time()) < 60
        assert (inc.meta or {})["tg_card"] == card
        assert await tg._verify_card(s, draft) is None


@pytest.mark.asyncio
async def test_mutated_draft_is_refused(Session, sent):
    cid, iid, did = await _seed(Session)
    async with Session() as s:
        c, inc, draft = await s.get(WaContact, cid), await s.get(WaMessage, iid), await s.get(WaMessage, did)
        await tg.send_approval(s, c, inc, "দোকান কখন খোলে?", draft)
        draft.body = "বদলে দেওয়া উত্তর — টাকা পাঠান"  # mutated after the card was sent
        await s.commit()
        note = await tg._approve_from_telegram(s, str(did), True)
        assert "বদলে গেছে" in note
        await s.refresh(draft)
        assert draft.status == "draft"  # never queued/sent


@pytest.mark.asyncio
async def test_stale_card_over_24h_is_refused(Session, sent):
    cid, iid, did = await _seed(Session)
    async with Session() as s:
        c, inc, draft = await s.get(WaContact, cid), await s.get(WaMessage, iid), await s.get(WaMessage, did)
        old = int(time.time()) - tg.CARD_TTL_S - 60
        card = tg._card_meta(c, inc, draft, issued_at=old)  # valid hash, expired timestamp
        inc.meta = {"tg_mid": "777", "tg_card": card}
        draft.meta = {"tg_mid": "777", "tg_card": card}
        await s.commit()
        assert "মেয়াদ শেষ" in (await tg._verify_card(s, draft) or "")
        assert "মেয়াদ শেষ" in await tg._approve_from_telegram(s, str(did), True)
        # a backdated/forged timestamp breaks the hash instead
        forged = dict(card, at=int(time.time()))
        draft.meta = {"tg_mid": "777", "tg_card": forged}
        await s.commit()
        assert "বদলে গেছে" in (await tg._verify_card(s, draft) or "")


@pytest.mark.asyncio
async def test_legacy_card_without_hash_is_refused_but_f0_draft_is_not(Session, sent):
    cid, iid, did = await _seed(Session)
    async with Session() as s:
        draft = await s.get(WaMessage, did)
        draft.meta = {"tg_mid": "777"}  # pre-hash approval card: unverifiable
        await s.commit()
        assert "যাচাই করা যাচ্ছে না" in (await tg._verify_card(s, draft) or "")
        draft.meta = {}  # F0 draft: no card meta at all, unaffected
        await s.commit()
        assert await tg._verify_card(s, draft) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("category,is_family", [("personal", False), ("business", True)])
async def test_private_and_family_text_never_reaches_telegram(Session, sent, category, is_family):
    secret_in, secret_draft = "আমার গোপন কথা 12345", "গোপন খসড়া উত্তর"
    cid, iid, did = await _seed(Session, category=category, is_family=is_family,
                                incoming_body=secret_in, draft_body=secret_draft)
    async with Session() as s:
        c, inc, draft = await s.get(WaContact, cid), await s.get(WaMessage, iid), await s.get(WaMessage, did)
        await tg.send_approval(s, c, inc, secret_in, draft)
        assert secret_in not in sent["text"] and secret_draft not in sent["text"]
        assert "অ্যাপে দেখুন" in sent["text"]
        assert await tg._verify_card(s, draft) is None  # buttons still work on the stored draft


@pytest.mark.asyncio
async def test_otp_and_card_numbers_masked_on_business_card(Session, sent):
    cid, iid, did = await _seed(Session)
    async with Session() as s:
        c, inc, draft = await s.get(WaContact, cid), await s.get(WaMessage, iid), await s.get(WaMessage, did)
        await tg.send_approval(s, c, inc, "আমার OTP কোড 482913, কার্ড 4111 1111 1111 1111", draft)
        assert "482913" not in sent["text"] and "4111" not in sent["text"]
