"""Automated tests for SUMONIX AI Phase 3 (PR-01, PR-02, PR-03, PR-04, PR-07)."""
from __future__ import annotations

import pytest

from app.assistant import f0, knowledge_base as kb, wa_ai, wa_config as wcfg


def test_pr01_default_owner_language_mode_is_sylheti():
    assert wcfg.DEFAULT_CONFIG["owner_language_mode"] == "sylheti"


def test_pr01_small_talk_respects_sylheti_and_bangla_modes():
    syl_salam = f0.small_talk("আসসালামু আলাইকুম", sylheti=True)
    bn_salam = f0.small_talk("আসসালামু আলাইকুম", sylheti=False)
    assert "ওয়া আলাইকুমুস সালাম" in syl_salam
    assert "কইন" in syl_salam or "কিতা" in syl_salam
    assert "বলুন" in bn_salam

    syl_hear = f0.small_talk("আমার কথা বুঝতে পারছেন?", sylheti=True)
    assert "মাত" in syl_hear or "শুনরাম" in syl_hear

    syl_how = f0.small_talk("কেমন আছেন?", sylheti=True)
    assert "কিলা আছেন" in syl_how


def test_pr03_abo_verified_knowledge_retrieval():
    hits = kb.retrieve("ABO রিটার্ন ও রিফান্ড নিয়ম কী?", audience="customer")
    assert hits, "Expected ABO return/refund policy entry"
    assert all(e.domain == "abo" and e.verified for e in hits)
    assert any(e.id == "abo_return_refund_warranty" for e in hits)

    pay_hits = kb.retrieve("বিকাশ বা নগদে অর্ডার ও পেমেন্ট কীভাবে করব?", audience="customer")
    assert any(e.id == "abo_ordering_payment" for e in pay_hits)
    assert all(e.domain == "abo" for e in pay_hits)


def test_pr04_sumonix_app_self_knowledge_retrieval():
    offline_hits = kb.retrieve("অফলাইন AI Gemma কীভাবে চালু করব?", audience="owner")
    assert any(e.id == "app_offline_ai" for e in offline_hits)

    mic_hits = kb.retrieve("ভয়েস মাইক কাজ করছে না কেন?", audience="owner")
    assert any(e.id == "app_voice_usage" for e in mic_hits)

    perm_hits = kb.retrieve("পারমিশন ও সিলেটি ভাষা কোথায় সেট করব?", audience="owner")
    assert any(e.id == "app_permissions_alerts" for e in perm_hits)


def test_pr07_customer_audience_never_receives_app_internals():
    hits = kb.retrieve("অফলাইন AI Gemma অ্যাপ সেটিংস পারমিশন স্মৃতি", audience="customer")
    assert all(e.domain == "abo" for e in hits), "Customer audience must never leak app internals"


@pytest.mark.asyncio
async def test_pr01_and_pr04_wa_ai_ask_injects_sylheti_prompt_and_verified_kb(monkeypatch):
    captured: dict[str, str] = {}

    async def fake_load_config(db, force=False, scope=None):
        return {**wcfg.DEFAULT_CONFIG, "owner_language_mode": "sylheti"}

    async def fake_overview(db, cfg):
        return "আজকের সারাংশ: ২ জন অপেক্ষায়।"

    async def fake_run(db, task, system, user, **kwargs):
        captured["system"] = system
        captured["user"] = user
        return "জি ভাই, অন-ফোন AI পাতাত গিয়া Gemma 1B চালু করউন।"

    monkeypatch.setattr(wcfg, "load_config", fake_load_config)
    monkeypatch.setattr(wa_ai, "overview_text", fake_overview)
    monkeypatch.setattr(wa_ai.ai_hub, "run", fake_run)

    ans = await wa_ai.ask(None, "অফলাইন AI কীভাবে চালু করব?")
    assert "জি ভাই" in ans
    assert "সিলেটি-প্রথম" in captured["system"]
    assert "যাচাইকৃত জ্ঞানভাণ্ডার" in captured["user"]
    assert "Gemma 1B" in captured["user"]


@pytest.mark.asyncio
async def test_pr01_wa_ai_ask_switches_to_standard_bangla_when_configured(monkeypatch):
    captured: dict[str, str] = {}

    async def fake_load_config(db, force=False, scope=None):
        return {**wcfg.DEFAULT_CONFIG, "owner_language_mode": "bangla"}

    async def fake_overview(db, cfg):
        return "আজকের সারাংশ।"

    async def fake_run(db, task, system, user, **kwargs):
        captured["system"] = system
        return "স্বাভাবিক বাংলা উত্তর।"

    monkeypatch.setattr(wcfg, "load_config", fake_load_config)
    monkeypatch.setattr(wa_ai, "overview_text", fake_overview)
    monkeypatch.setattr(wa_ai.ai_hub, "run", fake_run)

    await wa_ai.ask(None, "আজকের খবর কী?")
    assert "সিলেটি-প্রথম" not in captured["system"]
    assert "স্বাভাবিক ও গুছানো বাংলায় উত্তর দেবে" in captured["system"]


def test_pr04_f0_parse_does_not_hijack_howto_or_policy_questions():
    # Regression for live Vivo phone bug: "Assalamu alikum, offline AI kila chalu kormu?" was hijacked as system/rules
    assert f0.parse("Assalamu alikum, offline AI kila chalu kormu?")["intent"] == "unknown"
    assert f0.parse("ABO রিটার্ন নিয়ম কী?")["intent"] == "unknown"
    assert f0.parse("সেটিংস কীভাবে বদলাব?")["intent"] == "unknown"
    assert f0._HOWTO_OR_KB.search("Assalamu alikum, offline AI kila chalu kormu?") is not None
