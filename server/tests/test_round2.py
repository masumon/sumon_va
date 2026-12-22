"""Round 2 — everyone-auto (family_ai), Whisper in the real flow, master_plan modules wired into
production, PDF documents, the template-free phone path (#131047), channel auto switches and the
Brilliant server-side call line. SQLite + mocks only: no network, no real AI, no real Meta/LiveKit.
"""
from __future__ import annotations

import copy
import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wc
from app.assistant import wa_flow
from app.assistant import wa_payments
from app.assistant.channels import alerts
from app.assistant.master_plan import (
    alarm_policy,
    approvals,
    briefing,
    dialect,
    fraud_guard,
    live_call,
    memory_crm,
    prayer,
    style_engine,
)
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask

NOW = datetime(2026, 12, 6, 10, 0, tzinfo=timezone.utc)


def cfg(**over):
    c = copy.deepcopy(wc.DEFAULT_CONFIG)
    c.update(over)
    return c


@pytest.fixture(autouse=True)
def _clear_ai_hub_caches():
    """Module-level AI-hub caches (exact/semantic/media/quota/audit) are
    process-global: clear them per test so a fake media id or user text in
    one test can never leak into another (same isolation job as _rest)."""
    from app.assistant import ai_hub

    ai_hub._rest.clear()
    ai_hub._quota.clear()
    ai_hub._exact_cache.clear()
    ai_hub._semantic_cache.clear()
    ai_hub._media_cache.clear()
    ai_hub._audit_mem.clear()
    yield
    ai_hub._rest.clear()
    ai_hub._quota.clear()
    ai_hub._exact_cache.clear()
    ai_hub._semantic_cache.clear()
    ai_hub._media_cache.clear()
    ai_hub._audit_mem.clear()


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


async def person(s, name="রহিম", phone="8801711000020", channel="whatsapp", **kw):
    base = dict(phone=phone, channel=channel, name=name, category="business", priority=5, mode="inherit",
                state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    base.update(kw)
    c = WaContact(**base)
    s.add(c)
    await s.flush()
    return c


def _wire_process(monkeypatch, fake):
    async def fake_cfg(db, force=False, scope=None):
        return fake

    async def fake_presence(db, c):
        return c

    async def fake_push(*a, **k):
        return True

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.presence, "apply", fake_presence)
    monkeypatch.setattr(alerts, "push_owner", fake_push)


# ── 1. everyone auto ─────────────────────────────────────────────────────────

def _family_contact():
    return SimpleNamespace(name="আম্মা", phone="8801711000099", channel="whatsapp", is_family=True, is_vip=False,
                           is_blocked=False, state="assistant", hold_until=None, mode="inherit", lang="bn",
                           category="personal", tags=[], profile=None)


@pytest.mark.asyncio
async def test_family_handoff_when_family_ai_off_and_auto_when_on():
    base = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": False})
    d = await brain.decide(None, base, _family_contact(), "আসসালামু আলাইকুম", "text", None, [], [])
    assert d.handoff and d.reason == "family" and d.notify
    assert d.source == "minimal_ack" and d.reply.startswith("ওয়া আলাইকুমুস সালাম")  # owner rule 2026-12-14: a short answer + alert

    on = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": True})
    d2 = await brain.decide(None, on, _family_contact(), "আসসালামু আলাইকুম", "text", None, [], [])
    assert not d2.handoff and d2.reason == "salam" and d2.reply


@pytest.mark.asyncio
async def test_family_never_auto_words_still_handoff_with_family_ai_on():
    on = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": True})
    d = await brain.decide(None, on, _family_contact(), "থানায় মামলা করতে হবে", "text", None, [], [])
    assert d.handoff  # never_auto_words (মামলা/থানা) are never overridden by family_ai


def test_explain_mode_family_personal_eligible_only_with_family_ai():
    contact = SimpleNamespace(channel="whatsapp", phone="8801711000099", mode="inherit", category="personal",
                              is_vip=False, tags=[], name="আম্মা")
    off = cfg(enabled=True, mode="auto", ai={"enabled": True, "family_ai": False})
    on = cfg(enabled=True, mode="auto", ai={"enabled": True, "family_ai": True})
    assert wa_flow.explain_mode(off, contact)[0] == "draft"
    assert wa_flow.explain_mode(on, contact)[0] == "auto"


@pytest.mark.asyncio
async def test_process_family_auto_end_to_end(Session, monkeypatch):
    Sess, _ = Session
    fake = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": True})
    _wire_process(monkeypatch, fake)
    async with Sess() as s:
        c = await person(s, name="আম্মা", phone="8801711000091", category="personal", is_family=True)
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                      body="আসসালামু আলাইকুম", status="received")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        outs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out"))).scalars().all()
        assert len(outs) == 1 and outs[0].status == "queued"  # mode=auto: the family reply really goes out


@pytest.mark.asyncio
async def test_process_group_chat_never_auto(Session, monkeypatch):
    Sess, _ = Session
    fake = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": True})
    _wire_process(monkeypatch, fake)
    async with Sess() as s:
        c = await person(s, phone="8801711000092")
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                      body="আসসালামু আলাইকুম সবাই", status="received", meta={"group": True})
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        outs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out"))).scalars().all()
        assert outs == []


# ── 2. whisper first, Gemini fallback ────────────────────────────────────────

@pytest.mark.asyncio
async def test_transcribe_uses_whisper_first(monkeypatch):
    from app.assistant import ai_hub
    from app.assistant.master_plan import stt

    async def fake_fetch(creds, media_id):
        return "audio/ogg", b"voice-bytes"

    async def fake_stt(db, raw, mime, cfg=None, language=""):
        return "সিলেটি ভয়েসের লেখা", "groq_whisper"

    async def fake_hub(*a, **k):
        raise AssertionError("Gemini fallback must not run when Whisper succeeds")

    monkeypatch.setattr(wa_flow.wa_send, "fetch_media", fake_fetch)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({}))
    monkeypatch.setattr(stt, "transcribe", fake_stt)
    monkeypatch.setattr(ai_hub, "run", fake_hub)
    out, why = await wa_flow._transcribe(None, cfg(ai={"enabled": True, "voice": True}), "m1")
    assert out == "সিলেটি ভয়েসের লেখা" and why == ""


@pytest.mark.asyncio
async def test_transcribe_falls_back_to_gemini_when_whisper_fails(monkeypatch):
    from app.assistant import ai_hub
    from app.assistant.master_plan import stt

    async def fake_fetch(creds, media_id):
        return "audio/ogg", b"voice-bytes"

    async def fake_stt(db, raw, mime, cfg=None, language=""):
        return None, ""

    async def fake_hub(db, task, system, user, **k):
        return "Gemini লেখা"

    monkeypatch.setattr(wa_flow.wa_send, "fetch_media", fake_fetch)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({}))
    monkeypatch.setattr(stt, "transcribe", fake_stt)
    monkeypatch.setattr(ai_hub, "run", fake_hub)
    out, why = await wa_flow._transcribe(None, cfg(ai={"enabled": True, "voice": True}), "m1")
    assert out == "Gemini লেখা" and why == ""


async def _async(v):
    return v


# ── 3. modules wired into the production flow (spy tests) ────────────────────

@pytest.mark.asyncio
async def test_style_engine_filter_runs_on_smart_reply(monkeypatch):
    from app.assistant import ai_hub, wa_ai

    calls = []
    orig = style_engine.anti_ai_tell

    def spy(text):
        calls.append(text)
        return orig(text)

    async def fake_run(db, task, system, user, **k):
        return "Furthermore, ঠিক আছে ভাই, বিষয়টা দেখছি।"

    monkeypatch.setattr(style_engine, "anti_ai_tell", spy)
    monkeypatch.setattr(ai_hub, "run", fake_run)
    contact = SimpleNamespace(name="করিম", phone="8801711000030", channel="whatsapp", is_family=False,
                              category="business", lang="bn", profile=None)
    msgs = [SimpleNamespace(direction="in", transcript=None, body="ভাই বিষয়টা দেখেন")]
    out = await wa_ai.smart_auto_reply(None, contact, cfg(ai={"enabled": True}), msgs, [], [])
    assert calls and out and "Furthermore" not in out


@pytest.mark.asyncio
async def test_dialect_and_memory_and_approvals_invoked_in_process(Session, monkeypatch):
    Sess, _ = Session
    seen = {"dialect": 0, "remember": 0, "crm_card": 0, "mode_active": 0}
    orig_detect, orig_remember = dialect.detect, memory_crm.remember
    orig_card, orig_mode = memory_crm.crm_card, approvals.mode_active

    def d_spy(text, extra_markers=None):
        seen["dialect"] += 1
        return orig_detect(text, extra_markers)

    def r_spy(facts, key, value, at, valid_until=None):
        seen["remember"] += 1
        return orig_remember(facts, key, value, at, valid_until)

    def c_spy(contact, tasks, facts, at=None):
        seen["crm_card"] += 1
        return orig_card(contact, tasks, facts, at=at)

    def m_spy(mode, now):
        seen["mode_active"] += 1
        return orig_mode(mode, now)

    monkeypatch.setattr(dialect, "detect", d_spy)
    monkeypatch.setattr(memory_crm, "remember", r_spy)
    monkeypatch.setattr(memory_crm, "crm_card", c_spy)
    monkeypatch.setattr(approvals, "mode_active", m_spy)
    fake = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False})
    _wire_process(monkeypatch, fake)
    async with Sess() as s:
        c = await person(s, phone="8801711000093")
        m1 = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                       body="ভাই আমার অর্ডারটা কবে পাব?", status="received")
        s.add(m1)
        await s.commit()
        await wa_flow._process(s, m1.id)
        assert seen["dialect"] >= 1 and seen["remember"] >= 1
        await s.refresh(c)
        assert (c.profile or {}).get("crm_facts")  # the memory record was really updated
        # second message: the saved memory is loaded back into the brain context (crm_card)
        m2 = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                       body="আরেকটা জিনিস লাগবে", status="received")
        s.add(m2)
        await s.commit()
        await wa_flow._process(s, m2.id)
        assert seen["crm_card"] >= 1
        # owner takeover with a live TTL: approvals.mode_active decides it is still in force
        c.state, c.hold_until = "owner", wa_flow.utcnow() + timedelta(hours=2)
        await s.commit()
        m3 = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                       body="আছেন?", status="received")
        s.add(m3)
        await s.commit()
        await wa_flow._process(s, m3.id)
        assert seen["mode_active"] >= 1
        await s.refresh(c)
        assert c.state == "owner"  # TTL not over: the assistant stayed out, as the module decided


@pytest.mark.asyncio
async def test_fraud_guard_invoked_and_flags_fake_claim(Session, monkeypatch):
    Sess, _ = Session
    calls = []
    orig = fraud_guard.check_payment_claim

    def spy(claim_text, sms_ledger, used_trxids=None):
        calls.append(claim_text)
        return orig(claim_text, sms_ledger, used_trxids)

    monkeypatch.setattr(fraud_guard, "check_payment_claim", spy)
    async with Sess() as s:
        c = await person(s, phone="8801711000094")
        await s.commit()
        verdict = await wa_payments.fraud_check_inbound(s, c, "টাকা পাঠিয়েছি, TrxID: 9HX7K2ABCD, 500 টাকা", cfg())
        assert calls and verdict and verdict["verdict"] == "not_found"  # no real bank SMS holds this TrxID
        items = (await wa_payments.list_payments(s))["items"]
        assert any(it["state"] == "FRAUD_FLAGGED" for it in items)


@pytest.mark.asyncio
async def test_approvals_outbox_verdict_invoked_on_payment_send(Session, monkeypatch):
    Sess, _ = Session
    calls = []
    orig = approvals.outbox_verdict

    def spy(item, history_ids):
        calls.append(item)
        return orig(item, history_ids)

    async def fake_deliver(db, mid):
        return True

    monkeypatch.setattr(approvals, "outbox_verdict", spy)
    monkeypatch.setattr(wa_flow, "deliver", fake_deliver)
    async with Sess() as s:
        c = await person(s, phone="8801711000095")
        await s.commit()
        rec = await wa_payments.initiate_payment_check(s, target_query="", amount=700, contact_id=str(c.id))
        out = await wa_payments.approve_and_send_confirmation(s, rec["id"])
        assert calls and out["state"] == "AWAITING_RECIPIENT_REPLY"


@pytest.mark.asyncio
async def test_alarm_policy_and_prayer_invoked_in_push_owner(Session, monkeypatch):
    Sess, _ = Session
    seen = {"alarm": 0, "prayer": 0}
    orig_alarm, orig_prayer = alarm_policy.alarm_decision, prayer.current_period

    def a_spy(priority, now, cfg=None, *, is_family=False):
        seen["alarm"] += 1
        return orig_alarm(priority, now, cfg, is_family=is_family)

    def p_spy(now, city="dhaka"):
        seen["prayer"] += 1
        return orig_prayer(now, city)

    monkeypatch.setattr(alarm_policy, "alarm_decision", a_spy)
    monkeypatch.setattr(prayer, "current_period", p_spy)
    monkeypatch.setattr(alerts.brain, "now_dhaka", lambda: datetime(2026, 12, 6, 14, 30, tzinfo=alerts.brain.DHAKA))
    async with Sess() as s:
        c = await person(s, phone="8801711000096")
        await s.commit()
        d = brain.Decision(priority=2, summary="কাজের বার্তা", notify=True)
        ok = await alerts.push_owner(s, cfg(limits={"urgent_per_day": 50, "quiet_from": "23:59", "quiet_to": "00:01", "quiet_urgent_only": False}), c, d)
        assert ok and seen["alarm"] >= 1 and seen["prayer"] >= 1
        cmds = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().all()
        assert len(cmds) == 1


@pytest.mark.asyncio
async def test_prayer_window_holds_non_urgent_alert(Session, monkeypatch):
    Sess, _ = Session
    monkeypatch.setattr(prayer, "current_period", lambda now, city="dhaka": {"period": "noon", "in_prayer": "dhuhr", "times": {}})
    async with Sess() as s:
        c = await person(s, phone="8801711000097")
        await s.commit()
        d = brain.Decision(priority=3, summary="সাধারণ", notify=True)
        ok = await alerts.push_owner(s, cfg(limits={"urgent_per_day": 50, "quiet_urgent_only": False}), c, d)
        assert ok is False  # held by the prayer window, recorded for the later digest
        held = await alerts.held_alerts(s)
        assert held and held[-1]["why"] == "নামাজের সময়"


@pytest.mark.asyncio
async def test_briefing_bluf_invoked_in_digest(Session, monkeypatch):
    Sess, _ = Session
    calls = []
    orig = briefing.compose_bluf

    def spy(data):
        calls.append(data)
        return orig(data)

    notes = []

    async def fake_note(db, **k):
        notes.append(k)

    monkeypatch.setattr(briefing, "compose_bluf", spy)
    monkeypatch.setattr(wa_flow, "create_notification", fake_note)
    async with Sess() as s:
        c = await person(s, phone="8801711000098", unread=3, last_inbound_at=NOW - timedelta(hours=23, minutes=30),
                         last_message_at=NOW, need="অর্ডারের খোঁজ")
        await s.commit()
        await wa_flow.send_digest(s, cfg())
        assert calls and notes
        assert "উত্তরের অপেক্ষায়" in (notes[0].get("body") or "")


# ── 4. PDF / document understanding ──────────────────────────────────────────

def _tiny_pdf(text: str) -> bytes:
    stream = f"BT /F1 24 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return bytes(out)


def test_extract_doc_text_reads_pdf():
    text = wa_flow.extract_doc_text("application/pdf", _tiny_pdf("HelloBill500"), "bill.pdf")
    assert text and "HelloBill500" in text


@pytest.mark.asyncio
async def test_process_document_message_uses_extracted_text(Session, monkeypatch):
    Sess, _ = Session

    async def fake_fetch(creds, media_id):
        return "application/pdf", _tiny_pdf("HelloBill500")

    monkeypatch.setattr(wa_flow.wa_send, "fetch_media", fake_fetch)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({}))
    fake = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": True})
    _wire_process(monkeypatch, fake)
    async with Sess() as s:
        c = await person(s, phone="8801711000101")
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="doc",
                      body="bill.pdf", status="received", meta={"media_id": "doc1"})
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        await s.refresh(m)
        assert m.transcript and "HelloBill500" in m.transcript  # the document's words reached the brain


# ── 5/1. deliver: master switch recheck + #131047 phone fallback ─────────────

async def _queued_out(s, c, body="উত্তর"):
    m = WaMessage(contact_id=c.id, direction="out", kind="text", body=body, reason="answer", status="queued")
    s.add(m)
    await s.commit()
    return m


@pytest.mark.asyncio
async def test_deliver_blocked_when_master_switch_off(Session, monkeypatch):
    Sess, _ = Session
    async with Sess() as s:
        c = await person(s, phone="8801711000102", last_inbound_at=wa_flow.utcnow())
        m = await _queued_out(s, c)

        async def fake_cfg(db, force=False, scope=None):
            return cfg(enabled=False)

        monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
        assert await wa_flow.deliver(s, m.id) is False
        await s.refresh(m)
        assert m.status == "queued"  # held, not lost: it goes out when the owner turns the switch back on


@pytest.mark.asyncio
async def test_deliver_131047_creates_phone_send_request(Session, monkeypatch):
    Sess, _ = Session
    from app.assistant import wa_send, wa_voice_tts

    async def fake_cfg(db, force=False, scope=None):
        return cfg(enabled=True, mode="auto")  # live auto: shadow mode now holds queued replies as drafts at send time

    async def fake_send(creds, phone, body):
        raise wa_send.SendError("Re-engagement message (#131047)")

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({"token": "t", "phone_number_id": "1"}))
    monkeypatch.setattr(wa_send, "send_text", fake_send)
    monkeypatch.setattr(wa_voice_tts, "resolve_voice_policy",
                        lambda c, inbound_is_audio=False: {"should_send_voice": False, "mode": "TEXT_ONLY", "gender": "male", "fallback_to_text": True})
    async with Sess() as s:
        dev = InboxDevice(name="phone", token_hash="x" * 64, last_seen_at=wa_flow.utcnow())
        s.add(dev)
        c = await person(s, phone="8801711000103", last_inbound_at=wa_flow.utcnow())
        m = await _queued_out(s, c)
        await wa_flow.deliver(s, m.id)
        await s.refresh(m)
        assert m.status == "sending" and m.delivery == "device" and (m.meta or {}).get("phone_fallback")
        cmds = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "reply"))).scalars().all()
        assert len(cmds) == 1 and cmds[0].msg_id == m.id and cmds[0].body == "উত্তর"


@pytest.mark.asyncio
async def test_deliver_within_window_sends_and_creates_no_phone_request(Session, monkeypatch):
    Sess, _ = Session
    from app.assistant import wa_send, wa_voice_tts

    async def fake_cfg(db, force=False, scope=None):
        return cfg(enabled=True, mode="auto")  # live auto: shadow mode now holds queued replies as drafts at send time

    async def fake_send(creds, phone, body):
        return "wamid.123"

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({"token": "t", "phone_number_id": "1"}))
    monkeypatch.setattr(wa_send, "send_text", fake_send)
    monkeypatch.setattr(wa_voice_tts, "resolve_voice_policy",
                        lambda c, inbound_is_audio=False: {"should_send_voice": False, "mode": "TEXT_ONLY", "gender": "male", "fallback_to_text": True})
    async with Sess() as s:
        c = await person(s, phone="8801711000104", last_inbound_at=wa_flow.utcnow())
        m = await _queued_out(s, c)
        assert await wa_flow.deliver(s, m.id) is True
        await s.refresh(m)
        assert m.status == "sent"
        assert (await s.execute(select(InboxCommand))).scalars().all() == []


# ── 6. channel auto switches are config-driven ───────────────────────────────

def test_channel_auto_switches_follow_saved_config():
    from app.assistant import channels as chan

    off = cfg()
    assert chan.auto_allowed(off, "telegram") is False and chan.auto_allowed(off, "sms") is False
    on = cfg(channels={"telegram": {"enabled": True, "auto": True}, "device": {"enabled": True, "auto_sms": True}})
    assert chan.auto_allowed(on, "telegram") is True and chan.auto_allowed(on, "sms") is True


def test_explain_mode_imo_phone_auto_switch():
    contact = SimpleNamespace(channel="notif", phone="notif:com.imo.android.imoim:করিম", mode="inherit",
                              category="business", is_vip=False, tags=[], name="করিম")
    off = cfg(enabled=True, mode="auto")
    on = cfg(enabled=True, mode="auto")
    on["platforms"]["imo"]["phone_auto"] = True
    for c in (off, on):  # plan §8 (2026-12-17): imo starts off; the owner switches it on first
        c["platforms"]["imo"]["enabled"] = True
    assert wa_flow.explain_mode(off, contact)[0] == "draft"
    assert wa_flow.explain_mode(on, contact)[0] == "auto"


# ── 7. Brilliant server-side call line ───────────────────────────────────────

def test_call_line_status_reflects_configuration():
    bare = cfg()
    st = live_call.call_line_status(bare, {})
    assert st["number"] == "+8809638652511" and st["number_set"] and not st["sip_set"] and not st["ready"]
    assert st["app_independent"] is True  # the line lives on the server, not in the Brilliant app

    full = cfg(master_plan={**wc.DEFAULT_CONFIG["master_plan"], "live_call": True},
               call_line={"number": "+8809638652511", "sip_server": "sip.brilliant.com.bd", "sip_username": "u1",
                          "sip_trunk_id": "", "livekit_url": "wss://lk.example", "livekit_api_key": "k1"})
    st2 = live_call.call_line_status(full, {"sip_password": "pw", "livekit_api_secret": "sec"})
    assert st2["sip_set"] and st2["livekit_set"] and st2["ready"] and st2["missing"] == []
    payload = live_call.outbound_trunk_payload(full, {"sip_password": "pw"})
    assert payload["trunk"]["address"] == "sip.brilliant.com.bd" and payload["trunk"]["numbers"] == ["+8809638652511"]


@pytest.mark.asyncio
async def test_outbound_route_refuses_when_switch_off(Session):
    Sess, _ = Session
    from app.api.v1.routes import master_plan as mp_routes

    async with Sess() as s:
        await s.commit()
        res = await mp_routes.outbound_call(mp_routes.CallOutIn(to="+8801711000000"), "owner", s)
        assert res.data["ok"] is False and res.data["reason"] == "switch_off"


@pytest.mark.asyncio
async def test_call_line_save_and_status_route(Session):
    Sess, _ = Session
    from app.api.v1.routes import master_plan as mp_routes

    async with Sess() as s:
        await s.commit()
        await mp_routes.save_call_line(mp_routes.CallLineIn(
            number="+8809638652511", sip_server="sip.brilliant.com.bd", sip_username="u1",
            sip_password="topsecretpw", livekit_url="wss://lk.example", livekit_api_key="k1",
            livekit_api_secret="lksecret"), "owner", s)
        # the passwords live only in the encrypted secrets row — never in the plain config JSON
        rows = (await s.execute(select(Setting))).scalars().all()
        plain = " ".join(r.value or "" for r in rows if not r.is_secret)
        assert "topsecretpw" not in plain and "lksecret" not in plain
        secrets = await wc.get_call_secrets(s)
        assert secrets.get("sip_password") == "topsecretpw"
        await wc.save_config(s, {"master_plan": {"live_call": True}}, scope="app")
        res = await mp_routes.master_plan_status("owner", s)
        cl = res.data["call_line"]
        assert cl["sip_set"] and cl["livekit_set"] and cl["ready"] and cl["app_independent"] is True
        assert res.data["live_call"]["switch_on"] is True


@pytest.mark.asyncio
async def test_address_and_document_dates_wired_into_process(Session, monkeypatch):
    Sess, _ = Session
    fake = cfg(enabled=True, mode="shadow", ai={"enabled": False, "voice": False})
    _wire_process(monkeypatch, fake)
    async with Sess() as s:
        c = await person(s, name="ক্রেতা", phone="8801711000098")
        today = brain.now_dhaka().astimezone(brain.DHAKA).date()
        due_str = (today + timedelta(days=2)).strftime("%d/%m/%Y")
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                      body=f"মিরপুর-১০ এ ডেলিভারি, ওয়ারেন্টি শেষ তারিখ {due_str}", status="received")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        m2 = await s.get(WaMessage, m.id)
        note = (m2.meta or {}).get("note") or ""
        assert "মিরপুর-১০" in note and "তারিখ সতর্কতা" in note


@pytest.mark.asyncio
async def test_smart_auto_reply_pii_vault_and_canary_guard(Session, monkeypatch):
    from app.assistant import ai_hub, wa_ai

    Sess, _ = Session
    seen_prompts: list[str] = []

    async def fake_run(db, task, system, user, **kw):
        seen_prompts.append(user)
        return "ঠিক আছে, নোট রাখলাম <PII_NID_1>।"

    monkeypatch.setattr(ai_hub, "run", fake_run)
    async with Sess() as s:
        c = await person(s, name="ক্লায়েন্ট", phone="8801711000097")
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                      body="আমার NID 1234567890", status="received")
        s.add(m)
        await s.commit()
        c_cfg = cfg(enabled=True, mode="auto", ai={"enabled": True})
        out = await wa_ai.smart_auto_reply(s, c, c_cfg, [m], ["NID 1234567890"], [])
        assert seen_prompts and "1234567890" not in seen_prompts[0] and "<PII_NID_1>" in seen_prompts[0]
        assert out is not None and "1234567890" in out

        async def leak_run(db, task, system, user, **kw):
            return "secret VA-CANARY-TEST123"

        monkeypatch.setattr(ai_hub, "run", leak_run)
        assert await wa_ai.smart_auto_reply(s, c, c_cfg, [m], [], []) is None


@pytest.mark.asyncio
async def test_app_digest_includes_bluf_when_chief_briefing_on(Session, monkeypatch):
    Sess, _ = Session
    monkeypatch.setattr(alerts.telegram, "configured", lambda: False)
    async with Sess() as s:
        await wc.save_config(s, {"enabled": True, "master_plan": {"chief_briefing": True}}, scope="app")
        await person(s, name="রহিম", phone="notif:messenger:rahim", channel="notif", unread=1, priority=3)
        await s.commit()
        ok = await alerts.send_app_digest(s)
        assert ok is True
        cmd = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "alert"))).scalars().first()
        assert cmd is not None and "সহকারীর নিজে পাঠানো উত্তর" in cmd.body and "উত্তরের অপেক্ষায়" in cmd.body


@pytest.mark.asyncio
async def test_f0_schedule_outbound_and_cron_execution_and_audit(Session, monkeypatch):
    from app.api.v1.routes import master_plan as mp_routes
    from app.assistant import f0
    from app.assistant.master_plan import livekit_worker, outbound_jobs

    Sess, _ = Session
    monkeypatch.setattr(alerts.telegram, "configured", lambda: False)
    async with Sess() as s:
        c = await person(s, name="রহিম", phone="8801711000096")
        await s.commit()
        res = await f0.run(s, "আগামীকাল সকাল ১০টায় রহিমকে কল দিয়ে জানাও তার কাজ শুক্রবার শেষ হবে")
        assert res["intent"] == "schedule_outbound" and "রহিম" in res["answer"]

        jobs = await outbound_jobs.list_jobs(s)
        assert len(jobs) == 1 and jobs[0]["channel"] == "call" and jobs[0]["status"] == "pending"

        # Verify quiet hours pause at 23:30 Dhaka
        night = datetime(2026, 12, 6, 23, 30, tzinfo=timezone(timedelta(hours=6)))
        jobs[0]["when_iso"] = night.isoformat(timespec="minutes")
        await outbound_jobs._set_json(s, outbound_jobs.JOBS_KEY, jobs)
        await s.commit()
        await outbound_jobs.run_due_jobs(s, night, cfg(enabled=True))
        paused = await outbound_jobs.list_jobs(s)
        assert paused[0]["status"] == "paused_quiet"

        # Audit chain + Mission Control short-lived token + LiveKit worker prompt
        await outbound_jobs.record_audit(s, "outbound_sent", "রহিম:test", cfg(enabled=True))
        await s.commit()
        audit_res = await mp_routes.audit_chain_view("owner", s)
        assert audit_res.data["verified"] is True and audit_res.data["total"] >= 1

        sess = await mp_routes.mint_mission_session("owner")
        ov = await mp_routes.mission_overview(token=sess.data["token"], db=s)
        assert ov.data["audit"]["verified"] is True and len(ov.data["scheduled"]) == 1

        inst = livekit_worker.build_agent_instructions(caller_language="sylheti", custom_purpose="শুক্রবার কাজ শেষ")
        assert "Sylheti" in inst and "bn-BD" in inst
        safe = livekit_worker.check_transcript_safety("পুলিশ বলছি এখনই ওটিপি দাও")
        assert safe["scam_risk"] is True


# ── Phase 2 (2026-12-08): a failed transcription shows its Bangla reason in
# the thread instead of silent None; voice-note length is parsed from the
# notification text (the only place it exists).

@pytest.mark.asyncio
async def test_transcribe_failure_returns_bangla_reason(monkeypatch):
    from app.assistant.master_plan import stt

    async def boom_fetch(creds, media_id):
        raise RuntimeError("graph 400")

    async def fake_stt(db, raw, mime, cfg=None, language=""):
        return None, ""

    monkeypatch.setattr(wa_flow.wa_send, "fetch_media", boom_fetch)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({}))
    monkeypatch.setattr(stt, "transcribe", fake_stt)
    out, why = await wa_flow._transcribe(None, cfg(ai={"enabled": True, "voice": True}), "m1")
    assert out is None and why.startswith("ভয়েস লেখা যায়নি")
    # Not attempted at all (switch off / no audio reference): no reason to show.
    out, why = await wa_flow._transcribe(None, cfg(ai={"enabled": False, "voice": True}), "m1")
    assert out is None and why == ""
    out, why = await wa_flow._transcribe(None, cfg(ai={"enabled": True, "voice": True}), "")
    assert out is None and "ঠিকানা" in why


def test_store_transcript_keeps_failure_reason_visible():
    from app.models.wa import WaMessage

    m = WaMessage(contact_id=None, direction="in", kind="audio", body="", status="received", meta={})
    # visible in the thread, but never handed to the brain as the person's words (owner audit 2026-12-14)
    assert wa_flow._store_transcript(m, None, "ভয়েস লেখা যায়নি — অডিও ডাউনলোড হয়নি") is None
    # #64: the reason is kept in meta only — never as the person's words
    assert m.transcript is None and m.meta["transcribe_error"].startswith("ভয়েস লেখা যায়নি")
    m2 = WaMessage(contact_id=None, direction="in", kind="audio", body="", status="received", meta={})
    assert wa_flow._store_transcript(m2, "আসসালামু আলাইকুম", "") == "আসসালামু আলাইকুম"
    assert "transcribe_error" not in (m2.meta or {})


def test_voice_note_duration_parsed_from_notification():
    from app.api.v1.routes import inbox as ib

    assert ib._voice_note_seconds("Voice message (0:24)") == 24
    assert ib._voice_note_seconds("🎤 Voice message (1:05)") == 65
    assert ib._voice_note_seconds("Voice message (০:২৪)") == 24  # Bangla digits
    assert ib._voice_note_seconds("Rahim: Voice message (2:03)") == 123  # group prefix kept out of the seconds
    assert ib._voice_note_seconds("Voice message") is None
    assert ib._voice_note_seconds("hello, call me") is None
    assert ib._voice_note_seconds("Voice message (0:24) and more text") is None  # not a bare notification
    assert ib._voice_note_label("Voice message (0:24)", 24) == "🎤 ভয়েস বার্তা (০:২৪)"
    assert ib._voice_note_label("Rahim: Voice message (2:03)", 123) == "Rahim: 🎤 ভয়েস বার্তা (২:০৩)"


# ── Phase 3 (2026-12-08): media fetch never shows Meta's raw error; sealed
# values carry a key id so a rotated SECRET_KEY does not silently orphan them.

@pytest.mark.asyncio
async def test_fetch_media_400_is_bangla_not_raw_graph_error(monkeypatch):
    import httpx as _httpx
    from app.assistant import wa_send

    class FakeResp:
        def __init__(self, code, body):
            self.status_code = code
            self._body = body
            self.content = b""

        def json(self):
            return self._body

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, headers=None):
            return FakeResp(400, {"error": {"message": "Unsupported get request. Object with ID '2263488757534006' does not exist, cannot be loaded due to missing permissions."}})

    monkeypatch.setattr(wa_send.httpx, "AsyncClient", FakeClient)
    with pytest.raises(wa_send.SendError) as ei:
        await wa_send.fetch_media({"token": "t", "phone_number_id": "1"}, "2263488757534006")
    assert str(ei.value) == "ছবিটি আর পাওয়া যাচ্ছে না"
    assert "2263488757534006" not in str(ei.value) and "Unsupported" not in str(ei.value)


@pytest.mark.asyncio
async def test_describe_media_wa_gone_photo_is_never_read_as_the_persons_words(monkeypatch):
    from app.assistant import wa_send

    async def boom_fetch(creds, media_id):
        raise wa_send.SendError("ছবিটি আর পাওয়া যাচ্ছে না")

    monkeypatch.setattr(wa_flow.wa_send, "fetch_media", boom_fetch)
    monkeypatch.setattr(wa_flow.wcfg, "get_secrets", lambda db: _async({}))
    # owner audit 2026-12-14: the fetch error used to become the "description", which the brain then read as the
    # person's message. Now: no description; the brain uses the plain media rule and the app shows "not available".
    out = await wa_flow._describe_media_wa(None, {"ai": {"enabled": True}}, "m1", "image", "")
    assert out is None
    out = await wa_flow._extract_document(None, {"ai": {"enabled": True}}, "m1", "x.pdf")
    assert out is None


def test_sealed_values_carry_key_id_and_survive_rotation(monkeypatch):
    from app.core import totp_crypto as tc
    from app.core.config import settings

    old_key, new_key = "old-secret-key-123", "new-secret-key-456"
    monkeypatch.setattr(settings, "SECRET_KEY", old_key)
    monkeypatch.setattr(settings, "SECRET_KEY_PREVIOUS", "")
    sealed_old = tc.encrypt_totp_secret("আমার গোপন কথা")
    assert sealed_old.startswith("enc2:")  # new writes carry their key id
    # Rotate: new key live, old key kept as previous → old values still read.
    monkeypatch.setattr(settings, "SECRET_KEY", new_key)
    monkeypatch.setattr(settings, "SECRET_KEY_PREVIOUS", old_key)
    assert tc.decrypt_totp_secret(sealed_old) == "আমার গোপন কথা"
    # New writes use the new key id and also read back.
    sealed_new = tc.encrypt_totp_secret("নতুন কথা")
    assert sealed_new != sealed_old and tc.decrypt_totp_secret(sealed_new) == "নতুন কথা"
    # A bare pre-versioning token (no enc2: prefix) still decrypts with the current key.
    import base64 as _b64, hashlib as _hl
    from cryptography.fernet import Fernet as _Fernet
    bare = _Fernet(_b64.urlsafe_b64encode(_hl.sha256(new_key.encode()).digest())).encrypt("পুরনো লেখা".encode()).decode()
    assert tc.decrypt_totp_secret(bare) == "পুরনো লেখা"
    # Rotated WITHOUT keeping the old key: the value is flagged unrecoverable
    # (returned unchanged, so privacy.unseal shows "(এই লেখা পড়া যায়নি)").
    monkeypatch.setattr(settings, "SECRET_KEY_PREVIOUS", "")
    assert tc.decrypt_totp_secret(sealed_old) == sealed_old
    from app.assistant import privacy
    assert privacy.unseal(privacy.PREFIX + sealed_old) == privacy.UNREADABLE
    # ...while a value sealed under the CURRENT key still opens.
    assert privacy.unseal(privacy.seal("নতুন কথা")) == "নতুন কথা"


# ── Phase 4 (2026-12-08): held urgent alerts live in the DB now — the old
# 30-item settings blob silently dropped the 31st alert.

@pytest.mark.asyncio
async def test_held_alerts_persist_in_db_without_30_cap(Session):
    from app.assistant.channels import alerts as al

    (mk, _engine) = Session
    async with mk() as s:
        c = await person(s, name="রহিম", phone="8801711000020")
        for i in range(35):  # more than the old 30-item blob cap
            await al._record_held(s, f"ব্যক্তি {i}", 2, "নীরব সময়", str(c.id) if i < 5 else f"other-{i}")
        held = await al.held_alerts(s)
        assert len(held) == 35  # nothing silently dropped
        assert held[0]["who"] == "ব্যক্তি 0" and held[-1]["who"] == "ব্যক্তি 34"
        # Legacy blob items (recorded before the move) still show up until they age out.
        await wa_flow._set_val(s, al.HELD_KEY, json.dumps({"items": [{"who": "পুরনো", "cid": "", "p": 1, "why": "নীরব সময়", "ts": wa_flow.utcnow().isoformat(timespec="seconds")}]}, ensure_ascii=False))
        await s.commit()
        assert len(await al.held_alerts(s)) == 36
        # Clearing for one contact removes only theirs (5 of 35).
        await al.clear_held_for_contact(s, c)
        await s.commit()
        assert len(await al.held_alerts(s)) == 31  # 30 DB rows + 1 legacy blob item


@pytest.mark.asyncio
async def test_held_digest_consumes_db_rows(Session):
    from app.assistant.channels import alerts as al

    (mk, _engine) = Session
    async with mk() as s:
        c = await person(s, name="রহিম", phone="8801711000020", unread=1, state="assistant", priority=2)
        await al._record_held(s, "রহিম", 2, "নীরব সময়", str(c.id))
        n = await al.send_held_digest(s, cfg(limits={"quiet_from": "00:00", "quiet_to": "00:00", "urgent_per_day": 5}))
        assert n == 1
        assert await al.held_alerts(s) == []  # digested = gone, not re-sent tomorrow


# ── 5. per-contact engine selector ─────────────────────────────────────────────

def _engine_contact(engine, **kw):
    base = dict(name="রহিম", phone="8801711000020", channel="whatsapp", is_family=False, is_vip=False,
                is_blocked=False, state="assistant", hold_until=None, mode="inherit", lang="bn",
                category="business", tags=[], profile={"engine": engine} if engine else None)
    base.update(kw)
    return SimpleNamespace(**base)


def _ai_answer(monkeypatch):
    async def fake_analyze(db, cfg, body, recent, facts, **_kw):
        return {"kind": "work", "summary": "দাম জানতে চান", "need": "দাম জানা", "category": "business",
                "urgent": False, "upset": False, "tasks": [], "answer": "AI-এর উত্তর: দামটা পরে জানাচ্ছি।"}
    monkeypatch.setattr(brain, "analyze", fake_analyze)


def _no_ai(monkeypatch):
    async def boom(*a, **k):
        raise AssertionError("analyze() must not run for this engine")
    monkeypatch.setattr(brain, "analyze", boom)


def test_contact_engine_defaults_and_validation():
    assert brain.contact_engine(SimpleNamespace(profile=None)) == "combined"
    assert brain.contact_engine(SimpleNamespace(profile={"engine": "bogus"})) == "combined"
    assert brain.contact_engine(SimpleNamespace(profile={"engine": "telegram"})) == "telegram"
    assert set(brain.ENGINES) == {"combined", "ai", "rules", "brain", "telegram"}


@pytest.mark.asyncio
async def test_engine_rules_never_calls_ai(monkeypatch):
    _no_ai(monkeypatch)
    c = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": False, "family_ai": False})
    d = await brain.decide(None, c, _engine_contact("rules"), "দাম কত?", "text", None, [], [])
    assert d.reason == "ask1" and d.reply and not d.ai_used  # rule questions answer, AI never read


@pytest.mark.asyncio
async def test_engine_ai_uses_ai_answer(monkeypatch):
    _ai_answer(monkeypatch)
    c = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": False, "family_ai": False})
    d = await brain.decide(None, c, _engine_contact("ai"), "দাম কত?", "text", None, [], [])
    assert d.reason == "answer" and d.source == "ai" and d.reply and "AI-এর উত্তর" in d.reply


@pytest.mark.asyncio
async def test_engine_ai_no_answer_means_honest_handoff_not_rule_question(monkeypatch):
    async def none_analyze(*a, **k):
        return None
    monkeypatch.setattr(brain, "analyze", none_analyze)
    c = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": False, "family_ai": False})
    d = await brain.decide(None, c, _engine_contact("ai"), "দাম কত?", "text", None, [], [])
    assert d.reason == "unknown" and d.tasks  # honest "I'll ask him" + a task for the owner, never ask1


@pytest.mark.asyncio
async def test_engine_brain_skips_ai_and_rule_questions(monkeypatch):
    _no_ai(monkeypatch)
    c = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": False, "family_ai": False})
    d = await brain.decide(None, c, _engine_contact("brain"), "দাম কত?", "text", None, [], [])
    assert d.reason == "unknown" and not d.ai_used  # brain alone: no AI, no rule question, honest handoff


@pytest.mark.asyncio
async def test_engine_ai_vip_gets_no_rule_tactful_reply(monkeypatch):
    c = cfg(enabled=True, mode="auto", ai={"enabled": True, "voice": False, "family_ai": False})
    # No AI answer: the VIP branch is reached — the ai engine must not send a rule_draft tactful reply.
    async def none_analyze(*a, **k):
        return None
    monkeypatch.setattr(brain, "analyze", none_analyze)
    d = await brain.decide(None, c, _engine_contact("ai", is_vip=True), "দাম কত?", "text", None, [], [])
    assert d.handoff and d.reply is None and d.reason == "vip_tactful"  # VIP: told the owner, no rule_draft sent
    # With a real AI answer, the VIP still gets it (existing behaviour: AI answer + owner notified).
    _ai_answer(monkeypatch)
    d2 = await brain.decide(None, c, _engine_contact("ai", is_vip=True), "দাম কত?", "text", None, [], [])
    assert d2.handoff and d2.reply and "AI-এর উত্তর" in d2.reply


def test_telegram_approval_card_has_engine_buttons():
    from app.assistant.channels import telegram as tg

    kb = tg._approval_keyboard(uuid.uuid4(), uuid.uuid4())
    flat = [b["callback_data"] for row in kb["inline_keyboard"] for b in row]
    assert any(d.startswith("a:") for d in flat) and any(d.startswith("x:") for d in flat)
    assert {d.split(":")[1] for d in flat if d.startswith("e:")} == set(brain.ENGINES)


@pytest.mark.asyncio
async def test_telegram_engine_callback_sets_contact_engine(Session, monkeypatch):
    from app.assistant.channels import telegram as tg

    async def noop(*a, **k):
        return None
    monkeypatch.setattr(tg, "is_owner", lambda uid: True)
    monkeypatch.setattr(tg, "answer_callback", noop)
    monkeypatch.setattr(tg, "edit_text", noop)
    (mk, _engine) = Session
    async with mk() as s:
        c = await person(s, name="রহিম", phone="8801711000020")
        # Engine buttons now only act on a verifiable, fresh approval card.
        inc = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text", body="হ্যালো", status="received")
        s.add(inc)
        await s.flush()
        inc.meta = {"tg_mid": "7", "tg_card": tg._card_meta(c, inc, None)}
        await s.commit()
        await tg.handle_callback(s, {"id": "cb1", "from": {"id": 999}, "message": {"chat": {"id": 111}, "message_id": 7, "text": "card"},
                                 "data": f"e:rules:{c.id}"})
        await s.refresh(c)
        assert (c.profile or {}).get("engine") == "rules"


@pytest.mark.asyncio
async def test_process_telegram_engine_skips_decide_and_cards_owner(Session, monkeypatch):
    from app.assistant.channels import telegram as tg

    Sess, _ = Session
    fake = cfg(enabled=True, mode="auto", ai={"enabled": False, "voice": False, "family_ai": False})
    _wire_process(monkeypatch, fake)

    async def boom(*a, **k):
        raise AssertionError("decide() must not run for the telegram engine")
    monkeypatch.setattr(brain, "decide", boom)
    seen: list = []

    async def fake_card(db, contact, incoming, text, draft):
        seen.append((contact.id, draft))
    monkeypatch.setattr(tg, "send_approval", fake_card)
    async with Sess() as s:
        c = await person(s, name="রহিম", phone="8801711000020", profile={"engine": "telegram"})
        m = WaMessage(contact_id=c.id, direction="in", channel="whatsapp", kind="text",
                      body="দাম কত?", status="received")
        s.add(m)
        await s.commit()
        await wa_flow._process(s, m.id)
        await s.refresh(m)
        outs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out"))).scalars().all()
        assert outs == []  # no draft, no auto-reply — the bot decides
        assert (m.meta or {}).get("reason") == "telegram_engine"
        assert len(seen) == 1 and seen[0][0] == c.id and seen[0][1] is None  # owner got the Telegram card, no draft attached


@pytest.mark.asyncio
async def test_patch_contact_engine_saved_in_profile(Session):
    from pydantic import ValidationError

    from app.api.v1.routes import wa_assistant as wa_api

    with pytest.raises(ValidationError):
        wa_api.ContactPatch(engine="bogus")
    (mk, _engine) = Session
    async with mk() as s:
        c = await person(s, name="রহিম", phone="8801711000020")
        res = await wa_api.patch_contact(c.id, wa_api.ContactPatch(engine="ai"), db=s, admin_id=str(uuid.uuid4()))
        assert res.data["engine"] == "ai"
        await s.refresh(c)
        assert (c.profile or {}).get("engine") == "ai"
        assert wa_api._contact(c)["engine"] == "ai"
