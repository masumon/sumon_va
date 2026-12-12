"""Feature switches for the Master Plan — one place, safe defaults.

A switch can be set three ways, in this order:
1. the assistant config (wa_config) under cfg["master_plan"]["<name>"],
2. the environment variable VA_MP_<NAME> ("1"/"true"/"on"/"yes"),
3. the built-in default below.

Free, on-device pieces default ON. Anything that needs a paid account, an
external server or a dangerous phone capability defaults OFF: the owner
turns it on himself when he has activated that service (plan §16/§20/§21).
No secret is ever read here — only switch names and env *names*.
"""
from __future__ import annotations

import os
from typing import Any

# name -> (default, why / what it gates)
SWITCHES: dict[str, tuple[bool, str]] = {
    "task_ai_routing": (True, "কাজ অনুযায়ী AI বাছাই (Cerebras/Groq আগে, বাংলায় Gemini, গোপন কাজে Cloudflare)"),
    "groq_whisper_stt": (True, "ভয়েস থেকে লেখা: প্রথমে Groq, বিকল্প Gemini"),
    "prompt_injection_guard": (True, "বাইরের বার্তায় লুকানো নির্দেশকে নির্দেশ হিসেবে না মানা"),
    "pii_vault": (True, "NID/কার্ড/অ্যাকাউন্ট নম্বর ইন্টারনেটের AI-তে পাঠানোর আগে ছদ্ম-নাম দেওয়া"),
    "hash_chain_audit": (True, "বদল ধরা পড়ে এমন হিসাবের খাতা"),
    "permission_matrix": (True, "মাধ্যম অনুযায়ী অধিকার (যেমন Instagram শুধু পড়বে)"),
    "prayer_mode": (True, "নামাজের সময়ের হিসাব ফোনেই (ইন্টারনেট লাগে না)"),
    "persistent_alarm": (True, "জরুরির মাত্রা ১–৫ ও নীরব সময় ভেঙে অ্যালার্মের নিয়ম"),
    "style_engine": (True, "লেখার ধরন, AI-এর মতো শোনানো লেখা ছাঁকা, নিশ্চিত না হলে থামা"),
    "bitemporal_memory": (True, "মেয়াদসহ স্মৃতি (পুরোনো তথ্য মেয়াদ শেষ বলে চিহ্নিত হয়, মোছে না)"),
    "fraud_guard": (True, "ভুয়া পেমেন্টের ছবি ও একই লেনদেন নম্বর যাচাই"),
    "coex_window_guard": (True, "WhatsApp Business-এর ২৪ ঘণ্টার সময় ও তৈরি বার্তার বিকল্প পথ"),
    "approval_lock": (True, "একবারের অনুমোদন আটকে রাখা ও নিজে/বাইরে থাকার ধরনের মেয়াদ"),
    "chief_briefing": (True, "দিনে ১ বার ছোট করে মূল খবর"),
    "anti_scam_shield": (True, "প্রতারণা (OTP/পিন চাওয়া) চিনে সতর্ক করা"),
    "document_vault": (True, "বিল/রশিদ/ওয়ারেন্টি/NID-এর মেয়াদের তারিখ পড়ে সতর্ক করা"),
    "dialect_engine": (True, "সিলেটি/শুদ্ধ বাংলা/ইংরেজি চেনা ও মানুষ অনুযায়ী ভাষা"),
    "knock_mode": (True, "বুদ্ধি করে ‘দরজায় টোকা’ (দিনে ৩–৬ বার, একবারে একটি বিষয়)"),
    "emergency_stop": (False, "এক চাপে জরুরি বন্ধ — চালু থাকলে সব নিজে উত্তর ও বাইরে পাঠানো বন্ধ থাকে"),
    # ── ready-to-use, OFF until the owner activates the outside service ──
    "live_call": (False, "সরাসরি ভয়েস কল (096XX লাইন + LiveKit + Gemini) — দরকারি নাম: VA_LIVEKIT_*, VA_IPTSP_*"),
    "scheduled_outbound": (False, "নির্দিষ্ট সময়ে নিজে কল করা (সরাসরি কলের ব্যবস্থা লাগবে)"),
    "mission_control": (False, "ওয়েবে পরিচালনার পাতা (আলাদা ঠিকানায়)"),
    "soniox_stt": (False, "Soniox দিয়ে সঙ্গে সঙ্গে ভয়েস থেকে লেখা (টাকা লাগে) — দরকারি নাম: VA_SONIOX_API_KEY"),
    "sarvam_stt": (False, "Sarvam দিয়ে ভয়েস থেকে লেখা (টাকা লাগে) — দরকারি নাম: VA_SARVAM_API_KEY"),
    "ui_agent": (False, "ফোন নিজে চালানো (ফোনের সাহায্য সেটিংস দিয়ে) — শুধু মালিকের ফোনে, হাতে চালু"),
    "offline_llm": (False, "ফোনের ভেতরের ছোট বুদ্ধি (বড় RAM-এর ফোনে)"),
}

_TRUE = {"1", "true", "on", "yes", "y"}


def env_name(name: str) -> str:
    return "VA_MP_" + name.upper()


def is_on(name: str, cfg: dict[str, Any] | None = None) -> bool:
    """Is this Master-Plan switch on? Unknown names are OFF (fail closed)."""
    if name not in SWITCHES:
        return False
    if cfg:
        block = cfg.get("master_plan") if isinstance(cfg, dict) else None
        if isinstance(block, dict) and isinstance(block.get(name), bool):
            return bool(block[name])
    raw = os.environ.get(env_name(name))
    if raw is not None:
        return raw.strip().lower() in _TRUE
    return SWITCHES[name][0]


def status(cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Every switch with its current state — for the app / status endpoint."""
    return [
        {"name": name, "on": is_on(name, cfg), "default": default, "env": env_name(name), "note": note}
        for name, (default, note) in SWITCHES.items()
    ]
