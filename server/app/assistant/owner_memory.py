"""Owner-level memory — Muse-এর মতো মনে রাখা (Memory সুবিধা, 2026-12-11).

Per-contact memory already lives in ``memory.py`` (facts/examples/profiles).
This module is the *owner's* memory: his decisions, preferences, prohibitions
and standing facts — the things the assistant must check BEFORE starting new
work, and must update when the owner corrects it.

Pure functions only, no DB, no network. Stored as JSON in the existing
``Setting`` row ``va_owner_memory`` (no schema change).

An entry: ``{"id": str, "kind": first kind, "kinds": [one or more of
decision|preference|prohibition|fact], "text": str, "pinned": bool,
"created_at": iso, "superseded_by": str|None, "deleted_at": iso|None}``.
Old entries (only ``kind``) stay readable — ``kinds_of`` normalises them.
All of this lives in the same JSON list; no schema change.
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


def kinds_of(entry: dict[str, Any]) -> list[str]:
    """All kinds of an entry (old entries only have the single ``kind``)."""
    raw = entry.get("kinds")
    kinds = [k for k in raw if k in KINDS] if isinstance(raw, list) else []
    if not kinds and entry.get("kind") in KINDS:
        kinds = [entry["kind"]]
    return kinds or ["fact"]


def _clean_kinds(kind: str | list[str] | tuple[str, ...] | None) -> list[str]:
    """One kind or many → ordered, de-duplicated, validated list."""
    raw = [kind] if isinstance(kind, str) else list(kind or [])
    out: list[str] = []
    for k in raw:
        if k not in KINDS:
            raise ValueError(f"অজানা ধরন: {k}")
        if k not in out:
            out.append(k)
    if not out:
        raise ValueError("অন্তত একটি ধরন বাছুন")
    # Stable order (KINDS order) so equal selections always compare equal.
    return [k for k in KINDS if k in out]


def new_entry(kind: str | list[str], text: str, pinned: bool = False) -> dict[str, Any]:
    """Create one memory entry; one or more kinds. Raises ValueError if bad."""
    kinds = _clean_kinds(kind)
    text = (text or "").strip()
    if len(text) < 3:
        raise ValueError("মনে রাখার লেখা খুব ছোট")
    return {"id": uuid.uuid4().hex[:12], "kind": kinds[0], "kinds": kinds,
            "text": text, "pinned": bool(pinned),
            "created_at": _now_iso(), "superseded_by": None, "deleted_at": None}


def add(entries: list[dict[str, Any]], kind: str | list[str], text: str,
        pinned: bool = False) -> list[dict[str, Any]]:
    """Append a new entry (one or more kinds); exact duplicates are ignored."""
    entry = new_entry(kind, text, pinned=pinned)
    if any(e.get("text") == entry["text"] and kinds_of(e) == entry["kinds"]
           and not e.get("superseded_by") and not e.get("deleted_at")
           for e in entries):
        return entries
    return [*entries, entry]


def correct(entries: list[dict[str, Any]], entry_id: str, new_text: str,
            by: str = "owner", kinds: str | list[str] | None = None,
            pinned: bool | None = None) -> list[dict[str, Any]]:
    """Supersede one entry with a corrected version; history is kept.

    ``kinds``/``pinned`` omitted → the old entry's values carry over.
    """
    out: list[dict[str, Any]] = []
    replaced = False
    for e in entries:
        if e.get("id") == entry_id and not e.get("superseded_by") and not e.get("deleted_at"):
            new = new_entry(_clean_kinds(kinds) if kinds else kinds_of(e), new_text,
                            pinned=bool(e.get("pinned")) if pinned is None else pinned)
            e = {**e, "superseded_by": new["id"]}
            out.extend([e, new])
            replaced = True
        else:
            out.append(e)
    if not replaced:
        raise KeyError(f"মেমরি পাওয়া যায়নি: {entry_id}")
    return out


def _public(e: dict[str, Any]) -> dict[str, Any]:
    """Entry as the app sees it: kinds/pinned always present (old rows too)."""
    kinds = kinds_of(e)
    return {**e, "kind": kinds[0], "kinds": kinds, "pinned": bool(e.get("pinned"))}


def active(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Only entries still in force — গুরুত্বপূর্ণ (pinned) first, then newest."""
    live = [_public(e) for e in entries
            if not e.get("superseded_by") and not e.get("deleted_at")]
    # Stable sort: pinned float to the top, original order kept within groups.
    return sorted(live, key=lambda e: 0 if e["pinned"] else 1)


def remove(entries: list[dict[str, Any]], entry_id: str) -> list[dict[str, Any]]:
    """মুছে ফেলা: soft-delete (history kept, entry no longer in force)."""
    out, found = [], False
    for e in entries:
        if e.get("id") == entry_id and not e.get("superseded_by") and not e.get("deleted_at"):
            e = {**e, "deleted_at": _now_iso()}
            found = True
        out.append(e)
    if not found:
        raise KeyError(f"মেমরি পাওয়া যায়নি: {entry_id}")
    return out


def set_pinned(entries: list[dict[str, Any]], entry_id: str,
               pinned: bool) -> list[dict[str, Any]]:
    """গুরুত্বপূর্ণ চিহ্ন দেওয়া/তোলা — same entry, no history row needed."""
    out, found = [], False
    for e in entries:
        if e.get("id") == entry_id and not e.get("superseded_by") and not e.get("deleted_at"):
            e = {**e, "pinned": bool(pinned)}
            found = True
        out.append(e)
    if not found:
        raise KeyError(f"মেমরি পাওয়া যায়নি: {entry_id}")
    return out


def search(entries: list[dict[str, Any]], query: str = "",
           kinds: str | list[str] | None = None,
           pinned_only: bool = False) -> list[dict[str, Any]]:
    """খোঁজা: text contains the query; kind filter matches ANY selected kind."""
    q = (query or "").strip().lower()
    want = set(_clean_kinds(kinds)) if kinds else None
    out = []
    for e in active(entries):
        if pinned_only and not e["pinned"]:
            continue
        if want and not (want & set(e["kinds"])):
            continue
        if q and q not in e.get("text", "").lower() and \
                q not in " ".join(KIND_BN.get(k, k) for k in e["kinds"]):
            continue
        out.append(e)
    return out


def check_new_work(entries: list[dict[str, Any]], plan_text: str) -> list[dict[str, Any]]:
    """Check a planned action against owner memory BEFORE doing it.

    Returns conflicts: prohibitions whose words appear in the plan, and
    decisions whose words strongly overlap a contradictory plan. A conflict
    is a warning for the assistant to ask the owner — never a silent override.
    """
    words = _words(plan_text)
    conflicts: list[dict[str, Any]] = []
    for e in active(entries):
        kinds = kinds_of(e)
        if "prohibition" not in kinds and "decision" not in kinds:
            continue
        ew = _words(e.get("text", ""))
        overlap = words & ew
        if "prohibition" in kinds and overlap:
            conflicts.append({"entry_id": e["id"], "kind": "prohibition", "kinds": kinds, "text": e["text"],
                              "matched": sorted(overlap)[:5],
                              "advice": "মালিকের নিষেধের সঙ্গে মিলছে — করার আগে মালিককে জিজ্ঞেস করুন"})
        elif "decision" in kinds and len(overlap) >= 3:
            conflicts.append({"entry_id": e["id"], "kind": "decision", "kinds": kinds, "text": e["text"],
                              "matched": sorted(overlap)[:5],
                              "advice": "আগের সিদ্ধান্তের সঙ্গে মিলছে — সিদ্ধান্ত বদলেছে কি না যাচাই করুন"})
    return conflicts


def summary_bn(entries: list[dict[str, Any]]) -> str:
    """One-line Bangla summary for the follow-up screen."""
    act = active(entries)
    if not act:
        return "এখনো কিছু মনে রাখা হয়নি — সিদ্ধান্ত বা নিষেধ বললে সহকারী মনে রাখবে।"
    counts: dict[str, int] = {}
    for e in act:  # a multi-kind entry counts under each of its kinds
        for k in kinds_of(e):
            counts[k] = counts.get(k, 0) + 1
    parts = [f"{KIND_BN.get(k, k)} {v}টি" for k, v in sorted(counts.items())]
    pinned = sum(1 for e in act if e.get("pinned"))
    tail = f" · গুরুত্বপূর্ণ {pinned}টি" if pinned else ""
    return f"মনে আছে {len(act)}টি — " + " · ".join(parts) + tail + "।"
