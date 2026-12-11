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
    assert "70%" in snap["summary"]


def test_followup_empty_is_done():
    snap = followup.compute(tasks_open=0, tasks_done=0, tasks_late=0)
    assert snap["percent"] == 100
    assert "বাকি নেই" in snap["summary"]


def test_followup_next_limited_to_five():
    snap = followup.compute(tasks_open=9, tasks_done=1, tasks_late=0,
                            next_tasks=[{"title": f"কাজ {i}"} for i in range(9)])
    assert len(snap["next"]) == 5
