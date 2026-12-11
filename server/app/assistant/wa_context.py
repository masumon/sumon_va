"""Dual-Context Architecture & Context Firewall for ABO Enterprise WhatsApp AI Brain.

Strictly separates PERSONAL vs BUSINESS vs MIXED vs UNKNOWN communication contexts so that:
- Personal/family/friend/religious chats NEVER leak ABO Enterprise shop pitches, catalog prices, or ERP data.
- Business/client chats NEVER leak personal/family emotional notes or private life details.
- Mixed contacts (someone who is both known personally AND does business) evaluate each message's active intent,
  defaulting conservatively when ambiguous or asking a polite clarification.
- Consistent assistant identity name is always resolved from configuration (`assistant_name`).
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

CONTEXT_PERSONAL = "PERSONAL"
CONTEXT_BUSINESS = "BUSINESS"
CONTEXT_MIXED = "MIXED"
CONTEXT_UNKNOWN = "UNKNOWN"

VALID_CONTEXTS = (CONTEXT_PERSONAL, CONTEXT_BUSINESS, CONTEXT_MIXED, CONTEXT_UNKNOWN)

PERSONAL_CATEGORIES = frozenset({"family", "sibling", "paternal", "maternal", "inlaw", "relative", "friend", "personal", "religious", "social", "expat"})
BUSINESS_CATEGORIES = frozenset({"business", "partner", "office", "service", "finance", "official"})

_BUSINESS_INTENT_RE = re.compile(
    r"(?:#abo[-_]?\d+|দাম\s*কত|কত\s*টাকা|অর্ডার|ডেলিভারি|প্রিন্ট|ব্যানার|ভিজিটিং\s*কার্ড|ফটোকপি|"
    r"ওয়েবসাইট|ওয়েবসাইট|সফটওয়্যার|সফটওয়্যার|পাসপোর্ট|ভিসা|এনআইডি|কোটেশন|ইনভয়েস|ইনভয়েস|পার্সেল|"
    r"order|booking|delivery|price|quote|invoice|printing|banner|website|software|stock)",
    re.I,
)
_PERSONAL_INTENT_RE = re.compile(
    r"(?:কেমন\s*আছ|কেমন\s*আছেন|দাওয়াত|দাওয়াত|বাসায়|বাসায়|আম্মা|আব্বা|আম্মু|আব্বু|দোয়া|দোয়া|"
    r"হাসপাতাল|অসুস্থ|জানাজা|ইন্তেকাল|নামাজ|ভালো\s*থাক|খেয়েছ|খেয়েছ|বাড়ি|বাড়ি|"
    r"how\s*are\s*you|family|pray|sick|hospital)",
    re.I,
)


@dataclass(frozen=True)
class ContextDecision:
    context_type: str       # PERSONAL | BUSINESS | MIXED | UNKNOWN
    contact_default: str    # inferred from contact profile/category/tags
    message_signal: str     # inferred from current message text
    allow_business_facts: bool
    allow_personal_memory: bool
    reason: str


def assistant_display_name(cfg: dict[str, Any] | None, lang: str = "bn", *, fallback: str = "সহকারী") -> str:
    """Resolve one canonical assistant display name across prompt, persona, greeting, and UI."""
    c = cfg or {}
    if lang == "en":
        return str(c.get("assistant_name_en") or c.get("assistant_name") or "AI Assistant").strip()
    return str(c.get("assistant_name") or c.get("assistant_name_bn") or fallback).strip()


def resolve_context(
    *,
    contact: Any,
    text: str,
    category: str = "",
    kind: str = "other",
) -> ContextDecision:
    """Determine strict message context (`PERSONAL` | `BUSINESS` | `MIXED` | `UNKNOWN`) and memory firewall rules."""
    prof = getattr(contact, "profile", None)
    if not isinstance(prof, dict):
        prof = {}

    explicit_ctx = str(prof.get("context_type") or "").upper().strip()
    cat = (category or getattr(contact, "category", None) or "").lower().strip()
    is_family = bool(getattr(contact, "is_family", False))
    tags = getattr(contact, "tags", None) or []
    has_client_tag = any(
        isinstance(t, dict) and any(k in str(t.get("label", "")).lower() for k in ("client", "customer", "ক্লায়েন্ট", "গ্রাহক", "কাস্টমার"))
        for t in tags
    )

    if explicit_ctx in (CONTEXT_PERSONAL, CONTEXT_BUSINESS, CONTEXT_MIXED):
        contact_default = explicit_ctx
    elif is_family or cat in PERSONAL_CATEGORIES:
        contact_default = CONTEXT_MIXED if has_client_tag else CONTEXT_PERSONAL
    elif has_client_tag or cat in BUSINESS_CATEGORIES or getattr(contact, "is_vip", False):
        contact_default = CONTEXT_BUSINESS
    else:
        contact_default = CONTEXT_UNKNOWN

    t = (text or "").strip()
    has_biz = bool(_BUSINESS_INTENT_RE.search(t)) or kind in ("work", "update")
    has_per = bool(_PERSONAL_INTENT_RE.search(t))

    if has_biz and has_per:
        msg_signal = CONTEXT_MIXED
    elif has_biz:
        msg_signal = CONTEXT_BUSINESS
    elif has_per:
        msg_signal = CONTEXT_PERSONAL
    else:
        msg_signal = CONTEXT_UNKNOWN

    # Firewall combination: explicit MIXED contact switches cleanly by message signal.
    # This MUST agree with wa_brain.shop_context (M021): shop/catalog facts need
    # BOTH a business side AND a shop question in this very message. A personal
    # contact never gets shop facts, whatever the message asks, and a business
    # contact talking about something personal gets none either.
    if contact_default == CONTEXT_PERSONAL:
        if msg_signal == CONTEXT_BUSINESS and not is_family:
            final_ctx = CONTEXT_MIXED
            allow_biz, allow_per = False, True
            reason = "ব্যক্তিগত পরিচিতি — বার্তায় ব্যবসার প্রসঙ্গ থাকলেও ক্যাটালগের তথ্য দেওয়া হয় না (দামের প্রশ্ন মালিকের কাছে ধরা হয়)"
        else:
            final_ctx = CONTEXT_PERSONAL
            allow_biz, allow_per = False, True
            reason = "ব্যক্তিগত/পারিবারিক কনটেক্সট — ব্যবসায়িক ক্যাটালগ সম্পূর্ণ আলাদা রাখা হয়েছে"
    elif contact_default == CONTEXT_BUSINESS:
        if msg_signal == CONTEXT_PERSONAL and not has_biz:
            # Business client asking after health/wellbeing stays courteous without personal memory dump —
            # and without shop facts either: this message is personal, not a shop question.
            final_ctx = CONTEXT_BUSINESS
            allow_biz, allow_per = False, False
            reason = "ব্যবসায়িক পরিচিতি হলেও এই বার্তা ব্যক্তিগত — ক্যাটালগের তথ্য দেওয়া হবে না"
        else:
            final_ctx = CONTEXT_BUSINESS
            allow_biz, allow_per = True, False
            reason = "ব্যবসায়িক/অফিশিয়াল কনটেক্সট — ব্যক্তিগত স্মৃতি বিচ্ছিন্ন"
    elif contact_default == CONTEXT_MIXED:
        if msg_signal == CONTEXT_PERSONAL:
            final_ctx = CONTEXT_PERSONAL
            allow_biz, allow_per = False, True
            reason = "মিশ্র পরিচিতি — এই বার্তা ব্যক্তিগত বিষয়ের"
        elif msg_signal == CONTEXT_BUSINESS:
            final_ctx = CONTEXT_BUSINESS
            allow_biz, allow_per = True, False
            reason = "মিশ্র পরিচিতি — এই বার্তা ব্যবসার বিষয়ের"
        else:
            final_ctx = CONTEXT_MIXED
            allow_biz, allow_per = False, True
            reason = "মিশ্র পরিচিতি — এই বার্তায় ব্যবসার প্রসঙ্গ নেই, তাই ক্যাটালগের তথ্য দেওয়া হবে না"
    else:
        # UNKNOWN contact: infer from message signal, never leak unverified personal data
        if msg_signal == CONTEXT_BUSINESS:
            final_ctx = CONTEXT_BUSINESS
            allow_biz, allow_per = True, False
            reason = "নতুন বার্তায় কাজ/অর্ডারের প্রসঙ্গ"
        elif msg_signal == CONTEXT_PERSONAL:
            final_ctx = CONTEXT_PERSONAL
            allow_biz, allow_per = False, False
            reason = "অপরিচিত ব্যক্তিগত শুভেচ্ছা/বার্তা — ব্যবসায়িক পিচ বন্ধ"
        else:
            final_ctx = CONTEXT_UNKNOWN
            allow_biz, allow_per = False, False
            reason = "কনটেক্সট এখনো অস্পষ্ট — নিরাপদ সাধারণ ভদ্র উত্তর"

    return ContextDecision(
        context_type=final_ctx,
        contact_default=contact_default,
        message_signal=msg_signal,
        allow_business_facts=allow_biz,
        allow_personal_memory=allow_per,
        reason=reason,
    )
