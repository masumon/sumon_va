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
    assert "১টি বুদ্ধি কাজ করছে" in conn["note"]  # bn_digits note — the line that used to crash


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
    assert "টাকা জমা" in conn["note"] or "বিলিং" in conn["note"]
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
    conn = asyncio.run(hub.check(_conn("q1", provider="gemini")))
    # Reset-aware, persisted: rest until the daily reset (not a fixed 15 min),
    # recorded in the quota state a restart restores from.
    assert conn["status"] == "limit" and "আবার শুরু হওয়ার সময়" in conn["note"]
    assert hub._quota["q1"]["kind"] == "quota" and hub._quota["q1"]["reset_at"]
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


# ── quota probe burn: automatic probes skip resting/bad/402, a 429 stops
# model probing at once, Retry-After wins, secrets never stored/logged.

def _err_headers(code, body="", headers=None):
    req = httpx.Request("POST", "https://x")
    return httpx.HTTPStatusError("e", request=req,
                                 response=httpx.Response(code, request=req, text=body, headers=headers or {}))


def test_parse_retry_after_header_date_and_body():
    import time as _t
    from email.utils import formatdate

    now = 1_800_000_000.0
    assert hub.parse_retry_after(_err_headers(429, headers={"Retry-After": "120"}), now) == 120
    assert hub.parse_retry_after(_err_headers(429, headers={"Retry-After": formatdate(now + 300, usegmt=True)}), now) == 300
    assert hub.parse_retry_after(_err_headers(429, '{"retry_after": 45}'), now) == 45
    assert hub.parse_retry_after(_err_headers(429, "try again in 2m"), now) == 120
    assert hub.parse_retry_after(_err_headers(429, "no hint"), now) is None
    assert hub.parse_retry_after(_err_headers(429, headers={"Retry-After": "99999999"}), now) == 7 * 86400


def test_check_429_stops_probing_and_honours_retry_after(state, monkeypatch):
    calls = []

    async def fake_discover(conn):
        return ["m1", "m2", "m3"]

    async def fake_call(conn, model, *a, **k):
        calls.append(model)
        raise _err_headers(429, '{"error": {"message": "quota exceeded"}}', {"Retry-After": "3600"})

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    conn = asyncio.run(hub.check(_conn("ra1", provider="gemini")))
    assert calls == ["m1"]  # one probe into the wall, not three
    assert conn["status"] == "limit" and "60 মিনিট" in conn["note"]
    assert hub._quota["ra1"]["kind"] == "quota"
    assert 3500 < hub.next_retry_at("ra1") - __import__("time").time() <= 3600


def test_check_402_persists_credits_quota(state, monkeypatch):
    async def fake_discover(conn):
        return ["m1", "m2"]

    async def fake_call(conn, model, *a, **k):
        raise _err_body(402, "out of credits")

    monkeypatch.setattr(hub, "_discover", fake_discover)
    monkeypatch.setattr(hub, "_call", fake_call)
    conn = asyncio.run(hub.check(_conn("cr1", provider="siliconflow")))
    assert conn["status"] == "limit" and hub._quota["cr1"]["kind"] == "credits"
    assert hub._probe_skip_reason(conn) == "resting"


def test_automatic_test_all_skips_resting_bad_and_402(state, monkeypatch):
    import time as _t

    probed = []

    async def fake_check(conn, probe_limit=4):
        probed.append(conn["id"])
        return conn

    async def no_save(db, conns):
        return None

    monkeypatch.setattr(hub, "check", fake_check)
    monkeypatch.setattr(hub, "_save_conns", no_save)
    ok, resting, bad, credits = _conn("ok"), _conn("rest"), _conn("bad"), _conn("cred")
    bad["status"] = "bad"
    credits["status"], credits["last_error"] = "limit", "402 out of credits"
    hub._rest["rest"] = _t.time() + 3600
    hub._quota["cred"] = {"rest_until": _t.time() - 10, "reset_at": None, "kind": "credits", "provider": "groq"}
    state["conns"] = [ok, resting, bad, credits]
    asyncio.run(hub.test_all(None, full=False, automatic=True))
    assert probed == ["ok"]  # only the healthy connection was probed
    probed.clear()
    asyncio.run(hub.test_all(None, full=False))  # manual test-all still checks everything
    assert probed == ["ok", "rest", "bad", "cred"]


def test_keep_alive_never_probes_healthy_and_cleans_expired(state, monkeypatch):
    import time as _t

    probed = []

    async def fake_check(conn, probe_limit=1):
        probed.append(conn["id"])
        conn["status"] = "ok"
        return conn

    async def no_rows(db, keys):
        return {}

    async def no_put(db, key, value, secret):
        return None

    async def no_save(db, conns):
        return None

    class _Db:
        async def commit(self):
            return None

    monkeypatch.setattr(hub, "check", fake_check)
    monkeypatch.setattr(hub, "_rows", no_rows)
    monkeypatch.setattr(hub, "_put", no_put)
    monkeypatch.setattr(hub, "_save_conns", no_save)
    healthy, recovered, bad = _conn("ok"), _conn("rec"), _conn("bad")
    recovered["status"] = "limit"
    bad["status"] = "bad"
    state["conns"] = [healthy, recovered, bad]
    hub._quota["rec"] = {"rest_until": _t.time() - 5, "reset_at": None, "kind": "rate", "provider": "groq"}
    hub._rest["rec"] = _t.time() - 5
    hub._quota["ghost"] = {"rest_until": _t.time() - 5, "reset_at": None, "kind": "quota", "provider": "gemini"}
    out = asyncio.run(hub.keep_alive(_Db()))
    assert probed == ["rec"]  # healthy + bad untouched; only the just-expired rest re-checked
    assert out["checked"] == 1 and out["cleaned"] >= 2 and "ghost" not in hub._quota


def test_provider_error_never_stores_the_key(state, monkeypatch):
    secret = "sk-" + "live" + "SECRET" + "value123456"  # fake test value, not a real key
    conn = _conn("s1")
    conn["key"] = secret
    err = _err_body(401, '{"error": {"message": "invalid api key ' + secret + ' bearer abcdefghijklmnop"}}')
    why = hub._why(err, conn)
    assert secret not in why and "abcdefghijklmnop" not in why


def test_summary_one_line_ok_backup_down(state, monkeypatch):
    import time as _t

    ok, backup, down = _conn("ok"), _conn("bk"), _conn("dn")
    backup["status"] = "limit"
    down["status"] = "bad"
    state["conns"] = [ok, backup, down]

    async def fake_cfg(db):
        return {"enabled": True}

    monkeypatch.setattr(hub.ag, "load_config", fake_cfg)
    out = asyncio.run(hub.summary(None))
    assert out["health"] == {"ok": 1, "backup": 1, "down": 1}
    assert out["working"] == 1
    assert out["one_line"] == "AI: 1টি ঠিক আছে · 1টি বিকল্প/বিশ্রামে · 1টি বন্ধ/খারাপ"
    assert "\n" not in out["one_line"]
