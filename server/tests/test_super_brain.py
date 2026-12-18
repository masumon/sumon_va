"""Regression tests for 2026 Super-Fast Free-First Brain upgrades:
- Cerebras & Groq 2026 fast free-tier model seeds
- Hedged Parallel Racing in ai_hub.run()
- Consecutive-failure & short rate-limit guard on _outage_event()
"""
from __future__ import annotations

import asyncio
import time

import pytest

from app.assistant import ai_hub, ai_providers


def test_2026_fast_free_model_seeds_present():
    assert "openai/gpt-oss-20b" in ai_providers.PROVIDERS["groq"]["models"]
    assert "openai/gpt-oss-120b" in ai_providers.PROVIDERS["groq"]["models"]
    assert "gpt-oss-120b" in ai_providers.PROVIDERS["cerebras"]["models"]
    assert "qwen-3.8-27b" in ai_providers.PROVIDERS["cerebras"]["models"]


def test_outage_event_ignores_single_transient_miss_and_short_rate_limit(monkeypatch):
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr(ai_hub, "OWNER_NOTICE", lambda text, target: sent.append((text, target)))
    monkeypatch.setitem(ai_hub._OUTAGE, "told_at", 0.0)
    monkeypatch.setitem(ai_hub._OUTAGE, "fails", 0.0)
    monkeypatch.setitem(ai_hub._state, "conns", [])

    # 1st miss should NOT fire scary outage alert
    ai_hub._outage_event("down")
    assert sent == []

    # 2nd consecutive miss fires once
    ai_hub._outage_event("down")
    assert len(sent) == 1

    # Recovery clears fails and sends recovery notice
    ai_hub._outage_event("up")
    assert len(sent) == 2
    assert ai_hub._OUTAGE["fails"] == 0.0

    # If a connection is on a short 45s rate limit, outage alert is suppressed
    monkeypatch.setitem(ai_hub._state, "conns", [{"id": "c1", "enabled": True}])
    monkeypatch.setitem(ai_hub._quota, "c1", {"kind": "rate", "rest_until": time.time() + 45})
    ai_hub._outage_event("down")
    ai_hub._outage_event("down")
    assert len(sent) == 2


@pytest.mark.asyncio
async def test_hedged_parallel_racing_picks_faster_provider(monkeypatch):
    async def fake_load(db):
        return None

    async def fake_flush():
        return None

    c1 = {"id": "c1", "provider": "groq", "label": "Groq", "key": "gsk_x", "enabled": True, "tier": "free"}
    c2 = {"id": "c2", "provider": "cerebras", "label": "Cerebras", "key": "csk_y", "enabled": True, "tier": "free"}
    m1 = {"id": "openai/gpt-oss-20b"}
    m2 = {"id": "gpt-oss-120b"}

    async def fake_call(conn, model_id, system, user, **kwargs):
        if conn["id"] == "c1":
            await asyncio.sleep(2.5)
            return "slow answer"
        await asyncio.sleep(0.05)
        return "সুপার ফাস্ট উত্তর"

    monkeypatch.setattr(ai_hub, "_load", fake_load)
    monkeypatch.setattr(ai_hub, "_flush_stats", fake_flush)
    monkeypatch.setattr(ai_hub, "_candidates", lambda task, need_vision: [(c1, m1), (c2, m2)])
    monkeypatch.setattr(ai_hub, "_call", fake_call)
    monkeypatch.setattr(ai_hub, "_rest", {})

    meta: dict = {}
    out = await ai_hub.run(None, "chat", "sys", "আজকের আবহাওয়া কেমন?", allow_cache=False, meta=meta)
    assert out == "সুপার ফাস্ট উত্তর"
    assert meta.get("label") == "Cerebras"
    assert meta.get("raced") is True
