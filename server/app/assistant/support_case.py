"""N1 (SUMONIX final plan) — return / refund / exchange / warranty / demo / complaint as a "support case".

Same pattern as shop_chat (orders): a customer's wish opens a case on the person's profile (72 h), no new table.
  * open   — the rule brain sees the wish; the owner gets ONE task + a normal notification per case.
  * guide  — while the case is open the AI is told what to collect (order, date, item, the problem, a photo) and that
             the owner decides: never promise or report a refund, exchange, repair or demo time on its own.
  * guard  — any reply that claims such a thing is done ("রিফান্ড হয়ে গেছে", "টাকা ফেরত পাঠানো হয়েছে", "demo confirmed")
             is held as a draft for the owner, whoever wrote it. Nothing is ever written into ABO.
Family/private chats and senders nobody reads never enter any of this.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

CASE_KEY = "support_case"
CASE_OPEN_FOR = timedelta(hours=72)

KINDS: dict[str, tuple[str, re.Pattern[str]]] = {
    "refund": ("রিফান্ড/টাকা ফেরত", re.compile(
        r"রিফান্ড|টাকা\s*ফেরত|ফেরত\s*(দিতে|দিয়ে|চাই)|রিটার্ন|return\s*(korte|korbo|chai|the|it|this|policy)|refund|money\s*back|ferot", re.I)),
    "exchange": ("পণ্য বদল", re.compile(
        r"এক্সচেঞ্জ|বদল(ে|িয়ে)?\s*(দিন|দেন|চাই|করতে)|পাল্টে|exchange|replace(ment)?|bodle|"
        r"বদলাই(য়া|য়া)?\s*(দিবা|দিবায়|দেও|দেউক্কা|দিতা|দিবেন|দেন)|বদলি\s*(দিবা|দিবায়|দেন|চাই|খরি|করি)|"
        r"চেঞ্জ\s*(করে|কইরা|খরিয়া|খরি)?\s*(দিন|দেন|দিবা|দিবায়|চাই)", re.I)),
    "warranty": ("ওয়ারেন্টি/মেরামত", re.compile(r"ওয়ারেন্টি|ওয়ারেন্টি|গ্যারান্টি|মেরামত|সার্ভিসিং|warrant|guarantee|repair", re.I)),
    "demo": ("ডেমো/মিটিং", re.compile(r"ডেমো|demo\b|ডেমোনস্ট্রেশন|presentation|প্রেজেন্টেশন", re.I)),
    "complaint": ("অভিযোগ/সমস্যা", re.compile(
        r"অভিযোগ|নষ্ট\s*(পণ্য|এসেছে|ছিল|আছে)|ভাঙা\s*(এসেছে|পেয়েছি)|কাজ\s*করছে\s*না|চলছে\s*না|ভুল\s*পণ্য|complain|defect|damaged|broken|not\s*working|"
        r"(নষ্ট|খারাপ|ভাঙ্গি|ভাইঙ্গা)\s*(অই|হই|হয়ে|হয়ে|ওই)\s*(গেছে|গেছে|গেছিগি|গেছেগি)|কাম\s*(করে|খরে|করের|খরের)\s*না|চলের\s*না|চলে\s*না", re.I)),
}
# "Is there a warranty?" / "what is the return policy?" — a question about the rule, not a case of one's own.
_POLICY_Q = re.compile(r"পলিসি|নীতি|নিয়ম|নিয়ম|policy|আছে\s*(নিকি|কিনা|নি|কি|কী)(?![ঀ-৿\w])|থাকে\s*(নি|কি|কী)|দেওয়া\s*যায়|দেওয়া\s*যায়|করা\s*যায়|"
                       r"কত\s*দিনের|কয়\s*দিনের|কয়\s*দিনের|is\s*there|do\s*you\s*(give|offer|have)", re.I)
_OWN_PROBLEM = re.compile(r"আমার|আমি|চাই|নষ্ট|ভাঙা|ভাঙ্গা|খারাপ|কাজ\s*কর|কাম\s*কর|অর্ডার\s*#|#\s*[A-Z]{2,5}[-_]?\d|\bmy\b|\bI\s", re.I)
_ORDER = ("refund", "exchange", "warranty", "complaint", "demo")  # first hit in this order wins

# A reply that says the thing is DONE — only the owner may say that, after it really happened.
CLAIMS_DONE = re.compile(
    r"(রিফান্ড|টাকা\s*ফেরত)\s*(দেওয়া|দেয়া|পাঠানো|করা)?\s*(হয়ে\s*গেছে|হয়েছে|সম্পন্ন|অনুমোদিত|মঞ্জুর)|"
    r"রিফান্ড\s*(অনুমোদন|মঞ্জুর)\s*(করা\s*)?হয়েছে|"
    r"(পণ্য\s*)?(বদলে|এক্সচেঞ্জ\s*করে)\s*(দেওয়া|দেয়া)\s*হবে|এক্সচেঞ্জ\s*(অনুমোদিত|নিশ্চিত)|"
    r"(মেরামত|রিপেয়ার)\s*(করে\s*দেওয়া\s*হবে|সম্পন্ন|হয়ে\s*গেছে)|ফ্রি(তে)?\s*(মেরামত|বদলে)|"
    r"ডেমো\s*(নিশ্চিত|কনফার্ম|ঠিক\s*হয়েছে|বুক)|"
    r"\b(refund(ed)?\s*(has\s*been|is|was)?\s*(processed|done|approved|issued|completed|sent)|we('ve| have)\s*refunded|"
    r"exchange\s*(is\s*)?(approved|confirmed)|repair\s*(is\s*)?(done|free|approved)|demo\s*(is\s*)?(confirmed|booked|scheduled))\b", re.I)


def detect(text: str) -> str | None:
    """The case kind, 'policy' for a plain question about the rule (no case, no task), or None."""
    t = text or ""
    for k in _ORDER:
        if KINDS[k][1].search(t):
            if k in ("refund", "exchange", "warranty") and _POLICY_Q.search(t) and not _OWN_PROBLEM.search(t):
                return "policy"
            return k
    return None


def claims_done(reply: str | None) -> bool:
    return bool(reply) and bool(CLAIMS_DONE.search(reply or ""))


def _state(profile: Any) -> dict[str, Any]:
    st = profile.get(CASE_KEY) if isinstance(profile, dict) else None
    return st if isinstance(st, dict) else {}


def case_open(profile: Any, now: datetime) -> bool:
    st = _state(profile)
    if not st.get("open"):
        return False
    try:
        at = datetime.fromisoformat(str(st.get("at")))
    except ValueError:
        return False
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    return now - at <= CASE_OPEN_FOR


def open_case(contact: Any, kind: str, now: datetime) -> bool:
    """Open (or refresh) a case. True when this is a NEW case — the caller then makes the one owner task."""
    prof = dict(getattr(contact, "profile", None) or {})
    st = _state(prof)
    is_new = not case_open(prof, now) or st.get("kind") != kind
    prof[CASE_KEY] = {"open": True, "kind": kind, "at": (now if is_new else datetime.fromisoformat(str(st["at"]))).isoformat(),
                      "seen": now.isoformat()}
    contact.profile = prof
    return is_new


def close_case(contact: Any, now: datetime) -> None:
    prof = dict(getattr(contact, "profile", None) or {})
    prof[CASE_KEY] = {"open": False, "at": now.isoformat()}
    contact.profile = prof


def task_title(kind: str, name: str, text: str) -> str:
    label = KINDS.get(kind, ("সাপোর্ট",))[0]
    snippet = re.sub(r"\s+", " ", (text or "").strip())[:90]
    return f"↩️ {label}: {name or 'গ্রাহক'} — {snippet}"[:200]


def guide(kind: str) -> str:
    if kind == "policy":
        return ("[POLICY] গ্রাহক রিটার্ন/রিফান্ড/বদল/ওয়ারেন্টির নিয়ম জানতে চান। FACTS-এ ABO-র নীতি থাকলে শুধু সেটাই বলো; "
                "না থাকলে বলো নির্দিষ্ট পণ্যের নিয়ম মালিক নিশ্চিত করে জানাবেন — নিজে কোনো দিন-সংখ্যা বা শর্ত বানাবে না।")
    if kind == "demo":
        return ("[CASE] গ্রাহক ডেমো বা মিটিং চান। কোন পণ্য/সেবার ডেমো, তাঁর সুবিধামতো দিন-সময় আর নাম জেনে নাও। "
                "সময় নিজে নিশ্চিত করবে না — বলবে মালিক দেখে সময় জানাবেন।")
    return ("[CASE] গ্রাহকের একটি সাপোর্ট-কেস চলছে (" + KINDS.get(kind, ("সাপোর্ট",))[0] + ")। সহানুভূতির সঙ্গে শোনো; "
            "যা বাকি শুধু তা জিজ্ঞেস করো: অর্ডার নম্বর বা কবে কিনেছেন, কোন পণ্য, সমস্যাটা কী, সম্ভব হলে একটি ছবি। "
            "রিফান্ড, বদল বা মেরামত হবে কি না সিদ্ধান্ত মালিকের — নিজে কথা দেবে না, \"হয়ে গেছে\" কখনো বলবে না; "
            "বলবে বিষয়টি নোট করা হয়েছে, দেখে শিগগিরই জানানো হবে। নীতি FACTS-এ না থাকলে বানাবে না।")
