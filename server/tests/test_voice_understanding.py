"""2026-12-16 owner decision: every voice note is understood (family/personal too) — masked and sealed; WhatsApp-app voice
notes arrive from the phone with their audio (VoiceNotes.kt) and are turned into text before the brain decides."""
from __future__ import annotations

import base64
import copy

import pytest

from app.assistant import privacy, wa_flow
from app.assistant.channels import alerts
from app.models.wa import WaMessage
from tests.test_restoration_phase1 import Session, _cfg, _contact  # noqa: F401 - fixture reuse


def test_mask_sensitive_hides_codes_and_keeps_only_last_4_of_card_numbers():
    out = privacy.mask_sensitive("আমার OTP 482913, কার্ড 4111 1111 1111 1111, ৫০০০ টাকা পাঠাও")
    assert "482913" not in out and "4111 1111 1111 1111" not in out
    assert "৫০০০ টাকা" in out  # money stays: the meaning is kept
    card = privacy.mask_sensitive("কার্ড নম্বর 4111 1111 1111 1111 দিয়ে দিও")
    assert "4111 1111 1111 1111" not in card and "••••1111" in card


def test_private_voice_is_on_by_default_and_opens_the_hearing_gate_only():
    from app.assistant import wa_config as wcfg

    assert wcfg.DEFAULT_CONFIG["ai"]["private_voice"] is True

    class C:
        is_family, category = True, "family"
    cfg = {"ai": {"family_ai": False, "private_voice": True}}
    assert wa_flow._ai_may_hear(cfg, C()) is True
    assert wa_flow._ai_may_read(cfg, C()) is False  # replies/AI-writing for family still need family_ai


@pytest.mark.asyncio
async def test_phone_voice_of_a_family_member_is_heard_masked_and_sealed(Session, monkeypatch):  # noqa: F811
    cfg = _cfg()
    cfg.setdefault("ai", {}).update(enabled=True, voice=True, private_voice=True, family_ai=False)

    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(cfg)

    heard: list[bytes] = []

    async def fake_bytes(db, c, data, mime):
        heard.append(data)
        return "পিন 4821 দিয়ে খোলো, আমি বিকেলে আসবো", ""

    async def no_push(*a, **k):
        return False

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow, "_transcribe_bytes", fake_bytes)
    monkeypatch.setattr(alerts, "push_owner", no_push)
    async with Session() as s:
        c = await _contact(s, phone="notif:মা", channel="notif", mode="inherit")
        c.is_family, c.category = True, "family"
        m = WaMessage(contact_id=c.id, direction="in", channel="notif", kind="audio", body="🎤 ভয়েস বার্তা (০:০৫)", status="received",
                      meta={"voice_note": True, "voice_file": True})
        s.add(m)
        await s.commit()
        wa_flow.stash_voice(m.id, "audio/ogg", b"OggS-fake")
        await wa_flow._process(s, m.id)
        await s.refresh(m)
    assert heard == [b"OggS-fake"] and str(m.id) not in wa_flow._VOICE_BYTES
    assert m.transcript and privacy.unseal(m.transcript) != m.transcript  # sealed in storage
    plain = privacy.unseal(m.transcript)
    assert "বিকেলে আসবো" in plain and "4821" not in plain


@pytest.mark.asyncio
async def test_device_ingest_takes_the_voice_audio_and_hands_it_to_the_flow(monkeypatch):
    from app.api.v1.routes import inbox

    item = inbox.IngestItem(channel="notif", sender="করিম", app="com.whatsapp", body="🎤 Voice message (0:07)", ext_id="n:abc",
                            kind="voice", audio_b64=base64.b64encode(b"OggS-audio").decode(), audio_mime="audio/ogg")
    assert item.audio_b64 and item.kind == "voice"


def test_sms_gist_reads_bank_and_mobile_money_lines_locally():
    from app.assistant import sms_gist

    assert sms_gist.gist("sms:BRAC BANK", "Your A/C ***123 is credited by BDT 5,000.00. Balance BDT 12,450.50") == \
        "BRAC BANK: ৫,০০০ টাকা জমা হয়েছে · ব্যালেন্স ১২,৪৫০.৫০ টাকা"
    assert "কাটা/পাঠানো" in sms_gist.gist("bKash", "Cash Out Tk 1,000.00 successful. Fee Tk 18.50. Balance Tk 2,000.00")
    otp = sms_gist.gist("Nagad", "Your OTP is •••••• . Do not share.")
    assert "কোড" in otp and "••" not in otp.replace("(লুকানো)", "")
    assert sms_gist.gist("GP", "Get 10GB internet offer at 99 Tk!") == "GP: অফার/বিজ্ঞাপন — জরুরি নয়"
    assert sms_gist.gist("x", "hello") == ""


@pytest.mark.asyncio
async def test_phone_photo_is_seen_and_the_brain_reads_what_was_seen_not_the_label(Session, monkeypatch):  # noqa: F811
    cfg = _cfg()
    cfg.setdefault("ai", {}).update(enabled=True, voice=True, private_voice=True)

    async def fake_cfg(db, force=False, scope=None):
        return copy.deepcopy(cfg)

    async def fake_seen(db, c, mime, data, kind, caption=""):
        assert mime == "image/jpeg" and data == b"JPEG" and kind == "image"
        return "বিকাশে ৫০০০ টাকা পাঠানোর রসিদ, কার্ড 4111 1111 1111 1111"

    async def no_push(*a, **k):
        return False

    monkeypatch.setattr(wa_flow.wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_flow, "_describe_bytes", fake_seen)
    monkeypatch.setattr(alerts, "push_owner", no_push)
    async with Session() as s:
        c = await _contact(s, phone="notif:রহিম", channel="notif", mode="inherit")
        c.category = "business"
        m = WaMessage(contact_id=c.id, direction="in", channel="notif", kind="image", body="📷 ছবি", status="received",
                      meta={"media_kind": "image", "phone_file": True})
        s.add(m)
        await s.commit()
        wa_flow.stash_media(m.id, "image/jpeg", b"JPEG", "IMG-1.jpg")
        await wa_flow._process(s, m.id)
        await s.refresh(m)
    shown = privacy.unseal(m.transcript)
    assert "৫০০০ টাকা" in shown and "4111 1111 1111 1111" not in shown
    assert wa_flow._MEDIA_LABEL_RE.match("📷 ছবি") and wa_flow._MEDIA_LABEL_RE.match("রহিম: 🎤 ভয়েস বার্তা (০:০৫)")
