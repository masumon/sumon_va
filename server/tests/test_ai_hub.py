"""AI Hub: detection, Bangla scoring, free→paid failover, caps, vision routing."""
import asyncio

import httpx
import pytest

from app.assistant import ai_hub as hub


def _conn(cid, provider="groq", tier="free", models=("m1",), vision=False):
    return {"id": cid, "provider": provider, "label": cid, "key": "k" * 20, "base_url": "", "auth": "header",
            "enabled": True, "tier": tier, "status": "ok", "note": "",
            "models": [{"id": m, "vision": vision, "score": 2, "ms": 500} for m in models]}


@pytest.fixture
def state(monkeypatch):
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


def _err(code):
    req = httpx.Request("POST", "https://x")
    return httpx.HTTPStatusError("e", request=req, response=httpx.Response(code, request=req, json={"error": {"message": "x"}}))


def test_detect_new_prefixes():
    assert hub.detect("nvapi-abc") == "nvidia"
    assert hub.detect("vck_abc") == "vercel"
    assert hub.detect("AIzaSyX") == "gemini"
    assert hub.detect("gsk_abc") == "groq"


def test_bangla_score():
    assert hub._score('{"text": "বাংলাদেশের রাজধানী ঢাকা।"}') == 3
    assert hub._score('{"text": "The capital is Dhaka."}') == 2
    assert hub._score("garbage") == 1


def test_failover_free_then_paid(state, monkeypatch):
    state["conns"] = [_conn("free1"), _conn("paid1", provider="openai", tier="paid")]
    calls = []

    async def fake_call(conn, model, *a, **k):
        calls.append(conn["id"])
        if conn["id"] == "free1":
            raise _err(429)
        return "ঠিক আছে"

    monkeypatch.setattr(hub, "_call", fake_call)
    meta = {}
    out = asyncio.run(hub.run(None, "chat", "s", "u", meta=meta))
    assert out == "ঠিক আছে" and calls == ["free1", "paid1"] and meta["label"] == "paid1"
    assert hub._rest["free1"] > 0  # rate-limited connection rests


def test_paid_cap_blocks_paid(state, monkeypatch):
    state["conns"] = [_conn("paid1", provider="openai", tier="paid")]
    state["prefs"]["paid_daily_cap"] = 0

    async def fake_call(*a, **k):
        return "x"

    monkeypatch.setattr(hub, "_call", fake_call)
    with pytest.raises(hub.HubError):
        asyncio.run(hub.run(None, "chat", "s", "u"))


def test_vision_only_uses_vision_models(state, monkeypatch):
    state["conns"] = [_conn("text1"), _conn("gem", provider="gemini", vision=True)]
    used = []

    async def fake_call(conn, model, *a, **k):
        used.append(conn["id"])
        return '{"ok": true}'

    monkeypatch.setattr(hub, "_call", fake_call)
    asyncio.run(hub.run(None, "vision", "s", "u", images=[("image/png", b"x")], json_mode=True))
    assert used == ["gem"]


def test_bad_key_rests_connection(state, monkeypatch):
    state["conns"] = [_conn("a"), _conn("b")]

    async def fake_call(conn, model, *a, **k):
        if conn["id"] == "a":
            raise _err(401)
        return "ok"

    monkeypatch.setattr(hub, "_call", fake_call)
    assert asyncio.run(hub.run(None, "json", "s", "u")) == "ok"
    assert state["conns"][0]["status"] == "bad"


def test_cron_token_stable():
    assert hub.cron_token() == hub.cron_token() and len(hub.cron_token()) == 32


# ── regression: check() used to crash with NameError (name 'brain') on every
# SUCCESSFUL probe, which broke add / retest / test-all / daily-check for
# healthy keys (2026-12-06 audit §6.1). These tests call check() for real.

def test_check_success_regression(state, monkeypatch):
    async def fake_discover(conn):
        return ["m1"]

    async def fake_call(conn, model, *a, **k):
        return '{"text": "বাংলাদেশের রাজধানী ঢাকা।"}'

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    conn = asyncio.run(hub.check(_conn("ok1")))
    assert conn["status"] == "ok"
    assert conn["models"][0]["id"] == "m1" and conn["models"][0]["score"] == 3
    assert "১টি মডেল কাজ করছে" in conn["note"]  # bn_digits note — the line that used to crash


def test_check_limited_branch_no_crash(state, monkeypatch):
    async def fake_discover(conn):
        return ["m1"]

    async def fake_call(conn, model, *a, **k):
        raise _err(429)

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    conn = asyncio.run(hub.check(_conn("lim1")))
    assert conn["status"] == "limit" and conn["models"]


def test_test_all_survives_a_healthy_connection(state, monkeypatch):
    async def fake_discover(conn):
        return ["m1"]

    async def fake_call(conn, model, *a, **k):
        return '{"text": "বাংলাদেশের রাজধানী ঢাকা।"}'

    async def no_save(db, conns):
        return None

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    monkeypatch.setattr(hub, "_save_conns", no_save)
    state["conns"] = [_conn("ok1"), _conn("ok2")]
    out = asyncio.run(hub.test_all(None))
    assert [c["status"] for c in out] == ["ok", "ok"]


# ── routing: measured rank is primary; the Master-Plan table only seeds
# models with no track record (audit §4.5).

def test_plan_order_seeds_cold_start(state):
    state["conns"] = [_conn("gem", provider="gemini"), _conn("cer", provider="cerebras")]
    pairs = hub._candidates("chat", False)
    assert [c["provider"] for c, _m in pairs] == ["cerebras", "gemini"]  # plan favourite first while both are untried


def test_measured_rank_beats_plan_order(state):
    state["conns"] = [_conn("cer", provider="cerebras"), _conn("gem", provider="gemini")]
    state["stats"]["models"]["gem|m1|chat"] = {"ok": 20, "fail": 0, "ms": 100}
    pairs = hub._candidates("chat", False)
    assert pairs[0][0]["provider"] == "gemini"  # proven model outranks the plan's cold favourite


# ── Phase 1 (2026-12-08): AI status must not lie — 402 is "limit" (credits),
# 429 rate-limit and true quota exhaustion are different notes/rests, and
# Gemini gets the same seed-model fallback as other providers.

def _err_body(code, body):
    req = httpx.Request("POST", "https://x")
    return httpx.HTTPStatusError("e", request=req,
                                 response=httpx.Response(code, request=req, text=body))


def test_check_402_is_limit_not_bad_key(state, monkeypatch):
    async def fake_discover(conn):
        return ["m1"]

    async def fake_call(conn, model, *a, **k):
        raise _err_body(402, '{"error": {"message": "Payment Required: out of credits"}}')

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    conn = asyncio.run(hub.check(_conn("mistral1", provider="mistral")))
    assert conn["status"] == "limit"
    assert "পেমেন্ট" in conn["note"] or "বিলিং" in conn["note"]
    assert conn["last_error"]


def test_check_429_rate_vs_quota(state, monkeypatch):
    async def fake_discover(conn):
        return ["m1"]

    async def rate_call(conn, model, *a, **k):
        raise _err_body(429, '{"error": {"message": "rate_limit_exceeded: too many requests"}}')

    async def quota_call(conn, model, *a, **k):
        raise _err_body(429, '{"error": {"message": "quota exceeded for daily limit"}}')

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", rate_call)
    conn = asyncio.run(hub.check(_conn("r1")))
    assert conn["status"] == "limit" and "১ মিনিট" in conn["note"]
    assert 0 < hub._rest["r1"] - __import__("time").time() <= 120  # short rest, not 15 min
    monkeypatch.setattr(hub, "_call", quota_call)
    conn = asyncio.run(hub.check(_conn("q1")))
    assert conn["status"] == "limit" and "১৫ মিনিট" in conn["note"]  # honest wording: the rest is 15 min, not "tomorrow"
    assert hub._rest["q1"] - __import__("time").time() > 60


def test_check_gemini_seed_fallback_when_discovery_fails(state, monkeypatch):
    async def boom_discover(conn):
        raise RuntimeError("list failed")

    async def fake_call(conn, model, *a, **k):
        return '{"text": "বাংলাদেশের রাজধানী ঢাকা।"}'

    monkeypatch.setattr(hub, "_discover", boom_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    conn = asyncio.run(hub.check(_conn("gem1", provider="gemini")))
    assert conn["status"] == "ok" and conn["models"]
    assert conn["models"][0]["id"] in __import__("app.assistant.ai_gemini", fromlist=["x"]).PREFERRED_MODELS


def test_run_402_and_429_notes(state, monkeypatch):
    state["conns"] = [_conn("a"), _conn("b")]

    async def fake_call(conn, model, *a, **k):
        if conn["id"] == "a":
            raise _err_body(402, "out of credits")
        return "ok"

    monkeypatch.setattr(hub, "_call", fake_call)
    assert asyncio.run(hub.run(None, "json", "s", "u")) == "ok"
    assert state["conns"][0]["status"] == "limit"  # never "bad" for 402
