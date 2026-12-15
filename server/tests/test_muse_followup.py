"""Muse-like Memory / Tracking / Follow-up (2026-12-11). Pure-module tests."""
import pytest

from app.assistant import followup, owner_memory


def test_owner_memory_add_and_active():
    entries = owner_memory.add([], "decision", "রাজনীতি নিয়ে কোনো কাজ করবে না")
    assert len(owner_memory.active(entries)) == 1
    assert owner_memory.active(entries)[0]["kind"] == "decision"
    # exact duplicate is ignored
    assert len(owner_memory.add(entries, "decision", "রাজনীতি নিয়ে কোনো কাজ করবে না")) == 1


def test_owner_memory_correct_keeps_history():
    entries = owner_memory.add([], "preference", "সকালে সারাংশ চাই")
    old_id = entries[0]["id"]
    entries = owner_memory.correct(entries, old_id, "সকালে ৮টায় সারাংশ চাই")
    assert len(entries) == 2  # old (superseded) + new
    assert len(owner_memory.active(entries)) == 1
    assert owner_memory.active(entries)[0]["text"] == "সকালে ৮টায় সারাংশ চাই"
    assert entries[0]["superseded_by"] == entries[1]["id"]


def test_owner_memory_correct_unknown_raises():
    with pytest.raises(KeyError):
        owner_memory.correct([], "nope", "কিছু")


def test_owner_memory_bad_kind_raises():
    with pytest.raises(ValueError):
        owner_memory.add([], "secret", "x")


def test_check_new_work_flags_prohibition():
    entries = owner_memory.add([], "prohibition", "গ্রুপ চ্যাটে অটো-উত্তর দেবে না")
    conflicts = owner_memory.check_new_work(entries, "গ্রুপ চ্যাটে অটো-উত্তর পাঠাও")
    assert conflicts and conflicts[0]["kind"] == "prohibition"


def test_check_new_work_clean_plan_no_conflict():
    entries = owner_memory.add([], "prohibition", "গ্রুপ চ্যাটে অটো-উত্তর দেবে না")
    assert owner_memory.check_new_work(entries, "বাবাকে শুভ সকাল বলো") == []


def test_followup_percent_and_blocked():
    snap = followup.compute(tasks_open=3, tasks_done=7, tasks_late=2, waiting=4, urgent=1)
    assert snap["percent"] == 70
    assert snap["done"] == 7 and snap["pending"] == 1 and snap["blocked"] == 2
    assert "৭০%" in snap["summary"]  # Bangla digits in Bangla text (owner audit 2026-12-16)


def test_followup_empty_is_done():
    snap = followup.compute(tasks_open=0, tasks_done=0, tasks_late=0)
    assert snap["percent"] == 100
    assert "বাকি নেই" in snap["summary"]


def test_followup_next_limited_to_five():
    snap = followup.compute(tasks_open=9, tasks_done=1, tasks_late=0,
                            next_tasks=[{"title": f"কাজ {i}"} for i in range(9)])
    assert len(snap["next"]) == 5


def test_owner_memory_multi_kind_and_pin_first():
    entries = owner_memory.add([], ["prohibition", "decision"], "গ্রুপে নিজে থেকে উত্তর দেবে না")
    entries = owner_memory.add(entries, "fact", "দোকান শুক্রবার বন্ধ")
    assert owner_memory.active(entries)[0]["kinds"] == ["decision", "prohibition"]
    entries = owner_memory.set_pinned(entries, entries[0]["id"], True)
    top = owner_memory.active(entries)[0]
    assert top["pinned"] is True and top["kinds"] == ["decision", "prohibition"]
    # duplicate (same text + same kinds, any order) ignored
    assert len(owner_memory.add(entries, ["decision", "prohibition"],
                                "গ্রুপে নিজে থেকে উত্তর দেবে না")) == 2
    assert "গুরুত্বপূর্ণ ১টি" not in owner_memory.summary_bn(entries)  # counts in latin digits
    assert "গুরুত্বপূর্ণ 1টি" in owner_memory.summary_bn(entries)


def test_owner_memory_search_filter_remove_and_old_rows():
    entries = owner_memory.add([], ["decision", "prohibition"], "গ্রুপে উত্তর দেবে না", pinned=True)
    entries = owner_memory.add(entries, "preference", "সকালে সারাংশ চাই")
    assert [e["text"] for e in owner_memory.search(entries, "গ্রুপে")] == ["গ্রুপে উত্তর দেবে না"]
    assert len(owner_memory.search(entries, "", ["prohibition"])) == 1
    assert len(owner_memory.search(entries, "", None, pinned_only=True)) == 1
    assert owner_memory.search(entries, "নেই এমন") == []
    # multi-kind prohibition still guards new work
    assert owner_memory.check_new_work(entries, "গ্রুপে উত্তর পাঠাও")
    # remove = soft delete, gone from active/search, history row kept
    gone = owner_memory.remove(entries, entries[0]["id"])
    assert len(gone) == 2 and len(owner_memory.active(gone)) == 1
    assert owner_memory.search(gone, "গ্রুপে") == []
    with pytest.raises(KeyError):
        owner_memory.remove(gone, entries[0]["id"])
    with pytest.raises(KeyError):
        owner_memory.set_pinned(gone, entries[0]["id"], True)
    # old single-kind rows (no kinds/pinned keys) still read fine
    old = [{"id": "x1", "kind": "fact", "text": "পুরোনো কথা", "created_at": "2026-01-01", "superseded_by": None}]
    assert owner_memory.active(old)[0]["kinds"] == ["fact"]
    assert owner_memory.active(old)[0]["pinned"] is False


def test_owner_memory_correct_changes_kinds_and_pin():
    entries = owner_memory.add([], "fact", "সকালে খবর দাও")
    entries = owner_memory.correct(entries, entries[0]["id"], "সকাল ৮টায় সারাংশ দাও",
                                   kinds=["preference", "decision"], pinned=True)
    act = owner_memory.active(entries)
    assert len(act) == 1 and act[0]["kinds"] == ["decision", "preference"] and act[0]["pinned"]
    with pytest.raises(ValueError):
        owner_memory.add([], [], "কিছু কথা")
    with pytest.raises(ValueError):
        owner_memory.add([], ["decision", "secret"], "কিছু কথা")
