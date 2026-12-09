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


# ── explain_mode hard ceilings: explicit per-person auto cannot override ─────

def _who(**kw):
    from types import SimpleNamespace

    base = dict(channel="whatsapp", phone="8801711000301", category="business",
                is_vip=False, tags=[], mode="auto", name="রহিম")
    base.update(kw)
    return SimpleNamespace(**base)


def _cfg(**over):
    import copy

    from app.assistant import wa_config as wc

    k = copy.deepcopy(wc.DEFAULT_CONFIG)
    k.update(enabled=True, mode="auto")
    k["categories"] = {"business": {"auto": True}}
    k.update(over)
    return k


def test_explicit_auto_cannot_override_platform_kill():
    from app.assistant import wa_flow

    k = _cfg()
    k["platforms"]["whatsapp"]["enabled"] = False
    mode, why = wa_flow.explain_mode(k, _who())
    assert mode == "draft" and "প্ল্যাটফর্ম" in why


def test_explicit_auto_cannot_override_channel_kill():
    from app.assistant import wa_flow

    k = _cfg(channels={"telegram": {"enabled": False, "auto": True},
                       "device": {"enabled": True, "auto_sms": True}, "email": {"enabled": False}})
    assert wa_flow.explain_mode(k, _who(channel="telegram", phone="tg:1"))[0] == "draft"
    k2 = _cfg(channels={"telegram": {"enabled": True, "auto": True},
                        "device": {"enabled": False, "auto_sms": True}, "email": {"enabled": False}})
    assert wa_flow.explain_mode(k2, _who(channel="sms", phone="sms:+8801711000302"))[0] == "draft"


def test_explicit_auto_cannot_override_notification_read_only_ceiling():
    from app.assistant import wa_flow

    for phone in ("notif:com.instagram.android:করিম", "notif:com.google.android.gm:করিম"):
        mode, why = wa_flow.explain_mode(_cfg(), _who(channel="notif", phone=phone))
        assert mode == "draft" and why.startswith("চ্যানেল"), phone


def test_explicit_auto_still_beats_soft_defaults():
    from app.assistant import wa_flow

    # channel enabled but auto off / phone_auto off are defaults, not kills
    k = _cfg(channels={"telegram": {"enabled": True, "auto": False},
                       "device": {"enabled": True, "auto_sms": False}, "email": {"enabled": False}})
    assert wa_flow.explain_mode(k, _who(channel="telegram", phone="tg:1"))[0] == "auto"
    assert wa_flow.explain_mode(_cfg(), _who(channel="notif", phone="notif:com.whatsapp:রহিম"))[0] == "auto"


def test_role_for_reaches_wa_ai_writer():
    """The per-category role (not just the globally active one) is in the
    suggest_reply prompt and reported back."""
    import asyncio
    import copy

    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import StaticPool

    from app.assistant import wa_ai
    from app.assistant import wa_config as wc
    from app.models.models import ActivityLog, Setting
    from app.models.wa import WaContact, WaMessage, WaNote, WaTask

    seen = {}

    async def fake_run(db, task, system, user, **k):
        seen["system"] = system
        return "ঠিক আছে ভাই"

    async def main():
        engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool,
                                     connect_args={"check_same_thread": False})
        async with engine.begin() as conn:
            for model in (Setting, ActivityLog, WaContact, WaMessage, WaNote, WaTask):
                await conn.run_sync(model.__table__.create)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        k = copy.deepcopy(wc.DEFAULT_CONFIG)
        k["custom_roles"] = [{"id": "shop_manager", "name": "দোকান ম্যানেজার", "tone": "formal",
                              "auto_level": "high", "instruction": "ROLE-MARKER-শপ"}]

        async def fake_cfg(db, force=False, scope=None):
            return copy.deepcopy(k)

        orig_run, orig_cfg = wa_ai.ai_hub.run, wa_ai.wcfg.load_config
        wa_ai.ai_hub.run, wa_ai.wcfg.load_config = fake_run, fake_cfg
        try:
            async with Session() as s:
                c = WaContact(phone="8801711000303", channel="whatsapp", name="করিম", category="business",
                              priority=5, mode="inherit", state="assistant", unread=1)
                s.add(c)
                await s.flush()
                s.add(WaMessage(contact_id=c.id, direction="in", kind="text", body="দাম কত?",
                                status="received"))
                await s.commit()
                return await wa_ai.suggest_reply(s, c.id)
        finally:
            wa_ai.ai_hub.run, wa_ai.wcfg.load_config = orig_run, orig_cfg
            await engine.dispose()

    out = asyncio.run(main())
    assert out["role"] == "shop_manager"
    assert "ROLE-MARKER-শপ" in seen["system"]
