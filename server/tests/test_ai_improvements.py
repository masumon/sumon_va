"""AI-layer improvement phase (2026-12-06 audit follow-through):

* ONE masking implementation: privacy.pseudonymize now also tokenises
  NID / bank-card / labelled account numbers on every hub call, and
  security_guard.pii_tokenize is the same code via an alias.
* New free providers (Z.AI, LLM7, SiliconFlow, OVH, OpenCode Zen) join the
  registry; GitHub Models is retired and no longer in the plan order.
* Cloudflare Whisper is a free STT engine inside the existing chain.
"""
import asyncio

import httpx
import pytest

from app.assistant import ai_hub, ai_providers as ap, privacy
from app.assistant.master_plan import ai_routing, security_guard as sg, stt


# ── masking: one implementation, every path ─────────────────────────────────

def test_pseudonymize_masks_structured_pii_and_round_trips():
    text = "আমার NID 1234567890, কার্ড 4111 1111 1111 1111, হিসাব নম্বর account: 123456789012"
    masked, mp = privacy.pseudonymize(text)
    assert "1234567890" not in masked and "4111" not in masked and "123456789012" not in masked
    assert "<PII_NID_1>" in masked and "<PII_CARD_1>" in masked and "<PII_ACCT_1>" in masked
    assert privacy.restore(masked, mp) == text


def test_pii_tokenize_alias_matches_privacy():
    text = "NID 1234567890 আর কার্ড 4111 1111 1111 1111"
    assert sg.pii_tokenize(text) == privacy.tokenize_structured(text)


def test_non_card_digit_groups_stay_visible():
    # Luhn fails → not a card; the vault must not over-mask order numbers.
    out, _ = privacy.tokenize_structured("অর্ডার 1234 5678 9012 3456 নম্বর")
    assert "1234 5678 9012 3456" in out


@pytest.fixture
def hub_state(monkeypatch):
    async def no_load(db, force=False):
        return None

    async def no_flush(force=False):
        return None

    monkeypatch.setattr(ai_hub, "_load", no_load)
    monkeypatch.setattr(ai_hub, "_flush_stats", no_flush)
    ai_hub._rest.clear()
    ai_hub._quota.clear()
    ai_hub._exact_cache.clear()
    ai_hub._semantic_cache.clear()
    ai_hub._media_cache.clear()
    ai_hub._audit_mem.clear()
    conn = {"id": "c1", "provider": "groq", "label": "c1", "key": "k" * 20, "base_url": "", "auth": "header",
            "enabled": True, "tier": "free", "status": "ok", "note": "",
            "models": [{"id": "m1", "vision": False, "score": 2, "ms": 500}]}
    ai_hub._state.update(conns=[conn], prefs=dict(ai_hub.DEFAULT_PREFS), stats=ai_hub._fresh_stats())
    return ai_hub._state


def test_hub_sends_no_card_or_nid_to_provider(hub_state, monkeypatch):
    seen = {}

    async def fake_call(conn, model, system, user, **kw):
        seen["user"] = user
        return "ঠিক আছে <PII_NID_1>"

    monkeypatch.setattr(ai_hub, "_call", fake_call)
    out = asyncio.run(ai_hub.run(None, "json", "s", "আমার NID 1234567890, কার্ড 4111 1111 1111 1111"))
    assert "1234567890" not in seen["user"] and "4111" not in seen["user"]
    assert out == "ঠিক আছে 1234567890"  # restored locally for the owner


# ── provider registry: new free providers + GitHub retirement ───────────────

@pytest.mark.parametrize("pid", ["zai", "llm7", "siliconflow", "ovh", "opencode"])
def test_new_free_providers_registered(pid):
    assert pid in ap.PROVIDERS
    assert ap.kind_of(pid) == "openai"
    assert ap.base_of(pid).startswith("https://")
    assert pid not in ai_hub.PAID_PROVIDERS


def test_github_models_retired_from_plan_order():
    for order in ai_routing.PROVIDER_ORDER.values():
        assert "github" not in order
    assert "github" in ap.PROVIDERS  # registry entry kept: saved connections fail safe


def test_zai_key_shape_detected():
    assert ap.detect("0123456789abcdef0123456789abcdef.secretpart") == "zai"
    assert ai_hub.detect("0123456789abcdef0123456789abcdef.secretpart") == "zai"


def test_glm_vision_model_flagged_vision():
    assert ai_hub._VISION.search("glm-4.6v-flash")
    assert not ai_hub._VISION.search("glm-4.7-flash")


# ── Cloudflare Whisper STT ──────────────────────────────────────────────────

def test_stt_order_has_cloudflare_before_gemini_fallback():
    order = ai_routing.stt_order()
    assert order.index("cloudflare_whisper") < order.index("gemini_audio")
    assert order.index("groq_whisper") < order.index("cloudflare_whisper")


def _mock_stt_http(monkeypatch, handler):
    real = httpx.AsyncClient
    seen: list[httpx.Request] = []

    def wrapped(request):
        seen.append(request)
        return handler(request)

    monkeypatch.setattr(stt.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(wrapped)))
    return seen


def test_cloudflare_whisper_transcribes(monkeypatch):
    seen = _mock_stt_http(monkeypatch, lambda r: httpx.Response(200, json={"success": True, "result": {"text": "আমি কাল আসব"}}))

    async def fake_conn(db, provider):
        if provider == "cloudflare":
            return {"provider": "cloudflare", "key": "cf-token", "enabled": True,
                    "base_url": "https://api.cloudflare.com/client/v4/accounts/" + "a" * 32 + "/ai/v1"}
        return None

    monkeypatch.setattr(ai_hub, "connection_for", fake_conn)
    text, engine = asyncio.run(stt.transcribe(None, b"audio-bytes", "audio/ogg"))
    assert (text, engine) == ("আমি কাল আসব", "cloudflare_whisper")
    assert "@cf/openai/whisper-large-v3-turbo" in str(seen[0].url)


def test_cloudflare_whisper_skips_without_connection(monkeypatch):
    async def no_conn(db, provider):
        return None

    monkeypatch.setattr(ai_hub, "connection_for", no_conn)
    assert asyncio.run(stt.transcribe(None, b"audio-bytes", "audio/ogg")) == (None, "")
