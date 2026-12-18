"""Automated tests for GAP-06 Gemini 4 Live full-duplex voice relay."""
from __future__ import annotations

import pytest

from app.api.v1.routes import gemini_live as live_route
from app.assistant import gemini_live as gl, wa_config as wcfg


@pytest.mark.asyncio
async def test_live_voice_status_never_exposes_key(monkeypatch):
    async def fake_key(db):
        return "AIzaSySUPERSECRETKEY123456"

    monkeypatch.setattr(gl, "get_gemini_key", fake_key)
    info = await gl.status_info(None)
    assert info["available"] is True
    assert info["model"] == "models/gemini-4-live"
    assert info["input_sample_rate"] == 16000
    assert info["output_sample_rate"] == 24000
    assert "SUPERSECRET" not in str(info)


@pytest.mark.asyncio
async def test_live_voice_status_unavailable_without_key(monkeypatch):
    async def fake_no_key(db):
        return ""

    monkeypatch.setattr(gl, "get_gemini_key", fake_no_key)
    info = await gl.status_info(None)
    assert info["available"] is False


@pytest.mark.asyncio
async def test_live_voice_system_prompt_is_sylheti_first(monkeypatch):
    from app.assistant import wa_ai

    async def fake_cfg(db, force=False, scope=None):
        return {**wcfg.DEFAULT_CONFIG, "owner_language_mode": "sylheti"}

    async def fake_overview(db, cfg):
        return "অপেক্ষমাণ বার্তা: ৫ জন। বাকি কাজ: ৩টি।"

    monkeypatch.setattr(wcfg, "load_config", fake_cfg)
    monkeypatch.setattr(wa_ai, "overview_text", fake_overview)
    prompt = await gl.build_owner_system_prompt(None)
    assert "সিলেটি" in prompt
    assert "যাচাইকৃত জ্ঞান" in prompt
    assert "অ্যাপের লাইভ অবস্থা" in prompt
    assert "৫ জন" in prompt


def test_live_voice_setup_payload_contract():
    payload = gl.build_setup_payload("hello", voice_name="Aoede")
    assert payload["setup"]["model"] == "models/gemini-4-live"
    assert payload["setup"]["generationConfig"]["responseModalities"] == ["AUDIO"]
    assert payload["setup"]["generationConfig"]["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"] == "Aoede"


@pytest.mark.asyncio
async def test_live_voice_ws_rejects_empty_token():
    assert await live_route._verify_ws_token(None, "") is False


@pytest.mark.asyncio
async def test_live_voice_ws_ticket_is_single_use():
    ticket, ttl = live_route.mint_ws_ticket()
    assert ticket.startswith("lvt_")
    assert ttl == 60
    assert await live_route._verify_ws_token(None, ticket) is True
    # Replay must be rejected
    assert await live_route._verify_ws_token(None, ticket) is False
