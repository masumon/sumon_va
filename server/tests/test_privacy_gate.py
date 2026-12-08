"""Phase 0 — privacy gate: Tier 0 blocked from AI, Tier 1 pseudonymized,
audit log metadata-only."""
from __future__ import annotations

import asyncio

import pytest

from app.assistant import ai_hub as hub
from app.assistant import privacy


def test_tier0_otp_nid_health_family():
    assert privacy.classify_tier("আমার OTP 123456") == privacy.TIER_LOCAL_ONLY
    assert privacy.classify_tier("পিন 9876 পাঠাও") == privacy.TIER_LOCAL_ONLY
    assert privacy.classify_tier("আমার NID 1234567890") == privacy.TIER_LOCAL_ONLY
    assert privacy.classify_tier("আমি অসুস্থ, হাসপাতালে আছি") == privacy.TIER_LOCAL_ONLY
    assert privacy.classify_tier("hello", is_family=True) == privacy.TIER_LOCAL_ONLY
    assert privacy.classify_tier("hello", is_family=True, family_ai=True) == privacy.TIER_PSEUDONYMIZED


def test_tier1_personal_and_pii():
    assert privacy.classify_tier("hello", category="personal") == privacy.TIER_PSEUDONYMIZED
    assert privacy.classify_tier("ফোন 01711000020") == privacy.TIER_PSEUDONYMIZED
    assert privacy.classify_tier("দাম ৫০০ টাকা") == privacy.TIER_PSEUDONYMIZED
    assert privacy.classify_tier("দোকান কখন খোলে?") == privacy.TIER_PLAIN


def test_gate_blocks_otp_and_family_but_tokenizes_nid():
    g = privacy.privacy_gate("আমার OTP 123456")
    assert g["decision"] == "local_only" and g["safe_text"] is None
    g = privacy.privacy_gate("আম্মা কেমন আছেন", is_family=True)
    assert g["decision"] == "local_only"
    # NID/card leave ONLY as opaque tokens — the value never reaches the AI.
    g = privacy.privacy_gate("আমার NID 1234567890, কার্ড 4111 1111 1111 1111")
    assert g["decision"] == "pseudonymized"
    assert "1234567890" not in (g["safe_text"] or "") and "4111" not in (g["safe_text"] or "")
    assert "<PII_NID_1>" in (g["safe_text"] or "")
    # Tier 1: phone/name become placeholders.
    g = privacy.privacy_gate("করিম 01711000020", names=("করিম",))
    assert g["decision"] == "pseudonymized"
    assert "01711000020" not in (g["safe_text"] or "") and "করিম" not in (g["safe_text"] or "")


def test_media_gate_family_stays_local():
    assert privacy.media_gate(is_family=True, family_ai=False, brain_allowed=True) is False
    assert privacy.media_gate(is_family=True, family_ai=True, brain_allowed=True) is True
    assert privacy.media_gate(is_family=False, brain_allowed=False) is False
    assert privacy.media_gate(is_family=False, brain_allowed=True) is True


def test_audit_log_is_metadata_only_and_capped():
    e = privacy.audit_entry(provider="groq", tier=1, pseudonymized=True, message_id="m1")
    assert set(e) == {"at", "event", "provider", "tier", "pseudonymized", "message_id"}
    assert "123456" not in str(e) and "body" not in e and "text" not in e
    entries = [privacy.audit_entry(provider="x", tier=2, pseudonymized=False) for _ in range(205)]
    capped = entries[:0]
    for item in entries:
        capped = privacy.audit_append(capped, item)
    assert len(capped) == 200


@pytest.fixture
def hub_state(monkeypatch):
    async def no_load(db, force=False):
        return None

    async def no_flush(force=False):
        return None

    monkeypatch.setattr(hub, "_load", no_load)
    monkeypatch.setattr(hub, "_flush_stats", no_flush)
    hub._rest.clear()
    hub._quota.clear()
    hub._exact_cache.clear()
    hub._semantic_cache.clear()
    hub._media_cache.clear()
    hub._audit_mem.clear()
    hub._state.update(conns=[], prefs=dict(hub.DEFAULT_PREFS), stats=hub._fresh_stats())
    return hub._state


def test_hub_run_blocks_tier0(hub_state, monkeypatch):
    async def fake_call(*a, **k):
        raise AssertionError("Tier 0 must never reach a provider")

    monkeypatch.setattr(hub, "_call", fake_call)
    hub_state["conns"] = [{"id": "c1", "provider": "groq", "label": "c1", "key": "k" * 20, "base_url": "",
                           "auth": "header", "enabled": True, "tier": "free", "status": "ok", "note": "",
                           "models": [{"id": "m1", "vision": False, "score": 2, "ms": 500}]}]
    with pytest.raises(hub.HubError):
        asyncio.run(hub.run(None, "chat", "s", "আমার OTP 123456"))
    assert hub._audit_mem and hub._audit_mem[-1]["event"] == "blocked_tier0"
    with pytest.raises(hub.HubError):
        asyncio.run(hub.run(None, "vision", "s", "u", images=[("image/png", b"x")], is_family=True))
    assert hub._audit_mem[-1]["event"] == "blocked_family_media"
