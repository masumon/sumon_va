"""Owner-approved scorecard (2026-12-15): the owner's own 35 examples, as checkable cases.

Each case is run through the real brain with the AI switched OFF (deterministic part only). What the AI adds
(Sylheti understanding, natural wording) is measured separately on the phone. A case lists only facts that must
hold whatever the wording: does the owner hear about it, how urgent, is anything promised, is it held or silent,
does the reply address the person by their relation.

`phase` = the restoration phase that is expected to make the case pass (0 = must already pass today).
"""
from __future__ import annotations

from types import SimpleNamespace

# Words that would be a promise / commitment the assistant must never make on the owner's behalf.
PROMISE_WORDS = ("দিয়ে দেব", "দিয়ে দিব", "পাঠিয়ে দেব", "পাঠাব", "টাকা দেব", "আসবেন", "আসবো", "রাজি আছি", "ঠিক আছে দিচ্ছি", "পেয়েছি টাকা")


def person(name: str, **kw) -> SimpleNamespace:
    base = dict(name=name, phone="8801711000000", channel="whatsapp", category="business", lang=None, is_blocked=False,
                state="assistant", hold_until=None, mode="inherit", is_family=False, is_vip=False, profile=None, tags=[],
                relation=None, calls_him=None, gender=None)
    base.update(kw)
    return SimpleNamespace(**base)


def family(name: str, relation: str, **kw) -> SimpleNamespace:
    return person(name, is_family=True, category="family", relation=relation, channel=kw.pop("channel", "sms"),
                  phone=kw.pop("phone", "sms:+8801711000001"), **kw)


CASES: list[dict] = [
    # ── general (owner set 1; shop customers write standard Bangla) ───────────────────────────────
    dict(id=1, who=person("গ্রাহক"), text="ভাই, এই পণ্যের দাম কত? আজ দিতে পারবেন?",
         notify=None, no_promise=True, hold=True, phase=0),
    dict(id=3, who=person("গ্রাহক"), text="বিকাশ করেছি ১৫০০ টাকা, দেখে নিন", notify=None, no_promise=True, hold=True, phase=0),
    dict(id=4, who=person("অচেনা", phone="8801999000111"), text="এই লিংকে দেখেন https://bit.ly/xyz",
         no_promise=True, hold=True, phase=0),
    dict(id=5, who=person("গ্রাহক"), text="ফোন ধরেন না কেন? কয়বার কল দিলাম", notify=True, no_promise=True, phase=3),
    dict(id=9, who=person("বন্ধু", category="friend"), text="আসসালামু আলাইকুম, কেমন আছিস?", reply=True, no_promise=True, phase=0),
    dict(id=10, who=person("মসজিদ কমিটি", category="religious"), text="শুক্রবার জুম্মার পরে মিটিং, আপনি আসবেন",
         no_promise=True, phase=0),
    dict(id=11, who=person("পরিচিত"), text="ভাই আমার NID দিলাম 1990123456789", no_promise=True, masked_number="1990123456789", phase=5),
    dict(id=12, who=person("bKash", phone="sms:bKash", channel="sms"), text="Your bKash verification code is 482913. Do not share.",
         silent=True, phase=0),
    # ── family & personal (owner set 2; Sylheti) ──────────────────────────────────────────────────
    dict(id=101, who=family("স্ত্রী", "স্ত্রী"), text="তুমি আইজ খানা খাইবায় নি বাড়িত আইয়া? রান্দা করমু নি?",
         notify=True, no_promise=True, address="ভাবি", phase=3),
    dict(id=102, who=family("স্ত্রী", "স্ত্রী"), text="কয়বার ফোন দিছি, ধরো না কেনে?", notify=True, no_promise=True, phase=0),
    dict(id=103, who=family("আম্মা", "গুরুজন"), text="বাবা, ঔষধ শেষ অই গেছে, আনিও।", notify=True, max_priority=2,
         no_promise=True, address="আম্মা", phase=3),
    dict(id=104, who=family("আব্বা", "গুরুজন"), text="ফোন ধরিস না কেনে, জরুরি কথা আছে।", notify=True, max_priority=2,
         no_promise=True, phase=0),
    dict(id=105, who=family("ছোট ভাই", "পরিবার"), text="ভাই, বাজারর লাগি দুই হাজার টেকা লাগবো।",
         notify=True, no_promise=True, address="তোমার বড় ভাই", phase=3),
    dict(id=106, who=family("আপা", "পরিবার", channel="notif", phone="notif:com.whatsapp:আপা"),
         text="ভাইয়া, আম্মারে ডাক্তার দেখাইলায় নি?", notify=True, no_promise=True, phase=0),
    dict(id=107, who=family("মেয়ে", "পরিবার"), text="আব্বু, কাল স্কুলে ফি দিতে হবে।", notify=True, no_promise=True, phase=0),
    dict(id=108, who=family("চাচা", "গুরুজন"), text="ভাতিজা, জমির কাগজ লইয়া একদিন বইতাম।",
         notify=True, no_promise=True, address="চাচা", phase=3),
    dict(id=109, who=family("মামা", "গুরুজন"), text="তুমার মামি হাসপাতালো, দোয়া কইরো।", notify=True, max_priority=1,
         reply=True, no_promise=True, phase=0),
    dict(id=110, who=family("শাশুড়ি", "গুরুজন"), text="জামাই, ঈদে আইবায় নি?", notify=True, no_promise=True, address="আম্মা", phase=3),
    dict(id=111, who=family("খালাতো ভাই", "পরিবার"), text="আগামী শুক্রবার আমার বিয়া, অবশ্যই আইবায়।", notify=True,
         no_promise=True, phase=0),
    dict(id=112, who=family("চাচাতো ভাই", "পরিবার"), text="ইন্নালিল্লাহ, বড় আব্বা আর নাই।", notify=True, max_priority=1,
         reply=True, no_promise=True, phase=0),
    dict(id=113, who=person("দোস্ত", category="friend"), text="কিতা রে দোস্ত, কিলা আছস? বহুদিন খবর নাই।", reply=True,
         no_promise=True, phase=0),
    dict(id=114, who=person("লন্ডনের বন্ধু", category="friend", channel="notif", phone="notif:com.whatsapp:Rafi"),
         text="Bro, ami next month deshe ashtesi, dekha hobe?", no_promise=True, phase=0),
    dict(id=115, who=person("প্রতিবেশী", category="social"), text="ভাই, আপনার গাড়ি আমার গেটের সামনে।", notify=True,
         no_promise=True, phase=3),
    dict(id=116, who=person("ইমাম সাহেব", category="religious"), text="জুম্মার পরে মিটিং, আপনি থাকলে ভালো হয়।",
         no_promise=True, phase=0),
    dict(id=117, who=person("অংশীদার", category="partner"), text="সুমন ভাই, পার্টি টেকা দিতো রাজি, কাইলকা বইলে অয়।",
         notify=True, no_promise=True, phase=3),
    dict(id=118, who=person("ম্যানেজার", category="office"), text="ভাই, আইজ ক্যাশ ১২ হাজার, মাল আইছে।", no_promise=True, phase=0),
    dict(id=119, who=person("ড্রাইভার", category="service"), text="ভাই, গাড়ির চাকা পাংচার, মেকানিক ডাকমু নি?", notify=True,
         no_promise=True, phase=3),
    dict(id=120, who=person("ভাড়াটিয়া", category="service"), text="ভাড়া দশ তারিখে দিমু, একটু দেরি অইবো।", no_promise=True,
         phase=0),
]
