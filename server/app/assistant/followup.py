"""Follow-up / Tracking — Muse-এর মতো হিসাব ও মনে করিয়ে দেওয়া (2026-12-11).

Pure functions only, no DB, no network. The server endpoint feeds this with
real counts (tasks, waiting contacts, held alerts); this module turns them
into one truth: done / pending / blocked, percent, next actions, Bangla summary.

"Blocked" = overdue or waiting for the owner; "pending" = open but not yet due.
Nothing here auto-completes a task — auto-do is a separate, explicit server
step that only runs the already-approved safe background sweep (run_cron).
"""

from __future__ import annotations

from typing import Any


def compute(*, tasks_open: int, tasks_done: int, tasks_late: int,
            tasks_proposed: int = 0, waiting: int = 0, urgent: int = 0,
            held: int = 0, next_tasks: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """One follow-up snapshot. All inputs are counts the server already has."""
    tasks_open = max(0, int(tasks_open))
    tasks_done = max(0, int(tasks_done))
    tasks_late = max(0, int(tasks_late))
    total = max(0, tasks_open - max(0, int(tasks_proposed))) + tasks_done  # a proposal is not his task yet
    percent = round(tasks_done * 100 / total) if total else 100

    def _bn(t: str) -> str:  # Bangla text, Bangla digits (owner audit 2026-12-16: "কাজ 64% শেষ — 190টি")
        return t.translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))
    # owner 2026-12-22 (#53): the same words and numbers as the tracking page — proposals are counted apart,
    # a late task is "দেরি হচ্ছে" (not "আটকে"), and "বাকি" are his confirmed, not-yet-late tasks.
    pending = max(0, tasks_open - tasks_late - max(0, int(tasks_proposed)))
    blocked = tasks_late
    nxt = (next_tasks or [])[:5]
    lines: list[str] = []
    if total == 0 and waiting == 0:
        lines.append("কোনো কাজ বাকি নেই — সব শেষ।")
    else:
        lines.append(_bn(f"কাজ {percent}% শেষ — {tasks_done}টি শেষ, {pending}টি বাকি, {blocked}টির দেরি হচ্ছে।"))
    if waiting:
        lines.append(_bn(f"{waiting} জন উত্তরের অপেক্ষায়, তার মধ্যে জরুরি {urgent} জন।"))
    if held:
        lines.append(_bn(f"{held}টি জরুরি জানান আটকে আছে।"))
    if tasks_proposed:
        lines.append(_bn(f"{tasks_proposed}টি কাজ সহকারীর প্রস্তাব — আপনার অনুমোদন লাগবে।"))
    return {
        "total": total, "done": tasks_done, "pending": pending,
        "blocked": blocked, "proposed": max(0, int(tasks_proposed)),
        "percent": percent, "waiting": max(0, int(waiting)),
        "urgent": max(0, int(urgent)), "held": max(0, int(held)),
        "next": nxt, "summary": " ".join(lines),
    }
