"""Owner audit 2026-12-14: gaps found on the real phone, each pinned by a test."""
from __future__ import annotations

from types import SimpleNamespace

from app.assistant import wa_ai
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_voice_tts


def test_colloquial_vote_ask_is_political_and_held():
    for t in ("আগামী নির্বাচনে আমাদের দলকে ভোট দিবেন", "নৌকা মার্কায় ভোট দিয়েন", "দলকে ভোট দিও ভাই"):
        assert brain.is_political(t), t
        g = brain.confidence_gate(brain.Decision(reply="ঠিক আছে", confidence=0.95, priority=5), t,
                                  {**wcfg.DEFAULT_CONFIG, "enabled": True})
        assert g.get("action") != "auto_send", t
    assert not brain.is_political("নির্বাচনের ব্যানার প্রিন্ট করতে চাই")  # shop work stays business


def test_thanks_and_religious_greetings_regexes():
    assert brain._THANKS_ONLY.search("ধন্যবাদ ভাই")
    assert brain._THANKS_ONLY.search("Thank you")
    assert not brain._THANKS_ONLY.search("ধন্যবাদ, কাল কখন আসবেন")
    assert brain._RELIGIOUS_GREET.search("জুম্মা মোবারক ভাই")
    assert brain._RELIGIOUS_GREET.search("Eid Mubarak")


def test_clean_draft_drops_context_tags_and_refusals():
    assert wa_ai._clean_draft("[TEACH · সিলেটি অর্থ] mat=কথা") == ""
    assert wa_ai._clean_draft("I am sorry, but I cannot provide verification codes or assist with account access.") == ""
    assert wa_ai._clean_draft("খসড়া: ঠিক আছে, কাল জানাবো।") == "ঠিক আছে, কাল জানাবো।"
    assert wa_ai.has_context_tag("[OWNER TEACH · rule] x: y")
    assert not wa_ai.has_context_tag("ঠিক আছে [হাসি]")


def test_voice_only_answers_voice_with_voice_and_text_with_text():
    cfg = {"voice": {"mode": "VOICE_ONLY", "on_text_inbound": False}}
    assert wa_voice_tts.resolve_voice_policy(cfg, inbound_is_audio=True)["should_send_voice"]
    assert not wa_voice_tts.resolve_voice_policy(cfg, inbound_is_audio=False)["should_send_voice"]
    cfg["voice"]["on_text_inbound"] = True
    assert wa_voice_tts.resolve_voice_policy(cfg, inbound_is_audio=False)["should_send_voice"]
    assert not wa_voice_tts.resolve_voice_policy({}, inbound_is_audio=True)["should_send_voice"]  # default TEXT_ONLY


def test_no_reply_senders():
    c = lambda **kw: SimpleNamespace(**{"name": "", "phone": "", "channel": "whatsapp", **kw})  # noqa: E731
    assert brain.is_no_reply_sender(c(phone="sms:BRAC BANK", channel="sms"))
    assert brain.is_no_reply_sender(c(name="Sentry", phone="mail:alerts@sentry.io", channel="email"))
    assert brain.is_no_reply_sender(c(name="cron-job.org", phone="app:gmail:cron", channel="app"))
    assert not brain.is_no_reply_sender(c(name="Google Bhai", phone="8801711000000", channel="whatsapp"))
    assert not brain.is_no_reply_sender(c(name="রহিম", phone="sms:+8801711000000", channel="sms"))
