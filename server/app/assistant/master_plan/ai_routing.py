"""Plan §2 — the free-AI "dream team": which provider does which job.

The AI Hub (ai_hub.py) already fails over between every connection the
owner added. What it did not know is the plan's *job split*, so a slow or
quota-tight provider could be tried first for the wrong kind of work.
This module is that split, as data + two small helpers:

* PROVIDER_ORDER — per plan-task, the providers to prefer (all free first;
  SambaNova/Mistral stay out of the default order per the plan's tip,
  because their free tiers ask for payment — the owner can still pin them
  per task in the AI Hub prefs, which always wins over this table).
* HUB_TASK_ORDER — the same idea expressed for ai_hub's own task names;
  ai_hub._candidates uses it to order its candidate list.

STT order (§2 row 3 + §20): Groq Whisper first, Gemini audio second;
Soniox / Sarvam slot in *before* Whisper only when the owner switches
them on and adds a key (they are paid — switches.soniox_stt/sarvam_stt).
"""
from __future__ import annotations

from typing import Any

from . import switches

# plan task -> providers in preference order (free tiers, 2026 plan table)
PROVIDER_ORDER: dict[str, tuple[str, ...]] = {
    "fast_chat": ("cerebras", "groq", "cloudflare", "openrouter", "gemini", "github"),
    "decision": ("cerebras", "groq", "cloudflare", "openrouter", "gemini"),
    "bangla_roleplay": ("gemini", "github", "cohere", "openrouter"),
    "vision_ocr": ("gemini", "github", "openrouter"),
    "privacy_safe": ("cloudflare", "local"),
    "writing": ("gemini", "github", "cohere", "openrouter", "cerebras"),
    "translate": ("gemini", "cohere", "github", "openrouter"),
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
    out.append("gemini_audio")  # the hub's existing audio path is the backup
    return out
