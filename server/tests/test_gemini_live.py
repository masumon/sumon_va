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
    fn_decls = payload["setup"]["tools"][0]["functionDeclarations"]
    names = {f["name"] for f in fn_decls}
    assert {gl.TOOL_NAME, gl.TOOL_KNOWLEDGE, gl.TOOL_APPROVALS, gl.TOOL_PC} <= names
    for fn in fn_decls:
        assert fn["behavior"] == "NON_BLOCKING"


@pytest.mark.asyncio
async def test_execute_pc_tool_reports_status_and_offline(monkeypatch):
    from types import SimpleNamespace
    from app.api.v1.routes import pc_link

    monkeypatch.setattr(pc_link, "LINKS", {})
    off = await gl.execute_pc_tool("status")
    assert off["online"] is False

    fake_link = SimpleNamespace(status={"cpu": 15, "ram": 50, "battery": 100, "locked": False})
    monkeypatch.setattr(pc_link, "LINKS", {"pc1": fake_link})
    on = await gl.execute_pc_tool("status")
    assert on["online"] is True
    assert on["status"]["cpu"] == 15


@pytest.mark.asyncio
async def test_gemini_voice_sends_a_spoken_pc_instruction_to_the_pcs_own_assistant(monkeypatch):
    """Owner 2026-12-22: the app's Gemini voice also commands the PC."""
    from types import SimpleNamespace
    from app.api.v1.routes import pc_link

    sent: list[dict] = []

    async def fake_ask(msg, timeout=6.0):
        sent.append(msg)
        return {"type": "reply", "ok": True, "reply": "Chrome খোলা হয়েছে"}

    monkeypatch.setattr(pc_link, "LINKS", {"pc1": SimpleNamespace(status={}, ask=fake_ask)})
    r = await gl.execute_pc_tool("ask", "Chrome খোলো")
    assert r["ok"] and r["reply"] == "Chrome খোলা হয়েছে"
    assert sent == [{"type": "ask", "text": "Chrome খোলো"}]
    assert "error" in await gl.execute_pc_tool("ask", "  ")


@pytest.mark.asyncio
async def test_execute_sumonix_tool_handles_empty_and_f0_delegation(monkeypatch):
    from contextlib import asynccontextmanager
    from app.assistant import f0
    from app.core import database

    empty = await gl.execute_sumonix_tool("   ")
    assert empty["intent"] == "unknown"

    class DummyDB:
        committed = False

        async def commit(self):
            self.committed = True

    dummy_db = DummyDB()

    @asynccontextmanager
    async def fake_session():
        yield dummy_db

    async def fake_f0_run(db, cmd):
        assert db is dummy_db
        assert cmd == "মিসড কল দেখো"
        return {
            "intent": "missed_calls",
            "answer": "আজ কোনো মিসড কল নাই ভাই।",
            "items": [],
            "choices": [],
            "draft": None,
        }

    monkeypatch.setattr(database, "AsyncSessionLocal", fake_session)
    monkeypatch.setattr(f0, "run", fake_f0_run)

    res = await gl.execute_sumonix_tool("মিসড কল দেখো")
    assert res["intent"] == "missed_calls"
    assert "মিসড কল নাই" in res["answer"]
    assert dummy_db.committed is True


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
