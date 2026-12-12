"""Plan §18 — digital-life helpers: document vault dates, geofence moods,
and the anti-scam shield.

* extract_dates(): from OCR/vision text of a bill, receipt, ticket or ID,
  pull the dates that deserve a warning — bill due dates, warranty
  expiry, NID/passport renewal — in Bangla or English, digits in either
  script (§18.2). Pure text work; the vision reading itself is the hub's
  vision_ocr route (§2).
* mood_for_place(): geofence/activity → the secretary's mode (§18.3).
  The phone supplies the place signal; the decision table lives here so
  app and server agree.
* scam_check(): the live anti-scam shield (§18.4) — urgency + authority
  impersonation + a demand for OTP/PIN/money transfer. A hit means: warn
  the owner, never comply, never read out a code.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_DATE = re.compile(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b")
_MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7,
           "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}
_DATE_EN = re.compile(r"\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{4})\b", re.I)

_KIND_WORDS = [
    ("warranty", re.compile(r"warranty|ওয়ারেন্টি|গ্যারান্টি", re.I)),
    ("bill_due", re.compile(r"due|বিল|bill|পরিশোধের শেষ|last date", re.I)),
    ("id_renewal", re.compile(r"nid|passport|পাসপোর্ট|জাতীয় পরিচয়|expiry|মেয়াদ", re.I)),
    ("ticket", re.compile(r"flight|bus|টিকিট|যাত্রা|departure", re.I)),
]


def _to_date(d: int, m: int, y: int) -> date | None:
    if y < 100:
        y += 2000
    try:
        return date(y, m, d)
    except ValueError:
        return None


def extract_dates(text: str | None, today: date | None = None) -> list[dict[str, Any]]:
    """Dated obligations found in a document's text, soonest first."""
    t = (text or "").translate(_BN_DIGITS)
    found: list[dict[str, Any]] = []
    spans: list[tuple[int, int, date]] = []
    for m in _DATE.finditer(t):
        d = _to_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        if d:
            spans.append((m.start(), m.end(), d))
    for m in _DATE_EN.finditer(t):
        d = _to_date(int(m.group(1)), _MONTHS[m.group(2).lower()], int(m.group(3)))
        if d:
            spans.append((m.start(), m.end(), d))
    for start, _end, d in spans:
        # The label usually comes *before* its date ("বিলের শেষ তারিখ 25/12");
        # look backwards first so a later sentence's label can't steal it.
        kind = "date"
        for window in (t[max(0, start - 45):start], t[start:start + 30]):
            hit = next((name for name, pat in _KIND_WORDS if pat.search(window)), None)
            if hit:
                kind = hit
                break
        days = (d - (today or date.today())).days
        found.append({"kind": kind, "date": d.isoformat(), "days_left": days,
                      "warn": days <= 7})
    return sorted(found, key=lambda x: x["date"])


_MOODS = {
    "car": {"mode": "handsfree", "note": "গাড়িতে — হ্যান্ডস-ফ্রি ভয়েস ব্রিফিং, শুধু জরুরি কল"},
    "mosque": {"mode": "silent_secretary", "note": "মসজিদে — ফোন সাইলেন্ট, কল সেক্রেটারির কাছে"},
    "office": {"mode": "vip_filter", "note": "অফিসে — VIP ফিল্টার"},
    "home": {"mode": "normal", "note": "বাসায় — স্বাভাবিক"},
    "sleep": {"mode": "digest_only", "note": "ঘুমে — শুধু সকালের সারাংশ, জরুরি ছাড়া জাগানো নয়"},
}


def mood_for_place(place: str | None) -> dict[str, str]:
    return _MOODS.get((place or "").strip().lower(), {"mode": "normal", "note": "স্বাভাবিক"})


_AUTHORITY = re.compile(r"পুলিশ|ব্যাংক|bangladesh bank|বাংলাদেশ ব্যাংক|db police|cid|র্যাব|কাস্টমস|officer|অফিসার", re.I)
_DEMAND = re.compile(r"otp|ওটিপি|পিন|pin|password|পাসওয়ার্ড|বিকাশ|bkash|nagad|নগদ|টাকা পাঠা|send money|transfer", re.I)
_URGENCY = re.compile(r"এখনই|তাড়াতাড়ি|urgent|immediately|জরুরি|আটক|arrest|block|বন্ধ হয়ে যাবে|মামলা", re.I)


def scam_check(text: str | None) -> dict[str, Any]:
    """§18.4 — authority + urgency + code/money demand = scam pattern."""
    t = text or ""
    hits = {"authority": bool(_AUTHORITY.search(t)), "demand": bool(_DEMAND.search(t)),
            "urgency": bool(_URGENCY.search(t))}
    score = sum(hits.values())
    return {"scam_risk": score >= 2 and hits["demand"], "score": score, "hits": hits,
            "action": "warn_owner_never_comply" if score >= 2 and hits["demand"] else "none"}


# ── §3গ location / address intelligence ─────────────────────────────────────
_MAPS_LINK = re.compile(r"https?://(?:maps\.app\.goo\.gl|goo\.gl/maps|(?:www\.)?google\.[a-z.]+/maps)[^\s]*", re.I)
_AREA = re.compile(r"(মিরপুর|উত্তরা|ধানমন্ডি|গুলশান|বনানী|মোহাম্মদপুর|বাড্ডা|যাত্রাবাড়ী|সিলেট|ঢাকা|চট্টগ্রাম|খুলনা|রাজশাহী|বরিশাল|কুমিল্লা|নারায়ণগঞ্জ|গাজীপুর|বিয়ানীবাজার)[-\s]?([০-৯0-9]{0,2})?")


def parse_address(text: str | None) -> dict[str, Any]:
    """A Maps link or a written address in a message (§3গ): pull the link
    and the likely area, so the secretary can talk about distance/area
    instead of treating the address as plain text."""
    t = text or ""
    link = _MAPS_LINK.search(t)
    area = _AREA.search(t)
    area_name = ""
    if area:
        area_name = (area.group(1) + (f"-{area.group(2)}" if area.group(2) else "")).strip()
    return {"maps_link": link.group(0) if link else "", "area": area_name,
            "has_address": bool(link or area)}
