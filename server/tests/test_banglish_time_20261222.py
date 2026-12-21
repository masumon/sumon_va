"""Owner 2026-12-22: 'Kalke 5 tay Rahim re call dite oibo' — the task must get tomorrow 5 o'clock."""
from datetime import datetime, timedelta, timezone

from app.assistant import promises
from app.assistant.f0 import _HAS_TIME, banglish_time


def test_banglish_time_words():
    t = banglish_time("Kalke 5 tay Rahim re call dite oibo")
    assert "কাল" in t and "5টায়" in t and _HAS_TIME.search(t)


def test_due_is_tomorrow():
    now = datetime(2026, 12, 22, 4, 0, tzinfo=timezone(timedelta(hours=6)))
    due = promises._due(banglish_time("kalke 5 tay rahim re call"), now)[0]  # noqa: SLF001
    assert due is not None and due.astimezone(now.tzinfo).date() == (now + timedelta(days=1)).date()
