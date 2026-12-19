"""Phase 3 & 4 — Context-Aware Auto Mode (Prayer / Sleep / Busy / Free) & Daily Heartbeat.

Built strictly on top of existing `master_plan.prayer` and `presence` (zero duplication).
Owner's manual mode ALWAYS overrides automatic mode changes.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

from app.assistant.master_plan import prayer

MODE_POLICIES: dict[str, dict[str, Any]] = {
    "prayer": {
        "bn": "নামাজ মোড",
        "notice_bn": "নামাজ মোডে গেলাম — সাধারণ উত্তর বিরতিতে, খুব জরুরি হলে অ্যালার্ম বাজবে।",
        "auto_categories": ["business"],
        "draft_categories": ["family", "personal", "official", "social", "religious"],
        "alarm_priorities": ["P0", "P1"],
    },
    "sleep": {
        "bn": "ঘুম মোড",
        "notice_bn": "ঘুম মোডে গেলাম — জরুরি ছাড়া সব নীরব থাকবে।",
        "auto_categories": ["business"],
        "draft_categories": ["family", "personal", "official", "social", "religious"],
        "alarm_priorities": ["P0", "P1"],
    },
    "busy": {
        "bn": "ব্যস্ত মোড",
        "notice_bn": "ব্যস্ত মোডে গেলাম — ব্যবসায়িক উত্তর ভদ্রভাবে যাবে, গুরুত্বপূর্ণগুলো খসড়া থাকবে।",
        "auto_categories": ["business", "service"],
        "draft_categories": ["family", "personal", "official"],
        "alarm_priorities": ["P0", "P1"],
    },
    "free": {
        "bn": "ফ্রি মোড",
        "notice_bn": "ফ্রি মোডে ফিরে এলাম — স্বাভাবিক নিয়মে সব চলবে।",
        "auto_categories": ["business", "service", "social", "general"],
        "draft_categories": ["official"],
        "alarm_priorities": ["P0", "P1"],
    },
}


def resolve_auto_mode(
    cfg: dict[str, Any] | None,
    now_dhaka: datetime,
    *,
    still_seconds: int = 0,
    manual_override: str | None = None,
) -> dict[str, Any]:
    """Determine effective mode: manual override > prayer > sleep > busy > free."""
    c = cfg or {}
    if manual_override and manual_override in MODE_POLICIES:
        pol = MODE_POLICIES[manual_override]
        return {"mode": manual_override, "source": "manual", "bn": pol["bn"], "notice_bn": "", "policy": pol}

    # 1. Prayer window (offline Karachi/Hanafi calculation using live GPS when available)
    city = str((c.get("master_plan") or {}).get("prayer_city") or "sylhet")
    lat, lng = prayer.coords_from_cfg(c)
    pinfo = prayer.current_period(now_dhaka, city, lat=lat, lng=lng)
    if pinfo.get("in_prayer"):
        pol = MODE_POLICIES["prayer"]
        return {"mode": "prayer", "source": "prayer_schedule", "bn": pol["bn"], "notice_bn": pol["notice_bn"], "policy": pol}

    # 2. Sleep hours (default 23:00–06:00 or quiet window + phone still >= 20 min)
    h = now_dhaka.hour
    in_night = h >= 23 or h < 6
    if in_night and (still_seconds >= 1200 or h >= 0 and h < 6):
        pol = MODE_POLICIES["sleep"]
        return {"mode": "sleep", "source": "sleep_sensor", "bn": pol["bn"], "notice_bn": pol["notice_bn"], "policy": pol}

    # 3. Office/Busy hours (10:00–19:00 Sat–Thu unless manual free)
    if now_dhaka.weekday() != 4 and 10 <= h < 19 and (c.get("auto_mode") or {}).get("office_busy"):
        pol = MODE_POLICIES["busy"]
        return {"mode": "busy", "source": "work_schedule", "bn": pol["bn"], "notice_bn": pol["notice_bn"], "policy": pol}

    pol = MODE_POLICIES["free"]
    return {"mode": "free", "source": "default", "bn": pol["bn"], "notice_bn": pol["notice_bn"], "policy": pol}


def daily_heartbeat_line(
    *,
    replied_24h: int,
    working_ai: int,
    total_ai: int,
    failed_24h: int = 0,
    enabled: bool = True,
) -> str:
    """Phase 4 — 1-line morning life-signal report in plain Bangla."""
    from app.assistant.wa_brain import bn_digits

    state = "সচল ✓" if enabled else "বন্ধ"
    base = f"☀ সকালের জীবন-সংকেত: সহকারী {state} · গত ২৪ ঘণ্টায় {bn_digits(replied_24h)}টি উত্তর গেছে · AI চলছে {bn_digits(working_ai)}/{bn_digits(total_ai)}টি"
    if failed_24h > 0:
        return base + f" · ⚠ {bn_digits(failed_24h)}টি উত্তর ব্যর্থ (অ্যাপে দেখুন)"
    return base + " · সব ঠিক আছে ✓"
