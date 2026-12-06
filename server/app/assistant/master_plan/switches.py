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
    "task_ai_routing": (True, "§2 কাজ-ভিত্তিক AI রাউটিং (Cerebras/Groq আগে, Gemini বাংলায়, Cloudflare গোপন কাজে)"),
    "groq_whisper_stt": (True, "§2/§5-ধাপ১ ভয়েস→লেখা: Groq Whisper প্রথমে, Gemini Audio ব্যাকআপ"),
    "prompt_injection_guard": (True, "§7/§19 বাইরের মেসেজের লুকানো কমান্ড <untrusted_data> হিসেবে পড়া"),
    "pii_vault": (True, "§19 NID/কার্ড/অ্যাকাউন্ট নম্বর ক্লাউড AI-তে পাঠানোর আগে ছদ্ম-টোকেন"),
    "hash_chain_audit": (True, "§19 HMAC-SHA256 হ্যাশ-চেইন অডিট লগ (বদল ধরা পড়বে)"),
    "permission_matrix": (True, "§8 মাধ্যমভেদে অধিকার (Instagram শুধু পড়বে ইত্যাদি)"),
    "prayer_mode": (True, "§10 অফলাইন নামাজের সময় ও মুড (adhanpy-সমতুল্য হিসাব, ইন্টারনেট লাগে না)"),
    "persistent_alarm": (True, "§10 P1–P5 প্রায়োরিটি ও DND-ভাঙা অ্যালার্মের নীতি (ফোনের দিকের সিদ্ধান্ত এখানে)"),
    "style_engine": (True, "§12 লেখার ধরন (Style Engine), Anti-AI-Tell ছাঁকনি, Confidence গেট"),
    "bitemporal_memory": (True, "§13 মেয়াদসহ স্মৃতি (পুরোনো তথ্য Expired, মোছে না)"),
    "fraud_guard": (True, "§14 ভুয়া পেমেন্ট স্ক্রিনশট / ডুপ্লিকেট TrxID যাচাই"),
    "coex_window_guard": (True, "§14 Coexistence ২৪-ঘণ্টা উইন্ডো (#131047) ও টেমপ্লেট ফলব্যাক"),
    "approval_lock": (True, "§15 একক-অনুমোদন লক ও Auto/Away মোডের মেয়াদ (TTL)"),
    "chief_briefing": (True, "§11 দিনে ১ বার Chief of Staff BLUF ব্রিফিং"),
    "anti_scam_shield": (True, "§18 লাইভ প্রতারণা (OTP/পিন চাওয়া) শনাক্ত করে সতর্ক"),
    "document_vault": (True, "§18 বিল/রশিদ/ওয়ারেন্টি/NID মেয়াদের তারিখ পড়ে সতর্ক"),
    "dialect_engine": (True, "§20 সিলেটি/শুদ্ধ বাংলা/ইংরেজি শনাক্ত ও কন্টাক্ট-ভিত্তিক ভাষা"),
    "knock_mode": (True, "§13 বুদ্ধিমান 'দরজায় টোকা' (দিনে ৩–৬ বার, একবারে একটি বিষয়)"),
    "emergency_stop": (False, "১-ট্যাপ ইমার্জেন্সি স্টপ — চালু থাকলে সব অটো-উত্তর ও আউটবাউন্ড অটোমেশন বন্ধ থাকে"),
    # ── ready-to-use, OFF until the owner activates the outside service ──
    "live_call": (False, "§16 লাইভ ভয়েস কল (096XX IPTSP + LiveKit + Gemini Live) — env: VA_LIVEKIT_*, VA_IPTSP_*"),
    "scheduled_outbound": (False, "§21 নির্দিষ্ট সময়ে স্বয়ংক্রিয় আউটবাউন্ড কল (live_call লাগবে)"),
    "mission_control": (False, "§22 ওয়েব Mission Control ড্যাশবোর্ড (আলাদা সাবডোমেইন)"),
    "soniox_stt": (False, "§20 Soniox রিয়েল-টাইম STT (পেইড) — env: VA_SONIOX_API_KEY"),
    "sarvam_stt": (False, "§20 Sarvam saaras STT (পেইড) — env: VA_SARVAM_API_KEY"),
    "ui_agent": (False, "§17 Zero-Touch UI Agent (Accessibility/Shizuku) — শুধু মালিকের ফোনে, হাতে চালু"),
    "offline_llm": (False, "§13 ঐচ্ছিক অন-ডিভাইস LiteRT-LM (8GB+ RAM ফোনে)"),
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
