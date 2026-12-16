"""Owner 2026-12-16: status changes by itself with the time schedule; a hand-picked one lasts until the next scheduled change."""
from datetime import datetime

from app.assistant import wa_brain as brain

D = brain.DHAKA
STATUSES = [{"key": "free", "label": "ফ্রি আছি"}, {"key": "sleeping", "label": "ঘুমাচ্ছি"}, {"key": "busy", "label": "ব্যস্ত"},
            {"key": "resting", "label": "শুয়ে আছি"}]
SCHED = [{"days": list(range(7)), "from": "23:00", "to": "07:00", "status": "sleeping"},
         {"days": list(range(7)), "from": "14:00", "to": "15:00", "status": "resting"}]


def _cfg(status=None):
    return {"statuses": STATUSES, "schedule": SCHED, "status": status or {"key": "free", "until": None, "custom": ""}, "auto_presence": False}


def test_schedule_alone_changes_with_the_clock():
    assert brain.current_status(_cfg(), datetime(2026, 12, 16, 23, 30, tzinfo=D))["key"] == "sleeping"
    assert brain.current_status(_cfg(), datetime(2026, 12, 17, 3, 0, tzinfo=D))["key"] == "sleeping"  # overnight
    assert brain.current_status(_cfg(), datetime(2026, 12, 17, 14, 20, tzinfo=D))["key"] == "resting"
    assert brain.current_status(_cfg(), datetime(2026, 12, 17, 11, 0, tzinfo=D))["key"] == "free"


def test_hand_picked_status_gives_way_to_the_next_scheduled_block():
    picked = {"key": "busy", "until": None, "custom": "", "set_at": "2026-12-16T10:00:00+06:00"}
    st = brain.current_status(_cfg(picked), datetime(2026, 12, 16, 12, 0, tzinfo=D))
    assert (st["key"], st["source"]) == ("busy", "manual")
    st = brain.current_status(_cfg(picked), datetime(2026, 12, 16, 23, 15, tzinfo=D))
    assert (st["key"], st["source"]) == ("sleeping", "schedule")


def test_picked_inside_a_block_stays_for_that_block():
    picked = {"key": "busy", "until": None, "custom": "", "set_at": "2026-12-16T23:40:00+06:00"}
    assert brain.current_status(_cfg(picked), datetime(2026, 12, 17, 1, 0, tzinfo=D))["key"] == "busy"
    # …and the next block (14:00) takes over again
    assert brain.current_status(_cfg(picked), datetime(2026, 12, 17, 14, 5, tzinfo=D))["key"] == "resting"


def test_timed_status_still_wins_until_its_end():
    picked = {"key": "busy", "until": "2026-12-16T23:59:00+06:00", "custom": "", "set_at": "2026-12-16T22:00:00+06:00"}
    assert brain.current_status(_cfg(picked), datetime(2026, 12, 16, 23, 30, tzinfo=D))["key"] == "busy"


def test_save_stamps_when_a_status_was_chosen():
    from app.assistant import wa_config as wcfg

    clean = wcfg.sanitize({"status": {"key": "busy", "until": None, "custom": "", "set_at": "x"}}, wcfg.DEFAULT_CONFIG)
    assert "set_at" in clean["status"]  # the shape keeps the field; save_config overwrites it with the real time
