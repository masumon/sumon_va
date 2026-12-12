"""Plan §8 — Multi-Channel Permission Matrix, as enforceable data.

channels/platforms.py already tunes *how* each platform behaves (hours,
auto_for, alerts). This matrix is the plan's hard ceiling on top of it:
what the secretary may *ever* do on a channel, whatever the tuning says.

    whatsapp_business  cloud Coexistence — full automation allowed
    whatsapp_personal  phone bridge — read + inform + draft, NEVER auto-send
    messenger          notification + RemoteInput — reply only per rules
    instagram          read-only — never replies
    other social apps  read-only summary (tiktok / linkedin / imo / ...)
    email              read, summarise, draft — never auto-send
    sms_bank           local filter — credit/debit/balance only, OTP never out
    calls              record + ledger, callback per §10/§16 rules

Package-conflict rule (§14.4) lives here too: com.whatsapp.w4b is served
by the Cloud API, so the phone's notification listener must never also
auto-reply to it (double answers).
"""
from __future__ import annotations

from typing import Any

# channel -> ceiling. auto_reply here is the *maximum* the plan allows.
MATRIX: dict[str, dict[str, Any]] = {
    "whatsapp_business": {"read": True, "draft": True, "auto_reply": True, "voice_reply": True,
                          "media_analysis": True, "alerts": True, "note": "২৪/৭ WhatsApp Business — পুরোপুরি নিজে নিজে"},
    "whatsapp_personal": {"read": True, "draft": True, "auto_reply": False, "voice_reply": False,
                          "media_analysis": True, "alerts": True, "note": "শুধু পড়বে ও জানাবে; অনুমতি ছাড়া নিজে উত্তর নয়"},
    "messenger": {"read": True, "draft": True, "auto_reply": True, "voice_reply": False,
                  "media_analysis": True, "alerts": True, "note": "নিয়ম অনুযায়ী ভদ্র উত্তর"},
    "instagram": {"read": True, "draft": False, "auto_reply": False, "voice_reply": False,
                  "media_analysis": True, "alerts": True, "note": "শুধু পড়বে — উত্তর দেবে না"},
    "social_other": {"read": True, "draft": False, "auto_reply": False, "voice_reply": False,
                     "media_analysis": False, "alerts": True, "note": "সারাংশ দেবে; বিজ্ঞাপন চুপচাপ সরাবে"},
    "email": {"read": True, "draft": True, "auto_reply": False, "voice_reply": False,
              "media_analysis": True, "alerts": True, "note": "সারাংশ ও উত্তর-খসড়া; নিজে পাঠাবে না"},
    "sms_bank": {"read": True, "draft": False, "auto_reply": False, "voice_reply": False,
                 "media_analysis": False, "alerts": True, "note": "জমা/খরচ/জমা টাকা আলাদা করে; OTP কখনো বাইরে নয়"},
    "calls": {"read": True, "draft": True, "auto_reply": False, "voice_reply": False,
              "media_analysis": False, "alerts": True, "note": "কে, কখন, কতক্ষণ — হিসাবের খাতায়; ফিরতি কল নিয়ম অনুযায়ী"},
}

_PACKAGE_CHANNEL = {
    "com.whatsapp.w4b": "whatsapp_business",
    "com.whatsapp": "whatsapp_personal",
    "com.facebook.orca": "messenger",
    "com.facebook.mlite": "messenger",
    "com.instagram.android": "instagram",
    "com.google.android.gm": "email",
}


def channel_for(package: str | None = None, platform_key: str | None = None) -> str:
    """Map an Android package (exact first) or a platforms.py key to a matrix channel."""
    if package and package in _PACKAGE_CHANNEL:
        return _PACKAGE_CHANNEL[package]
    key = (platform_key or "").lower()
    if key in ("whatsapp", "wa"):
        return "whatsapp_personal"  # phone-side WhatsApp is the personal bridge unless Cloud says otherwise
    if key in MATRIX:
        return key
    if key in ("tiktok", "linkedin", "imo", "viber", "line", "wechat", "signal", "facebook"):
        return "social_other"
    if key in ("sms", "device"):
        return "sms_bank"
    return "social_other"


def ceiling(channel: str) -> dict[str, Any]:
    return MATRIX.get(channel, MATRIX["social_other"])


def may_auto_reply(channel: str, *, is_family_or_personal: bool = False) -> bool:
    """The plan's hard rule, one place: family/personal → never, anywhere."""
    if is_family_or_personal:
        return False
    return bool(ceiling(channel)["auto_reply"])


def may_draft(channel: str) -> bool:
    return bool(ceiling(channel)["draft"])


def notification_auto_reply_blocked(package: str | None) -> bool:
    """§14.4 — the notification listener must not auto-reply to WhatsApp
    Business notifications: the Cloud Coexistence path already answers."""
    return package == "com.whatsapp.w4b"
