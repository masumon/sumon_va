"""Plan §10.2–10.3 — missed-call follow-up timing and the P1–P5 alarm matrix.

Decisions only (the phone makes the noise): given a priority and who it
is about, may the alarm break DND, and how long may it keep nagging
until the owner answers or stops it? The plan's own examples are the
defaults; every row is overridable in cfg["master_plan"]["alarm"].

    P1 family / own people      — 24h, may break DND, repeats
    P2 big business / VIP       — 09:00–22:00, may break DND inside it
    P3 known urgent             — may break DND, once
    P4 friends / social urgent  — silent unless truly urgent
    P5 everything else          — never breaks DND (digest only)

Missed call (§10.2): the follow-up to the caller goes out 2–3 seconds
after the call ends — followup_delay_seconds() is that number, kept in
one place so phone and server agree.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

FOLLOWUP_DELAY_SECONDS = 3

# priority -> (may_break_dnd, window or None for 24h, repeat)
DEFAULT_MATRIX: dict[int, dict[str, Any]] = {
    1: {"break_dnd": True, "window": None, "repeat": True},
    2: {"break_dnd": True, "window": (9, 22), "repeat": True},
    3: {"break_dnd": True, "window": None, "repeat": False},
    4: {"break_dnd": False, "window": None, "repeat": False},
    5: {"break_dnd": False, "window": None, "repeat": False},
}


def followup_delay_seconds() -> int:
    return FOLLOWUP_DELAY_SECONDS


def alarm_decision(priority: int, now: datetime, cfg: dict[str, Any] | None = None,
                   *, is_family: bool = False) -> dict[str, Any]:
    """May this alert break DND right now, and should it repeat?"""
    p = 1 if is_family else max(1, min(5, int(priority or 5)))
    row = dict(DEFAULT_MATRIX[p])
    overrides = ((cfg or {}).get("master_plan") or {}).get("alarm") or {}
    if isinstance(overrides.get(str(p)), dict):
        row.update(overrides[str(p)])
    window = row.get("window")
    inside = True
    if window:
        inside = int(window[0]) <= now.hour < int(window[1])
    return {"priority": p, "break_dnd": bool(row["break_dnd"]) and inside,
            "repeat_until_answered": bool(row["repeat"]) and inside,
            "inside_window": inside}
