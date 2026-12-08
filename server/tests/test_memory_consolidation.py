"""Phase 3 — memory consolidation: supersede (never delete), archive the
unrecalled, never summary-of-summary; vector adapter works without pgvector."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from app.assistant import memory


def _fact(text, days_ago=0, **kw):
    now = datetime.now(timezone.utc) - timedelta(days=days_ago)
    f = {"id": kw.get("id", text[:8]), "text": text, "source": "owner", "confidence": "high",
         "provenance": "owner", "status": "active", "at": now.isoformat(timespec="seconds"),
         "last_verified": now.isoformat(timespec="seconds"), "history": []}
    f.update({k: v for k, v in kw.items() if k != "id"})
    return f


def test_supersede_keeps_old_fact_marked():
    facts = [_fact("স্ত্রী ছোট উত্তর পছন্দ করেন"), _fact("স্ত্রী ছোট উত্তর পছন্দ করেন ")]
    out, report = memory.consolidate_facts(facts)
    assert report["superseded"] == 1 and report["merged"] == 1
    live = [f for f in out if f["status"] == "active"]
    old = [f for f in out if f["status"] == "superseded"]
    assert len(live) == 1 and len(old) == 1
    assert old[0].get("superseded_at")  # old words kept, marked — never deleted


def test_unrecalled_facts_archived_not_deleted():
    facts = [_fact("পুরনো তথ্য", days_ago=120), _fact("নতুন তথ্য", days_ago=2)]
    out, report = memory.consolidate_facts(facts, recall_days=90)
    by_text = {f["text"]: f["status"] for f in out}
    assert by_text["পুরনো তথ্য"] == "archived"
    assert by_text["নতুন তথ্য"] == "active"
    assert report["archived"] == 1
    assert len(out) == 2  # archived facts stay in the store


def test_never_summary_of_summary():
    # Consolidation only re-organises facts; it never invents a new summary
    # fact from older summaries — the texts that come out are the texts that
    # went in (only statuses change).
    facts = [_fact("কয়েস ভাই NID পাঠিয়েছিলেন"), _fact("দোকান সকাল ৯টায় খোলে")]
    out, _ = memory.consolidate_facts(facts)
    assert [f["text"] for f in out] == [f["text"] for f in facts]
    prof, report = memory.consolidate_profile({"facts": facts}, originals=[
        "কয়েস ভাই NID পাঠিয়েছিলেন", "দোকান সকাল ৯টায় খোলে"])
    assert len(memory.facts_of(prof)) == 2


def test_person_profile_round_trip():
    prof = memory.set_person_profile({}, {"tone": "friendly", "language": "sylheti",
                                          "address": "ভাই", "sensitive_topics": ["টাকা"]})
    got = memory.person_profile(prof)
    assert got["tone"] == "friendly" and got["language"] == "sylheti"
    assert got["sensitive_topics"] == ["টাকা"] and got.get("updated_at")
    # Unknown fields are ignored — a bad payload cannot smuggle keys in.
    prof2 = memory.set_person_profile(prof, {"evil": "x", "tone": "formal"})
    assert "evil" not in memory.person_profile(prof2) and memory.person_profile(prof2)["tone"] == "formal"


def test_vector_search_without_pgvector():
    entries = [{"text": "দোকান সকাল ৯টায় খোলে", "id": "a"},
               {"text": "আকাশ আজ নীল", "id": "b"}]
    hits = memory.vector_search(entries, "দোকান কখন খোলে")
    assert hits and hits[0]["id"] == "a"
    assert memory.vector_search(entries, "ফুটবল খেলা") == []
    assert asyncio.run(memory.pgvector_available(None)) is False
