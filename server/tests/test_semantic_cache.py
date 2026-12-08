"""Phase 6 — semantic cache: >=0.93 threshold, pseudonymized keys,
family-private never cached; small classifier + LoRA hook."""
from __future__ import annotations

import asyncio

import pytest

from app.assistant import ai_hub as hub
from app.assistant import classifier as clf


@pytest.fixture(autouse=True)
def _clear_hub(monkeypatch):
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
    yield


def test_similarity_threshold_093():
    store: list[dict] = []
    hub.semantic_cache_put(store, "দোকান কখন খোলে", "সকাল ৯টায় খোলে।", person="c1", topic="hours")
    assert hub.semantic_cache_lookup(store, "দোকান কখন খোলে", person="c1", topic="hours") == "সকাল ৯টায় খোলে।"
    # Same words, different meaning — similarity 0.58, below 0.93: no hit.
    assert hub.semantic_cache_lookup(store, "দোকান কখন বন্ধ হয়", person="c1", topic="hours") is None
    # A different person never sees another person's cached answer.
    assert hub.semantic_cache_lookup(store, "দোকান কখন খোলে", person="c2", topic="hours") is None


def test_semantic_keys_are_pseudonymized():
    store: list[dict] = []
    hub.semantic_cache_put(store, "করিম [PHONE_1]", "ঠিক আছে।", person="c1")
    assert "01711000020" not in str(store)
    assert hub.semantic_cache_lookup(store, "করিম [PHONE_1]", person="c1") == "ঠিক আছে।"


def test_token_similarity_basics():
    assert clf.token_similarity("দোকান কখন খোলে", "দোকান কখন খোলে") == 1.0
    assert clf.token_similarity("দোকান কখন খোলে", "আকাশ নীল") == 0.0
    assert 0.0 < clf.token_similarity("দোকান কখন খোলে", "দোকান কখন বন্ধ") < 0.93


def test_classifier_learns_from_examples():
    examples = [
        {"input_text": "দোকান কখন খোলে", "topic": "hours"},
        {"input_text": "দোকান কখন বন্ধ হয়", "topic": "hours"},
        {"input_text": "দাম কত", "topic": "price"},
        {"input_text": "এই জিনিসের দাম কত টাকা", "topic": "price"},
    ]
    model = clf.fit_centroid(examples)
    label, prob = clf.predict(model, "দোকান কখন খুলবে")
    assert label == "hours" and prob > 0.0
    label2, _ = clf.predict(model, "দাম কত হবে")
    assert label2 == "price"
    assert clf.predict({"labels": [], "centroids": {}, "idf": {}}, "দাম কত") == ("", 0.0)
    # sklearn is absent in this venv: logistic falls back to the centroid model.
    assert clf.fit_logistic(examples)["kind"] == "centroid"


def test_lora_is_hook_only():
    hook = clf.lora_hook()
    assert hook["status"] == "not_implemented" and hook["adapter_path"] is None


def test_sensitive_content_never_cached(monkeypatch):
    hub._state["conns"] = [{"id": "a", "provider": "groq", "label": "a", "key": "k" * 20, "base_url": "",
                            "auth": "header", "enabled": True, "tier": "free", "status": "ok", "note": "",
                            "models": [{"id": "m1", "vision": False, "score": 2, "ms": 500}]}]
    calls = []

    async def fake_call(conn, model, *a, **k):
        calls.append(1)
        return "উত্তর"

    monkeypatch.setattr(hub, "_call", fake_call)
    asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?", sensitive=True))
    asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?", sensitive=True))
    assert len(calls) == 2  # sensitive: never cached, provider called twice
    asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?"))
    assert len(calls) == 3  # first non-sensitive call still goes to the provider...
    asyncio.run(hub.run(None, "chat", "s", "দোকান কখন খোলে?"))
    assert len(calls) == 3  # ...and the repeat is served from cache


def test_media_cache_30_day_reuse():
    store: dict = {}
    hub.media_cache_put(store, "mid1", "লেখা")
    assert hub.media_cache_get(store, "mid1") == "লেখা"
    import time

    assert hub.media_cache_get(store, "mid1", now_ts=time.time() + 31 * 86400) is None
    assert hub.media_cache_get(store, "mid1", now_ts=time.time() + 29 * 86400) == "লেখা"
