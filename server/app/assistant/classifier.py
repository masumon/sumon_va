"""Phase 1/6 — similarity engine + small classifier (server-side only).

Engineering choice (assumption, recorded): sklearn is NOT installed in the
server venv and Render's free tier cannot take sentence-transformers/torch,
so there are NO network model downloads at runtime. The default engine is a
pure-Python token-overlap similarity (TF-weighted cosine over token counts)
behind a pluggable embedder interface — a real embedding model (e.g. sklearn
TF-IDF, MiniLM) can be swapped in later by implementing `Embedder` without
changing any caller. The classifier is a TF-IDF centroid model in pure
Python; when sklearn IS available, `fit_logistic()` uses a real logistic
regression on TF-IDF instead.

LoRA: NOT implemented (Phase 6 says LoRA later, on the PC only). Only a
documented hook is left here — see `lora_hook()`.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any, Protocol

_TOKEN = re.compile(r"[\w\u0980-\u09ff]+", re.UNICODE)


def tokens(text: str) -> list[str]:
    """Lower-cased word tokens (Bangla + Latin)."""
    return _TOKEN.findall((text or "").lower())


def token_counts(text: str) -> Counter[str]:
    return Counter(tokens(text))


def token_similarity(a: str, b: str) -> float:
    """TF-weighted cosine similarity between two texts, 0.0–1.0. Pure Python,
    no model, no network. Identical texts score 1.0; disjoint texts 0.0."""
    ca, cb = token_counts(a), token_counts(b)
    if not ca or not cb:
        return 0.0
    dot = sum(ca[t] * cb.get(t, 0) for t in ca)
    if dot == 0:
        return 0.0
    na = math.sqrt(sum(v * v for v in ca.values()))
    nb = math.sqrt(sum(v * v for v in cb.values()))
    return round(dot / (na * nb), 4)


def jaccard(a: str, b: str) -> float:
    """Token-set Jaccard similarity, 0.0–1.0 (a second, stricter signal)."""
    sa, sb = set(tokens(a)), set(tokens(b))
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


class Embedder(Protocol):
    """Pluggable embedding interface. `vector()` returns a sparse
    {token: weight} mapping; `similarity()` compares two texts. A real
    model-backed embedder implements this same shape."""

    def vector(self, text: str) -> dict[str, float]:
        ...

    def similarity(self, a: str, b: str) -> float:
        ...


class TokenOverlapEmbedder:
    """Default embedder: TF-weighted token vectors + cosine similarity.
    No dependencies, no downloads, deterministic. The `model` name is
    recorded with every index so a future embedder swap can detect stale
    vectors instead of silently mixing them."""

    model = "token-overlap-v1"

    def vector(self, text: str) -> dict[str, float]:
        counts = token_counts(text)
        n = math.sqrt(sum(v * v for v in counts.values())) or 1.0
        return {t: v / n for t, v in counts.items()}

    def similarity(self, a: str, b: str) -> float:
        return token_similarity(a, b)


def default_embedder() -> Embedder:
    """The embedder in use today. If sklearn ever becomes available AND the
    owner enables it, this is the ONE place that changes."""
    return TokenOverlapEmbedder()


# ── small classifier ─────────────────────────────────────────────────────────
# Labels are the example bank's topics (e.g. "greeting", "order", "money").
# Pure-Python TF-IDF centroid model: each label gets the mean TF-IDF vector
# of its examples; prediction is the nearest centroid, probability is the
# soft-max-ish margin over centroids. Deterministic and CPU-trivial.

def _idf(examples: list[dict[str, Any]]) -> dict[str, float]:
    n = max(1, len(examples))
    df: Counter[str] = Counter()
    for ex in examples:
        for t in set(tokens(str(ex.get("input_text") or ""))):
            df[t] += 1
    return {t: math.log((n + 1) / (c + 1)) + 1.0 for t, c in df.items()}


def fit_centroid(examples: list[dict[str, Any]]) -> dict[str, Any]:
    """Train the centroid model on stored examples. Returns a plain-dict
    model (JSON-safe) or {"labels": []} when there is nothing to learn from."""
    usable = [ex for ex in examples if (ex.get("input_text") or "").strip() and (ex.get("topic") or "").strip()]
    if not usable:
        return {"kind": "centroid", "labels": [], "centroids": {}, "idf": {}}
    idf = _idf(usable)
    by_label: dict[str, list[dict[str, float]]] = {}
    for ex in usable:
        vec: dict[str, float] = {}
        for t, c in token_counts(str(ex["input_text"])).items():
            vec[t] = c * idf.get(t, 1.0)
        norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
        by_label.setdefault(str(ex["topic"]), []).append({t: v / norm for t, v in vec.items()})
    centroids: dict[str, dict[str, float]] = {}
    for label, vecs in by_label.items():
        agg: Counter[str] = Counter()
        for v in vecs:
            agg.update(v)
        centroids[label] = {t: s / len(vecs) for t, s in agg.items()}
    return {"kind": "centroid", "labels": sorted(by_label), "centroids": centroids, "idf": idf}


def _cosine_sparse(a: dict[str, float], b: dict[str, float]) -> float:
    if not a or not b:
        return 0.0
    dot = sum(a.get(t, 0.0) * v for t, v in b.items())
    na = math.sqrt(sum(v * v for v in a.values()))
    nb = math.sqrt(sum(v * v for v in b.values()))
    return dot / (na * nb) if na and nb else 0.0


def predict(model: dict[str, Any], text: str) -> tuple[str, float]:
    """(label, probability 0.0–1.0). ("", 0.0) when the model knows nothing."""
    labels = model.get("labels") or []
    centroids = model.get("centroids") or {}
    if not labels or not (text or "").strip():
        return "", 0.0
    idf = model.get("idf") or {}
    vec: dict[str, float] = {}
    for t, c in token_counts(text).items():
        vec[t] = c * idf.get(t, 1.0)
    norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
    vec = {t: v / norm for t, v in vec.items()}
    scores = sorted(((label, _cosine_sparse(vec, centroids.get(label) or {})) for label in labels),
                    key=lambda kv: kv[1], reverse=True)
    best_label, best = scores[0]
    second = scores[1][1] if len(scores) > 1 else 0.0
    if best <= 0.0:
        return "", 0.0
    # Probability = how far the best centroid stands above the runner-up,
    # scaled by the absolute match (a weak best match is never "confident").
    prob = max(0.0, min(1.0, best * (0.5 + 0.5 * max(0.0, best - second))))
    return best_label, round(prob, 3)


def fit_logistic(examples: list[dict[str, Any]]) -> dict[str, Any]:
    """sklearn logistic regression on TF-IDF when sklearn is importable;
    otherwise the pure-Python centroid model. The returned dict always has
    kind 'logistic' or 'centroid' so callers can tell which one trained."""
    try:
        from sklearn.feature_extraction.text import TfidfVectorizer  # noqa: F401
        from sklearn.linear_model import LogisticRegression  # noqa: F401
    except Exception:  # noqa: BLE001 — sklearn absent: centroid fallback
        model = fit_centroid(examples)
        model["note"] = "sklearn unavailable — centroid fallback"
        return model
    texts = [str(ex.get("input_text") or "") for ex in examples if (ex.get("input_text") or "").strip()]
    labels = [str(ex.get("topic") or "") for ex in examples if (ex.get("input_text") or "").strip()]
    if len(set(labels)) < 2 or len(texts) < 4:
        model = fit_centroid(examples)
        model["note"] = "too few labels/examples for logistic — centroid fallback"
        return model
    # The fitted sklearn objects are NOT JSON-safe; keep them in-process only.
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression

    vec = TfidfVectorizer(token_pattern=r"[\w\u0980-\u09ff]+", lowercase=True)
    x = vec.fit_transform(texts)
    clf = LogisticRegression(max_iter=500)
    clf.fit(x, labels)
    return {"kind": "logistic", "labels": sorted(set(labels)), "_vectorizer": vec, "_clf": clf}


def predict_logistic(model: dict[str, Any], text: str) -> tuple[str, float]:
    """Predict with a model from fit_logistic(). Falls back to centroid math
    for centroid models."""
    if model.get("kind") != "logistic" or "_clf" not in model:
        return predict(model, text)
    try:
        vec, clf = model["_vectorizer"], model["_clf"]
        proba = clf.predict_proba(vec.transform([text or ""]))[0]
        i = int(proba.argmax())
        return str(clf.classes_[i]), round(float(proba[i]), 3)
    except Exception:  # noqa: BLE001
        return predict(model, text)


# ── LoRA hook (Phase 6: PC-only, later) ──────────────────────────────────────

def lora_hook() -> dict[str, Any]:
    """Documented hook only — LoRA training is NOT implemented here (Phase 6
    says: PC-only, once a month/quarter, adapter file sent to the phone).
    Any future PC trainer should write its adapter path + base model here so
    the server can advertise it without ever training on-device."""
    return {"status": "not_implemented", "where": "owner PC only, later",
            "adapter_path": None, "base_model": None,
            "note": "LoRA adapters are trained on the owner's PC from approved examples, never on the phone or the free server."}
