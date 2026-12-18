"""One plain-Bangla line for any SMS (bank / bKash / Nagad / Rocket / OTP / courier / utility / Sylheti / personal Bangla),
made locally — no AI, nothing leaves the server.
Owner wish: "ভয়েস ও এসএমএস বুঝতে পারবে সিলেটি বাংলা — কোনো কিছু বাদ যাবে না"."""
from __future__ import annotations

import re

_BN = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_AMOUNT = re.compile(r"(?:tk\.?|bdt|৳|taka|টাকা|টেখা)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:tk\.?|bdt|৳|taka|টাকা|টেখা)", re.I)
_BALANCE = re.compile(r"(?:balance|bal|ব্যালেন্স)[^0-9]{0,25}([0-9][0-9,]*(?:\.[0-9]{1,2})?)", re.I)
_TRX = re.compile(r"\b(?:trxid|txnid|trx|ref)\s*[:#\-]?\s*([A-Z0-9]{6,16})\b", re.I)
_IN = re.compile(r"credited|received|cash\s*in|deposit|জমা|পেয়েছেন|পাইছইন|পাইছি|added|refund|পাঠাইছে|পাঠিয়েছে", re.I)
_OUT = re.compile(r"debited|withdraw|cash\s*out|sent|paid|payment|purchase|transferred|কাটা|খরচ|পাঠিয়েছেন|দিছি|দিলাম|bill", re.I)
_OTP = re.compile(r"\botp\b|one[\s-]?time|verification|code|pin|কোড|ওটিপি", re.I)
_OFFER = re.compile(r"offer|cashback|discount|bonus|internet|\bgb\b|\bmb\b|minute|অফার|ছাড়|বোনাস|মিনিট|ইন্টারনেট|recharge\s*offer", re.I)
_DUE = re.compile(r"due|overdue|last date|pay by|বকেয়া|শেষ তারিখ|বাকি\s*(?:আছে|টাকা|টেখা)", re.I)
_COURIER = re.compile(r"steadfast|pathao|redx|sundarban|paperfly|ecourier|parcel|delivery|কুরিয়ার|পার্সেল|ডেলিভারি|পণ্য\s*পৌঁছে", re.I)
_UTILITY = re.compile(r"desco|dpdc|bpdb|nesco|wzpdcl|palli\s*bidyut|wasa|titas|jalalabad|বিদ্যুৎ|গ্যাস|পানি|মিটার|prepaid\s*meter", re.I)
_URGENT_PERSONAL = re.compile(r"জরুরি|অসুস্থ|হাসপাতাল|এখনই\s*কল|খল\s*দাও|কল\s*দিও|খল\s*দিও|তাড়াতাড়ি|urgent|call\s*me|emergency", re.I)
_SYLHETI_PERSONAL = re.compile(
    r"কিতা|কিলা|অইছে|অইবো|খইছ|কইছ|যাইমু|আইমু|খরমু|দিমু|নিমু|টেখা|বালা|ভালা|অখন|কাইল|আইজ|বাক্কা|বুচ্ছোনি|kita|kila|oibo|tekha|khobor",
    re.I,
)
_BN_CHAR = re.compile(r"[\u0980-\u09FF]")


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


def _clean_snippet(raw: str, limit: int = 95) -> str:
    s = re.sub(r"\s+", " ", (raw or "").strip())
    return s if len(s) <= limit else s[: limit - 1].rstrip() + "…"


def gist(sender: str, text: str) -> str:
    """Plain-Bangla summary for machine AND personal/Sylheti SMS. Never repeats an OTP code."""
    raw = (text or "").strip()
    if not raw:
        return ""
    t = raw.translate(_BN)
    who = (sender or "").removeprefix("sms:").strip()[:24]
    head = f"{who}: " if who else ""

    if _OTP.search(t) and not _AMOUNT.search(t):
        return head + "একবারের গোপন কোড এসেছে (লুকানো) — কাউকে বলবেন না"

    amount = _money(_AMOUNT.search(t))
    bal = _money(_BALANCE.search(t))
    trx_m = _TRX.search(raw)
    trx = f" · TrxID {trx_m.group(1)}" if trx_m else ""
    tail = (f" · ব্যালেন্স {bal}" if bal and bal != amount else "") + trx

    if amount and _IN.search(t):
        return f"{head}{amount} জমা হয়েছে{tail}"
    if amount and _OUT.search(t):
        return f"{head}{amount} কাটা/পাঠানো হয়েছে{tail}"
    if amount and _DUE.search(t):
        return f"{head}{amount} বকেয়া — পরিশোধের কথা বলছে{trx}"
    if _COURIER.search(t):
        return f"{head}ডেলিভারি/কুরিয়ার খবর — {_clean_snippet(raw, 80)}"
    if _UTILITY.search(t):
        return f"{head}বিল/ইউটিলিটি খবর{f' ({amount})' if amount else ''} — {_clean_snippet(raw, 75)}"
    if _OFFER.search(t):
        return head + "অফার/বিজ্ঞাপন — জরুরি নয়"
    if amount:
        return f"{head}টাকার খবর: {amount}{tail}"
    if _URGENT_PERSONAL.search(t):
        return f"{head}জরুরি বার্তা — {_clean_snippet(raw, 90)}"
    if _SYLHETI_PERSONAL.search(t):
        return f"{head}সিলেটি বার্তা — {_clean_snippet(raw, 90)}"
    if _BN_CHAR.search(raw) and len(raw) >= 4:
        return f"{head}বাংলা বার্তা — {_clean_snippet(raw, 90)}"
    return ""
