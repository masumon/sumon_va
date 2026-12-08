"""Phase 4 — confidence gate: <0.70 holds, >=0.90 sends, money/OTP/calls/
settings always held for AI-generated replies."""
from __future__ import annotations

from app.assistant import wa_brain as brain

CFG = {"call_words": ["কল কর", "ফোন কর"], "never_auto_words": ["কখনো না"]}


def _d(**kw):
    base = {"reply": "উত্তর", "reason": "answer", "confidence": 0.0, "priority": 5, "kind": "other"}
    base.update(kw)
    return brain.Decision(**base)


def test_confidence_math():
    assert brain.compute_confidence(1.0, 1.0, 1.0) == 1.0
    assert brain.compute_confidence(0.0, 0.0, 0.0) == 0.0
    assert brain.compute_confidence(0.9, 1.0, 0.8) == round(0.5 * 0.9 + 0.3 * 1.0 + 0.2 * 0.8, 3)


def test_high_confidence_sends_low_holds():
    assert brain.confidence_gate(_d(confidence=0.95), "দোকান কখন খোলে?", CFG)["action"] == "auto_send"
    assert brain.confidence_gate(_d(confidence=0.90), "দোকান কখন খোলে?", CFG)["action"] == "auto_send"
    assert brain.confidence_gate(_d(confidence=0.80), "দোকান কখন খোলে?", CFG)["action"] == "validated_send"
    assert brain.confidence_gate(_d(confidence=0.70), "দোকান কখন খোলে?", CFG)["action"] == "validated_send"
    assert brain.confidence_gate(_d(confidence=0.69), "দোকান কখন খোলে?", CFG)["action"] == "hold"
    assert brain.confidence_gate(_d(confidence=0.10), "দোকান কখন খোলে?", CFG)["action"] == "hold"


def test_money_otp_call_settings_always_held():
    for text, kind in (("দাম ৫০০ টাকা", "money"), ("আমার OTP 123456", "other"),
                       ("আমাকে কল কর", "other"), ("সেটিং বদলে দাও", "other")):
        gate = brain.confidence_gate(_d(confidence=0.99, kind=kind), text, CFG)
        assert gate["action"] == "hold", text
        assert gate["reason"] in ("money", "otp", "call", "settings")


def test_scripted_replies_never_held_by_confidence():
    for reason in ("salam", "thanks", "ask1", "note", "urgent", "identity"):
        gate = brain.confidence_gate(_d(confidence=0.05, reason=reason), "আসসালামু আলাইকুম", CFG)
        assert gate["action"] == "auto_send", reason


def test_role_binding_and_precedence():
    assert brain.role_for(object(), "business", {"custom_roles": [
        {"id": "shop_manager", "name": "দোকান", "tone": "formal", "auto_level": "high", "instruction": ""},
    ]})["id"] == "shop_manager"
    mode, engine, _ = brain.resolve_mode_engine({"enabled": False}, object(), "auto", "combined")
    assert mode == "draft"
    mode, engine, _ = brain.resolve_mode_engine({"enabled": True}, object(), "auto", "telegram")
    assert (mode, engine) == ("draft", "telegram")
    mode, engine, _ = brain.resolve_mode_engine({"enabled": True}, object(), "auto", "combined")
    assert (mode, engine) == ("auto", "combined")


def test_orchestrator_risk_layer_blocks_money_without_approval():
    from app.assistant import brain_orchestrator as orc

    r = orc.assess_reply("টাকা পাঠিয়ে দাও", contact=None, cfg={"enabled": True})
    assert r["blocked"] is True or r["approval_required"] is True
    ok = orc.assess_reply("দোকান কখন খোলে?", contact=None, cfg={"enabled": True})
    assert ok["blocked"] is False
