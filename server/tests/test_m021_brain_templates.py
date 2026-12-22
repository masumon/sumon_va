"""M021 — shop-template leak: ABO catalog facts must never reach the AI read
for a personal chat, and a personal question must get a contextual AI answer,
not a shop-flavoured one. SQLite + mocks only: no network, no real AI.
"""
from __future__ import annotations

import copy
import json
from types import SimpleNamespace

import pytest

from app.assistant import ai_hub
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wc


def cfg(**over):
    c = copy.deepcopy(wc.DEFAULT_CONFIG)
    c.update(over)
    return c


def _contact(**kw):
    base = dict(name="রহিম", phone="8801711000020", channel="whatsapp", is_family=False,
                is_vip=False, is_blocked=False, state="assistant", hold_until=None,
                mode="inherit", lang="bn", category="business", tags=[], profile=None)
    base.update(kw)
    return SimpleNamespace(**base)


def _abo_cfg():
    c = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": False, "family_ai": False})
    c["abo"] = {"enabled": True, "info": True,
                "facts": "দোকান: পণ্য X ৫০০ টাকা · স্টকে আছে · ক্যাটালগ: জামা-কাপড়"}
    return c


@pytest.mark.asyncio
async def test_personal_question_gets_no_abo_facts(monkeypatch):
    """Business-tagged contact asks a personal question → analyze() must not
    see any ABO shop/catalog text in its FACTS."""
    seen: dict[str, str] = {}

    async def fake_analyze(db, cfg_, body, recent, facts, **_kw):
        seen["facts"] = facts
        return {"kind": "other", "summary": "শরীর কেমন জানতে চান", "need": "খোঁজ নেওয়া",
                "category": "personal", "urgent": False, "upset": False, "tasks": [],
                "answer": "আলহামদুলিল্লাহ ভালো আছি, আপনি কেমন আছেন?"}

    monkeypatch.setattr(brain, "analyze", fake_analyze)
    d = await brain.decide(None, _abo_cfg(), _contact(), "শরীর কেমন? অনেকদিন দেখা হয় নাই",
                           "text", None, [], [])
    assert "দোকান" not in seen["facts"] and "ক্যাটালগ" not in seen["facts"]
    assert "৫০০ টাকা" not in seen["facts"]
    assert d.reply and "৫০০" not in d.reply


@pytest.mark.asyncio
async def test_shop_question_still_gets_abo_facts(monkeypatch):
    """Same contact asking about price DOES get the ABO facts (shop path intact)."""
    seen: dict[str, str] = {}

    async def fake_analyze(db, cfg_, body, recent, facts, **_kw):
        seen["facts"] = facts
        return {"kind": "work", "summary": "দাম জানতে চান", "need": "দাম জানা",
                "category": "business", "urgent": False, "upset": False, "tasks": [],
                "answer": "দামটা দেখে জানাচ্ছি।"}

    monkeypatch.setattr(brain, "analyze", fake_analyze)
    d = await brain.decide(None, _abo_cfg(), _contact(), "পণ্য X-এর দাম কত?",
                           "text", None, [], [])
    assert "দোকান" in seen["facts"]


@pytest.mark.asyncio
async def test_personal_contact_never_gets_abo_facts(monkeypatch):
    """A personal-category contact asking a shop-ish question still must not
    get catalog facts (the shop gate needs a business contact)."""
    seen: dict[str, str] = {}

    async def fake_analyze(db, cfg_, body, recent, facts, **_kw):
        seen["facts"] = facts
        return {"kind": "other", "summary": "দাম জানতে চান", "need": "দাম জানা",
                "category": "personal", "urgent": False, "upset": False, "tasks": [],
                "answer": ""}

    monkeypatch.setattr(brain, "analyze", fake_analyze)
    await brain.decide(None, _abo_cfg(), _contact(category="personal"), "দাম কত?",
                       "text", None, [], [])
    assert "দোকান" not in seen["facts"]


def test_analyze_prompt_allows_contextual_personal_answers():
    """The analyze() system prompt must no longer demand FACTS-only answers —
    that restriction is what forced personal questions into scripted fallbacks."""
    import inspect

    src = inspect.getsource(brain.analyze)
    assert "ONLY from FACTS" not in src
    assert "never invent prices" in src.lower()


# ── M021 task tests (a)–(c): the FACTS the AI actually sees, mocked at ai_hub.run ──

def _no_answer_json(**over):
    """What analyze() gets when the AI read the message but has no usable
    answer for it (kind/summary present, answer empty)."""
    data = {"kind": "other", "summary": "সাধারণ প্রশ্ন", "need": "উত্তর জানা",
            "category": "personal", "urgent": False, "upset": False, "tasks": [],
            "answer": ""}
    data.update(over)
    return json.dumps(data, ensure_ascii=False)


@pytest.mark.asyncio
async def test_personal_message_gets_no_abo_facts_in_ai_read(monkeypatch):
    """(a) Personal contact, ABO on, a personal message ("আমার মন খারাপ"):
    the FACTS handed to analyze() (inside the ai_hub.run user prompt) must
    carry no shop text."""
    seen: dict[str, str] = {}

    async def fake_run(db, task, system, user, **k):
        seen["user"] = user
        return _no_answer_json(summary="মন খারাপের কথা বলছেন", need="সান্ত্বনা")

    monkeypatch.setattr(ai_hub, "run", fake_run)
    d = await brain.decide(None, _abo_cfg(), _contact(category="personal"), "আমার মন খারাপ",
                           "text", None, [], [])
    assert "user" in seen  # the AI read really happened
    assert "দোকান" not in seen["user"] and "ক্যাটালগ" not in seen["user"]
    assert "৫০০ টাকা" not in seen["user"] and "পণ্য X" not in seen["user"]
    assert d.reply and "দোকান" not in d.reply and "৫০০" not in d.reply


@pytest.mark.asyncio
async def test_business_price_question_gets_abo_facts_in_ai_read(monkeypatch):
    """(b) Business contact asking a price: the FACTS handed to analyze()
    MUST carry the ABO shop facts (the shop path stays intact)."""
    seen: dict[str, str] = {}

    async def fake_run(db, task, system, user, **k):
        seen["user"] = user
        return _no_answer_json(kind="work", category="business", summary="দাম জানতে চান", need="দাম জানা")

    monkeypatch.setattr(ai_hub, "run", fake_run)
    await brain.decide(None, _abo_cfg(), _contact(), "এই প্রিন্টারের দাম কত?",
                       "text", None, [], [])
    assert "user" in seen
    assert "দোকান" in seen["user"] and "৫০০ টাকা" in seen["user"]


@pytest.mark.asyncio
async def test_general_question_without_ai_answer_is_honest_unknown(monkeypatch):
    """(c) A general question the AI cannot answer: reason "unknown" with an
    owner task — never a scripted ask/shop template as the answer."""
    seen: dict[str, str] = {}

    async def fake_run(db, task, system, user, **k):
        seen["user"] = user
        return _no_answer_json(summary="আবহাওয়া জানতে চান", need="আবহাওয়া জানা")

    monkeypatch.setattr(ai_hub, "run", fake_run)
    d = await brain.decide(None, _abo_cfg(), _contact(category="personal"), "আজকের আবহাওয়া কেমন হবে?",
                           "text", None, [], [])
    assert d.reason == "unknown"
    assert d.tasks and d.tasks[0].get("title")
    assert d.reply and not any(w in d.reply for w in ("দোকান", "পণ্য", "অর্ডার", "ক্যাটালগ", "৫০০"))
    assert "দোকান" not in seen.get("user", "")
