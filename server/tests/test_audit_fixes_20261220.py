"""Regression tests for 2026-12-20 forensic audit fixes:
1. Bangla default (no English leak on single English/Banglish words).
2. Date anchors (today/yesterday/tomorrow/past/future) & thread timestamps.
3. Live GPS prayer times (prayer.py + presence.py).
4. Manual 'free' status precedence over schedule/presence.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.assistant import presence, timectx, wa_brain as brain, wa_config as wcfg
from app.assistant.master_plan import prayer


def test_detect_lang_keeps_banglish_and_single_words_in_bangla():
    for msg in ("price", "order", "ok", "thanks", "location", "bhai price koto", "kila asoin", "bkash korsi", "call"):
        assert brain.detect_lang(msg) == "bn", msg
    assert brain.detect_lang("What is the price of a website?") == "en"
    assert brain.detect_lang("Please call me about the invoice") == "en"


def test_timectx_includes_today_yesterday_tomorrow_and_msg_tags():
    now = datetime(2026, 12, 20, 14, 30, tzinfo=timectx.DHAKA)
    ctx = timectx.time_context(now)
    assert ctx["date_iso"] == "2026-12-20"
    assert "২০ ডিসেম্বর ২০২৬" in ctx["date_bn"]
    assert "১৯ ডিসেম্বর ২০২৬" in ctx["yesterday_bn"]
    assert "২১ ডিসেম্বর ২০২৬" in ctx["tomorrow_bn"]

    block = timectx.context_block(now, None)
    assert "আজ (Today/বর্তমান)" in block
    assert "গতকাল (Yesterday/অতীত)" in block
    assert "আগামীকাল (Tomorrow/ভবিষ্যৎ)" in block

    assert timectx.msg_time_tag(now - timedelta(hours=1), now).startswith("[আজ ")
    assert timectx.msg_time_tag(now - timedelta(days=1), now).startswith("[গতকাল ")


def test_prayer_times_use_live_gps_coordinates():
    # Sylhet (24.9045, 91.8699) is east of Dhaka (23.8103, 90.4125) so Dhuhr/Maghrib are ~5-6 min earlier
    day = datetime(2026, 12, 20, 12, 0).date()
    dhaka_t = prayer.prayer_times(day, city="dhaka")
    gps_sylhet = prayer.prayer_times(day, city="dhaka", lat=24.9045, lng=91.8699)
    assert gps_sylhet["dhuhr"] < dhaka_t["dhuhr"]
    period = prayer.current_period(datetime(2026, 12, 20, 12, 0), city="dhaka", lat=24.9045, lng=91.8699)
    assert period["source"] == "gps"


def test_presence_exposes_gps_up_to_24h_for_prayer():
    now = datetime(2026, 12, 20, 8, 0, tzinfo=timezone.utc)
    p = {
        "at": now.isoformat(),
        "screen_on": False,
        "touched_at": (now - timedelta(hours=2)).isoformat(),
        "moved_at": (now - timedelta(hours=2)).isoformat(),
        "pos": {"lat": 24.904, "lng": 91.870, "at": (now - timedelta(hours=5)).isoformat()},
    }
    h = presence.hint(p, wcfg.DEFAULT_CONFIG, now)
    assert h["gps"] is not None
    assert round(h["gps"]["lat"], 2) == 24.9


def test_manual_free_overrides_active_schedule():
    now = datetime(2026, 12, 20, 14, 0, tzinfo=brain.DHAKA)  # Sunday (weekday=6)
    cfg = {
        **wcfg.DEFAULT_CONFIG,
        "schedule": [{"days": [6], "from": "13:00", "to": "16:00", "status": "meeting"}],
        "status": {
            "key": "free",
            "source": "manual",
            "set_at": (now - timedelta(minutes=20)).isoformat(),
        },
    }
    st = brain.current_status(cfg, now)
    assert st["key"] == "free"
    assert st["source"] == "manual"
