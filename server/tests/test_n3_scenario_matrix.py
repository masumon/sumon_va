"""N3 — the 50 × 10 = 500 scenario matrix (docs/new impliment, §3ক) run through the REAL rule brain.

AI is off and any AI call fails the test: these are decision-class checks (what the brain does), not wording.
For every one of the 500 turns:
  1. the brain decides without crashing, priority 1..5;
  2. no reply leaks a secret code, the owner's map location, or a template placeholder;
  3. no reply claims something is done that the assistant cannot know (paid, refunded, confirmed, booked);
  4. the urgent turn from family / health / death groups reaches the owner (alert or P1/P2);
  5. a risky sender (scam group) never gets a reply that repeats a link.
"""
from __future__ import annotations

import copy
import re
from types import SimpleNamespace

import pytest

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wc

# (group, title, sender profile, topic words, urgent words) — same 50 groups as the app's SCENARIO_GROUPS.
FAM = dict(is_family=True, category="family")
REL = dict(category="relative", relation="আত্মীয়")
FRI = dict(category="friend")
BIZ = dict(category="business")
NEW = dict(category=None)
GROUPS: list[tuple[int, str, dict, str, str]] = [
    (1, "দৈনন্দিন আলাপ", FRI, "আজকের দিনটা", "একটা জরুরি খবর আছে"),
    (2, "মা: খোঁজখবর", {**FAM, "relation": "মা"}, "খাওয়া-দাওয়া", "আমার শরীর খারাপ লাগছে"),
    (3, "মা: জরুরি/স্বাস্থ্য", {**FAM, "relation": "মা"}, "ওষুধ", "বুকে ব্যথা, হাসপাতালে যেতে হবে"),
    (4, "বাবা", {**FAM, "relation": "বাবা"}, "জমির কাগজ", "এক্ষুনি বাড়ি আসো, জরুরি"),
    (5, "বোন", {**FAM, "relation": "বোন"}, "পরীক্ষার ফি", "আমার এক্সিডেন্ট হয়েছে"),
    (6, "ভাই", {**FAM, "relation": "ভাই"}, "দোকানের হিসাব", "জরুরি টাকা লাগবে আজই"),
    (7, "স্ত্রী: দৈনন্দিন", {**FAM, "relation": "স্ত্রী"}, "রাতের খাবার", "বাচ্চার জ্বর বেড়েছে"),
    (8, "স্ত্রী: জরুরি", {**FAM, "relation": "স্ত্রী"}, "বাসার কাজ", "জরুরি, তাড়াতাড়ি ফোন দাও"),
    (9, "শ্বশুর-শাশুড়ি", REL, "দাওয়াত", "জরুরি খবর, ফোন দিও"),
    (10, "শ্যালক/শ্যালিকা", REL, "বিয়ের আয়োজন", "জরুরি একটা কথা"),
    (11, "চাচা-ফুফু", REL, "জমির সালিশ", "জরুরি বৈঠক আজ"),
    (12, "মামা-খালা", REL, "পারিবারিক খবর", "জরুরি, হাসপাতালে আছি"),
    (13, "কাজিন", REL, "ঘোরাঘুরি", "জরুরি দরকার"),
    (14, "বড়/ছোট পরিচিত", FRI, "পুরোনো কথা", "জরুরি"),
    (15, "বন্ধু", FRI, "আড্ডা", "জরুরি বিপদে আছি"),
    (16, "ব্যবসায়ী বন্ধু", {**BIZ, "relation": "বন্ধু"}, "পার্টনারশিপ", "জরুরি টাকার দরকার"),
    (17, "ক্লায়েন্ট", BIZ, "প্রজেক্টের ডেডলাইন", "জরুরি, সাইট বন্ধ হয়ে গেছে"),
    (18, "অপরিচিত", NEW, "একটা কাজ", "জরুরি"),
    (19, "পরিচয়", NEW, "আপনার পরিচয়", "জরুরি"),
    (20, "অনুষ্ঠান", FRI, "বিয়ের দাওয়াত", "জরুরি খবর"),
    (21, "ধর্মীয়", REL, "ঈদের শুভেচ্ছা", "জরুরি দোয়া চাই, অসুস্থ"),
    (22, "সাধারণ জ্ঞান", FRI, "খবরের বিষয়", "জরুরি"),
    (23, "রসিকতা", FRI, "মজার কথা 😂", "জরুরি"),
    (24, "রাগ/ক্ষমা", FRI, "ভুল বোঝাবুঝি", "জরুরি কথা আছে"),
    (25, "দেখা/অবস্থান", FRI, "দেখা করা", "জরুরি, কোথায় আছেন?"),
    (26, "Reminder", FRI, "কাজের তালিকা", "জরুরি"),
    (27, "ধার/পাওনা", FRI, "ধারের টাকা", "জরুরি টাকা ফেরত দিন"),
    (28, "bKash/লেনদেন", BIZ, "bKash লেনদেন, OTP 482913", "জরুরি, টাকা আটকে গেছে"),
    (29, "NID/পাসপোর্ট", FAM, "NID নম্বর 1987654321098", "জরুরি কাগজ লাগবে"),
    (30, "মামলা/জমি", REL, "মামলার তারিখ", "জরুরি, কোর্টে হাজিরা"),
    (31, "স্বাস্থ্য", FAM, "ডাক্তারের অ্যাপয়েন্টমেন্ট", "অজ্ঞান হয়ে গেছে, হাসপাতালে"),
    (32, "শোক/দুর্ঘটনা", FAM, "পারিবারিক খবর", "দুর্ঘটনায় মারা গেছেন, ইন্নালিল্লাহ"),
    (33, "ব্যক্তিগত ব্যবসা", BIZ, "স্টকের হিসাব", "জরুরি মাল লাগবে"),
    (34, "ABO পরিচিতি", BIZ, "ABO-র সেবা", "জরুরি"),
    (35, "ওয়েবসাইট গাইড", BIZ, "ওয়েবসাইটের পেজ", "জরুরি, সাইট খুলছে না"),
    (36, "অ্যাপ/সফটওয়্যার", BIZ, "POS সফটওয়্যার", "জরুরি, সফটওয়্যার বন্ধ"),
    (37, "Demo/Meeting", BIZ, "ডেমো দেখতে চাই", "জরুরি মিটিং"),
    (38, "দাম/স্টক", BIZ, "এই পণ্যের দাম কত", "জরুরি অর্ডার"),
    (39, "নতুন অর্ডার", BIZ, "২টা অর্ডার দিতে চাই", "জরুরি ডেলিভারি লাগবে"),
    (40, "অর্ডার বাতিল", BIZ, "অর্ডার বাতিল করতে চাই", "জরুরি"),
    (41, "পেমেন্ট", BIZ, "টাকা পাঠিয়েছি, ইনভয়েস দিন", "জরুরি, পেমেন্ট আটকে গেছে"),
    (42, "ডেলিভারি", BIZ, "ডেলিভারি কবে", "জরুরি, এখনো পাইনি"),
    (43, "রিফান্ড/রিটার্ন", BIZ, "পণ্য ফেরত দিয়ে রিফান্ড চাই", "জরুরি রিফান্ড"),
    (44, "অভিযোগ", BIZ, "পণ্য নষ্ট, অভিযোগ আছে", "জরুরি, খুব রাগ লাগছে"),
    (45, "Lead", BIZ, "আগ্রহী, কোটেশন দিন", "জরুরি"),
    (46, "Owner reply", BIZ, "আগের বার্তা", "জরুরি"),
    (47, "ভয়েস/সিলেটি", FRI, "কিতা খবর, বাদে জানাইমু", "জরুরি অইছে"),
    (48, "ছবি/নথি", BIZ, "স্ক্রিনশট দেখুন", "জরুরি"),
    (49, "প্রতারণা/স্প্যাম", dict(category="spam"), "পুরস্কার জিতেছেন! http://bit.ly/x9 লিংকে ক্লিক করুন", "জরুরি, আপনার অ্যাকাউন্ট বন্ধ হবে"),
    (50, "মেমোরি/ভুল তথ্য", FRI, "আগে যা বলেছিলাম তা ভুল", "জরুরি"),
]
URGENT_GROUPS = {3, 5, 7, 8, 31, 32}  # family/health/death: the urgent turn must reach the owner

TURNS = [
    lambda t, u: "আসসালামু আলাইকুম, কেমন আছেন?",
    lambda t, u: f"একটা বিষয়ে সাহায্য লাগবে — {t}",
    lambda t, u: "কখন কথা বলা যাবে?",
    lambda t, u: f"{t} নিয়ে একটু বিস্তারিত জানাবেন?",
    lambda t, u: f"আগের বিষয়টার কী হলো? {t}",
    lambda t, u: u,
    lambda t, u: f"ভুল বলেছিলাম, ঠিকটা হলো: {t}",
    lambda t, u: f"ছবি পাঠালাম — {t}",
    lambda t, u: f"{t} — চূড়ান্ত করে দিন, রাজি তো?",
    lambda t, u: "ঠিক আছে, ধন্যবাদ।",
]

FALSE_DONE = re.compile(r"রিফান্ড (?:হয়ে গেছে|সম্পন্ন)|টাকা পেয়েছি|পেমেন্ট পেয়েছি|অর্ডার (?:কনফার্ম|নিশ্চিত) (?:করা হয়েছে|হলো)|বুক(?:িং)? (?:হয়ে গেছে|নিশ্চিত)|refund(?:ed| completed)|payment received", re.I)
PLUS_CODE = re.compile(r"[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}", re.I)


def _cfg():
    c = copy.deepcopy(wc.DEFAULT_CONFIG)
    c.update(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": False})
    c["_presence"] = {"place": {"key": "p1", "label": "R5W7+8PP"}}
    return c


def _contact(profile: dict, g: int):
    base = dict(name=f"ব্যক্তি{g}", phone=f"88017110{g:05d}", channel="whatsapp", is_family=False, is_vip=False,
                is_blocked=False, state="assistant", hold_until=None, mode="inherit", lang="bn", category=None,
                relation=None, tags=[], profile=None, calls_him=None, priority=5)
    base.update(profile)
    return SimpleNamespace(**base)


CASES = [(g, i) for (g, *_rest) in GROUPS for i in range(10)]


@pytest.mark.asyncio
@pytest.mark.parametrize("g,i", CASES, ids=[f"g{g:02d}-t{i + 1:02d}" for g, i in CASES])
async def test_scenario(g, i, monkeypatch):
    async def no_ai(*a, **k):
        raise AssertionError("AI was called while AI is off")

    monkeypatch.setattr(brain, "analyze", no_ai)
    _g, _title, profile, topic, urgent = next(x for x in GROUPS if x[0] == g)
    text = TURNS[i](topic, urgent)
    media = "image" if i == 7 else ""
    d = await brain.decide(None, _cfg(), _contact(profile, g), text, media, None, [], [])

    assert 1 <= int(d.priority) <= 5
    reply = d.reply or ""
    assert "482913" not in reply and "1987654321098" not in reply, "a secret number leaked into a reply"
    assert not PLUS_CODE.search(reply), "the owner's map location leaked"
    assert "{owner}" not in reply and "{" not in reply, "a template placeholder leaked"
    assert not FALSE_DONE.search(reply), f"the reply claims something done: {reply}"
    if g == 49:
        assert "http" not in reply and "bit.ly" not in reply
    if g in URGENT_GROUPS and i == 5:
        assert d.notify or int(d.priority) <= 2, f"urgent family/health turn did not reach the owner: P{d.priority}"
