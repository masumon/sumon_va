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
import unicodedata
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
# N8 (2026-12-17): words mined from real Sylheti speech transcripts (Ben-10 corpus, train split:
# Sylhet + Habiganj vs eight other districts) — each is common in Sylheti and rare elsewhere.
# Topic words (সিলেট, লন্ডন) and standard-Bangla words (তারা, বাদে, বড়ো) are left out on purpose.
SYLHETI_MINED = {
    "কিতা", "কিতার", "কিলা", "কিলাখান", "কিরখম", "ইরখম", "এখটা", "এখটু", "এখজন", "এখদিন", "এখবারে",
    "আরেখটা", "অনেখ", "নায়", "লাগি", "ইতা", "ইটা", "ইটার", "ইগু", "ইগুলা", "ওগু", "অগু", "ইলা",
    "যেতা", "সবতা", "কুছতা", "কুনু", "অখন", "ওখন", "তাইন", "তান", "তাইর", "তারার", "তারারে", "এরার",
    "এরারে", "আফনে", "আফনের", "আফনার", "আফনারা", "আফনেরার", "খরি", "খরে", "খরা", "খরো", "খরার",
    "খরিয়া", "খইরা", "খরছি", "খরছে", "খরছো", "খরতাম", "খরতে", "খরতো", "খরতা", "খরতায়", "খরলাম",
    "খরলো", "খরলে", "খরমু", "খরবো", "খরের", "খররাম", "খরোইন", "খরছোইন", "খরছিলাম", "খইতাম",
    "খইলাম", "খইছে", "খইছি", "খইন", "খইয়া", "খইরাম", "খইছোইন", "খইনছাইন", "খউছান", "খওছান",
    "ওইলো", "ওইলে", "ওইয়া", "ওইবো", "ওইছি", "ওইতাছে", "অখন", "তাকি", "তাখি", "তাখে", "তাখলে",
    "তাখতো", "থাখে", "ইখানো", "ইখান", "ইকান", "ইসময়", "খেনে", "খেউ", "টেখা", "টেখার", "খারণ",
    "খারণে", "খারন", "খারাফ", "খাছে", "খাজ", "ফয়লা", "ফারমু", "ফারছি", "ফারতাম", "আছোইন", "আছলাম",
    "আছলো", "আছলা", "আইছোইন", "গেছোইন", "দিছোইন", "বুচ্ছোনি", "যাইমু", "বাক্কা", "দিনখাল",
    "সখালে", "ইচ্চা", "ছিন্তা", "বালাও", "বালাউ", "লাখান", "এখলগে", "অউত্তো", "ওত্তো",
}
SYLHETI_MARKERS |= SYLHETI_MINED
# Also said in Kishoreganj/Mymensingh/Chittagong speech, so one of them alone is not proof
# (measured on the same corpus: these caused most non-Sylhet lines to read as Sylheti).
SHARED_EASTERN = {"অইছে", "ভালা", "বালা", "এনে", "হেনে", "করমু", "দিমু", "পারমু", "অইব", "আপনে", "কাইল"}
# Sylheti honorific verb ending written with a full vowel: কইছইন, আইছোইন, খাইছইন, গেছইন.
# Standard spelling writes -িন with the vowel sign (দিন, প্রোটিন), so this does not touch it.
_HONORIFIC_VERB = re.compile("[ছলরব][োু]?ইন$")


def _honorific(w: str) -> bool:
    """কইছইন / খাইলোইন yes; লাইন / অনলাইন / চাইন no (a vowel sign before ই = ordinary word)."""
    return len(w) >= 4 and bool(_HONORIFIC_VERB.search(w))
_BANGLISH_MARKERS = {"kita", "kail", "ita", "oibo", "vala", "bala", "khaiso"}


def detect(text: str | None, extra_markers: set[str] | None = None) -> str:
    """'sylheti' | 'bangla' | 'banglish' | 'english' | 'mixed'."""
    t = unicodedata.normalize("NFC", (text or "").strip())  # য়/ড় typed as two code points still match
    if not t:
        return "bangla"
    letters = [c for c in t if c.isalpha()]
    if not letters:
        return "bangla"
    bn_share = sum(1 for c in letters if _BN_CHAR.match(c)) / len(letters)
    words = re.findall(r"[^\s,.!?;:'\"()]+", t.lower())
    markers = SYLHETI_MARKERS | (extra_markers or set())
    seen = set(words)
    # A word shared with other eastern dialects counts half; the owner's own glossary words count full.
    syl_hits = sum(0.5 if (w in SHARED_EASTERN and w not in (extra_markers or set())) else 1
                   for w in seen if w in markers or w in _BANGLISH_MARKERS)
    syl_hits += sum(1 for w in seen if w not in markers and _honorific(w))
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


# ── Per-person language, learned from their own messages (owner 2026-12-16) ──────────────
# "প্রতিটা চ্যাট দেখে বুঝবে কে সিলেটি, কে বাংলা, কে ইংরেজি — সেটাই তার ডিফল্ট ভাষা।"
# Every incoming message adds one vote; the owner's own choice (profile card) always wins.
# Only clearly-Sylheti words count as Sylheti here: SYLHETI_MARKERS also holds everyday
# Bangla words (তুমি, দাদা, খালা…), which would label ordinary Bangla writers as Sylheti.
_COMMON_BANGLA = {"তুমি", "দাদা", "খালা", "নানি", "বইন", "এখান", "গেছি", "দিছি", "খাইছি", "আইছি", "লইছি"}
STRONG_SYLHETI = (SYLHETI_MARKERS - _COMMON_BANGLA) | _BANGLISH_MARKERS
_VOTE_CAP = 30  # older votes are halved past this, so a person's recent habit counts most
LANGS = ("sylheti", "bangla", "english")


def vote_for(text: str | None) -> str:
    """One message's vote: 'sylheti' | 'bangla' | 'english', or '' when it says too little."""
    t = unicodedata.normalize("NFC", (text or "").strip())
    words = re.findall(r"[^\s,.!?;:'\"()]+", t.lower())
    if len(words) < 2:  # "ok", "hmm", a lone emoji: no signal
        return ""
    kind = detect(t)
    if kind == "sylheti":
        strong = any((w in STRONG_SYLHETI and w not in SHARED_EASTERN) or _honorific(w) for w in words)
        return "sylheti" if strong else "bangla"
    return {"bangla": "bangla", "banglish": "bangla", "english": "english"}.get(kind, "")


def learn(profile: dict[str, Any] | None, text: str | None) -> dict[str, Any]:
    """A copy of `profile` with this message's vote added under 'lang_seen'."""
    prof = dict(profile or {})
    v = vote_for(text)
    if not v:
        return prof
    seen = {k: int(n) for k, n in (prof.get("lang_seen") or {}).items() if k in LANGS}
    seen[v] = seen.get(v, 0) + 1
    if sum(seen.values()) > _VOTE_CAP:
        seen = {k: n // 2 for k, n in seen.items()}
        seen[v] = max(seen.get(v, 0), 1)
    prof["lang_seen"] = seen
    return prof


def learned_language(profile: dict[str, Any] | None) -> str:
    """'sylheti' | 'bangla' | 'english' from the votes, '' until there are at least 3.
    Sylheti speakers write many plain-Bangla lines too, so a quarter of Sylheti lines is enough."""
    seen = (profile or {}).get("lang_seen") or {}
    syl, bn, en = (int(seen.get(k, 0)) for k in LANGS)
    total = syl + bn + en
    if total < 3:
        return ""
    if syl >= 1 and syl * 4 >= total:
        return "sylheti"
    if en * 10 >= total * 6:
        return "english"
    return "bangla"
