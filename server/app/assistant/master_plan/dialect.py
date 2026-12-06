"""Plan §20 — Hybrid Dialect Engine: Sylheti / standard Bangla / English.

wa_teach.py already holds the owner's 38+ word Sylheti glossary used for
*reading*. This module is the routing layer on top:

* detect(): is a text Sylheti, standard Bangla, Banglish or English?
  (script share + Sylheti marker words from the plan's own examples and
  common Sylheti vocabulary; the owner's glossary can extend it.)
* profile_for(): the language the secretary should *speak* to a contact
  (§20.3) — Sylheti warmth for family/Sylheti contacts, polished Bangla
  for business/social, English for corporate/foreign — unless the
  contact has an explicit saved language, which always wins.
* stt_hint(): which STT path a voice note should take (§20.1–20.2):
  paid streaming engines only when switched on; otherwise Groq Whisper
  with a Gemini meaning-recovery pass for Sylheti.
"""
from __future__ import annotations

import re
from typing import Any

from . import switches

_BN_CHAR = re.compile("[\u0980-\u09ff]")
_LATIN = re.compile(r"[A-Za-z]")

# Sylheti marker words (plan §20.2 examples + common Sylheti usage).
SYLHETI_MARKERS = {
    "কিতা", "কাইল", "ইতা", "অইব", "অইছে", "করমু", "যাইমু", "আইমু", "খাইমু",
    "ভালা", "বালা", "এখান", "হখল", "হকল", "তুমি", "আফনে", "আপনে", "কেনে",
    "এনে", "হেনে", "উবা", "নানি", "দাদা", "খালা", "ফুয়া", "ফুড়ি", "বইন",
    "গেছি", "আইছি", "খাইছি", "দিছি", "লইছি", "পারমু", "দিমু", "নিমু",
}
_BANGLISH_MARKERS = {"kita", "kail", "ita", "oibo", "vala", "bala", "khaiso"}


def detect(text: str | None, extra_markers: set[str] | None = None) -> str:
    """'sylheti' | 'bangla' | 'banglish' | 'english' | 'mixed'."""
    t = (text or "").strip()
    if not t:
        return "bangla"
    letters = [c for c in t if c.isalpha()]
    if not letters:
        return "bangla"
    bn_share = sum(1 for c in letters if _BN_CHAR.match(c)) / len(letters)
    words = re.findall(r"[^\s,.!?;:'\"()]+", t.lower())
    markers = SYLHETI_MARKERS | (extra_markers or set())
    syl_hits = sum(1 for w in words if w in markers or w in _BANGLISH_MARKERS)
    if bn_share >= 0.4:
        return "sylheti" if syl_hits >= 1 else "bangla"
    if bn_share >= 0.1:
        return "mixed"
    if syl_hits >= 1:
        return "sylheti"  # Banglish-written Sylheti
    latin_words = [w for w in words if _LATIN.search(w)]
    banglish = {"ami", "tumi", "apni", "kemon", "achen", "ache", "khabar", "bhai", "kal", "aj", "ekhon", "kothay"}
    if sum(1 for w in latin_words if w in banglish) >= 1:
        return "banglish"
    return "english"


def profile_for(contact: dict[str, Any] | None, cfg: dict[str, Any] | None = None) -> dict[str, str]:
    """The voice/language profile to use *with this person* (§20.3)."""
    c = contact or {}
    saved = str(c.get("language") or "").strip().lower()
    if saved in ("sylheti", "bangla", "english", "banglish"):
        return {"language": saved, "source": "contact"}
    category = str(c.get("category") or "")
    if c.get("is_family") or category in ("family", "relative") or c.get("sylheti"):
        return {"language": "sylheti", "source": "family_default"}
    if category in ("business", "office", "official", "partner", "service"):
        return {"language": "english" if c.get("foreign") else "bangla", "source": "business_default"}
    return {"language": "bangla", "source": "default"}


def stt_hint(language: str, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Which STT engine order + whether a meaning-recovery pass is needed."""
    from .ai_routing import stt_order

    order = stt_order(cfg)
    return {"order": order, "meaning_recovery": language == "sylheti",
            "note": "সিলেটি হলে Gemini অর্থ-উদ্ধার স্তর চলবে" if language == "sylheti" else ""}
