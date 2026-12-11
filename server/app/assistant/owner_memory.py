"""Owner-level memory — Muse-এর মতো মনে রাখা (Memory সুবিধা, 2026-12-11).

Per-contact memory already lives in ``memory.py`` (facts/examples/profiles).
This module is the *owner's* memory: his decisions, preferences, prohibitions
and standing facts — the things the assistant must check BEFORE starting new
work, and must update when the owner corrects it.

Pure functions only, no DB, no network. Stored as JSON in the existing
``Setting`` row ``va_owner_memory`` (no schema change).

An entry: ``{"id": str, "kind": "decision|preference|prohibition|fact",
"text": str, "created_at": iso, "superseded_by": str|None}``.
Correcting an entry never deletes history: the old entry is marked
``superseded_by`` and the new one becomes active — so a later audit can see
what changed, exactly like Muse's memory.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any

KINDS = ("decision", "preference", "prohibition", "fact")
KIND_BN = {
    "decision": "সিদ্ধান্ত",
    "preference": "পছন্দ",
    "prohibition": "নিষেধ",
    "fact": "তথ্য",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[\w\u0980-\u09ff]+", (text or "").lower()) if len(w) > 2}


def new_entry(kind: str, text: str) -> dict[str, Any]:
    """Create one memory entry. Raises ValueError on bad kind/empty text."""
    if kind not in KINDS:
        raise ValueError(f"অজানা ধরন: {kind}")
    text = (text or "").strip()
    if len(text) < 3:
        raise ValueError("মনে রাখার লেখা খুব ছোট")
    return {"id": uuid.uuid4().hex[:12], "kind": kind, "text": text,
            "created_at": _now_iso(), "superseded_by": None}


def add(entries: list[dict[str, Any]], kind: str, text: str) -> list[dict[str, Any]]:
    """Append a new entry; exact duplicates are ignored."""
    entry = new_entry(kind, text)
    if any(e.get("text") == entry["text"] and e.get("kind") == kind and not e.get("superseded_by")
           for e in entries):
        return entries
    return [*entries, entry]


def correct(entries: list[dict[str, Any]], entry_id: str, new_text: str,
            by: str = "owner") -> list[dict[str, Any]]:
    """Supersede one entry with a corrected version; history is kept."""
    out: list[dict[str, Any]] = []
    replaced = False
    for e in entries:
        if e.get("id") == entry_id and not e.get("superseded_by"):
            new = new_entry(e.get("kind", "fact"), new_text)
            e = {**e, "superseded_by": new["id"]}
            out.extend([e, new])
            replaced = True
        else:
            out.append(e)
    if not replaced:
        raise KeyError(f"মেমরি পাওয়া যায়নি: {entry_id}")
    return out


def active(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Only entries that are still in force."""
    return [e for e in entries if not e.get("superseded_by")]


def check_new_work(entries: list[dict[str, Any]], plan_text: str) -> list[dict[str, Any]]:
    """Check a planned action against owner memory BEFORE doing it.

    Returns conflicts: prohibitions whose words appear in the plan, and
    decisions whose words strongly overlap a contradictory plan. A conflict
    is a warning for the assistant to ask the owner — never a silent override.
    """
    words = _words(plan_text)
    conflicts: list[dict[str, Any]] = []
    for e in active(entries):
        if e.get("kind") not in ("prohibition", "decision"):
            continue
        ew = _words(e.get("text", ""))
        overlap = words & ew
        if e.get("kind") == "prohibition" and overlap:
            conflicts.append({"entry_id": e["id"], "kind": e["kind"], "text": e["text"],
                              "matched": sorted(overlap)[:5],
                              "advice": "মালিকের নিষেধের সঙ্গে মিলছে — করার আগে মালিককে জিজ্ঞেস করুন"})
        elif e.get("kind") == "decision" and len(overlap) >= 3:
            conflicts.append({"entry_id": e["id"], "kind": e["kind"], "text": e["text"],
                              "matched": sorted(overlap)[:5],
                              "advice": "আগের সিদ্ধান্তের সঙ্গে মিলছে — সিদ্ধান্ত বদলেছে কি না যাচাই করুন"})
    return conflicts


def summary_bn(entries: list[dict[str, Any]]) -> str:
    """One-line Bangla summary for the follow-up screen."""
    act = active(entries)
    if not act:
        return "এখনো কিছু মনে রাখা হয়নি — সিদ্ধান্ত বা নিষেধ বললে সহকারী মনে রাখবে।"
    counts: dict[str, int] = {}
    for e in act:
        counts[e.get("kind", "fact")] = counts.get(e.get("kind", "fact"), 0) + 1
    parts = [f"{KIND_BN.get(k, k)} {v}টি" for k, v in sorted(counts.items())]
    return f"মনে আছে {len(act)}টি — " + " · ".join(parts) + "।"
