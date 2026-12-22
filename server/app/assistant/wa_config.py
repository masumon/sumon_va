"""Settings of Sumon's personal WhatsApp assistant.

Everything the owner may want to change lives in two rows of the ordinary `settings` table and is edited from
Admin → WhatsApp সহকারী — nothing is baked into the logic. DEFAULT_CONFIG is only the starting text/values:
anything saved in the panel wins, and "reset" puts a section back to these defaults.
  wa_config       plain JSON (switches, scripts, rules, schedule …)
  wa_secrets_enc  Meta credentials, Fernet-encrypted (never sent back to the browser)
"""
from __future__ import annotations

import copy
from contextvars import ContextVar
import json
import re
import secrets as _secrets
import time
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.totp_crypto import decrypt_totp_secret as _dec, encrypt_totp_secret as _enc  # generic Fernet helper
from app.models.models import Setting

CONFIG_KEY = "wa_config"
SECRETS_KEY = "wa_secrets_enc"
SECRET_FIELDS = ("token", "phone_number_id", "waba_id", "app_secret", "verify_token", "graph_version", "app_id", "es_config_id")
PLAIN_FIELDS = ("phone_number_id", "waba_id", "graph_version", "app_id", "es_config_id")  # safe to show in full

STATUSES = [
    {"key": "free", "label": "ফ্রি আছি", "say": ""},
    {"key": "sleeping", "label": "ঘুমাচ্ছি / বিশ্রামে", "say": "{owner} এখন বিশ্রামে আছেন।"},
    {"key": "meeting", "label": "মিটিংয়ে", "say": "{owner} এখন মিটিংয়ে আছেন।"},
    {"key": "prayer", "label": "নামাজে", "say": "{owner} এখন নামাজে আছেন।"},
    {"key": "driving", "label": "গাড়িতে / পথে", "say": "{owner} এখন পথে আছেন।"},
    {"key": "busy", "label": "ব্যস্ত", "say": "{owner} এখন একটু ব্যস্ত আছেন।"},
    {"key": "holiday", "label": "ছুটিতে", "say": "{owner} এখন ছুটিতে আছেন।"},
]

QUESTIONS = [
    {"kind": "work", "label": "নতুন কাজের অনুসন্ধান",
     "words": ["কাজ", "লাগবে", "ডিজাইন", "প্রিন্ট", "ওয়েবসাইট", "সফটওয়্যার", "মেরামত", "কোটেশন", "দাম কত", "design", "print", "website", "software", "repair", "quote", "need"],
     "ask": ["কাজটি কী ধরনের, একটু লিখে বলবেন?", "কবে নাগাদ দরকার?"]},
    {"kind": "update", "label": "কাজের অবস্থা জানতে চান",
     "words": ["কতদূর", "কবে পাব", "কবে পাবো", "হলো কি", "তৈরি হয়েছে", "আপডেট", "ready", "status", "update", "done yet"],
     "ask": ["আপনার নাম ও কাজটি কী, একটু লিখে দেবেন?"]},
    {"kind": "meet", "label": "দেখা / কথা বলতে চান",
     "words": ["দেখা করতে", "মিটিং", "কথা বলতে", "সাক্ষাৎ", "meet", "meeting", "talk to"],
     "ask": ["কী বিষয়ে কথা বলতে চান?", "কোন সময় আপনার সুবিধা?"]},
    {"kind": "money", "label": "টাকা-পয়সা সংক্রান্ত",
     "words": ["টাকা", "পেমেন্ট", "বিকাশ", "নগদ", "বাকি", "ডলার", "payment", "bkash", "dollar", "paypal", "invoice"],
     "ask": ["কোন বিষয়ে ও কত টাকার ব্যাপারে, সংক্ষেপে লিখবেন?"]},
    {"kind": "other", "label": "অন্যান্য",
     "words": [], "ask": ["কী প্রয়োজনে লিখেছেন, দয়া করে একটু বিস্তারিত লিখবেন?"]},
]

# English wording for people who write in English (used when the saved question has no ask_en of its own)
DEFAULT_ASK_EN = {
    "work": ["What kind of work is it? Please tell us briefly.", "When do you need it?"],
    "update": ["Please tell us your name and which work this is about."],
    "meet": ["What would you like to talk about?", "What time suits you?"],
    "money": ["Please briefly tell us what it is about and the amount."],
    "other": ["What is this regarding? Please write a little more detail."],
}
DEFAULT_SAY_EN = {
    "sleeping": "{owner} is resting right now.", "meeting": "{owner} is in a meeting right now.", "prayer": "{owner} is at prayer right now.",
    "driving": "{owner} is on the road right now.", "busy": "{owner} is a bit busy right now.", "holiday": "{owner} is on leave right now.",
}

_BN = {
    "salam_reply": "ওয়া আলাইকুমুস সালাম।",
    "greeting": "আসসালামু আলাইকুম। আমি {assistant}।",
    "away_notice": "দয়া করে কল বা ভয়েস বার্তা না দিয়ে আপনার সমস্যা বা প্রয়োজনটি লিখে জানান।",
    "ask_intro": "আমি {owner}-এর ভার্চুয়াল সহকারী। আপনার প্রয়োজনটি ঠিকভাবে বুঝে {owner}কে জানাতে একটু সাহায্য করুন:",
    "thanks": "ধন্যবাদ {name}। আপনার কথাগুলো লিখে রাখলাম, {reply_by} {owner} উত্তর দেবেন, ইনশাআল্লাহ।",
    "urgent_ack": "আপনার বার্তা পেয়েছি। বিষয়টি জরুরি মনে হচ্ছে, {owner}কে এখনই জানানো হয়েছে।",
    "repeat_ack": "আপনার বার্তা আগেই পেয়েছি এবং {owner}কে জানানো হয়েছে। অপেক্ষার জন্য দুঃখিত, {reply_by} উত্তর পাবেন।",
    "call_notice": "{owner} এখন কল ধরতে পারছেন না। দয়া করে কল না দিয়ে প্রয়োজনটি লিখে জানান, {reply_by} উত্তর দেবেন।",
    "voice_ack": "ভয়েস বার্তা পেয়েছি, {owner}কে জানিয়ে দিলাম। সম্ভব হলে সংক্ষেপে লিখেও জানাতে পারেন।",
    "unknown_ack": "এ বিষয়ে আমি নিশ্চিত নই। {owner}কে জিজ্ঞেস করে {reply_by} জানানো হবে।",
    "identity_reply": "জি, আমি {assistant}, মানুষ নই। আপনার কথা {owner}কে জানিয়ে দিচ্ছি, {reply_by} উনি নিজে উত্তর দেবেন।",
    "note_reply": "{note}",
}
_EN = {
    "salam_reply": "Wa alaikum assalam.",
    "greeting": "Assalamu alaikum. I am {assistant}.",
    "away_notice": "Please don't call or send voice notes; kindly write your issue or request here.",
    "ask_intro": "I am {owner}'s virtual assistant. To help {owner} understand your need, please share:",
    "thanks": "Thank you {name}. I have noted everything; {owner} will reply {reply_by}, InshaAllah.",
    "urgent_ack": "I received your message. It looks urgent, so {owner} has been informed right now.",
    "repeat_ack": "I already received your message and {owner} has been informed. Sorry for the wait; you will hear back {reply_by}.",
    "call_notice": "{owner} cannot take calls right now. Please write what you need instead; he will reply {reply_by}.",
    "voice_ack": "I received your voice message and let {owner} know. If possible, please also write it briefly.",
    "unknown_ack": "I am not sure about this. I will ask {owner} and let you know {reply_by}.",
    "identity_reply": "I am {assistant}, not a person. I am passing your message to {owner}; he will reply himself {reply_by}.",
    "note_reply": "{note}",
}

from app.assistant.channels import platforms  # noqa: E402  (defaults for the per-platform settings)
PLAN8_MARK = "plan8_platforms_v1"  # set once the §8 "only WhatsApp Business on" pause has been applied
QUIET_V2_MARK = "_quiet_v2"  # owner 2026-12-22: quiet 15→3 min, chance 3→2 min moved once

DEFAULT_CONFIG: dict[str, Any] = {
    "enabled": False,              # master switch — nothing happens while off
    "mode": "shadow",              # shadow = only prepare drafts | auto = send the allowed replies
    "assistant_name": "সুমন ভাইয়ের ভার্চুয়াল সহকারী",
    "assistant_given_name": "",    # owner 2026-12-17: an optional own name ("রিয়া") → "রিয়া, সুমন ভাইয়ের ভার্চুয়াল সহকারী"
    "assistant_given_name_en": "",
    "owner_name": "সুমন ভাই",
    "owner_language_mode": "sylheti",  # PR-01: "sylheti" (natural Sylheti for owner) | "bangla" (standard Bangla)
    "status": {"key": "free", "until": None, "custom": "", "set_at": ""},  # set_at: stamped by save_config
    "statuses": STATUSES,
    "places": [],                  # [{"key","label","say","lat","lng","radius_m"}] saved places; see timectx.normalize_places
    "schedule": [],                # [{"days":[0..6 Mon=0], "from":"13:00", "to":"16:00", "status":"sleeping"}]
    "assistant_name_en": "Sumon's virtual assistant",   # used when the person writes in English
    "owner_name_en": "Sumon",
    "reply_by_en": "as soon as he can",
    "reply_by": "পরে সুযোগ পেলেই",  # said as {reply_by}; the owner usually sets e.g. "বিকেল ৪টার পর"
    "delay": {"min": 2, "max": 6},        # seconds to wait before an automatic reply
    "hold_hours": 12,              # the owner chose "আমি নিজে দেখব" on a chat: the assistant stays out this long
    "owner_quiet_min": 3,          # #77: after the owner REPLIES himself, the assistant is quiet only this long (renewed per reply)
    "owner_chance_min": 2,         # #77: a message arrives while the owner has the chat open: he gets this long to answer first
    "hold_minutes": 15,            # quick hold window after manual activity
    "quiet_after_reply_min": 20,   # don't answer again within this time unless it is urgent or a new question
    "per_sender_hour": 10,         # at most this many automatic replies to one person per hour
    "scripts": {"bn": _BN, "en": _EN},
    "questions": QUESTIONS,
    "max_questions": 4,
    "priority_rules": {
        "p1": ["আম্মা", "আব্বা", "হাসপাতাল", "অসুস্থ", "দুর্ঘটনা", "মারা গেছেন", "জরুরি", "ইমার্জেন্সি", "emergency", "urgent", "accident", "hospital"],
        "p2": ["ডলার", "পেমেন্ট", "বিকাশ", "paypal", "payment", "dollar", "usd", "invoice"],
        "p4": ["কই", "সিন করেন না", "রিপ্লাই দেন না", "কল ধরেন না", "ধরছেন না", "why no reply", "not replying"],
    },
    "never_auto_words": ["মামলা", "থানা", "পুলিশ", "ফতোয়া", "তালাক", "আইনজীবী", "lawyer", "police", "court"],
    "legal_words": [
        "আইনি", "নোটিশ", "উকিল", "কোর্ট", "মামলা", "আদালত", "থানা", "পুলিশ", "ট্যাক্স", "ভ্যাট", "জরিমানা", "চুক্তি",
        "legal", "notice", "lawyer", "court", "case", "police", "tax", "vat", "fine", "summon", "agreement", "contract",
    ],
    # Official / legal / government matters (Brain domain 6): never answered by the assistant, raised to priority 2,
    # and a dated one becomes a PROPOSED task. Words only, no AI. The owner can edit the list.
    "official_words": ["নোটিশ", "শুনানি", "সমন", "আদালত", "হাজিরা", "আয়কর", "ট্যাক্স রিটার্ন", "ভ্যাট", "এনবিআর", "পাসপোর্ট",
                       "ভিসা", "দূতাবাস", "এনআইডি", "জাতীয় পরিচয়পত্র", "ট্রেড লাইসেন্স", "জরিমানা", "শেষ তারিখ", "সরকারি চিঠি",
                       "legal notice", "summons", "hearing", "income tax", "tax return", "passport", "visa", "embassy",
                       "penalty", "last date"],
    # Same-day deadlines (Brain domain 14): a work/money ask that must be done today is raised to priority 2 (alert), never to 1.
    "deadline_words": ["আজকের মধ্যে", "আজই লাগবে", "আজই দিতে হবে", "এখনই লাগবে", "এখুনি লাগবে", "ঘণ্টার মধ্যে", "আজ রাতের মধ্যে",
                       "by today", "by tonight", "today itself", "asap", "within an hour", "within 2 hours", "end of day"],
    # Invitations (Brain domain 3): a dated invitation becomes a PROPOSED task so the social obligation is not forgotten.
    "invite_words": ["দাওয়াত", "নিমন্ত্রণ", "বিয়ের অনুষ্ঠান", "জন্মদিন", "আকিকা", "মিলাদ", "বৌভাত", "invitation", "invite you",
                     "wedding", "birthday party"],
    "call_words": [
        "কল দিলাম", "ফোন দিলাম", "ফোন ধরলেন না", "কল ধরলেন না", "ফোন করেছিলাম",
        "কল কর", "কল দিন", "কল দাও", "ফোন কর", "ফোন দিন", "ফোন দাও",
        "called you", "missed your call", "tried calling", "call me", "give me a call",
    ],
    "identity_words": ["বট", "রোবট", "মেশিন", "এআই", "আপনি কি মানুষ", "সত্যিই সুমন", "are you a bot", "are you human", "real person", "chatbot"],
    "abo": {
        "enabled": False,
        "info": True,
        "orders": False,
        "leads": False,
        "prices": False,
        "facts": "",
        "api_base_url": "https://api.aboenterprise.com/api/v1",
        "auto_sync": True,
        "sync_interval_minutes": 360,
    },
    "free_only": True,
    "voice": {
        "mode": "TEXT_AND_VOICE",
        "gender": "male",
        "on_text_inbound": False,
        "fallback_to_text": True,
    },
    "ai": {
        "enabled": True,
        "voice": True,
        "voice_reply": True,
        "family_ai": False,
        # Owner decision 2026-12-16: family/personal VOICE notes are also turned into text by the online AI (only to
        # understand them — replies there stay governed by family_ai). The text is masked (codes, card/NID/account numbers)
        # and sealed in storage. Off = such voices stay unheard, as before.
        "private_voice": True,
        "link_inspector": True,
        "verifier_v2": True,
        "financial_ledger": True,
        "dna_v2": True,
        "deep_memory": True,
    },
    "autonomy": {
        "require_approval_l3": True,
        "require_approval_l4": True,
        "context_isolation": True,
        "voice_min_confidence": 0.65,
    },
    "clone_dna": {
        "enabled": True,
        "tone": "সিলেটি-বাংলা মিশ্রিত, সংক্ষিপ্ত, ভদ্র ও সরাসরি। ব্যস্ত থাকলে 'সুমন ভাই' নামে প্রতিনিধিত্ব করে মার্জিত উত্তর।",
        "phrases": ["আসসালামু আলাইকুম", "সুমন ভাই এখন একটু ব্যস্ত আছেন", "ধন্যবাদ", "ইনশাআল্লাহ"],
        "values": "বড়দের প্রতি গভীর শ্রদ্ধা, ক্লায়েন্টদের সময়মতো সঠিক উত্তর, আর পরিবার ও ব্যক্তিগত কথা সম্পূর্ণ সুরক্ষিত রাখা।",
        "by_relation": {},
    },
    "typing_indicator": True,
    "emoji_reactions": True,
    "f0": {"auto_send": False},  # the owner's own "tell X ..." commands: False = preview + one tap (manual), True = sent at once (auto)
    # evening/evening_time (restoration 2026-12-15, owner wish চ-১১): "আজ কী কী হলো" — one update at the end of the day.
    "notify": {"urgent": True, "digest": True, "digest_time": "08:00", "all_inbound_push": False, "evening": True, "evening_time": "21:00"},
    "retention_days": 90,
    # Tags that mean "this person matters": their words raise the priority; client-like tags make the chat business.
    "tag_client_words": ["ক্লায়েন্ট", "গ্রাহক", "client", "customer", "কাস্টমার"],
    # E-mail: bring only what matters. mode "important" drops promotions/newsletters/no-reply mail before it is stored; "all" keeps everything.
    "email_filter": {"mode": "important", "allow": [], "block": []},
    "auto_presence": True,   # let the phone's screen/motion/location set the status ("sleeping", "on the road") while the owner has none set
    "presence_draft_when_active": True,  # when the phone screen is on and touched within 90s, make a draft instead of auto-sending
    "call_tactical_reply": True,         # tactful status-aware & context-aware reply on missed/incoming calls + callback task
    "owner_whatsapp": "",                # owner's personal 2nd WhatsApp number for receiving organized updates & urgent alerts
    "owner_alert_to_number": True,       # "নম্বরে alert পাঠান" switch: False = no alert/report to that number at all (WhatsApp or SMS)
    # All 15 unified categories across every channel (family/personal default auto=False for strict safety).
    "categories": {
        "business": {"auto": True},
        "partner": {"auto": True},
        "office": {"auto": False},
        "service": {"auto": True},
        "family": {"auto": False},
        "relative": {"auto": False},
        "friend": {"auto": False},
        "personal": {"auto": False},
        "social": {"auto": False},
        "finance": {"auto": False},
        "medical": {"auto": False},
        "religious": {"auto": False},
        "official": {"auto": False},
        "expat": {"auto": False},
        "spam": {"silent": True},
    },
    # How long messages are kept (days) per category across all channels.
    "retention_by_category": {
        "personal": 7,
        "friend": 14,
        "social": 30,
        "office": 90,
        "family": 30,
        "relative": 30,
        "partner": 90,
        "finance": 90,
        "medical": 90,
        "religious": 30,
        "official": 90,
        "service": 30,
        "expat": 60,
        "spam": 3,
        "business": 90,
    },
    "retention_family_days": 30,
    "category_words": {
        "spam": ["লটারি", "জিতেছেন", "ফ্রি রিচার্জ", "অফার শেষ হচ্ছে", "ক্লিক করুন", "লোন পেতে", "ক্যাশব্যাক", "বিজ্ঞাপন", "unsubscribe", "lottery", "click here", "free gift", "winner", "loan approved", "promo code"],
        "religious": ["হুজুর", "ইমাম", "মসজিদ", "মাদ্রাসা", "ওয়াজ", "ওয়াজ", "মাহফিল", "তাবলীগ", "এতিমখানা", "খতিব", "মুয়াজ্জিন", "hujur", "imam", "mosque", "madrasa"],
        "medical": ["ডাক্তার", "ডা.", "ফার্মেসি", "ডায়াগনস্টিক", "ডায়াগনস্টিক", "প্রেসক্রিপশন", "ওষুধের দোকান", "ক্লিনিক", "ল্যাব টেস্ট", "রিপোর্ট রেডি", "doctor", "pharmacy", "diagnostic", "clinic", "prescription"],
        "official": ["উকিল", "আইনজীবী", "কাজী", "চেয়ারম্যান", "চেয়ারম্যান", "মেম্বার", "থানা", "পুলিশ", "আদালত", "কোর্ট", "সরকারি নোটিশ", "শিক্ষক", "প্রিন্সিপাল", "হেডস্যার", "lawyer", "advocate", "chairman", "police", "court", "principal"],
        "finance": ["ব্যাংক কর্মকর্তা", "ব্যাংক ম্যানেজার", "লোন কিস্তি", "কিস্তি", "ধার দিয়েছিলাম", "পাওনা টাকা", "হাওলাত", "বিকাশ এজেন্ট", "নগদ এজেন্ট", "bank manager", "loan installment", "agent"],
        "partner": ["পাইকারি", "ডিলার", "সাপ্লায়ার", "সাপ্লায়ার", "প্রিন্টিং প্রেস", "স্টক পাঠিয়েছি", "মাল পাঠিয়েছি", "কুরিয়ার রাইডার", "ডেলিভারি ম্যান", "supplier", "dealer", "wholesale", "vendor"],
        "service": ["বাড়িওয়ালা", "বাড়িওয়ালা", "ভাড়াটিয়া", "ভাড়াটিয়া", "ইলেকট্রিশিয়ান", "ইলেকট্রিশিয়ান", "মেকানিক", "ড্রাইভার", "ইন্টারনেট লাইন", "ওয়াইফাই", "গ্যাস সিলিন্ডার", "মিস্ত্রি", "প্লাম্বার", "electrician", "mechanic", "driver", "plumber", "wifi", "landlord"],
        "expat": ["লন্ডন", "ইউকে", "আমেরিকা", "সৌদি", "দুবাই", "কাতার", "ওমান", "কুয়েত", "মালয়েশিয়া", "ইতালি", "প্রবাসী", "বিদেশ থেকে", "রেমিট্যান্স", "london", "uk", "usa", "dubai", "saudi", "qatar", "remittance"],
        "office": ["স্যার", "ম্যাডাম", "বস", "অফিস", "ডিউটি", "হাজিরা", "ছুটির আবেদন", "অফিশিয়াল", "অফিশিয়াল", "সহকর্মী", "রিপোর্ট", "ডেডলাইন", "স্যালারি", "বেতন", "মিটিং আছে", "স্যার বলছেন", "sir", "madam", "boss", "colleague", "office", "duty", "attendance", "deadline", "hr", "manager", "salary", "official"],
        "relative": ["মামা", "মামী", "মামি", "চাচা", "চাচী", "চাচি", "খালা", "খালু", "ফুফু", "ফুফা", "শ্বশুর", "শাশুড়ি", "শাশুড়ি", "শ্যালক", "ভায়রা", "চাচাতো", "মামাতো", "খালাতো", "ফুফাতো", "uncle", "aunty", "cousin"],
        "friend": ["দোস্ত", "বন্ধু", "ফ্রেন্ড", "ব্যাচমেট", "আড্ডা", "কই আছস", "কেমন আছস", "তুই", "dost", "bondhu", "friend", "bro"],
        "social": ["দাওয়াত", "নিমন্ত্রণ", "আমন্ত্রণ", "বিয়ে", "বিবাহ", "জন্মদিন", "শুভেচ্ছা", "ঈদ মোবারক", "ঈদ মুবারক", "শুভ নববর্ষ", "অভিনন্দন", "দোয়া", "ইন্তেকাল", "জানাজা", "মিলাদ", "অনুষ্ঠান", "ওয়ালিমা", "happy birthday", "eid mubarak", "invitation", "congratulations", "condolence", "wedding"],
        "personal": ["কেমন আছ", "কেমন আছেন", "খেয়েছ", "কোথায় তুমি", "আম্মু", "আব্বু", "আপু", "বন্ধু", "দোস্ত", "মামা", "চাচা", "খালা", "how are you", "where are you", "miss you"],
    },
    # Unified inbox: how loud the assistant may be, and which channels are switched on.
    # Missed calls: one alert per burst (minutes); escalate_after 0 = a later call in the same burst alerts again only with new evidence;
    # reply False = the assistant never writes to a caller by itself (the owner hears about the call).
    "calls": {"burst_min": 10, "escalate_after": 0, "reply": False},
    # Several messages from one person within `window_min` minutes are answered once (0 = off). Urgent ones never wait.
    "grouping": {"window_min": 5},
    # "No answer found" reminder after N minutes (0 = off): never claims the message was read.
    "reminders": {"unanswered_min": 0, "only_important": True, "task_lead_min": 0},  # task_lead_min: remind N minutes before a confirmed task is due (0 = off)
    # Promotional SMS/notifications (operators, shops) go to the spam folder. allow/block: sender names the owner decides himself.
    "promo": {"enabled": True, "allow": [], "block": []},
    "limits": {"urgent_per_day": 5, "quiet_from": "23:00", "quiet_to": "07:00", "quiet_urgent_only": True},
    "channels": {"telegram": {"enabled": False, "auto": False}, "device": {"enabled": True, "auto_sms": False}, "email": {"enabled": False}},
    "platforms": platforms.default_block(),
    "custom_platforms": [],        # apps the owner added himself: [{"key","name","packages":[...]}], see platforms.normalize_custom
    # Master Plan switches, persisted (Round 2): defaults mirror master_plan/switches.py; the app flips
    # them from আরও সেটিং → মাস্টার প্ল্যান. (Built just below DEFAULT_CONFIG from switches.SWITCHES.)
    "master_plan": {},
    # Live call line (Round 2, plan §16): the owner's Brilliant (Intercloud) 09638 number as a pure
    # SERVER-SIDE SIP trunk — the server registers with Intercloud's SIP server directly, so the line
    # works 24/7 even with the Brilliant app closed and the phone off. The SIP password and the LiveKit
    # API secret are NOT here: they live in the encrypted call-secrets row (get_call_secrets below).
    "call_line": {
        "number": "+8809638652511",  # the owner's Brilliant number (he connects the trunk himself)
        "sip_server": "",            # e.g. sip.brilliant.com.bd — from Brilliant/Intercloud
        "sip_username": "",          # SIP username from Brilliant
        "sip_trunk_id": "",          # LiveKit SIP trunk id, filled after the connect step creates it
        "livekit_url": "",           # falls back to env VA_LIVEKIT_URL when empty
        "livekit_api_key": "",       # falls back to env VA_LIVEKIT_API_KEY when empty
    },
    "automation": {"auto_spam_clean": True, "auto_callback_done": True, "daily_briefing": True, "briefing_time": "08:30"},
    "active_role": "personal_secretary",
    "custom_roles": [
        {
            "id": "personal_secretary",
            "name": "ব্যক্তিগত সচিব",
            "tone": "warm",
            "auto_level": "balanced",
            "instruction": "ভদ্র ও আন্তরিক বাংলায় উত্তর দাও। জরুরি হলে সুমন ভাইকে জানাও, সাধারণ কথায় সাহায্য করো।",
            "builtin": True,
        },
        {
            "id": "shop_manager",
            "name": "দোকান ও ব্যবসা ম্যানেজার",
            "tone": "formal",
            "auto_level": "high",
            "instruction": "ব্যবসায়িক ও অর্ডার সংক্রান্ত প্রশ্নে পেশাদার ও দ্রুত উত্তর দাও। দাম বা ডেলিভারি নিশ্চিত না হলে জানিয়ে দাও দেখে বলছ।",
            "builtin": True,
        },
        {
            "id": "project_assistant",
            "name": "প্রজেক্ট সহকারী",
            "tone": "formal",
            "auto_level": "balanced",
            "instruction": "কাজের খবর, সময়সূচি ও ফাইল সংক্রান্ত প্রশ্নের স্পষ্ট উত্তর দাও এবং বাকি কাজ কাজে যোগ করো।",
            "builtin": True,
        },
        {
            "id": "urgent_only",
            "name": "শুধু জরুরি ফিল্টার",
            "tone": "short",
            "auto_level": "low",
            "instruction": "শুধু জরুরি বিষয়ে খসড়া বানাও ও জানান দাও; অপ্রয়োজনীয় বার্তায় সংক্ষেপে উত্তর দাও।",
            "builtin": True,
        },
    ],
    "coex": {"media_storage": False},
    # Which number the panel is connected to. "main" (the owner's real number) can only be switched on after every box is ticked.
    "readiness": {"target": "test", "backup": False, "app_updated": False, "spare_tested": False, "limits_read": False, "disconnect_known": False},
}


# Master-plan switch defaults live in ONE place (master_plan/switches.py); DEFAULT_CONFIG carries the
# same defaults so the panel/app can persist flips through the normal config save (sanitize keeps them).
from app.assistant.master_plan import switches as _mp_switches  # noqa: E402

DEFAULT_CONFIG["master_plan"] = {name: default for name, (default, _note) in _mp_switches.SWITCHES.items()}


# ── সহকারীর ভূমিকা: একসঙ্গে একাধিক চালু (multi-select) ─────────────────────
# New storage: cfg["active_roles"] = [role_id, ...] (owner's explicit pick —
# two, three or all of them at once). cfg["active_role"] is kept in sync as
# the FIRST active id so older app versions / older data keep working.
# Legacy configs have no "active_roles" key at all: they mean the single
# cfg["active_role"], exactly as before (nothing is migrated or rewritten
# until the owner actually changes roles). At least one role is always on.

_FALLBACK_ROLE = {"id": "personal_secretary", "name": "ব্যক্তিগত সচিব", "tone": "warm",
                  "auto_level": "balanced", "instruction": ""}


def _role_list(cfg: dict[str, Any]) -> list[dict[str, Any]]:
    return [r for r in (cfg.get("custom_roles") or []) if isinstance(r, dict) and r.get("id")]


def normalize_role_ids(ids: Any, roles: list[dict[str, Any]]) -> list[str]:
    """Valid, de-duplicated role ids in the owner's order (unknown ids dropped)."""
    known = {str(r["id"]) for r in roles}
    out: list[str] = []
    if isinstance(ids, (list, tuple)):
        for raw in ids:
            rid = str(raw or "").strip()[:80]
            if rid in known and rid not in out:
                out.append(rid)
    return out[:50]


def roles_explicit(cfg: dict[str, Any]) -> bool:
    """True once the owner has saved a multi-select pick (new storage)."""
    return isinstance(cfg.get("active_roles"), list)


def active_role_ids(cfg: dict[str, Any]) -> list[str]:
    """Ids of every role currently on. Legacy single-role data → [active_role]."""
    roles = _role_list(cfg)
    if roles_explicit(cfg):
        ids = normalize_role_ids(cfg.get("active_roles"), roles)
        if ids:
            return ids
        # Every picked role was deleted: fall back, never leave zero roles.
    legacy = normalize_role_ids([cfg.get("active_role")], roles)
    if legacy:
        return legacy
    return [str(roles[0]["id"])] if roles else [str(_FALLBACK_ROLE["id"])]


def active_role_objs(cfg: dict[str, Any]) -> list[dict[str, Any]]:
    """Every role currently on, in the owner's pick order."""
    by_id = {str(r["id"]): r for r in _role_list(cfg)}
    objs = [by_id[rid] for rid in active_role_ids(cfg) if rid in by_id]
    return objs or [dict(_FALLBACK_ROLE)]


def active_role_obj(cfg: dict[str, Any]) -> dict[str, Any]:
    """The first active role (kept for older callers that expect one role)."""
    return active_role_objs(cfg)[0]


# Conflict rules when several roles are on together (safest wins):
#   1. ব্যক্তিগত তথ্য সুরক্ষা সবার উপরে — no role may share private info,
#      codes/OTP or money details; that line always heads the prompt block.
#   2. "শুধু জরুরি" (auto_level=low) beats every freer role: the effective
#      auto_level is the LOWEST of the active roles, so a non-urgent reply
#      is held for the owner even if another role would auto-send it.
#   3. Tone: short (urgent filter) > formal > warm > auto — the most
#      restrained tone wins, unless a per-person/category lead role sets it
#      (see wa_brain.roles_for, which passes the lead first).
#   4. Every active role's instruction is included; if two instructions
#      conflict, the more cautious one wins (promise/share less, hold for
#      the owner) — stated explicitly in the prompt block.
_AUTO_RANK = {"low": 0, "balanced": 1, "high": 2}
_TONE_RANK = {"auto": 0, "warm": 1, "formal": 2, "short": 3}
ROLE_SAFETY_LINE = ("সবার উপরের নিয়ম: ব্যক্তিগত তথ্য, কোড/OTP, টাকা-পয়সার গোপন কথা "
                    "কোনো ভূমিকাতেই কাউকে বলবে না; সন্দেহ হলে উত্তর না পাঠিয়ে মালিকের কাছে ধরবে।")


def effective_auto_level(roles: list[dict[str, Any]]) -> str:
    levels = [str(r.get("auto_level") or "balanced") for r in roles]
    return min(levels, key=lambda lv: _AUTO_RANK.get(lv, 1)) if levels else "balanced"


def effective_tone(roles: list[dict[str, Any]]) -> str:
    tones = [str(r.get("tone") or "auto") for r in roles]
    return max(tones, key=lambda t: _TONE_RANK.get(t, 0)) if tones else "auto"


def merged_role(roles: list[dict[str, Any]]) -> dict[str, Any]:
    """One effective role dict from several active roles (conflict rules above).
    `id` stays the lead (first) role so traces/older callers keep working;
    `ids` carries every active role."""
    roles = [r for r in roles if isinstance(r, dict) and r.get("id")] or [dict(_FALLBACK_ROLE)]
    # Urgent-filter (low) instructions first, then the rest in pick order.
    ordered = sorted(roles, key=lambda r: _AUTO_RANK.get(str(r.get("auto_level") or "balanced"), 1))
    lines = [f"- {r.get('name', '')}: {r.get('instruction', '')}" for r in ordered if str(r.get("instruction") or "").strip()]
    instruction = ROLE_SAFETY_LINE
    if lines:
        instruction += "\nচালু ভূমিকাগুলো (সবগুলো একসঙ্গে মানবে; দুটো নির্দেশে সংঘর্ষ হলে বেশি সতর্কটাই মানবে):\n" + "\n".join(lines)
    return {
        "id": str(roles[0]["id"]),
        "ids": [str(r["id"]) for r in roles],
        "name": " + ".join(str(r.get("name") or r["id"]) for r in roles),
        "tone": effective_tone(roles),
        "auto_level": effective_auto_level(roles),
        "instruction": instruction,
    }

READINESS_LABELS = {
    "backup": "ফোনের WhatsApp Business-এ চ্যাটের কপি নিয়েছি",
    "app_updated": "WhatsApp Business অ্যাপ নতুন সংস্করণে (২.২৪.১৭ বা তার বেশি) হালনাগাদ করেছি",
    "spare_tested": "একটা অতিরিক্ত নম্বরে আগে পুরো সংযোগ পরীক্ষা করে দেখেছি",
    "limits_read": "সীমাবদ্ধতা পড়েছি (গ্রুপ চ্যাট মিলিয়ে নেওয়া হয় না, একসঙ্গে পাঠানো বার্তা শুধু পড়া যায়, অন্য ফোন/কম্পিউটার আলাদা হয়ে যায়)",
    "disconnect_known": "জানি কীভাবে ফেরা যায় (Settings → Account → Business platform → Disconnect)",
}


def readiness_problem(cfg: dict[str, Any]) -> str | None:
    """Switching the assistant on for the owner's real number needs every safety box ticked. None = fine."""
    r = cfg.get("readiness") or {}
    if not cfg.get("enabled") or r.get("target") != "main":
        return None
    missing = [label for key, label in READINESS_LABELS.items() if not r.get(key)]
    if missing:
        return "মূল নম্বরে চালুর আগে “সংযোগ” পাতার নিরাপত্তার তালিকার সব ঘরে টিক দিন। বাকি: " + "; ".join(missing)
    return None

_cache: dict[str, tuple[float, dict[str, Any]]] = {}  # per scope

# Two owners of settings, kept apart on purpose: the admin WEBSITE runs the official WhatsApp (Cloud API) number, the phone APP
# (সুমনের ভার্চুয়াল সহকারী) runs everything the phone and the bot bring in. A change on one side never changes the other.
# The scope follows the request (phone token -> "app") or the conversation's channel (Cloud-API WhatsApp -> "web").
# Owner 2026-12-22: "WhatsApp Business-এর সেটিংসই মূল… অ্যাপের আলাদা কিছু থাকবে না" — ONE set of settings for everything.
# Both scope names now read and write the same main row (wa_config); the old "va_app_config" row stays in the database
# untouched (nothing deleted) but is no longer used. APP_CONFIG_KEY keeps its name for reference.
APP_CONFIG_KEY = "va_app_config"
SCOPES = {"web": CONFIG_KEY, "app": CONFIG_KEY}
_scope: ContextVar[str] = ContextVar("wa_cfg_scope", default="web")


def use_scope(scope: str) -> None:
    _scope.set(scope if scope in SCOPES else "web")


def current_scope() -> str:
    return _scope.get()


def scope_for_channel(channel: str | None) -> str:
    return "web" if (channel or "whatsapp") == "whatsapp" else "app"


def is_active(cfg: dict[str, Any] | None) -> bool:
    """True only when Master switch is ON and Emergency Stop is OFF."""
    return bool(cfg and cfg.get("enabled") and not bool((cfg.get("master_plan") or {}).get("emergency_stop")))


_TTL = 20.0


# ── tiny helpers ──────────────────────────────────────────────────────────────

def deep_merge(base: dict, patch: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in patch.items():
        out[k] = deep_merge(out[k], v) if isinstance(out.get(k), dict) and isinstance(v, dict) else copy.deepcopy(v)
    return out


def _free(v: Any, depth: int = 0) -> Any:
    """Keep plain JSON only, capped in size, so a pasted blob can never bloat the settings row."""
    if isinstance(v, bool) or v is None or isinstance(v, (int, float)):
        return v
    if isinstance(v, str):
        return v.strip()[:700]
    if isinstance(v, list) and depth < 3:
        return [_free(i, depth + 1) for i in v[:120]]
    if isinstance(v, dict) and depth < 3:
        return {str(k)[:40]: _free(i, depth + 1) for k, i in list(v.items())[:60]}
    return None


def sanitize(new: Any, default: Any) -> Any:
    """Shape `new` like `default`: unknown keys dropped, wrong types fall back to nothing (caller keeps old)."""
    if isinstance(default, dict):
        if not isinstance(new, dict):
            return {}
        return {k: sanitize(new[k], d) for k, d in default.items() if k in new}
    if isinstance(default, bool):
        return bool(new)
    if isinstance(default, int):
        try:
            return max(0, min(int(new), 100000))
        except (TypeError, ValueError):
            return default
    if isinstance(default, str):
        return _free(str(new if new is not None else ""))
    if isinstance(default, list):
        return _free(new) if isinstance(new, list) else default
    return _free(new)


def fill(template: str, **vars_: str) -> str:
    """Replace {name} style holes; unknown holes become empty. Tidies the spaces/punctuation that leaves behind."""
    out = re.sub(r"\{(\w+)\}", lambda m: str(vars_.get(m.group(1), "") or ""), template or "")
    out = re.sub(r"[ \t]+", " ", out)
    out = re.sub(r"\s+([।,.!?])", r"\1", out)
    return out.strip()


def fill_owner_placeholders(text: str, cfg: dict[str, Any], *, en: bool = False) -> str:
    """A finished sentence must never carry a raw {owner}/{assistant}/{reply_by} mark.

    Status lines are stored as templates ("{owner} এখন ঘুমাচ্ছেন।"); anything that
    shows or sends one — a missed-call draft, an AI prompt, an old saved draft
    being approved — goes through here so the owner's real name/assistant
    identity is in the words. A name the caller already prefixed ("সুমন ভাই
    {owner} এখন…") is not repeated.
    """
    owner = str((cfg.get("owner_name_en") if en else "") or cfg.get("owner_name") or ("Sumon" if en else "সুমন ভাই")).strip()
    out = fill(
        text or "",
        owner=owner,
        assistant=assistant_identity(cfg, en=en),
        reply_by=str((cfg.get("reply_by_en") if en else "") or cfg.get("reply_by") or "").strip(),
        name="",
    )
    if owner:
        out = re.sub(rf"({re.escape(owner)})(?:\s+\1)+", r"\1", out)
    return out


# ── config row ────────────────────────────────────────────────────────────────

async def _row(db: AsyncSession, key: str) -> Any:
    """Read-only view (`.value`) of a live setting. Egress-saving: the value is downloaded only when its md5 changed."""
    from app.core import settings_cache

    return await settings_cache.read_row(db, key)


async def _put(db: AsyncSession, key: str, value: str, secret: bool) -> None:
    from app.core import settings_cache

    row = await settings_cache.row_for_write(db, key, include_deleted=False)  # never download the old value just to replace it
    settings_cache.remember(key, value)
    if row:
        row.value, row.is_secret = value, secret
    else:
        db.add(Setting(key=key, value=value, data_type="json", is_secret=secret, is_editable=False,
                       description="WhatsApp সহকারী (Admin → WhatsApp সহকারী থেকে বদলান)"))


async def load_config(db: AsyncSession, force: bool = False, scope: str | None = None) -> dict[str, Any]:
    sc = scope if scope in SCOPES else _scope.get()
    hit = _cache.get(sc)
    if not force and hit and time.monotonic() - hit[0] < _TTL:
        return copy.deepcopy(hit[1])
    row = await _row(db, SCOPES[sc])
    if row is None and sc == "app":  # first use: the app starts from a copy of today's settings, then the two live apart
        web = await _row(db, CONFIG_KEY)
        await _put(db, SCOPES["app"], web.value if web and web.value else "{}", False)
        if hasattr(db, "in_nested_transaction") and db.in_nested_transaction():
            await db.flush()
        else:
            await db.commit()
        row = await _row(db, SCOPES["app"])
    try:
        stored = json.loads(row.value) if row and row.value else {}
    except ValueError:
        stored = {}
    cfg = deep_merge(DEFAULT_CONFIG, stored if isinstance(stored, dict) else {})
    # WhatsApp split: a stored config from before the split has no personal block, so the defaults
    # above would switch the personal number back on even if the owner had the shared one off.
    # Start the personal block from the shared business block instead; the first save persists it.
    stored_plats = stored.get("platforms") if isinstance(stored, dict) else None
    if isinstance(stored_plats, dict) and "whatsapp" in stored_plats and "whatsapp_personal" not in stored_plats:
        cfg["platforms"]["whatsapp_personal"] = copy.deepcopy(cfg["platforms"]["whatsapp"])
    # Plan §8, owner's decision 2026-12-17 ("শুধু WhatsApp Business… বাকি সব বন্ধ থাকবে"): applied ONCE to a
    # stored config. Every built-in platform except WhatsApp Business is paused (chats still reach the inbox);
    # the marker is saved with the next save, after which the owner's own switches are never touched again.
    # His Telegram bot (login/alerts/commands), payment-SMS forwarding and his own added apps are not affected.
    if not (isinstance(stored, dict) and stored.get(PLAN8_MARK)):
        for key in platforms.KEYS:
            if key not in platforms.ON_BY_DEFAULT and isinstance(cfg["platforms"].get(key), dict):
                cfg["platforms"][key]["enabled"] = False
        cfg[PLAN8_MARK] = True
    # Owner 2026-12-22 ("সহকারী সাথে সাথে নিবে, এত সময় নিবে না"): every save stores the whole config, so the old
    # defaults (quiet 15 min, chance 3 min) sat in the row and beat the new 3 / 2. No screen sets these two,
    # so the old values are moved to the new ones ONCE; the marker is saved with the next save.
    if not (isinstance(stored, dict) and stored.get(QUIET_V2_MARK)):
        if cfg.get("owner_quiet_min") in (None, 15):
            cfg["owner_quiet_min"] = DEFAULT_CONFIG["owner_quiet_min"]
        if cfg.get("owner_chance_min") in (None, 3):
            cfg["owner_chance_min"] = DEFAULT_CONFIG["owner_chance_min"]
        cfg[QUIET_V2_MARK] = True
    # Multi-select roles: a stored pick is pruned to roles that still exist and
    # active_role re-synced to the first pick. Legacy configs (no active_roles
    # key) are left untouched — they keep meaning the single active_role.
    if isinstance(cfg.get("active_roles"), list):
        cfg["active_roles"] = active_role_ids(cfg)
        cfg["active_role"] = cfg["active_roles"][0]
    cfg["scripts"] = unmark_scripts(cfg.get("scripts"))
    _cache[sc] = (time.monotonic(), cfg)
    return copy.deepcopy(cfg)


# Owner audit 2026-12-22 (#30): an older app saved the friendly marks ("«ভার্চুয়াল অ্যাসিস্ট্যান্ট»") instead of the
# placeholders, so a stranger got "আমি «ভার্চুয়াল অ্যাসিস্ট্যান্ট»।" word for word. Every load turns them back.
LEGACY_MARKS: dict[str, str] = {
    "«সহকারীর নাম»": "{assistant}", "«ভার্চুয়াল অ্যাসিস্ট্যান্ট»": "{assistant}", "«ভার্চুয়াল সহকারী»": "{assistant}",
    "«assistant name»": "{assistant}", "«আপনার নাম»": "{owner}", "«your name»": "{owner}", "«তার নাম»": "{name}",
    "«their name»": "{name}", "«উত্তরের সময়»": "{reply_by}", "«reply time»": "{reply_by}", "«আপনার অবস্থা»": "{status}",
    "«your status»": "{status}", "«নোট»": "{note}", "«note»": "{note}",
}


def unmark_text(text: Any) -> Any:
    if not isinstance(text, str) or "«" not in text:
        return text
    for mark, key in LEGACY_MARKS.items():
        text = text.replace(mark, key)
    return text.replace("«", "").replace("»", "")  # an unknown mark never reaches a person with the brackets


def unmark_scripts(scripts: Any) -> Any:
    if not isinstance(scripts, dict):
        return scripts
    return {lang: ({k: unmark_text(v) for k, v in block.items()} if isinstance(block, dict) else block)
            for lang, block in scripts.items()}


async def save_config(db: AsyncSession, patch: dict[str, Any], scope: str | None = None) -> dict[str, Any]:
    """Merge a partial change from the panel (sanitised to the known shape) and store the result (in the current scope only)."""
    sc = scope if scope in SCOPES else _scope.get()
    current = await load_config(db, force=True, scope=sc)
    clean = sanitize(patch, DEFAULT_CONFIG)
    if "custom_platforms" in clean:
        clean["custom_platforms"] = platforms.normalize_custom(clean["custom_platforms"])
    if isinstance(patch.get("platforms"), dict):  # settings for a platform the owner added: same shape as the built-in ones
        known = {c["key"] for c in platforms.normalize_custom(clean.get("custom_platforms", current.get("custom_platforms")))}
        for k, v in patch["platforms"].items():
            if k in known and k not in clean.setdefault("platforms", {}):
                clean["platforms"][k] = sanitize(v, platforms.DEFAULT)
    if isinstance(clean.get("status"), dict):
        # Owner 2026-12-16: a status chosen by hand lasts until the next time-schedule change
        # (then the schedule takes over by itself) — so the moment it was chosen is kept.
        from datetime import datetime as _dt

        clean["status"]["set_at"] = _dt.now().astimezone().isoformat(timespec="seconds")
    if "places" in clean:
        from app.assistant.timectx import normalize_places
        clean["places"] = normalize_places(clean["places"])
    # Multi-select roles (active_roles is not in DEFAULT_CONFIG on purpose:
    # its absence marks legacy single-role data, so it is handled by hand).
    roles_now = _role_list({**current, **({"custom_roles": clean["custom_roles"]} if "custom_roles" in clean else {})})
    if "active_roles" in patch:
        ids = normalize_role_ids(patch.get("active_roles"), roles_now)
        if not ids:  # empty/garbage pick: keep what was on, never zero roles
            ids = normalize_role_ids(active_role_ids(current), roles_now) or \
                ([str(roles_now[0]["id"])] if roles_now else [str(_FALLBACK_ROLE["id"])])
        clean["active_roles"] = ids
        clean["active_role"] = ids[0]
    elif "active_role" in patch:
        # Older app version picking one role: that becomes the whole pick.
        ids = normalize_role_ids([patch.get("active_role")], roles_now)
        if ids:
            clean["active_roles"] = ids
            clean["active_role"] = ids[0]
    elif "custom_roles" in clean and roles_explicit(current):
        ids = normalize_role_ids(current.get("active_roles"), roles_now) or \
            ([str(roles_now[0]["id"])] if roles_now else [str(_FALLBACK_ROLE["id"])])
        clean["active_roles"] = ids
        clean["active_role"] = ids[0]
    elif "custom_roles" in clean and not normalize_role_ids([current.get("active_role")], roles_now) and roles_now:
        clean["active_role"] = str(roles_now[0]["id"])  # legacy pick was deleted
    # lists are replaced as a whole (the panel sends the full list), dicts are merged key by key
    merged = deep_merge(current, clean)
    await _put(db, SCOPES[sc], json.dumps(merged, ensure_ascii=False), False)
    await db.commit()
    _cache.clear()  # one row behind both scope names: every cached copy is now old
    return merged


async def save_config_all(db: AsyncSession, patch: dict[str, Any]) -> dict[str, Any]:
    """Restoration 2026-12-15 (F-03): one owner, one set of choices. Every owner change (app, F0, Telegram) is written
    to BOTH scopes, so WhatsApp Business (web) and every other channel (app) never drift apart again.
    Returns the app scope's result (what the phone shows)."""
    if SCOPES["web"] == SCOPES["app"]:  # one set of settings (owner 2026-12-22): save once
        return await save_config(db, patch, scope="app")
    await save_config(db, patch, scope="web")
    return await save_config(db, patch, scope="app")


async def reset_section(db: AsyncSession, section: str) -> dict[str, Any]:
    if section not in DEFAULT_CONFIG:
        raise KeyError(section)
    out: dict[str, Any] = {}
    for sc in ("web", "app"):  # F-03: a reset is the owner's choice for every channel
        current = await load_config(db, force=True, scope=sc)
        current[section] = copy.deepcopy(DEFAULT_CONFIG[section])
        await _put(db, SCOPES[sc], json.dumps(current, ensure_ascii=False), False)
        await db.commit()
        _cache.clear()
        out = current
    return out


# Keys that are per-scope bookkeeping, never owner choices: they are allowed to differ between web and app.
_SCOPE_LOCAL_KEYS = frozenset({"_presence"})


async def scope_differences(db: AsyncSession) -> list[dict[str, Any]]:
    """Read-only (F-03, task 10): which owner settings differ between WhatsApp Business (web) and the rest (app).
    Top-level keys only, values shown as they are stored (settings hold no secrets; those live in SECRETS_KEY)."""
    web = await load_config(db, force=True, scope="web")
    app = await load_config(db, force=True, scope="app")
    return [{"key": k, "whatsapp_business": web.get(k), "app": app.get(k)}
            for k in sorted(set(web) | set(app)) if k not in _SCOPE_LOCAL_KEYS and web.get(k) != app.get(k)]


async def align_scopes(db: AsyncSession, keys: list[str], source: str = "app") -> list[str]:
    """Copy the chosen keys from one scope to the other (owner decision 4: he picks after seeing the list)."""
    src = "app" if source == "app" else "web"
    dst = "web" if src == "app" else "app"
    have = await load_config(db, force=True, scope=src)
    patch = {k: copy.deepcopy(have[k]) for k in keys if k in have and k in DEFAULT_CONFIG}
    if not patch:
        return []
    target = await load_config(db, force=True, scope=dst)
    target.update(patch)  # whole-key copy (not a merge), so the two really become equal
    await _put(db, SCOPES[dst], json.dumps(target, ensure_ascii=False), False)
    await db.commit()
    _cache.clear()
    return sorted(patch)


AUTOMATION_STATES = ("running", "drafts", "stopped")


async def set_automation(db: AsyncSession, state: str) -> dict[str, Any]:
    """Restoration 2026-12-15 (F-11): ONE meaning for every stop/resume button (app kill switch, emergency stop,
    Telegram /stop /resume, F0 "auto on/off"), applied to both scopes:
      running → assistant on, replies by itself, emergency stop lifted
      drafts  → assistant on, drafts only (nobody gets an automatic reply), emergency stop lifted
      stopped → everything stopped (emergency stop); only a real emergency still alerts the owner."""
    if state not in AUTOMATION_STATES:
        raise ValueError(state)
    patch = {
        "running": {"enabled": True, "mode": "auto", "master_plan": {"emergency_stop": False}},
        "drafts": {"enabled": True, "mode": "shadow", "master_plan": {"emergency_stop": False}},
        "stopped": {"enabled": False, "mode": "shadow", "master_plan": {"emergency_stop": True}},
    }[state]
    return await save_config_all(db, patch)


def automation_state(cfg: dict[str, Any]) -> str:
    if not is_active(cfg):
        return "stopped"
    return "running" if cfg.get("mode") == "auto" else "drafts"


def invalidate() -> None:
    _cache.clear()


# ── secrets ───────────────────────────────────────────────────────────────────

async def get_secrets(db: AsyncSession) -> dict[str, str]:
    row = await _row(db, SECRETS_KEY)
    if not row or not row.value:
        return {}
    try:
        data = json.loads(_dec(row.value))
    except Exception:  # noqa: BLE001 — unreadable → treated as not set
        return {}
    return {k: str(v) for k, v in data.items() if k in SECRET_FIELDS and v}


async def save_secrets(db: AsyncSession, patch: dict[str, str]) -> dict[str, str]:
    """Only the fields that are sent (and non-empty) change; an empty value keeps what is stored."""
    data = await get_secrets(db)
    for k in SECRET_FIELDS:
        v = (patch.get(k) or "").strip()
        if v:
            data[k] = v[:600]
    await _put(db, SECRETS_KEY, _enc(json.dumps(data)), True)
    if (patch.get("token") or "").strip():  # lets the cron re-send replies that failed only because the old token was dead
        await _put(db, "wa_token_saved_at", datetime.now(timezone.utc).isoformat(timespec="seconds"), False)
    if (patch.get("app_secret") or "").strip():  # remembered so an older "signature did not match" is not blamed on the new secret
        await _put(db, "wa_app_secret_saved_at", datetime.now(timezone.utc).isoformat(timespec="seconds"), False)
    await db.commit()
    return data


# ── call-line secrets (Round 2): SIP password + LiveKit API secret, Fernet-encrypted like the Meta
# secrets above, in their own row — never part of the plain config JSON and never sent back to the app.
CALL_SECRETS_KEY = "va_call_secrets_enc"
CALL_SECRET_FIELDS = ("sip_password", "livekit_api_secret")


async def get_call_secrets(db: AsyncSession) -> dict[str, str]:
    row = await _row(db, CALL_SECRETS_KEY)
    if not row or not row.value:
        return {}
    try:
        data = json.loads(_dec(row.value))
    except Exception:  # noqa: BLE001 — unreadable → treated as not set
        return {}
    return {k: str(v) for k, v in data.items() if k in CALL_SECRET_FIELDS and v}


async def save_call_secrets(db: AsyncSession, patch: dict[str, str]) -> dict[str, str]:
    """Only the fields that are sent (and non-empty) change; an empty value keeps what is stored."""
    data = await get_call_secrets(db)
    for k in CALL_SECRET_FIELDS:
        v = (patch.get(k) or "").strip()
        if v:
            data[k] = v[:600]
    await _put(db, CALL_SECRETS_KEY, _enc(json.dumps(data)), True)
    await db.commit()
    return data


# ── ABO integration secret (ABO → VA webhook, spec 2026-12-06): ABO sends no auth header, so the
# token inside the webhook URL path is the only credential. Fernet-encrypted like the other secrets,
# in its own row — never part of the plain config JSON. The full URL is handed to the owner only
# through the authenticated admin status route (api/v1/routes/integrations_abo.py).
ABO_SECRETS_KEY = "va_abo_secrets_enc"
ABO_SECRET_FIELDS = ("webhook_token", "sms_token", "actions_token")  # sms/actions: owner spec 2026-12-16 ch. 4-5


async def get_abo_secrets(db: AsyncSession) -> dict[str, str]:
    row = await _row(db, ABO_SECRETS_KEY)
    if not row or not row.value:
        return {}
    try:
        data = json.loads(_dec(row.value))
    except Exception:  # noqa: BLE001 — unreadable → treated as not set
        return {}
    return {k: str(v) for k, v in data.items() if k in ABO_SECRET_FIELDS and v}


async def save_abo_secrets(db: AsyncSession, patch: dict[str, str]) -> dict[str, str]:
    """Only the fields that are sent (and non-empty) change; an empty value keeps what is stored."""
    data = await get_abo_secrets(db)
    for k in ABO_SECRET_FIELDS:
        v = (patch.get(k) or "").strip()
        if v:
            data[k] = v[:600]
    await _put(db, ABO_SECRETS_KEY, _enc(json.dumps(data)), True)
    await db.commit()
    return data


async def ensure_abo_webhook_token(db: AsyncSession) -> str:
    """The webhook token, generating and storing a fresh 48-hex one on first use."""
    data = await get_abo_secrets(db)
    if not data.get("webhook_token"):
        data = await save_abo_secrets(db, {"webhook_token": _secrets.token_hex(24)})
    return data["webhook_token"]


async def ensure_verify_token(db: AsyncSession) -> str:
    data = await get_secrets(db)
    if not data.get("verify_token"):
        data = await save_secrets(db, {"verify_token": _secrets.token_urlsafe(18)})
    return data["verify_token"]


def masked(data: dict[str, str]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for k in SECRET_FIELDS:
        v = data.get(k, "")
        out[k] = {"set": bool(v), "preview": (v if k in PLAIN_FIELDS else (("••••" + v[-4:]) if v else ""))}
    return out


def assistant_identity(cfg: dict[str, Any], en: bool = False) -> str:
    """How the assistant introduces itself (owner 2026-12-17): "your virtual assistant", professionally,
    with the own name the owner gave it when there is one — e.g. "রিয়া, সুমন ভাইয়ের ভার্চুয়াল সহকারী"."""
    role = str((cfg.get("assistant_name_en") if en else "") or cfg.get("assistant_name") or "").strip()
    if not role:
        role = "Sumon's virtual assistant" if en else "সুমন ভাইয়ের ভার্চুয়াল সহকারী"
    elif not en and "সুমন" not in role:
        # owner 2026-12-22: a saved bare "ভার্চুয়াল সহকারী" must still say whose assistant it is
        owner = str(cfg.get("owner_name") or "সুমন ভাই").strip()
        role = f"{owner}য়ের {role}" if owner.endswith("ভাই") else f"{owner}-এর {role}"
    given = str((cfg.get("assistant_given_name_en") if en else "") or cfg.get("assistant_given_name") or "").strip()[:40]
    if not given or given.lower() in role.lower():
        return role
    return f"{given}, {role}"
