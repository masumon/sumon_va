"""Plan §13 — bi-temporal memory, personal CRM hints, and the "knock".

memory.py already stores the owner's facts. The plan adds *time sense*:
a fact is true for a validity window, and when a newer fact replaces it
the old one is marked Expired — never deleted (§13.1). Facts here are
plain dicts so the caller can keep them wherever memory.py keeps its own
(a settings row today; no new table needed):

    {"key": "location:rahim", "value": "খুলনায় আছি", "from": iso, "to": iso|None}

* remember(): add a fact; the same key's open fact is expired at the new
  fact's start.
* recall(): the facts true at a moment (default now).
* crm_card(): before answering a person, gather what the plan wants in
  front of the secretary — tier, preferred channel, open work/dues and
  next talking points (§13.2) — from plain contact/task dicts.
* knock(): the polite "দরজায় টোকা" (§13.4) — at most one item, only when
  something is actually waiting, 3–6 quiet checks a day, never hourly spam.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any


def _parse(ts: str | None, fallback_tz: Any = None) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts)
        if dt.tzinfo is None and fallback_tz is not None:
            return dt.replace(tzinfo=fallback_tz)
        return dt
    except ValueError:
        return None


def _norm_pair(a: datetime, b: datetime | None) -> tuple[datetime, datetime | None]:
    if b is None:
        return a, None
    if a.tzinfo is not None and b.tzinfo is None:
        return a, b.replace(tzinfo=a.tzinfo)
    if a.tzinfo is None and b.tzinfo is not None:
        return a.replace(tzinfo=b.tzinfo), b
    return a, b


def remember(facts: list[dict[str, Any]], key: str, value: str, at: datetime,
             valid_until: datetime | None = None) -> dict[str, Any]:
    """Add a fact, expiring the key's currently-open fact at `at` (§13.1)."""
    for f in facts:
        if f.get("key") == key and not f.get("to"):
            f["to"] = at.isoformat()
    fact = {"key": key, "value": value, "from": at.isoformat(),
            "to": valid_until.isoformat() if valid_until else None}
    facts.append(fact)
    return fact


def recall(facts: list[dict[str, Any]], key: str | None = None,
           at: datetime | None = None) -> list[dict[str, Any]]:
    """Facts true at `at` (open, or inside their validity window)."""
    moment = at or datetime.now(timezone.utc)
    out = []
    for f in facts:
        if key and f.get("key") != key:
            continue
        start, end = _parse(f.get("from"), moment.tzinfo), _parse(f.get("to"), moment.tzinfo)
        m_s, start_n = _norm_pair(moment, start)
        if start_n and m_s < start_n:
            continue
        m_e, end_n = _norm_pair(moment, end)
        if end_n and m_e >= end_n:
            continue
        out.append(f)
    return out


def crm_card(contact: dict[str, Any], tasks: list[dict[str, Any]],
             facts: list[dict[str, Any]], at: datetime | None = None) -> dict[str, Any]:
    """§13.2 — the pre-reply CRM glance for one person."""
    cid = contact.get("id")
    open_tasks = [t for t in tasks if t.get("contact_id") == cid and t.get("status") in (None, "open", "proposed")]
    points = [f["value"] for f in recall(facts, at=at) if str(f.get("key", "")).endswith(str(cid or ""))]
    return {
        "name": contact.get("name") or "",
        "tier": contact.get("tier") or contact.get("category") or "known",
        "preferred": contact.get("preferred_channel") or contact.get("channel") or "whatsapp",
        "language": contact.get("language") or "",
        "open_tasks": len(open_tasks),
        "dues": [t.get("title") for t in open_tasks if t.get("kind") == "due"][:3],
        "next_talking_points": points[:3],
    }


_KNOCK_HOURS = (9, 12, 15, 18, 21)  # quiet checks spread over the day


def knock(now: datetime, pending: list[dict[str, Any]], last_knock: datetime | None) -> dict[str, Any] | None:
    """§13.4 — surface ONE waiting item, politely, or nothing at all."""
    if not pending:
        return None
    if last_knock is not None:
        n_cmp, l_cmp = _norm_pair(now, last_knock)
        if l_cmp is not None and n_cmp - l_cmp < timedelta(hours=3):
            return None
    if now.hour not in _KNOCK_HOURS and not any(p.get("priority", 9) <= 1 for p in pending):
        return None
    top = sorted(pending, key=lambda p: (p.get("priority", 9), p.get("at", "")))[0]
    return {"item": top, "waiting": len(pending)}
