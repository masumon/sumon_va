"""N6 (owner decision 2026-12-17): the missed-call follow-up says the call could not be received because
of a busy schedule — polite, person-neutral, never "ধরতে পারি নাই"; a stranger hears no status or context."""
from tests.test_call_context import T0, cfg, person, text

from app.assistant import call_context as cc
from app.assistant import wa_brain as brain


def _reply(contact, status_key="free", lang="bn", burst=1, history=True):
    c = cfg()
    c["status"] = {"key": status_key, "until": None, "custom": ""}
    ins = cc.analyze(c, contact, [text(-30, "ভাই খবর কী?")] if history else [], [], T0, 5)
    ins.attempts_burst = max(ins.attempts_burst, burst)
    return cc.tactful_call_reply(c, contact, ins, status=brain.current_status(c, T0), lang=lang)


def test_the_owners_wording_is_used():
    r = _reply(person(category="business"))
    assert r is not None
    assert r.startswith("আসসালামু আলাইকুম।")
    assert "ব্যস্ততার কারণে আপনার কলটি রিসিভ করা সম্ভব হয়নি, দুঃখিত।" in r
    assert "লিখে বা ভয়েস দিয়ে" in r
    assert "পারি নাই" not in r and "ধরতে পারছেন না" not in r


def test_a_known_person_hears_the_status_a_stranger_does_not():
    known = _reply(person(category="business"), status_key="meeting")
    assert known and "মিটিং" in known
    stranger = _reply(person(category=None), status_key="meeting", burst=2, history=False)
    assert stranger and "মিটিং" not in stranger and "ব্যস্ততার কারণে" in stranger


def test_english_says_the_same_thing():
    r = _reply(person(category="business"), lang="en")
    assert r and "busy schedule" in r and "voice note" in r
