"""Who is this person? (owner 2026-12-22)

"চ্যাট এনালাইসিস করে … তিনি কে, কি সম্পর্ক হয় আমার সাথে, কি চাইতেছে … কাস্টমার নাকি ওয়েবসাইটের কাস্টমার, NID নাকি পাসপোর্ট
নাকি অন্য কিছু, নাকি কোন আত্মীয় … 100% শিউর হলে সম্পর্ক যুক্ত করবে, সন্দেহ থাকলে চ্যাটে আমাকে মেসেজ দিবে … কোন অনুমান করবেন না।"

Rules:
- Only HARD proof sets a relation by itself. Today that is one thing: the number appears in an order / lead / event the ABO
  website itself sent (its payload carries the customer's phone) → "ওয়েবসাইটের গ্রাহক", category business.
- Everything else (kinship words, price questions, NID/passport words) is only a hint. The assistant never writes a relation
  from a hint: it asks the owner once, saying what it saw and what the person wants.
- Never touches a person the owner already described (relation, family, VIP, or a category), groups, his own number.
- At most a few questions a day, and one per person (a week apart at most), so he is never flooded.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

ASK_EVERY = timedelta(days=7)
ASKS_PER_DAY = 6
ASK_KEY = "who_is_asks"

SERVICES = (
    ("NID / জাতীয় পরিচয়পত্র", ("nid", "এনআইডি", "জাতীয় পরিচয়", "ভোটার আইডি", "voter id", "smart card", "স্মার্ট কার্ড")),
    ("পাসপোর্ট", ("passport", "পাসপোর্ট", "e-passport", "ই-পাসপোর্ট")),
    ("জন্ম নিবন্ধন", ("জন্ম নিবন্ধন", "birth certificate", "birth reg", "জন্মনিবন্ধন")),
    ("ভিসা / বিদেশ", ("visa", "ভিসা", "bmet", "বিএমইটি", "ম্যানপাওয়ার", "manpower")),
    ("টিকেট", ("ticket", "টিকেট", "টিকিট", "air ticket", "বিমান")),
)
SHOP = ("দাম", "price", "অর্ডার", "order", "কিনতে", "কিনব", "ডেলিভারি", "delivery", "পণ্য", "product", "stock", "স্টক",
        "available", "পাওয়া যাবে", "কত টাকা", "koto taka", "dam koto", "ডেলিভারি চার্জ")
KIN = (("মামা", "মামি", "চাচা", "চাচি", "খালা", "খালু", "ফুফু", "ফুপু", "ভাতিজা", "ভাতিজি", "ভাগ্নে", "ভাগ্নি", "দুলাভাই",
        "ভাবি", "আম্মু", "আব্বু", "নানা", "নানি", "দাদা", "দাদি", "বেয়াই", "শ্বশুর", "শাশুড়ি", "শালা", "শালি"),
       ("mama", "chacha", "chachu", "khala", "fufu", "vatija", "bhatija", "vagne", "dulabhai", "bhabi", "vabi", "ammu", "abbu",
        "nana", "nani", "dada", "dadi", "beyai"))


def _digits(s: str | None) -> str:
    return re.sub(r"\D", "", s or "")


def _has(text: str, words: tuple[str, ...]) -> bool:
    t = f" {text.lower()} "
    return any(w in t for w in words)


def hints(text: str) -> list[tuple[str, str]]:
    """(guess, why) found in the message itself. Hints only — never written as a relation."""
    out: list[tuple[str, str]] = []
    for label, words in SERVICES:
        if _has(text, words):
            out.append(("সেবা চাইছেন", f"{label} নিয়ে লিখেছেন"))
            break
    if _has(text, SHOP):
        out.append(("গ্রাহক (দোকান/পণ্য)", "দাম বা অর্ডারের কথা লিখেছেন"))
    if _has(text, KIN[0] + KIN[1]):
        out.append(("আত্মীয়", "আত্মীয়ের মতো সম্বোধন করেছেন"))
    return out


def described_by_owner(contact: Any) -> bool:
    """The owner (or an earlier sure check) already said who this is: never ask, never overwrite."""
    # (the category is not used here: the brain sorts it by itself, so it is no word from the owner)
    return bool((getattr(contact, "relation", None) or "").strip() or getattr(contact, "is_family", False)
                or getattr(contact, "is_vip", False) or (getattr(contact, "tags", None) or []))


async def website_customer(db: AsyncSession, phone: str | None) -> bool:
    """HARD proof: the ABO website itself sent an order / lead / event carrying this phone number."""
    from app.models.models import Notification

    tail = _digits(phone)[-10:]
    if len(tail) < 10:
        return False
    # numbers arrive written many ways ("+8801711-000111"): compare digits in Python over the website's recent messages
    rows = (await db.execute(select(Notification.meta).where(Notification.type.in_(("abo_event", "abo_lead", "abo_alert")))
                             .order_by(Notification.created_at.desc()).limit(3000))).scalars().all()
    for meta in rows:
        payload = (meta or {}).get("payload") or {}
        for k in ("phone", "customer_phone", "mobile", "customer_mobile"):
            if _digits(str(payload.get(k) or ""))[-10:] == tail:
                return True
    return False


async def _asks_today(db: AsyncSession, now: datetime) -> tuple[dict[str, Any], int]:
    from app.assistant import wa_flow as flow

    try:
        data = json.loads(await flow._get_val(db, ASK_KEY) or "{}")
    except ValueError:
        data = {}
    if not isinstance(data, dict) or data.get("day") != now.date().isoformat():
        data = {"day": now.date().isoformat(), "n": 0}
    return data, int(data.get("n") or 0)


async def check(db: AsyncSession, contact: Any, text: str, need: str, now: datetime) -> str:
    """Run once per incoming message of an undescribed WhatsApp person. Returns "set" | "asked" | ""."""
    from app.assistant import wa_flow as flow
    from app.assistant.channels import alerts

    if (getattr(contact, "channel", None) or "whatsapp") != "whatsapp" or not (getattr(contact, "phone", "") or "").isdigit():
        return ""
    if described_by_owner(contact):
        return ""
    prof = dict(getattr(contact, "profile", None) or {})
    if await website_customer(db, contact.phone):
        contact.relation = "ওয়েবসাইটের গ্রাহক"
        contact.category = "business"
        prof["who"] = {"set": "ওয়েবসাইটের গ্রাহক", "why": "ABO ওয়েবসাইটের অর্ডার/খবরে এই নম্বর আছে", "at": now.isoformat(timespec="seconds")}
        contact.profile = prof
        return "set"
    last = (prof.get("who") or {}).get("asked_at")
    try:
        if last and now - datetime.fromisoformat(last) < ASK_EVERY:
            return ""
    except ValueError:
        pass
    data, n = await _asks_today(db, now)
    if n >= ASKS_PER_DAY:
        return ""
    found = hints(text)
    name = (getattr(contact, "name", None) or "").strip() or contact.phone
    guess = " / ".join(dict.fromkeys(g for g, _ in found)) or "বোঝা যাচ্ছে না"
    why = "; ".join(w for _, w in found)
    want = (need or "").strip()
    lines = [f"🤔 {name} ({contact.phone}) — ইনি আপনার কে হন?"]
    if found:
        lines.append(f"চ্যাট দেখে মনে হচ্ছে: {guess} — কারণ: {why}। (নিশ্চিত নয়, তাই নিজে বসানো হয়নি)")
    if want:
        lines.append(f"কী চাইছেন: {want[:160]}")
    lines.append("আত্মীয়, বন্ধু, দোকানের গ্রাহক, ওয়েবসাইটের গ্রাহক, সেবা (NID/পাসপোর্ট…) নাকি অন্য কেউ? "
                 "চ্যাট খুলে উপরের 'নিয়ম ›' থেকে ঠিক করে দিন — তারপর সহকারী সেভাবেই কথা বলবে।")
    await alerts.owner_notice(db, "\n".join(lines), target="p3", open_path=f"contact?id={contact.id}")
    prof["who"] = {"guess": guess, "why": why, "need": want[:160], "asked_at": now.isoformat(timespec="seconds")}
    contact.profile = prof
    data["n"] = n + 1
    await flow._set_val(db, ASK_KEY, json.dumps(data))
    return "asked"
