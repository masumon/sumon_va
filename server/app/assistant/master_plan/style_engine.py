"""Plan §12 — Digital Twin Style Engine.

wa_ai._clone_dna_block already injects the owner's saved style DNA into
drafts. This module is the measurement + safety layer the plan asks for
on top of it:

* fingerprint(): measure the owner's own sent messages — median length,
  short-message share, emoji use + favourites, punctuation habits and the
  Bangla-script vs Banglish mix — and keep up to 8 real examples.
* anti_ai_tell(): a deterministic, fail-open pass over *outbound* replies
  that strips robotic tells (long em/en dashes, mechanical flattery,
  stiff stock phrases) before a reply leaves. Owner's own dictated text
  is never passed through this.
* gate(): confidence-gated sending (§12.5) — a reply below the threshold
  becomes a draft for the owner instead of being sent.
* graduate(): the 3-tier rule graduation (§12.3) — a correction the owner
  makes once is a memory (recall), repeatedly a pinned rule, and after
  the 3rd time a hard rule (hook).
"""
from __future__ import annotations

import re
import statistics
from collections import Counter
from typing import Any

_BN = re.compile(r"[\u0980-\u09ff]")
_EMOJI = re.compile(
    "[\U0001F300-\U0001FAFF☀-➿❤⭐⭕]")
_PUNCT = (".", "।", "?", "!", ",", "…")


def fingerprint(messages: list[str], examples: int = 8) -> dict[str, Any]:
    """Micro-style fingerprint of the owner's own messages (§12.1)."""
    msgs = [m.strip() for m in messages if m and m.strip()]
    if not msgs:
        return {"count": 0, "medianChars": 0, "shortPct": 0, "emojiPct": 0,
                "topEmojis": [], "banglaPct": 0, "banglishPct": 0, "punct": {}, "examples": []}
    lengths = [len(m) for m in msgs]
    emojis: Counter[str] = Counter()
    with_emoji = 0
    bangla = banglish = 0
    punct: Counter[str] = Counter()
    for m in msgs:
        found = _EMOJI.findall(m)
        if found:
            with_emoji += 1
            emojis.update(found)
        letters = [c for c in m if c.isalpha()]
        if letters:
            bn_share = sum(1 for c in letters if _BN.match(c)) / len(letters)
            if bn_share >= 0.5:
                bangla += 1
            elif bn_share <= 0.1:
                banglish += 1
        for p in _PUNCT:
            if p in m:
                punct[p] += 1
    n = len(msgs)
    return {
        "count": n,
        "medianChars": int(statistics.median(lengths)),
        "shortPct": round(100 * sum(1 for x in lengths if x <= 40) / n),
        "emojiPct": round(100 * with_emoji / n),
        "topEmojis": [e for e, _ in emojis.most_common(5)],
        "banglaPct": round(100 * bangla / n),
        "banglishPct": round(100 * banglish / n),
        "punct": dict(punct.most_common()),
        "examples": msgs[:examples],
    }


# Robotic stock phrases that make a reply sound machine-written (BN + EN).
_TELLS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\s*[—–]\s*"), ", "),
    (re.compile(r"(?i)\bas an ai( language model)?\b[^.।]*[.।]?\s*"), ""),
    (re.compile(r"(?i)\bi hope this (message )?finds you well[.।]?\s*"), ""),
    (re.compile(r"আশা করি (আপনি )?ভালো আছেন[।.]?\s*"), ""),
    (re.compile(r"(?i)\bplease do not hesitate to\b"), "নির্দ্বিধায়"),
    (re.compile(r"(?i)\bfurthermore,\s*"), ""),
    (re.compile(r"(?i)\bmoreover,\s*"), ""),
]


def anti_ai_tell(text: str | None) -> str:
    """Strip AI tells from an outbound reply. Fail-open: any error or an
    empty result returns the original text untouched (§12.2)."""
    if not text:
        return text or ""
    try:
        out = text
        for pat, repl in _TELLS:
            out = pat.sub(repl, out)
        out = re.sub(r"[ \t]{2,}", " ", out).strip()
        return out or text
    except Exception:  # noqa: BLE001 — the filter must never block a reply
        return text


def gate(reply: str, confidence: float, threshold: float = 0.6) -> dict[str, Any]:
    """§12.5 — send, or hold as a draft for the owner to approve?"""
    conf = max(0.0, min(1.0, float(confidence)))
    if not (reply or "").strip():
        return {"action": "draft", "confidence": conf, "reason": "empty"}
    if conf < threshold:
        return {"action": "draft", "confidence": conf, "reason": "low_confidence"}
    return {"action": "send", "confidence": conf, "reason": ""}


def graduate(corrections: dict[str, int], topic: str) -> str:
    """§12.3 — record one owner correction of `topic`; return its tier.

    recall (1st) -> pinned (2nd) -> hook (3rd and beyond, a hard rule).
    The caller persists `corrections` (e.g. in wa_config teach rules).
    """
    n = int(corrections.get(topic, 0)) + 1
    corrections[topic] = n
    return "recall" if n == 1 else "pinned" if n == 2 else "hook"


def chunk_reply(text: str, max_len: int = 220, max_bubbles: int = 3) -> list[str]:
    """§12.4 — split a long reply into a few human-sized bubbles."""
    text = (text or "").strip()
    if len(text) <= max_len:
        return [text] if text else []
    parts = re.split(r"(?<=[।.!?])\s+", text)
    bubbles: list[str] = []
    cur = ""
    for p in parts:
        if cur and len(cur) + 1 + len(p) > max_len:
            bubbles.append(cur)
            cur = p
        else:
            cur = f"{cur} {p}".strip()
    if cur:
        bubbles.append(cur)
    return bubbles[:max_bubbles]
