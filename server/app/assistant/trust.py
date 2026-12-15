"""Trust ladder (product roadmap phase 2, 2026-12-16): how often the assistant's own replies were right, per kind of person.

Counted from what is already stored on every assistant reply (direction "out", reason not "owner"):
  as_is     the owner approved the draft without changing a word (meta.owner_approved, no meta.edited)
  edited    the owner changed it before sending (meta.edited)
  rejected  the owner threw it away (status "discarded", not an automatic "stale" set-aside)
  auto      it went out by itself (sent/queued without owner approval)
  waiting   still a draft
A kind of person is "ready" for automatic replies only when the owner decided at least MIN_DECIDED drafts there and
at least READY_PCT of them went out unchanged. Nothing here switches anything on by itself.
"""
from __future__ import annotations

from typing import Any, Iterable

MIN_DECIDED = 10
READY_PCT = 95

CATEGORY_BN = {
    "business": "ব্যবসা", "partner": "ব্যবসার অংশীদার", "office": "অফিস", "service": "সেবা ও দোকান", "family": "পরিবার",
    "relative": "আত্মীয়", "friend": "বন্ধু", "personal": "ব্যক্তিগত", "social": "সামাজিক", "spam": "অপ্রয়োজনীয়",
    "finance": "টাকা-পয়সা", "medical": "চিকিৎসা", "religious": "ধর্মীয়", "official": "দাপ্তরিক", "expat": "প্রবাসী",
}


def outcome(status: str | None, meta: dict[str, Any] | None) -> str:
    meta = meta or {}
    if status == "draft":
        return "waiting"
    if status == "discarded":
        return "stale" if meta.get("stale") else "rejected"
    if meta.get("edited"):
        return "edited"
    if meta.get("owner_approved"):
        return "as_is"
    if status in ("sent", "queued", "sending"):
        return "auto"
    return "other"


def summarize(rows: Iterable[tuple[str | None, str | None, dict[str, Any] | None]], auto_on: dict[str, bool]) -> dict[str, Any]:
    """rows: (category, status, meta) of assistant replies in the window."""
    by: dict[str, dict[str, int]] = {}
    for cat, status, meta in rows:
        k = cat or "business"
        b = by.setdefault(k, {"as_is": 0, "edited": 0, "rejected": 0, "auto": 0, "waiting": 0, "stale": 0, "other": 0})
        b[outcome(status, meta)] += 1
    out = []
    tot = {"as_is": 0, "edited": 0, "rejected": 0, "auto": 0, "waiting": 0, "stale": 0}
    for cat, b in by.items():
        decided = b["as_is"] + b["edited"] + b["rejected"]
        pct = round(100 * b["as_is"] / decided) if decided else None
        for k in tot:
            tot[k] += b[k]
        out.append({"category": cat, "label_bn": CATEGORY_BN.get(cat, cat), **{k: b[k] for k in tot}, "decided": decided,
                    "as_is_pct": pct, "ready": bool(decided >= MIN_DECIDED and pct is not None and pct >= READY_PCT),
                    "auto_on": bool(auto_on.get(cat, False))})
    out.sort(key=lambda r: (-r["decided"], r["category"]))
    decided = tot["as_is"] + tot["edited"] + tot["rejected"]
    return {"by_category": out, "overall": {**tot, "decided": decided,
                                            "as_is_pct": round(100 * tot["as_is"] / decided) if decided else None},
            "min_decided": MIN_DECIDED, "ready_pct": READY_PCT}
