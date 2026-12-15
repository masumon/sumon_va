"""One plain-Bangla line for a machine SMS (bank / bKash / Nagad / OTP / operator), made locally — no AI, nothing leaves.
Owner wish 2026-12-16: "এসএমএসে কী বলা হয়েছে বুঝতে পারা" — shown under the message and in the alert."""
from __future__ import annotations

import re

_BN = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_AMOUNT = re.compile(r"(?:tk\.?|bdt|৳|taka|টাকা)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:tk\.?|bdt|৳|taka|টাকা)", re.I)
_BALANCE = re.compile(r"(?:balance|bal|ব্যালেন্স)[^0-9]{0,25}([0-9][0-9,]*(?:\.[0-9]{1,2})?)", re.I)
_IN = re.compile(r"credited|received|cash\s*in|deposit|জমা|পেয়েছেন|পেয়েছেন|added|refund", re.I)
_OUT = re.compile(r"debited|withdraw|cash\s*out|sent|paid|payment|purchase|transferred|কাটা|খরচ|পাঠিয়েছেন|পাঠিয়েছেন|bill", re.I)
_OTP = re.compile(r"\botp\b|one[\s-]?time|verification|code|pin|কোড|ওটিপি", re.I)
_OFFER = re.compile(r"offer|cashback|discount|bonus|internet|\bgb\b|\bmb\b|minute|অফার|ছাড়|বোনাস|মিনিট|ইন্টারনেট", re.I)
_DUE = re.compile(r"due|overdue|last date|pay by|বকেয়া|শেষ তারিখ", re.I)


def _bn(num: str) -> str:
    return num.translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))


def _money(m: re.Match[str] | None) -> str:
    if not m:
        return ""
    raw = (m.group(1) or m.group(2) or "").replace(",", "")
    try:
        v = float(raw)
    except ValueError:
        return ""
    return _bn(f"{v:,.0f}" if v == int(v) else f"{v:,.2f}") + " টাকা"


def gist(sender: str, text: str) -> str:
    """'' when nothing useful can be said. Never repeats a code: an OTP line only says a code came."""
    t = (text or "").translate(_BN)
    who = (sender or "").removeprefix("sms:").strip()[:24]
    head = f"{who}: " if who else ""
    if _OTP.search(t) and not _AMOUNT.search(t):
        return head + "একবারের গোপন কোড এসেছে (লুকানো) — কাউকে বলবেন না"
    amount = _money(_AMOUNT.search(t))
    bal = _money(_BALANCE.search(t))
    tail = f" · ব্যালেন্স {bal}" if bal and bal != amount else ""
    if amount and _IN.search(t):
        return f"{head}{amount} জমা হয়েছে{tail}"
    if amount and _OUT.search(t):
        return f"{head}{amount} কাটা/পাঠানো হয়েছে{tail}"
    if amount and _DUE.search(t):
        return f"{head}{amount} বকেয়া — পরিশোধের কথা বলছে"
    if _OFFER.search(t):
        return head + "অফার/বিজ্ঞাপন — জরুরি নয়"
    if amount:
        return f"{head}টাকার খবর: {amount}{tail}"
    return ""
