"""Plan §17 + §3খ — Zero-Touch UI agent safety policy (switch OFF by default).

The phone-side agent (Accessibility / MediaProjection / Shizuku) is
native work; this module is the *policy* it must obey, kept server-side
so the rules are testable and identical everywhere:

* BANKING APPS ARE BLOCKED — the UI agent never opens bKash/Nagad/Rocket
  or any bank app (§17.3).
* Courier / ride / bill apps are READ-ONLY.
* Semantic Action Pause (§17.3): the moment a screen shows Pay / Send /
  Transfer / Delete / Grant Permission / an OTP or password field, the
  automation stops and hands control back to the owner (biometric).
* Vivo survival checklist (§17.2) as data the app can verify against.
"""
from __future__ import annotations

from typing import Any

BLOCKED_PACKAGES = {
    "com.bkash.businessapp", "com.konasl.nagad", "com.dbbl.mbs.apps.main",
    "com.rocket", "com.upay", "com.tap",
}
BLOCKED_HINTS = ("bkash", "nagad", "rocket", "bank", "বিকাশ", "নগদ", "রকেট", "ব্যাংক")
READONLY_HINTS = ("steadfast", "pathao", "uber", "redx", "ecourier", "bill", "কুরিয়ার", "বিল")

PAUSE_WORDS = ("pay", "send", "transfer", "delete", "grant permission", "otp", "password",
               "পাঠান", "পে করুন", "মুছুন", "পাসওয়ার্ড", "ওটিপি", "পিন দিন")

VIVO_CHECKLIST = [
    {"key": "battery_unrestricted", "label": "App battery usage: Unrestricted"},
    {"key": "autostart", "label": "Autostart: ON"},
    {"key": "recents_lock", "label": "Recents-এ অ্যাপ লক"},
    {"key": "restricted_settings", "label": "Allow restricted settings (বাইরে থেকে অ্যাপ বসানো)"},
    {"key": "permission_monitoring_off", "label": "Disable permission monitoring (Developer options, থাকলে)"},
]


def app_policy(package: str | None, app_name: str = "") -> str:
    """'blocked' | 'readonly' | 'allowed' for the UI agent."""
    pkg = (package or "").lower()
    name = (app_name or "").lower()
    if pkg in BLOCKED_PACKAGES or any(h in pkg or h in name for h in BLOCKED_HINTS):
        return "blocked"
    if any(h in pkg or h in name for h in READONLY_HINTS):
        return "readonly"
    return "allowed"


def must_pause(screen_text: str | None) -> dict[str, Any]:
    """Semantic Action Pause: stop on money/permission/secret UI (§17.3)."""
    t = (screen_text or "").lower()
    hits = [w for w in PAUSE_WORDS if w in t]
    return {"pause": bool(hits), "hits": hits,
            "action": "hand_back_to_owner_biometric" if hits else "continue"}
