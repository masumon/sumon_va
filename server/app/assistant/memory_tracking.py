"""Memory + Tracking — the assistant remembers like Muse does, and keeps
count of what is done, pending or stuck.

Two halves, one rule each:

Memory (per person)
  * Facts already live in ``WaContact.profile["facts"]`` (see memory.py);
    this module adds *decisions* — "আমরা ঠিক করেছি …" — in
    ``profile["decisions"]`` (same existing JSON column, no schema change).
  * A person's memory is recall, never training data: facts/decisions are
    usable ONLY in that same person's own conversation, and are NEVER fed
    to an AI as learning material (``ai_context_allowed`` /
    ``ai_training_allowed`` enforce that; private/family content is
    sealed at rest exactly like facts — see the route layer).

Tracking (per task)
  * Every WaTask has one honest status — done / abandoned (closed without
    being done) / overdue / stuck (overdue more than 7 days) / due soon
    (within 24h) / open / no due date — and ``tracking_overview`` counts them the same way for the list and the
    numbers, so the counts can never disagree with the list.
  * ``check_tracking`` is the cron hook (called once per minute from
    run_cron): a stuck or overdue task writes ONE local Notification row
    for the owner, once per task per stage. It never pushes, never
    messages anyone, and stays silent while the master switch is off —
    the rows are only visible inside the owner's own app.

Pure functions where possible (no database); only ``check_tracking``
touches the DB.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from app.assistant import memory as _memory
from app.assistant import privacy as _privacy

# ── decisions ───────────────────────────────────────────────────────────────

MAX_DECISIONS = 50
DECISION_TEXT_MAX = 300


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", (text or "").casefold())).strip()


def decisions_of(profile: dict[str, Any] | None) -> list[dict[str, Any]]:
    d = (profile or {}).get("decisions")
    return [x for x in d if isinstance(x, dict)] if isinstance(d, list) else []


def _with_decisions(profile: dict[str, Any] | None, decisions: list[dict[str, Any]]) -> dict[str, Any]:
    return {**(profile or {}), "decisions": decisions[:MAX_DECISIONS]}


def add_decision(profile: dict[str, Any] | None, text: str, *, now: datetime | None = None,
                 by: str = "owner") -> tuple[dict[str, Any], dict[str, Any] | None, str]:
    """Record one decision/agreement for this person. Returns (profile, decision|None, why)."""
    now = now or datetime.now(timezone.utc)
    text = (text or "").strip()[:DECISION_TEXT_MAX]
    if len(text) < 3:
        return profile or {}, None, "খুব ছোট"
    decisions = decisions_of(profile)
    key = _norm(text)
    for d in decisions:
        if d.get("status") == "open" and _norm(d.get("text", "")) == key:
            return profile or {}, None, "একই সিদ্ধান্ত আগেই আছে"
    decision = {"id": uuid.uuid4().hex[:12], "text": text, "status": "open",
                "at": now.isoformat(timespec="seconds"), "done_at": None,
                "history": [{"at": now.isoformat(timespec="seconds"), "by": by, "action": "recorded"}]}
    return _with_decisions(profile, [decision, *decisions]), decision, ""


def complete_decision(profile: dict[str, Any] | None, did: str,
                      now: datetime | None = None) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Mark a decision done (it stays visible as done — the history is the point)."""
    now = now or datetime.now(timezone.utc)
    decisions = decisions_of(profile)
    d = next((x for x in decisions if x.get("id") == did and x.get("status") == "open"), None)
    if not d:
        return profile or {}, None
    stamp = now.isoformat(timespec="seconds")
    d["status"] = "done"
    d["done_at"] = stamp
    d["history"] = [*d.get("history", []), {"at": stamp, "by": "owner", "action": "done"}]
    return _with_decisions(profile, decisions), d


def remove_decision(profile: dict[str, Any] | None, did: str) -> tuple[dict[str, Any], bool]:
    """Delete one decision for good (its words are gone)."""
    decisions = decisions_of(profile)
    kept = [d for d in decisions if d.get("id") != did]
    return _with_decisions(profile, kept), len(kept) != len(decisions)


# ── privacy: memory is recall, never training ───────────────────────────────

def ai_context_allowed(contact: Any, for_contact_id: Any) -> tuple[bool, str]:
    """May this person's memory be used in a conversation? Only in that
    same person's own conversation — never borrowed into someone else's."""
    if contact is None or for_contact_id is None:
        return False, "কার প্রসঙ্গে তা জানা নেই"
    if str(getattr(contact, "id", "")) != str(for_contact_id):
        return False, "একজনের স্মৃতি আরেকজনের প্রসঙ্গে ব্যবহার হয় না"
    return True, ""


def ai_training_allowed(contact: Any) -> tuple[bool, str]:
    """May this person's memory be fed to an AI as learning material? Never.
    Private/family content is doubly off-limits; other people's facts and
    decisions are recall for their own chats, not training data. Approved
    reply examples (memory.add_example) are the only learning path, and
    they live separately from facts/decisions."""
    if contact is not None and _privacy.is_private(contact):
        return False, "পরিবার/ব্যক্তিগত কথা কখনো AI-কে শেখানো হয় না"
    return False, "স্মৃতি শেখার উপাদান নয় — শুধু মনে রাখার জন্য"


# ── one person's whole memory, for the app ──────────────────────────────────

def memory_summary(contact: Any, profile: dict[str, Any] | None, *, open_tasks: int = 0,
                   done_tasks: int = 0, unseal=lambda t: t) -> dict[str, Any]:
    """Everything the Memory screen shows about one person, in one place:
    facts, profile (tone/language/address), decisions, and counts. The
    privacy note travels with it so the app can show the rule, not just
    the data."""
    prof = profile or {}
    facts = _memory.view(prof, unseal)
    person = _memory.person_profile(prof)
    decisions = decisions_of(prof)
    return {
        "contact_id": str(getattr(contact, "id", "")),
        "name": getattr(contact, "name", None) or getattr(contact, "phone", None) or "",
        "phone": getattr(contact, "phone", None),
        "category": getattr(contact, "category", None),
        "is_family": bool(getattr(contact, "is_family", False)),
        "is_private": _privacy.is_private(contact),
        "facts": facts,
        "person_profile": person,
        "decisions": [{"id": d.get("id"), "text": unseal(d.get("text", "")), "status": d.get("status", "open"),
                       "at": d.get("at", ""), "done_at": d.get("done_at")} for d in decisions],
        "counts": {"facts": len([f for f in facts if f.get("status") == "active"]),
                   "decisions_open": len([d for d in decisions if d.get("status") == "open"]),
                   "decisions_done": len([d for d in decisions if d.get("status") == "done"]),
                   "examples": len(_memory.examples_of(prof)),
                   "tasks_open": int(open_tasks), "tasks_done": int(done_tasks)},
        "ai_note": ("এই স্মৃতি শুধু এই মানুষের প্রসঙ্গে ব্যবহার হয় — AI-কে শেখানো হয় না।"
                    if _privacy.is_private(contact) else
                    "এই স্মৃতি শুধু এই মানুষের প্রসঙ্গে ব্যবহার হয় — শেখার উপাদান নয়।"),
    }


# ── tracking: one honest status per task ────────────────────────────────────

STUCK_AFTER_DAYS = 7
DUE_SOON_HOURS = 24
# "abandoned" is a closed-without-done lifecycle state carried in
# WaTask.source (follow-up work, no schema change): it is never open work,
# so it is never overdue/stuck and never gets a reminder.
STATUSES = ("done", "abandoned", "proposed", "stuck", "overdue", "due_soon", "open", "no_due")


def task_status(task: Any, now: datetime | None = None) -> str:
    """done → abandoned (closed, not done) → stuck (overdue > 7 days) → overdue → due soon (≤24h) → open → no due date."""
    now = now or datetime.now(timezone.utc)
    if getattr(task, "is_done", False):
        return "done"
    if getattr(task, "source", "") == "abandoned":
        return "abandoned"
    if getattr(task, "source", "") == "proposed":
        return "proposed"  # owner 2026-12-22 (#52-#55): a proposal waits for his yes — it is never "late" or "open"
    due = getattr(task, "due_at", None)
    if due is None:
        return "no_due"
    if due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)
    if due < now:
        return "stuck" if (now - due) > timedelta(days=STUCK_AFTER_DAYS) else "overdue"
    if (due - now) <= timedelta(hours=DUE_SOON_HOURS):
        return "due_soon"
    return "open"


def task_view(task: Any, who: str | None, now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    due = getattr(task, "due_at", None)
    if due is not None and due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)  # SQLite stores no tz: read it as UTC, like task_status does
    status = task_status(task, now)
    days_overdue = (now - due).days if due is not None and status in ("overdue", "stuck") else 0
    return {"id": str(getattr(task, "id", "")), "title": getattr(task, "title", "") or "",
            "due_at": due.isoformat(timespec="seconds") if due is not None else None,
            "is_done": bool(getattr(task, "is_done", False)),
            "source": getattr(task, "source", "") or "",
            "contact_id": str(getattr(task, "contact_id", "") or "") or None,
            "who": who or None, "status": task_status(task, now), "days_overdue": days_overdue}


_NOT_PEOPLE = {"you", "আপনি", "me", "আমি", "google", "facebook", "meta", "whatsapp", "telegram", "gmail", "youtube",
               "android", "system", "github", "sentry"}


def _not_a_person(who: Any) -> bool:
    return str(who or "").strip().lower() in _NOT_PEOPLE


def tracking_overview(rows: list[tuple[Any, str | None]], now: datetime | None = None) -> dict[str, Any]:
    """Count + list from the SAME rows, so the numbers can never disagree
    with the lists. `rows` are (WaTask, contact display name)."""
    now = now or datetime.now(timezone.utc)
    items = [task_view(t, who, now) for t, who in rows]
    counts = {s: 0 for s in STATUSES}
    counts["total"] = len(items)
    for it in items:
        counts[it["status"]] += 1
    by: dict[str, dict[str, Any]] = {}
    for it in items:
        # #55: one person = one row, even when the same name has two contacts (WhatsApp + phone notification)
        who_key = " ".join(str(it["who"] or "").lower().split())
        key = f"name:{who_key}" if who_key else (it["contact_id"] or "")
        entry = by.setdefault(key, {"contact_id": it["contact_id"], "who": it["who"] or ("অজানা নম্বর" if it["contact_id"] else "কারো সাথে যুক্ত নয়"),
                                    "open": 0, "overdue": 0, "stuck": 0, "done": 0, "abandoned": 0, "proposed": 0})
        if it["status"] == "done":
            entry["done"] += 1
        elif it["status"] == "abandoned":
            entry["abandoned"] += 1
        elif it["status"] == "proposed":
            entry["proposed"] += 1
        else:
            entry["open"] += 1
            if it["status"] == "overdue":
                entry["overdue"] += 1
            elif it["status"] == "stuck":
                entry["stuck"] += 1
    # Phone audit 2026-12-16: "You" (the phone's own reply echo) and machine senders (Google…) are not people to chase.
    by_contact = sorted((e for e in by.values() if not _not_a_person(e.get("who"))),
                        key=lambda e: (-(e["stuck"] + e["overdue"]), -(e["open"])))
    by_due = lambda it: (it["due_at"] is None, it["due_at"] or "")
    return {"counts": counts,
            "by_contact": by_contact,
            "lists": {"stuck": sorted([i for i in items if i["status"] == "stuck"], key=by_due),
                      "overdue": sorted([i for i in items if i["status"] == "overdue"], key=by_due),
                      "due_soon": sorted([i for i in items if i["status"] == "due_soon"], key=by_due),
                      "no_due": [i for i in items if i["status"] == "no_due"],
                      "open": sorted([i for i in items if i["status"] in ("open", "due_soon")], key=by_due),
                      "done": sorted([i for i in items if i["status"] == "done"], key=lambda i: i["due_at"] or "", reverse=True)[:20],
                      "abandoned": sorted([i for i in items if i["status"] == "abandoned"], key=by_due),
                      "proposed": sorted([i for i in items if i["status"] == "proposed"], key=by_due)}}


# ── cron hook: one local note per stuck/overdue task ─────────────────────────

STUCK_TYPE = "tracking_stuck"
OVERDUE_TYPE = "tracking_overdue"


async def check_tracking(db: Any, now: datetime | None = None) -> dict[str, Any]:
    """Minute-cron hook (run_cron calls this). A task that has been overdue
    for more than 7 days is 'stuck'; a merely overdue one is 'overdue'.
    Each gets ONE Notification row, once per task per stage — a second
    minute never duplicates it. Local rows only: no push, no message to
    anyone, and nothing at all while the master switch is off."""
    from sqlalchemy import select

    from app.assistant import assignments as _assignments
    from app.assistant import wa_config as _wcfg
    from app.models.models import Notification
    from app.models.wa import WaTask

    now = now or datetime.now(timezone.utc)
    cfg = await _wcfg.load_config(db, force=True, scope="app")
    if not cfg.get("enabled"):
        return {"enabled": False, "checked": 0, "stuck": 0, "overdue": 0}
    # Abandoned tasks are closed, and proposed ones are not confirmed
    # obligations yet (same rule as send_task_reminders): neither is chased.
    tasks = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.due_at.isnot(None),  # noqa: E712
                                  WaTask.source != "abandoned", WaTask.source != _assignments.PROPOSED)
                                  .order_by(WaTask.due_at.asc()).limit(100))).scalars().all()
    seen = (await db.execute(select(Notification).where(
        Notification.type.in_([STUCK_TYPE, OVERDUE_TYPE]),
        Notification.is_read == False, Notification.is_deleted == False))).scalars().all()  # noqa: E712
    already = {(n.type, (n.meta or {}).get("task_id")) for n in seen}
    made = {"stuck": 0, "overdue": 0}
    for t in tasks:
        status = task_status(t, now)
        if status == "stuck":
            ntype, severity = STUCK_TYPE, "warning"
        elif status == "overdue":
            ntype, severity = OVERDUE_TYPE, "info"
        else:
            continue
        key = (ntype, str(t.id))
        if key in already:
            continue
        due = t.due_at if t.due_at is None or t.due_at.tzinfo is not None else t.due_at.replace(tzinfo=timezone.utc)
        days = (now - due).days if due else 0
        title = "আটকে থাকা কাজ" if status == "stuck" else "দেরি হওয়া কাজ"
        db.add(Notification(type=ntype, severity=severity, title=f"{title}: {t.title[:80]}",
                            body=(f"‘{t.title[:120]}’ — {days} দিন ধরে বাকি।" if status == "stuck"
                                  else f"‘{t.title[:120]}’ — সময় পেরিয়ে গেছে।"),
                            link="/tracking",
                            meta={"task_id": str(t.id), "days_overdue": days, "source": "memory_tracking"}))
        already.add(key)
        made[status] += 1
    if made["stuck"] or made["overdue"]:
        await db.commit()
    return {"enabled": True, "checked": len(tasks), "stuck": made["stuck"], "overdue": made["overdue"]}
