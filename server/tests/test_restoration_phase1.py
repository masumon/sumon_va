"""Restoration phase 1 (2026-12-15): safe automatic replies.

F-01 AI text never inherits a script's certainty · F-02 "held for owner" is really held ·
F-17 hourly cap makes a draft (never silence) · F-04 "told" means the alert really went out ·
F-30 one health word no longer switches the AI off.
"""
from __future__ import annotations

import copy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import privacy
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow
from app.assistant.channels import alerts
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


def _cfg(**over) -> dict:
    c = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    c.update(enabled=True, mode="auto")
    c["ai"] = {**c["ai"], "enabled": False}
    c.update(over)
    return c


# ── F-01 ─────────────────────────────────────────────────────────────────────────────────────────

def test_a_script_is_certain_but_the_same_reason_rewritten_by_ai_is_not():
    cfg = _cfg()
    script = brain.Decision(reply="আপনাকেও অনেক ধন্যবাদ।", reason="thanks", priority=5, confidence=0.9, source="script")
    assert brain.confidence_gate(script, "ধন্যবাদ ভাই", cfg)["action"] == "auto_send"
    ai = brain.Decision(reply="ধন্যবাদ, আপনার অর্ডার কাল পৌঁছে যাবে", reason="thanks", priority=5, confidence=0.9, source="script")
    brain.mark_ai_authored(ai)
    assert ai.source == "ai" and ai.ai_used and ai.confidence < brain.CONF_AUTO_SEND
    assert brain.confidence_gate(ai, "ধন্যবাদ ভাই", cfg)["action"] != "auto_send"  # judged by the band, not the script
    cached = brain.Decision(reply="জি", reason="salam", priority=5, confidence=0.9)
    brain.mark_ai_authored(cached, "cache:semantic")
    assert brain.is_ai_authored(cached) and brain.confidence_gate(cached, "সালাম", cfg)["action"] != "auto_send"


def test_ai_text_with_a_strong_learned_match_can_still_go_by_itself():
    d = brain.Decision(reply="জি ভাই, পেয়েছি", reason="thanks", priority=5,
                       confidence_parts={"match": 1.0, "classifier": 1.0})
    brain.mark_ai_authored(d)
    assert d.confidence >= brain.CONF_AUTO_SEND  # autonomy is kept when the owner's own examples back it
    assert brain.confidence_gate(d, "ধন্যবাদ", _cfg())["action"] == "auto_send"


# ── F-02 ─────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_urgent_only_role_really_holds_a_normal_reply():
    cfg = _cfg(active_roles=["urgent_only"], active_role="urgent_only")
    who = SimpleNamespace(name="করিম", phone="8801711000000", channel="whatsapp", category="business", lang=None,
                          is_blocked=False, state="assistant", hold_until=None, mode="inherit", is_family=False,
                          is_vip=False, profile=None, tags=[])
    d = await brain.decide(None, cfg, who, "আসসালামু আলাইকুম", "text", None, [], [])
    assert d.reply and d.hold_for_owner and "ধরা হলো" in d.note
    g = brain.confidence_gate(d, "আসসালামু আলাইকুম", cfg)
    assert g["action"] == "hold" and g["reason"] == "role_urgent_only"
    assert "role" not in brain.hold_reason_bn(g["reason"])  # the owner reads Bangla, never the code


# ── F-30 ─────────────────────────────────────────────────────────────────────────────────────────

def test_a_health_word_no_longer_switches_the_ai_off_but_codes_and_passports_still_do():
    g = privacy.privacy_gate("রহিম: আম্মার ঔষধ শেষ, মামি হাসপাতালে 01711000020", names=("রহিম",))
    assert g["decision"] == "pseudonymized" and "হাসপাতাল" in g["safe_text"]
    assert "রহিম" not in g["safe_text"] and "01711000020" not in g["safe_text"]
    assert privacy.privacy_gate("আমার OTP 123456")["decision"] == "local_only"
    assert privacy.privacy_gate("passport AB1234567 জমা দিলাম")["decision"] == "local_only"
    assert privacy.privacy_gate("আম্মা কেমন আছেন", is_family=True)["decision"] == "local_only"  # family_ai off: still private
    assert privacy.privacy_gate("আম্মা কেমন আছেন", is_family=True, family_ai=True)["decision"] == "pseudonymized"


# ── F-17 / F-04 (flow) ───────────────────────────────────────────────────────────────────────────

@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


async def _contact(s, **kw):
    c = WaContact(phone=kw.pop("phone", "sms:+8801711000020"), channel=kw.pop("channel", "sms"), name="রহিম",
                  category="business", priority=5, mode=kw.pop("mode", "auto"), state="assistant", is_vip=False, is_family=False,
                  is_blocked=False, unread=1, last_inbound_at=datetime.now(timezone.utc), **kw)
    s.add(c)
    await s.flush()
    return c


@pytest.mark.asyncio
async def test_past_the_hourly_limit_the_reply_becomes_a_visible_draft(Session, monkeypatch):
    cfg = _cfg(per_sender_hour=2)
    cfg["channels"] = {**cfg.get("channels", {}), "device": {**(cfg.get("channels", {}).get("device") or {}), "enabled": True, "auto": True}}

    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(cfg)

    async def no_push(*a, **k):
        return False

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(alerts, "push_owner", no_push)
    async with Session() as s:
        c = await _contact(s)
        for i in range(2):
            s.add(WaMessage(contact_id=c.id, direction="out", channel="sms", kind="text", body=f"উত্তর {i}", status="sent",
                            reason="thanks", created_at=datetime.now(timezone.utc) - timedelta(minutes=10 + i)))
        m = WaMessage(contact_id=c.id, direction="in", channel="sms", kind="text", body="ধন্যবাদ ভাই", status="received")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        drafts = (await s.execute(select(WaMessage).where(WaMessage.direction == "out", WaMessage.status.in_(("draft", "queued")),
                                                          WaMessage.contact_id == c.id))).scalars().all()
        assert drafts, "the reply must not disappear silently"
        assert all(x.status == "draft" for x in drafts)
        assert "এক ঘণ্টায়" in (drafts[0].meta or {}).get("held_reason", "")


@pytest.mark.asyncio
async def test_whatsapp_told_is_false_when_the_alert_was_held(Session, monkeypatch):
    async def held(*a, **k):
        return False

    monkeypatch.setattr(alerts, "push_owner", held)
    async with Session() as s:
        c = await _contact(s, phone="8801711000031", channel="whatsapp")
        d = brain.Decision(priority=1, notify=True, summary="জরুরি", reason="urgent")
        assert await wa_flow._notify(s, _cfg(), c, d, []) is False  # quiet time held it → never claim "informed"


@pytest.mark.asyncio
async def test_a_silently_failed_safety_step_is_named_in_the_decision_trace(Session, monkeypatch):
    from app.assistant.master_plan import dialect

    async def fake_cfg(db, force=False, scope=None):
        return _cfg()

    async def no_push(*a, **k):
        return False

    def boom(_text):
        raise RuntimeError("dialect engine down")

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(alerts, "push_owner", no_push)
    monkeypatch.setattr(dialect, "detect", boom)
    async with Session() as s:
        c = await _contact(s)
        m = WaMessage(contact_id=c.id, direction="in", channel="sms", kind="text", body="কিতা খবর ভাই", status="received")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        await s.refresh(m)
        assert "dialect" in ((m.meta or {}).get("decision") or {}).get("skipped", [])


@pytest.mark.asyncio
async def test_voice_only_reply_that_could_not_be_voiced_is_never_marked_sent(Session, monkeypatch):
    from app.assistant import wa_voice_tts

    async def fake_cfg(db, force=False, scope=None):
        return _cfg()

    async def creds(db):
        return {"token": "t", "phone_number_id": "1"}

    async def no_voice(*a, **k):
        return None

    async def no_hold(db, urgent=False):
        return False

    async def must_not_send(*a, **k):
        raise AssertionError("nothing may be sent")

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", creds)
    monkeypatch.setattr(wa_flow, "meta_cost_hold", no_hold)
    monkeypatch.setattr(wa_voice_tts, "resolve_voice_policy", lambda cfg, inbound_is_audio=False: {
        "mode": "VOICE_ONLY", "gender": "male", "fallback_to_text": False, "should_send_voice": True})
    monkeypatch.setattr(wa_voice_tts, "synthesize_bangla_voice", no_voice)
    monkeypatch.setattr(wa_flow.wa_send, "send_text", must_not_send)
    async with Session() as s:
        c = await _contact(s, phone="8801711000041", channel="whatsapp")
        out = WaMessage(contact_id=c.id, direction="out", channel="whatsapp", kind="text", body="জি, পেয়েছি", status="queued",
                        reason="thanks", send_after=datetime.now(timezone.utc))
        s.add(out)
        await s.commit()
        assert await wa_flow.deliver(s, out.id) is False
        await s.refresh(out)
        assert out.status != "sent" and "কণ্ঠ" in (out.error or "")


@pytest.mark.asyncio
async def test_a_day_late_whatsapp_message_reaches_the_owner_but_gets_no_stale_reply(Session, monkeypatch):
    told = []

    async def fake_cfg(db, force=False, scope=None):
        return _cfg()

    async def push(*a, **k):
        told.append(1)
        return True

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(alerts, "push_owner", push)
    async with Session() as s:
        c = await _contact(s, phone="8801711000091", channel="whatsapp")
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text", body="ভাই কাজটা কবে হবে?",
                      status="received", meta={"late_delivery": True})
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        outs = (await s.execute(select(WaMessage).where(WaMessage.direction == "out", WaMessage.contact_id == c.id))).scalars().all()
        await s.refresh(m)
        assert outs == [] and told and "দেরিতে" in ((m.meta or {}).get("note") or "")


@pytest.mark.asyncio
async def test_family_voice_kept_private_says_why_in_the_thread(Session, monkeypatch):
    """A family voice note with family_ai AND private_voice off is never sent to a transcriber, and the thread says it was
    kept private. (Since 2026-12-16 private_voice is on by default — owner decision; this is the switched-off case.)"""
    cfg = _cfg()
    cfg.setdefault("ai", {})["private_voice"] = False

    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(cfg)

    async def must_not_run(*a, **k):
        raise AssertionError("family voice must not be transcribed while family_ai is off")

    async def no_push(*a, **k):
        return False

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow, "_transcribe", must_not_run)
    monkeypatch.setattr(alerts, "push_owner", no_push)
    async with Session() as s:
        c = await _contact(s, phone="+8801711000099", channel="whatsapp", mode="inherit")
        c.is_family, c.category = True, "family"
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="audio", body="[voice]", status="received",
                      meta={"media_id": "m_fam"})
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        await s.refresh(m)
        assert not m.transcript
        assert (m.meta or {}).get("transcribe_skipped") == "private"
        from app.api.v1.routes.wa_assistant import _message
        assert _message(m)["transcribe_skipped"] == "private"


@pytest.mark.asyncio
async def test_owner_thumbs_teach_the_brain_once_per_verdict(Session, monkeypatch):
    """👍 on an assistant reply stores it as a good example, 👎 as a rejected one; the same verdict twice learns once."""
    from app.api.v1.routes import wa_assistant as wa_routes

    cfg = _cfg()

    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(cfg)

    seen: list[str] = []

    async def fake_record(db, contact, inbound_text, draft_text, final_text, source, **kw):
        seen.append(f"{source}|{inbound_text}|{final_text}")
        return {"stored": True}

    monkeypatch.setattr(wa_routes.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_routes.flow, "record_owner_correction", fake_record)
    async with Session() as s:
        c = await _contact(s, phone="+8801711000077", channel="whatsapp")
        t0 = datetime.now(timezone.utc) - timedelta(minutes=5)
        s.add(WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text", body="দাম কত?", status="received", created_at=t0))
        out = WaMessage(contact_id=c.id, direction="out", channel="whatsapp", kind="text", body="৫০০ টাকা ভাই", status="sent",
                        reason="ai", created_at=t0 + timedelta(minutes=1))
        s.add(out)
        await s.commit()
        await wa_routes.feedback(out.id, wa_routes.FeedbackIn(good=True), db=s, _a="owner")
        await wa_routes.feedback(out.id, wa_routes.FeedbackIn(good=True), db=s, _a="owner")
        await wa_routes.feedback(out.id, wa_routes.FeedbackIn(good=False), db=s, _a="owner")
        await s.refresh(out)
    assert out.feedback == -1
    assert seen == ["owner_approved|দাম কত?|৫০০ টাকা ভাই", "telegram_reject|দাম কত?|৫০০ টাকা ভাই"]


@pytest.mark.asyncio
async def test_same_person_suggestion_for_one_chat_is_never_hidden_by_the_global_cap(Session):
    """A busy inbox has more than 50 name pairs; asking for one chat (?cid=) still returns that chat's pair."""
    from app.api.v1.routes import wa_assistant as wa_routes

    async with Session() as s:
        for i in range(60):  # 60 unrelated same-name pairs fill the global list
            for ch in ("whatsapp", "sms"):
                s.add(WaContact(phone=f"notif:{ch}:Person {i:02d} Khan", channel=ch, name=f"Person {i:02d} Khan", category="business",
                                priority=5, mode="inherit", state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0))
        wa = WaContact(phone="16464075459", channel="whatsapp", name="Yasir Arafat", category="business", priority=5, mode="inherit",
                       state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
        biz = WaContact(phone="notif:com.whatsapp.w4b:Yasir Arafat", channel="whatsapp", name="Yasir Arafat", category="business",
                        priority=5, mode="inherit", state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
        s.add_all([wa, biz])
        await s.commit()
        res = await wa_routes.identity_suggestions(cid=wa.id, db=s, _a="owner")
    pairs = res.data
    assert len(pairs) == 1 and {pairs[0]["a"]["id"], pairs[0]["b"]["id"]} == {str(wa.id), str(biz.id)}
    assert pairs[0]["level"] == "medium"  # name only: a suggestion, never an automatic link
