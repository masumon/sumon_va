"""Restoration phase 7 (2026-12-15, owner's follow-up): nothing left half done.

F-14 the owner revokes a lost phone from his own Telegram bot (no website any more) · F-28 a message delivered a day
late is told to the owner without a stale reply · চ-১০ the owner's own words set his state ("আমি মিটিংয়ে").
"""
from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import f0
from app.assistant import wa_config as wcfg
from app.assistant.channels import telegram
from app.models.models import ActivityLog, Setting
from app.models.wa import InboxDevice


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, InboxDevice):
            await conn.run_sync(model.__table__.create)
    wcfg.invalidate()
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    wcfg.invalidate()
    await engine.dispose()


@pytest.mark.asyncio
async def test_the_owner_revokes_a_lost_phone_from_telegram_with_one_confirmation(db):
    lost = InboxDevice(name="পুরোনো ফোন", token_hash="a" * 64)
    db.add(lost)
    await db.commit()
    text, kb = await telegram._owner_command(db, "/phones")
    assert "পুরোনো ফোন" in text and kb["inline_keyboard"][0][0]["callback_data"] == f"v:{lost.id.hex}"
    ask = await telegram._device_callback(db, "v", lost.id.hex)
    assert ask.startswith("নিশ্চিত") and lost.revoked_at is None  # one tap only asks
    assert "যেমন ছিল" in await telegram._device_callback(db, "vn", lost.id.hex)
    done = await telegram._device_callback(db, "vy", lost.id.hex)
    await db.refresh(lost)
    assert "বাতিল করা হলো" in done and lost.revoked_at is not None
    text, kb = await telegram._owner_command(db, "/phones")
    assert kb is None  # a revoked phone is no longer listed


@pytest.mark.parametrize("words, key", [
    ("আমি এখন মিটিংয়ে আছি", "meeting"), ("নামাজে যাচ্ছি", "prayer"), ("ঘুমাতে যাচ্ছি", "sleeping"),
    ("গাড়ি চালাচ্ছি", "driving"), ("আমি একটু ব্যস্ত", "busy"), ("মিটিং শেষ", "free"), ("আমি ফ্রি", "free"),
    ("রহিমকে বলো আমি মিটিংয়ে আছি", ""), ("মিটিং শেষে রহিমকে ফোন দিতে হবে", ""), ("ছোট ভাই কী বলেছে", ""),
])
def test_the_owner_s_own_words_set_his_state_and_nothing_else(words, key):
    assert f0.owner_state_from_words(words) == key


@pytest.mark.asyncio
async def test_owner_state_reaches_whatsapp_business_too(db):
    res = await f0.run(db, "আমি এখন মিটিংয়ে আছি")
    assert res["intent"] == "owner_state" and "মিটিং" in res["answer"]
    for sc in ("web", "app"):
        assert (await wcfg.load_config(db, force=True, scope=sc))["status"]["key"] == "meeting"
