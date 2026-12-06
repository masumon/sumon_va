"""Plan §2 — the free-AI "dream team": which provider does which job.

The AI Hub (ai_hub.py) already fails over between every connection the
owner added. What it did not know is the plan's *job split*, so a slow or
quota-tight provider could be tried first for the wrong kind of work.
This module is that split, as data + two small helpers:

* PROVIDER_ORDER — per plan-task, the providers to prefer (all free first;
  SambaNova/Mistral stay out of the default order per the plan's tip,
  because their free tiers ask for payment — the owner can still pin them
  per task in the AI Hub prefs, which always wins over this table).
  GitHub Models is NOT listed anywhere: the vendor retired the service
  (2026-07-30), so it must never be preferred or recommended again (its
  registry entry stays in ai_providers for saved connections to fail safe).
* HUB_TASK_ORDER — the same idea expressed for ai_hub's own task names.
  Since the 2026-12-06 AI-layer audit, ai_hub._candidates treats this table
  only as a cold-start seed for models with no measured track record; the
  hub's measured ranking (score + success rate + speed) is primary.

STT order (§2 row 3 + §20): Groq Whisper first, Cloudflare Whisper (free,
inside the owner's existing Cloudflare connection) next, Gemini audio
last; Soniox / Sarvam slot in *before* Whisper only when the owner
switches them on and adds a key (they are paid — switches.soniox_stt /
sarvam_stt).
"""
from __future__ import annotations

from typing import Any

from . import switches

# plan task -> providers in preference order (free tiers, 2026 plan table)
PROVIDER_ORDER: dict[str, tuple[str, ...]] = {
    "fast_chat": ("cerebras", "groq", "cloudflare", "openrouter", "gemini"),
    "decision": ("cerebras", "groq", "cloudflare", "openrouter", "gemini"),
    "bangla_roleplay": ("gemini", "cohere", "openrouter"),
    "vision_ocr": ("gemini", "zai", "openrouter"),
    "privacy_safe": ("cloudflare", "local"),
    "writing": ("gemini", "cohere", "openrouter", "cerebras"),
    "translate": ("gemini", "cohere", "openrouter"),
    "json": ("cerebras", "groq", "gemini", "openrouter"),
}

# ai_hub task -> provider preference (subset of PROVIDER_ORDER by hub name)
HUB_TASK_ORDER: dict[str, tuple[str, ...]] = {
    "chat": PROVIDER_ORDER["fast_chat"],
    "vision": PROVIDER_ORDER["vision_ocr"],
    "writing": PROVIDER_ORDER["writing"],
    "translate": PROVIDER_ORDER["translate"],
    "json": PROVIDER_ORDER["json"],
}


def order_for(task: str, cfg: dict[str, Any] | None = None) -> tuple[str, ...]:
    if not switches.is_on("task_ai_routing", cfg):
        return ()
    return PROVIDER_ORDER.get(task) or HUB_TASK_ORDER.get(task) or ()


def rank_of(provider: str, task: str, cfg: dict[str, Any] | None = None) -> int:
    """Lower = try earlier. Unknown providers sort after every listed one."""
    order = order_for(task, cfg)
    try:
        return order.index(provider)
    except ValueError:
        return len(order) + 1


def stt_order(cfg: dict[str, Any] | None = None) -> list[str]:
    """Speech-to-text engines in the order to try them (§2 + §20)."""
    out: list[str] = []
    if switches.is_on("soniox_stt", cfg):
        out.append("soniox")
    if switches.is_on("sarvam_stt", cfg):
        out.append("sarvam")
    if switches.is_on("groq_whisper_stt", cfg):
        out.append("groq_whisper")
    out.append("cloudflare_whisper")  # free; self-skips when no Cloudflare connection exists
    out.append("gemini_audio")  # the hub's existing audio path is the backup
    return out


# ── Topic-based model routing (Phase 2 — NO political category per owner rule) ──

TOPIC_ORDER: dict[str, tuple[str, ...]] = {
    "religious": ("gemini", "cohere", "openrouter", "cerebras"),
    "business": ("cerebras", "groq", "gemini", "openrouter", "chutes"),
    "family": ("gemini", "cohere", "openrouter"),
    "urgent": ("cerebras", "groq", "gemini", "cloudflare"),
    "general": ("cerebras", "groq", "cloudflare", "openrouter", "gemini", "chutes"),
}

_TOPIC_PATTERNS: tuple[tuple[str, str], ...] = (
    ("urgent", r"(জরুরি|এমারজেন্সি|হাসপাতাল|অসুস্থ|এক্সিডেন্ট|urgent|emergency|hospital)"),
    ("religious", r"(নামাজ|দোয়া|মসজিদ|ওয়াজ|হাদিস|কুরআন|রোজা|ইফতার|যাকাত|জুম্মা|islamic|prayer)"),
    ("family", r"(আম্মা|আব্বা|স্ত্রী|বউ|বাসা|পরিবার|ছেলে|মেয়ে|family|wife|mom|dad)"),
    ("business", r"(দাম|অর্ডার|ডেলিভারি|বিকাশ|নগদ|ইনভয়েস|প্রিন্ট|ব্যানার|অফিস|price|order|invoice|delivery)"),
)


def classify_topic(text: str, *, is_family: bool = False) -> str:
    """Classify message topic (religious / business / family / urgent / general). Political excluded."""
    import re

    s = (text or "").strip()
    if is_family and not re.search(_TOPIC_PATTERNS[0][1], s, re.I):
        return "family"
    for topic, pat in _TOPIC_PATTERNS:
        if re.search(pat, s, re.I):
            return topic
    return "general"


def order_for_topic(topic: str, task: str = "chat", cfg: dict[str, Any] | None = None) -> tuple[str, ...]:
    """Extend task routing with topic preference (free-first, never breaks pinned models)."""
    if not switches.is_on("task_ai_routing", cfg):
        return ()
    return TOPIC_ORDER.get(topic) or order_for(task, cfg)
