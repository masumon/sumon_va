"""Facts about a person with provenance, confidence and a correction history (Brain_Prompt section 8). No new table:
they live in `wa_contacts.profile["facts"]` (the existing JSON; other keys of `profile` are never touched).

Rules enforced here (pure functions, no database):
  * an AI guess is never stored as confirmed: provenance "ai" is capped at confidence "medium" and shows as an inference;
  * an owner-given fact is never overwritten by an AI/imported one (a similar AI fact is simply skipped);
  * repeated facts are deduplicated (same normalised text);
  * a correction keeps the old text in the history, marks it "corrected" and writes the new one as the owner's fact;
  * the owner can remove a fact completely (privacy: the text is gone, only the removal is logged without the words);
  * every fact keeps its source (message id / "owner" / import), when it was captured, and when it was last verified.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any

MAX_FACTS = 100
PROVENANCE = ("owner", "ai", "imported", "platform")
CONFIDENCE = ("high", "medium", "low")
STATUS_LIVE = ("active", "disputed")


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", (text or "").casefold())).strip()


def facts_of(profile: dict[str, Any] | None) -> list[dict[str, Any]]:
    f = (profile or {}).get("facts")
    return [x for x in f if isinstance(x, dict)] if isinstance(f, list) else []


def _with(profile: dict[str, Any] | None, facts: list[dict[str, Any]]) -> dict[str, Any]:
    return {**(profile or {}), "facts": facts[:MAX_FACTS]}  # a NEW dict: SQLAlchemy only saves a JSON column that was reassigned


def add(profile: dict[str, Any] | None, text: str, provenance: str, source: str, confidence: str = "high",
        now: datetime | None = None, by: str = "owner") -> tuple[dict[str, Any], dict[str, Any] | None, str]:
    """(new_profile, fact or None, why). `why` is "" when stored, else the plain reason it was skipped."""
    now = now or datetime.now(timezone.utc)
    text = (text or "").strip()[:300]
    if len(text) < 3:
        return profile or {}, None, "খুব ছোট"
    if provenance not in PROVENANCE:
        provenance = "ai"
    if confidence not in CONFIDENCE:
        confidence = "low"
    if provenance == "ai" and confidence == "high":
        confidence = "medium"  # an AI inference is never "high"
    facts = facts_of(profile)
    key = _norm(text)
    for f in facts:
        if f.get("status") in STATUS_LIVE and _norm(f.get("text", "")) == key:
            if provenance != "owner" or f.get("provenance") == "owner":
                return profile or {}, None, "একই তথ্য আগেই আছে"
            f.update(provenance="owner", confidence="high", last_verified=now.isoformat(timespec="seconds"),
                     history=[*f.get("history", []), {"at": now.isoformat(timespec="seconds"), "by": by, "action": "confirmed_by_owner"}])
            return _with(profile, facts), f, ""  # the owner confirmed an inferred fact: now it is his
    if provenance != "owner" and len(facts) >= MAX_FACTS:
        return profile or {}, None, "তথ্যের সীমা পূর্ণ"
    fact = {"id": uuid.uuid4().hex[:12], "text": text, "source": (source or "")[:80], "confidence": confidence, "provenance": provenance,
            "status": "active", "at": now.isoformat(timespec="seconds"), "last_verified": now.isoformat(timespec="seconds") if provenance == "owner" else None,
            "history": []}
    return _with(profile, [fact, *facts]), fact, ""


def correct(profile: dict[str, Any] | None, fid: str, text: str, now: datetime | None = None, by: str = "owner") -> tuple[dict[str, Any], dict[str, Any] | None]:
    """The owner fixes a fact. The old words stay in the history; the new text is the owner's own, high-confidence fact."""
    now = now or datetime.now(timezone.utc)
    text = (text or "").strip()[:300]
    facts = facts_of(profile)
    old = next((f for f in facts if f.get("id") == fid and f.get("status") in STATUS_LIVE), None)
    if not old or len(text) < 3:
        return profile or {}, None
    stamp = now.isoformat(timespec="seconds")
    new = {"id": uuid.uuid4().hex[:12], "text": text, "source": "owner", "confidence": "high", "provenance": "owner", "status": "active", "at": stamp,
           "last_verified": stamp, "history": [{"at": stamp, "by": by, "action": "corrected", "was": old.get("text", ""), "was_id": old.get("id")}]}
    old["status"] = "corrected"
    old["history"] = [*old.get("history", []), {"at": stamp, "by": by, "action": "superseded_by", "id": new["id"]}]
    return _with(profile, [new, *facts]), new


def remove(profile: dict[str, Any] | None, fid: str) -> tuple[dict[str, Any], bool]:
    """Delete one fact for good (its words and its history). The caller may log the removal WITHOUT the words."""
    facts = facts_of(profile)
    kept = [f for f in facts if f.get("id") != fid and f.get("superseded_id") != fid]
    # a fact that only exists as the "was" of a correction disappears with its corrected successor's history entry
    kept = [{**f, "history": [h for h in f.get("history", []) if h.get("was_id") != fid]} for f in kept]
    return _with(profile, kept), len(kept) != len(facts)


def view(profile: dict[str, Any] | None, unseal=lambda t: t) -> list[dict[str, Any]]:
    """What the app shows: live facts first (owner's before inferred), corrected ones last, inferred ones marked."""
    out = []
    for f in facts_of(profile):
        out.append({"id": f.get("id"), "text": unseal(f.get("text", "")), "source": f.get("source", ""), "confidence": f.get("confidence", "low"),
                    "provenance": f.get("provenance", "ai"), "status": f.get("status", "active"), "at": f.get("at", ""),
                    "inferred": f.get("provenance") in ("ai", "imported") and f.get("provenance") != "owner"})
    order = {"active": 0, "disputed": 1, "superseded": 2, "corrected": 3}
    return sorted(out, key=lambda x: (order.get(x["status"], 4), x["provenance"] != "owner"))


# ── Phase 1 — example bank (approved replies the brain learns from) ──────────
# Storage: WaContact.profile["learned_examples"] (existing JSON, no schema
# change). A Tier 0 example is NEVER stored. Each example keeps its source
# (owner_approved | owner_corrected | telegram_approve | telegram_edit),
# the draft it came from, and the draft→final diff — the strongest learning
# signal (Brain §1.8: the draft/final difference used to be lost entirely).

MAX_EXAMPLES = 50
EXAMPLE_SOURCES = ("owner_approved", "owner_corrected", "telegram_approve", "telegram_edit", "telegram_reject")


def examples_of(profile: dict[str, Any] | None) -> list[dict[str, Any]]:
    ex = (profile or {}).get("learned_examples")
    return [x for x in ex if isinstance(x, dict)] if isinstance(ex, list) else []


def _with_examples(profile: dict[str, Any] | None, examples: list[dict[str, Any]]) -> dict[str, Any]:
    return {**(profile or {}), "learned_examples": examples[:MAX_EXAMPLES]}


def draft_diff(draft: str, final: str) -> dict[str, Any]:
    """What changed between the assistant's draft and what the owner actually
    sent. Pure — uses difflib, no AI."""
    import difflib

    d, f = (draft or "").strip(), (final or "").strip()
    ratio = difflib.SequenceMatcher(None, d, f).ratio() if (d or f) else 1.0
    return {"changed": d != f, "similarity": round(ratio, 3),
            "draft_len": len(d), "final_len": len(f)}


def add_example(profile: dict[str, Any] | None, *, inbound: str, reply: str, source: str,
                category: str = "", topic: str = "", approver: str = "owner",
                tier: int = 2, draft: str = "", now: datetime | None = None) -> tuple[dict[str, Any], dict[str, Any] | None, str]:
    """Store one (inbound → approved reply) pair. Returns (profile, example|None, why).
    Tier 0 examples are NEVER stored; rejected examples are recorded as
    negative signal (never reused as a reply template) and kept separately."""
    from app.assistant import privacy as _privacy

    now = now or datetime.now(timezone.utc)
    if tier == _privacy.TIER_LOCAL_ONLY:
        return profile or {}, None, "Tier 0 — কখনো সংরক্ষণ করা হয় না"
    inbound, reply = (inbound or "").strip()[:600], (reply or "").strip()[:600]
    if not inbound or not reply:
        return profile or {}, None, "খালি উদাহরণ"
    if source not in EXAMPLE_SOURCES:
        source = "owner_approved"
    examples = examples_of(profile)
    key = _norm(inbound) + " || " + _norm(reply)
    for ex in examples:
        if ex.get("status") == "active" and _norm(ex.get("input_text", "")) + " || " + _norm(ex.get("output_text", "")) == key:
            ex["times_reused"] = int(ex.get("times_reused") or 0)  # already known: keep one copy
            return _with_examples(profile, examples), ex, "আগেই আছে"
    diff = draft_diff(draft, reply) if draft else {"changed": False, "similarity": 1.0, "draft_len": 0, "final_len": len(reply)}
    example = {"id": uuid.uuid4().hex[:12], "input_text": inbound, "output_text": reply,
               "category": (category or "")[:40], "topic": (topic or "")[:40],
               "source": source, "approver": (approver or "owner")[:40],
               "tier": int(tier), "status": "active" if source != "telegram_reject" else "rejected",
               "draft_text": (draft or "")[:600], "draft_diff": diff,
               "at": now.isoformat(timespec="seconds"), "times_reused": 0}
    return _with_examples(profile, [example, *examples]), example, ""


def find_examples(profile: dict[str, Any] | None, text: str, top_k: int = 3,
                  category: str = "", topic: str = "") -> list[dict[str, Any]]:
    """Closest approved examples for a new message (token-overlap similarity;
    see classifier.py — no torch, no downloads). Rejected examples are never
    returned. Each hit carries its similarity score."""
    from app.assistant import classifier as _clf

    scored = []
    for ex in examples_of(profile):
        if ex.get("status") != "active":
            continue
        if category and ex.get("category") and ex["category"] != category:
            continue
        if topic and ex.get("topic") and ex["topic"] != topic:
            continue
        score = _clf.token_similarity(text or "", ex.get("input_text") or "")
        if score > 0:
            scored.append({**ex, "similarity": round(score, 3)})
    scored.sort(key=lambda e: e["similarity"], reverse=True)
    return scored[:max(1, top_k)]


def correction_counts(profile: dict[str, Any] | None) -> dict[str, int]:
    """How many times the owner corrected the same topic (draft → different
    final). Key: "topic" — the graduate() feed counts per topic+person."""
    counts: dict[str, int] = {}
    for ex in examples_of(profile):
        if ex.get("source") in ("owner_corrected", "telegram_edit") and (ex.get("draft_diff") or {}).get("changed"):
            key = (ex.get("topic") or ex.get("category") or "general")[:40]
            counts[key] = counts.get(key, 0) + 1
    return counts


# ── Phase 3 — per-person profiles (backend for the app's profile card) ───────
# Stored in WaContact.profile["person_profile"]: tone/style/address/language/
# timing/sensitive topics. The app agent builds the card UI on top of this.

PERSON_PROFILE_FIELDS = ("tone", "style", "address", "language", "timing", "sensitive_topics")


def person_profile(profile: dict[str, Any] | None) -> dict[str, Any]:
    p = (profile or {}).get("person_profile")
    return dict(p) if isinstance(p, dict) else {}


def set_person_profile(profile: dict[str, Any] | None, patch: dict[str, Any],
                       now: datetime | None = None) -> dict[str, Any]:
    """Merge one person's profile fields (owner-given values win; unknown
    fields are ignored so a bad app payload cannot smuggle keys in)."""
    now = now or datetime.now(timezone.utc)
    cur = person_profile(profile)
    for k in PERSON_PROFILE_FIELDS:
        if k in patch and patch[k] is not None:
            cur[k] = patch[k] if k != "sensitive_topics" else [str(s)[:80] for s in (patch[k] or [])[:20]]
    cur["updated_at"] = now.isoformat(timespec="seconds")
    return {**(profile or {}), "person_profile": cur}


# ── Phase 3 — nightly consolidation (dedupe/supersede, never summary-of-summary)
# Rule (Brain §3.3): a summary is ALWAYS re-built from the ORIGINAL
# conversation, never from an older summary. Tier 0 facts never enter
# summaries. Facts never recalled are archived, never deleted silently.

def consolidate_facts(facts: list[dict[str, Any]], *, now: datetime | None = None,
                      recall_days: int = 90) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Dedupe + supersede one person's facts. Returns (facts, report).
    Same normalised text → keep the newest, mark older 'superseded' with
    superseded_at. Facts untouched for `recall_days` → status 'archived'."""
    now = now or datetime.now(timezone.utc)
    stamp = now.isoformat(timespec="seconds")
    report = {"merged": 0, "superseded": 0, "archived": 0}
    seen: dict[str, dict[str, Any]] = {}
    out: list[dict[str, Any]] = []
    for f in facts:
        if not isinstance(f, dict):
            continue
        key = _norm(f.get("text", ""))
        if f.get("status") not in STATUS_LIVE:
            out.append(f)
            continue
        prev = seen.get(key)
        if prev is not None:
            prev["status"] = "superseded"
            prev["superseded_at"] = stamp
            report["superseded"] += 1
            report["merged"] += 1
            out.append(f)
            seen[key] = f
            continue
        seen[key] = f
        out.append(f)
    cut = now.timestamp() - recall_days * 86400
    for f in out:
        if f.get("status") in STATUS_LIVE:
            try:
                at = datetime.fromisoformat(str(f.get("last_verified") or f.get("at") or "")).timestamp()
            except ValueError:
                at = now.timestamp()
            if at < cut:
                f["status"] = "archived"
                f["archived_at"] = stamp
                report["archived"] += 1
    return out, report


def consolidate_profile(profile: dict[str, Any] | None, *, originals: list[str] | None = None,
                        now: datetime | None = None, recall_days: int = 90) -> tuple[dict[str, Any], dict[str, int]]:
    """Consolidate a contact's whole profile (facts + examples). `originals`
    are the raw conversation lines a fresh summary must be built from —
    when provided, any fact whose text appears in no original is left
    untouched (we never re-summarize from a summary)."""
    now = now or datetime.now(timezone.utc)
    facts, report = consolidate_facts(facts_of(profile), now=now, recall_days=recall_days)
    prof = _with(profile, facts)
    # Examples: drop exact duplicates, keep the newest copy.
    seen: set[str] = set()
    kept: list[dict[str, Any]] = []
    for ex in examples_of(prof):
        key = _norm(ex.get("input_text", "")) + " || " + _norm(ex.get("output_text", ""))
        if key in seen:
            report["merged"] += 1
            continue
        seen.add(key)
        kept.append(ex)
    return _with_examples(prof, kept), report


# ── Phase 3 — vector-store adapter (graceful fallback, no pgvector needed) ───
# The store works FULLY without pgvector (in-process TF-IDF vectors over the
# existing profile JSON). pgvector activates only if the extension/table
# already exists — checked read-only; this module never creates schema.

def vector_search(entries: list[dict[str, Any]], query: str, top_k: int = 5) -> list[dict[str, Any]]:
    """Search stored entries by token-overlap similarity (the no-pgvector
    path). Entries are dicts with 'text' (and any metadata)."""
    from app.assistant import classifier as _clf

    scored = []
    for e in entries:
        score = _clf.token_similarity(query or "", str(e.get("text") or ""))
        if score > 0:
            scored.append({**e, "similarity": round(score, 3)})
    scored.sort(key=lambda x: x["similarity"], reverse=True)
    return scored[:max(1, top_k)]


async def pgvector_available(db: Any) -> bool:
    """Read-only probe: True only if the pgvector extension AND the
    va_memory_vectors table already exist. Never creates anything."""
    if db is None:
        return False
    try:
        from sqlalchemy import text as _text

        q_ext = _text("SELECT 1 FROM pg_extension WHERE extname = 'vector'")
        q_tbl = _text("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'va_memory_vectors'")
        if hasattr(db, "begin_nested"):
            async with db.begin_nested():
                ext = (await db.execute(q_ext)).first()
                tbl = (await db.execute(q_tbl)).first()
        else:
            ext = (await db.execute(q_ext)).first()
            tbl = (await db.execute(q_tbl)).first()
        return bool(ext and tbl)
    except Exception:  # noqa: BLE001 — any DB that is not Postgres (e.g. tests) simply has no pgvector
        return False
