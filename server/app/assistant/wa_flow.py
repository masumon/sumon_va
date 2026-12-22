"""Database-side flow of the personal WhatsApp assistant: store a message, decide, queue/draft/send, housekeeping.

The HTTP layer (routes/wa_assistant.py) stays thin; the pure decisions live in wa_brain.py.
"""
from __future__ import annotations

from app.core import bg as _bg
import asyncio
import json
import logging
import random
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import assignments
from app.assistant import identity
from app.assistant import names
from app.assistant import obligations
from app.assistant import call_context as call_ctx
from app.assistant import presence, privacy
from app.assistant import task_details
from app.assistant import extract as extract_mod, memory
from app.assistant import thread_state as ts
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_send
from app.assistant import channels as chan
from app.assistant.channels import alerts, dispatch, platforms, wake
from app.core.database import AsyncSessionLocal
from app.core.notifications import create_notification
from app.models.models import Notification, Setting
from app.models.wa import InboxCommand, WaContact, WaMessage, WaNote, WaTask

logger = logging.getLogger(__name__)
STALE_DRAFT_HOURS = 48  # B-4: older drafts are set aside (kept, marked stale)
WINDOW = timedelta(hours=24)
PRIO_LABEL = {1: "জরুরি", 2: "টাকা/পরিবার", 3: "নতুন কাজ", 4: "বিরক্ত/বারবার", 5: "সাধারণ"}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def upsert_contact(db: AsyncSession, phone: str, name: str | None) -> WaContact:
    c = (await db.execute(select(WaContact).where(WaContact.phone == phone))).scalar_one_or_none()
    if c:
        if name and not c.name:
            c.name = name[:120]
        return c
    c = WaContact(phone=phone, name=(name or None) and name[:120])
    db.add(c)
    await db.flush()
    return c


async def recent_messages(db: AsyncSession, contact_id: "uuid.UUID | list[uuid.UUID]", n: int = 14) -> list[dict[str, Any]]:
    """Newest first. `contact_id` may be a list: all the contacts of ONE linked person (identity.py)."""
    where = WaMessage.contact_id.in_(contact_id) if isinstance(contact_id, (list, tuple, set)) else WaMessage.contact_id == contact_id
    rows = (await db.execute(select(WaMessage).where(where).order_by(WaMessage.created_at.desc()).limit(n))).scalars().all()
    return [{"id": m.id, "direction": m.direction, "body": privacy.unseal(m.transcript or m.body), "reason": m.reason, "status": m.status,
             "created_at": m.created_at, "meta": m.meta or {}, "kind": m.kind} for m in rows]


async def mark_dismissed(db: AsyncSession, key: str, at: datetime | None) -> bool:
    """The phone says the owner dismissed this chat's notification. Stored on the person's latest incoming message as
    `dismissed_at`: it is NOT a read receipt (a swipe, another device or a bulk clear look the same). Returns True when stored."""
    contact = (await db.execute(select(WaContact).where(WaContact.phone == key))).scalar_one_or_none()
    if not contact:
        return False
    rows = (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact.id, WaMessage.direction == "in")
                             .order_by(WaMessage.created_at.desc()).limit(5))).scalars().all()
    last = next((m for m in rows if not call_ctx.is_call({"meta": m.meta, "body": m.body, "kind": m.kind})), None)
    if not last or (last.meta or {}).get("dismissed_at"):
        return False
    last.meta = {**(last.meta or {}), "dismissed_at": (at or utcnow()).isoformat(timespec="seconds")}
    return True


async def active_notes(db: AsyncSession, contact_id: uuid.UUID) -> list[str]:
    now = utcnow()
    rows = (await db.execute(select(WaNote).where(WaNote.contact_id == contact_id, WaNote.is_active == True)  # noqa: E712
                             .order_by(WaNote.created_at))).scalars().all()
    return [n.text for n in rows if n.until is None or n.until > now]


ORDER_BN = {"pending": "অপেক্ষমাণ", "confirmed": "নিশ্চিত হয়েছে", "processing": "প্রস্তুত হচ্ছে", "shipped": "পাঠানো হয়েছে",
            "delivered": "পৌঁছে গেছে", "completed": "সম্পন্ন হয়েছে", "cancelled": "বাতিল হয়েছে", "in_progress": "কাজ চলছে"}
_STATUS_WORDS = ["অর্ডার", "order", "বুকিং", "booking", "ডেলিভারি", "delivery", "কুরিয়ার", "কতদূর", "কবে পাব", "কবে পাবো"]


# Owner 2026-12-22: "প্রিন্টার নাই — সে তো প্রথমে দেখবে তারপর ভদ্রভাবে বলবে 'ভাই আমাদের কাছে প্রিন্টার নাই'".
_AVAIL_ASK = re.compile(
    r"(আছে\s*(কি|নাকি)?\s*[?？]?$|আছে\?|পাওয়া যাবে|পাওয়া যাবে|পাওয়া যায়|পাওয়া যায়|দাম কত|কত দাম|কিনতে চাই|লাগবে"
    r"|\bache\b|\bpaowa jabe\b|\bpawa jabe\b|\bdam koto\b|\bprice\b|\bavailable\b|\bin stock\b|\blagbe\b|\bkinbo\b)",
    re.I,
)
CATALOG_MISS_LINE = ("[দোকানে নেই] গ্রাহক যে জিনিসটা চাইছেন সেটা আমাদের ক্যাটালগে খুঁজে পাওয়া যায়নি। ভদ্রভাবে বলবে "
                     "'ভাই, এটা এখন আমাদের কাছে নেই', আর অন্য কিছু লাগলে জানাতে বলবে। দাম, স্টক বা আনিয়ে দেওয়ার কথা বানিয়ে বলবে না।")


def catalog_miss_ask(text: str) -> bool:
    """A 'do you have X / price of X' question (not an order-status question)."""
    t = (text or "").strip()
    if not t or any(w in t.lower() for w in _STATUS_WORDS):
        return False
    return bool(_AVAIL_ASK.search(t))


async def abo_order_facts(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, body: str) -> list[str]:
    """Context-firewalled local cached ABO catalog facts, order tracking, and owner teach/Sylheti rules (zero remote DB spam)."""
    import re
    from app.assistant import abo_store_sync, wa_context, wa_teach

    text = (body or "").strip()
    if not text:
        return []
    private = privacy.is_private(contact)
    ctx_dec = wa_context.resolve_context(contact=contact, text=text, category=contact.category or "")
    lines: list[str] = []

    try:
        teach_lines = await wa_teach.relevant_teach_facts(
            db,
            contact_id=str(contact.id) if getattr(contact, "id", None) else None,
            context_type="PERSONAL" if private else ctx_dec.context_type,
            text=text,
        )
        lines.extend(teach_lines)
    except Exception:  # noqa: BLE001
        pass

    abo = cfg.get("abo") or {}
    no_reply = brain.is_no_reply_sender(contact, text)
    # Owner request 2026-12-14 (shop_chat): ABO customers on the Business number — links read, buying handled in the chat.
    shop_person = (not private and not no_reply and bool(abo.get("enabled"))
                   and (contact.category or "business") in ("business", "customer", "service", "partner"))
    if shop_person:
        try:
            from app.assistant import shop_chat

            now_ = datetime.now(timezone.utc)
            if shop_chat.urls(text):
                lines.extend(await shop_chat.link_facts(text, await abo_store_sync.get_cached_store(db), bool(abo.get("prices"))))
            if ctx_dec.allow_business_facts and shop_chat.has_buy_intent(text):
                shop_chat.open_order(contact, now_)
            if shop_chat.order_open(contact.profile, now_):
                lines.append(shop_chat.ORDER_GUIDE)
            from app.assistant import support_case  # N1: refund/exchange/warranty/demo — the owner decides, never the AI

            _kind = support_case.detect(text) or (
                (contact.profile or {}).get(support_case.CASE_KEY, {}).get("kind")
                if support_case.case_open(contact.profile, now_) else None)
            if _kind:
                lines.append(support_case.guide(_kind))
        except Exception:  # noqa: BLE001 — shop help must never break the flow
            pass

    if private or not ctx_dec.allow_business_facts or no_reply:
        return lines  # a bank SMS / automatic mail never gets shop facts
    if abo.get("enabled") and abo.get("info"):
        owner_facts = str(abo.get("facts") or "").strip()
        if owner_facts:
            lines.append(owner_facts[:400])
        try:
            cat_hits = await abo_store_sync.search_catalog_facts(
                db,
                text,
                include_prices=bool(abo.get("prices")),
                allow_auto_refresh=bool(abo.get("auto_sync", True)),
                cfg=cfg,
            )
            lines.extend(cat_hits)
            if not cat_hits and catalog_miss_ask(text):
                lines.append(CATALOG_MISS_LINE)
            # N2: what the ABO site itself says (address, hours, contact, delivery, its own FAQ) — nothing else is invented.
            await abo_store_sync.ensure_site_pages(db, text)  # live policy/FAQ pages, only when asked and old
            lines.extend(abo_store_sync.knowledge_facts(await abo_store_sync.get_cached_store(db), text))
        except Exception:  # noqa: BLE001
            pass

    if abo.get("enabled") and abo.get("orders"):
        explicit_nums = re.findall(r"(?:#|order\s*#?\s*|অর্ডার\s*#?\s*)([A-Z]{2,5}[-_]\d[\w\-]{2,20})", text, re.I)
        for num in explicit_nums[:2]:
            try:
                st_line = await abo_store_sync.lookup_order_status_cached(abo.get("api_base_url"), num, contact.phone or "")
                if st_line:
                    lines.append(st_line)
            except Exception:  # noqa: BLE001
                pass
    # Shop/order facts are context for the AI, never an owner note: tagged so wa_brain's
    # verbatim note_reply can never send a catalog line (owner audit 2026-12-14: a bKash SMS
    # got "...কম্বো অফার: ৳434" as its draft).
    return [ln if str(ln).lstrip().startswith(("[", "ক্যাটালগ:")) else f"ক্যাটালগ: {ln}" for ln in lines]


async def abo_lead(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, d: "brain.Decision") -> None:
    """Sumon VA never writes ABO leads: no-op kept so callers stay unchanged."""
    return None


def channel_kill_reason(cfg: dict[str, Any], contact: Any) -> str:
    """Hard kill only (Bangla reason, "" when not killed): the platform is
    disabled, or the channel itself is disabled. Soft defaults (channel auto
    off, phone_auto off, who/hours limits) are NOT kills — an explicit
    per-person "auto" may still beat those in explain_mode. Nothing beats a
    kill except the owner's own approval of a specific draft (deliver)."""
    channel = getattr(contact, "channel", None) or "whatsapp"
    pkey = platforms.platform_key(contact, cfg.get("custom_platforms"))
    if not platforms.settings_for(cfg, pkey).get("enabled", True):
        return "মাধ্যম: এই মাধ্যম বন্ধ করা আছে"
    chs = cfg.get("channels") or {}
    # Only an explicitly stored enabled=False is a kill; a config fragment
    # without the channel block at all says nothing either way.
    if channel == "telegram" and (chs.get("telegram") or {}).get("enabled") is False:
        return "মাধ্যম: Telegram মাধ্যম বন্ধ করা আছে"
    if channel in ("sms", "notif") and (chs.get("device") or {}).get("enabled") is False:
        return "মাধ্যম: ফোনের মাধ্যম বন্ধ করা আছে"
    if channel == "email" and (chs.get("email") or {}).get("enabled") is False:
        return "মাধ্যম: ইমেইল মাধ্যম বন্ধ করা আছে"
    return ""


def explain_mode(cfg: dict[str, Any], contact: WaContact) -> tuple[str, str]:
    """(auto | draft, the rule that decided it, in plain Bangla). The ONE place the order lives; `effective_mode` just returns the first part.

    Order, first match wins (a lower rule can never override a higher one): global "drafts only" switch -> read-only ceiling /
    channel or platform kill -> person approved in Telegram -> the platform / channel may not answer by itself -> the category
    (personal/social/family) is draft-only -> the platform's own people/hours limits -> the person's own "draft" choice -> auto.
    An explicit "auto" for THIS person beats soft platform/channel defaults (auto off, phone_auto off, who/hours limits), never
    the global switch, never a kill (channel/platform disabled), never a read-only ceiling, and never the category rule."""
    if cfg.get("mode") != "auto":
        return "draft", "সাধারণ সেটিং: এখন শুধু খসড়া (পরীক্ষামূলক মোড)"
    pkey = platforms.platform_key(contact, cfg.get("custom_platforms"))
    plat = platforms.settings_for(cfg, pkey)  # the platform's own choices: who, and during which hours
    channel = contact.channel or "whatsapp"
    if pkey == "email":
        return "draft", "মাধ্যম: এই মাধ্যমে সহকারী নিজে উত্তর দেয় না"
    # Master Plan §8: Instagram is read-only — the secretary never replies there.
    if pkey == "instagram":
        return "draft", "মাধ্যম: Instagram-এ সহকারী শুধু পড়ে, নিজে উত্তর দেয় না"
    if channel == "notif":
        # Notification read-only ceiling, checked before any per-person explicit
        # auto: a Gmail/Instagram notification can never become an auto-reply,
        # whatever the platform key or the person's own setting says.
        from app.assistant.master_plan import permission_matrix as _pm0

        _phone0 = getattr(contact, "phone", "") or ""
        _pkg0 = _phone0.split(":")[1] if ":" in _phone0 else ""
        if _pm0.channel_for(package=_pkg0 or None, platform_key=pkey) in ("instagram", "email"):
            return "draft", "মাধ্যম: এই মাধ্যমে সহকারী শুধু পড়ে, নিজে উত্তর দেয় না"
    kill = channel_kill_reason(cfg, contact)
    if kill:
        return "draft", kill
    explicit = getattr(contact, "mode", None) == "auto" and channel in ("whatsapp", "telegram", "sms", "notif")
    if getattr(contact, "mode", None) == "telegram":
        return "draft", "ব্যক্তি: আপনি Telegram-এ অনুমোদন করবেন"
    if channel == "notif":
        # Master Plan §8 & §14.4: enforce permission_matrix package-conflict ceiling.
        from app.assistant.master_plan import permission_matrix as _pm

        _phone = getattr(contact, "phone", "") or ""
        _pkg = _phone.split(":")[1] if ":" in _phone else ""
        if _pm.notification_auto_reply_blocked(_pkg):
            return "draft", "মাধ্যম: WhatsApp Business-এর উত্তর ইন্টারনেট থেকে যায় — ফোন থেকে দ্বিতীয় উত্তর নয়"
        _pm_chan = _pm.channel_for(package=_pkg or None, platform_key=pkey)
        if _pm_chan in ("instagram", "email") and not _pm.may_auto_reply(_pm_chan):
            return "draft", "মাধ্যম: এই মাধ্যমে সহকারী শুধু পড়ে, নিজে উত্তর দেয় না"
        if not (plat.get("phone_auto") or explicit):  # the phone's own chat apps: only when the owner switched it on
            return "draft", "মাধ্যম: ফোনের চ্যাট অ্যাপে নিজে উত্তর দেওয়া চালু করা নেই"
    elif not (chan.auto_allowed(cfg, channel) or explicit):  # bridge-only channels are never answered by the assistant itself
        return "draft", "মাধ্যম: এই মাধ্যমে সহকারী নিজে উত্তর দেয় না"
    cat = getattr(contact, "category", None)  # personal and social messages only get drafts unless the owner switched that category to auto
    if cat and not (cfg.get("categories") or {}).get(cat, {}).get("auto", True):
        # Everyone-auto (Round 2): family_ai ON makes the family/personal categories eligible for auto like business.
        if (cfg.get("ai") or {}).get("family_ai") and cat in ("family", "personal"):
            pass
        else:
            cat_bn = {"family": "পরিবার", "personal": "ব্যক্তিগত", "social": "সামাজিক", "business": "ব্যবসা", "official": "অফিস",
                      "finance": "টাকা-পয়সা", "medical": "চিকিৎসা", "religious": "ধর্মীয়", "expat": "প্রবাসী", "spam": "অদরকারি"}.get(cat, cat)
            return "draft", f"বিভাগ: “{cat_bn}” বিভাগে নিজে উত্তর বন্ধ"
    known = bool(getattr(contact, "is_vip", False) or getattr(contact, "tags", None))
    if not explicit and not platforms.auto_ok(plat, cat, known, brain.now_dhaka().hour * 60 + brain.now_dhaka().minute):
        return "draft", "মাধ্যম: এই ব্যক্তি বা এই সময়ে নিজে উত্তরের অনুমতি নেই"
    if contact.mode == "draft":
        return "draft", "ব্যক্তি: এই ব্যক্তির জন্য আপনি শুধু খসড়া বেছেছেন"
    from app.assistant import wa_coexist as _cx  # local: wa_coexist imports this module
    if (cfg.get("presence_draft_when_active", True) and (cfg.get("_presence") or {}).get("holding_phone")
            and (cfg.get("status") or {}).get("key", "free") == "free" and not explicit
            and _cx.owner_is_watching(contact, utcnow())):
        # Owner 2026-12-22: "আমি একটি বার্তা দিয়েছি, এর ভিতরে অনেকে এসেছে — সহকারী সেগুলোর উত্তর দিবে". Phone in his hand used to
        # turn EVERY chat into drafts; now only the chat he has open waits for him — everyone else is answered at once.
        return "draft", "উপস্থিতি: আপনি এই চ্যাটটি এখন খুলে রেখেছেন, তাই খসড়া তৈরি করে রাখা হলো"
    return "auto", "সব নিয়ম অনুমতি দিয়েছে" + (" (এই ব্যক্তির জন্য আপনি ‘নিজে’ বেছেছেন)" if explicit else "")


def _ai_may_read(cfg: dict[str, Any], contact: WaContact, category: str | None = None) -> bool:
    """May AI services read/transcribe this person's words? Family/personal stay private by default;
    the owner's family_ai switch (everyone-auto) explicitly lifts that gate for them."""
    if not privacy.is_private(contact, category):
        return True
    return bool((cfg.get("ai") or {}).get("family_ai"))


def _ai_may_hear(cfg: dict[str, Any], contact: WaContact) -> bool:
    """May a voice note be turned into text by an AI service? Everyone the AI may read, plus family/personal when the
    owner's private_voice switch is on (owner decision 2026-12-16: understand every voice; the text is masked and sealed)."""
    return _ai_may_read(cfg, contact) or bool((cfg.get("ai") or {}).get("private_voice"))


# Voice-note audio the phone found in WhatsApp's own folder and uploaded with the notification item (2026-12-16).
# Held in memory only until process_inbound turns it into text (single worker; lost on a restart = the note just stays
# "voice message", as before). Never written to the database.
_VOICE_BYTES: dict[str, tuple[str, bytes, float]] = {}


def stash_media(msg_id: Any, mime: str, data: bytes, name: str = "") -> None:
    """Any file the phone found for a notification (voice, photo, a frame of a video, a small document)."""
    stash_voice(msg_id, mime, data)
    if name:
        _MEDIA_NAMES[str(msg_id)] = name[:120]


_MEDIA_NAMES: dict[str, str] = {}


def stash_voice(msg_id: Any, mime: str, data: bytes) -> None:
    import time as _t
    now = _t.time()
    for k in [k for k, v in _VOICE_BYTES.items() if now - v[2] > 1800]:
        _VOICE_BYTES.pop(k, None)
    while len(_VOICE_BYTES) >= 30:
        _VOICE_BYTES.pop(next(iter(_VOICE_BYTES)))
    _VOICE_BYTES[str(msg_id)] = (mime or "audio/ogg", data, now)


def effective_mode(cfg: dict[str, Any], contact: WaContact) -> str:
    """auto | draft. Global "shadow" (test phase) forces drafts for everyone. See explain_mode for the order and the reason."""
    return explain_mode(cfg, contact)[0]


# ── Phase 2 — Meta-cost counter (WhatsApp Cloud-API replies per month) ───────
# Money rules (Phase 3 §3): first 1,000 service replies/month free, then
# $0.0037 each (Bangladesh utility rate). At 800 the owner is warned: the
# warning goes once a month from deliver() (alerts.owner_notice, N10 2026-12-17;
# meta_cost_status() also reports it). At 1,000 non-urgent replies are HELD for the owner;
# urgent ones still send (the money is tiny — owner decision, recorded as
# an assumption). Stored in the settings table under META_COST_KEY.

META_COST_KEY = "va_meta_cost"
META_FREE_MONTHLY = 1000
META_NOTIFY_AT = 800
META_UTILITY_RATE_USD = 0.0037


def _meta_month(now: datetime | None = None) -> str:
    return (now or utcnow()).strftime("%Y-%m")


def meta_cost_estimate(count: int) -> float:
    """Estimated USD for `count` Cloud-API replies this month."""
    return round(max(0, count - META_FREE_MONTHLY) * META_UTILITY_RATE_USD, 2)


async def get_meta_cost(db: AsyncSession) -> dict[str, Any]:
    """This month's counter: {month, count, notified_800}."""
    try:
        raw = await _get_val(db, META_COST_KEY)
        data = json.loads(raw) if raw else {}
    except ValueError:
        data = {}
    if not isinstance(data, dict) or data.get("month") != _meta_month():
        return {"month": _meta_month(), "count": 0, "notified_800": False}
    return {"month": data.get("month"), "count": int(data.get("count") or 0),
            "notified_800": bool(data.get("notified_800"))}


async def meta_cost_status(db: AsyncSession) -> dict[str, Any]:
    """Helper for the alerts agent: count, free replies left, estimated cost,
    and whether the 800-warning is due (and not yet sent)."""
    cur = await get_meta_cost(db)
    count = cur["count"]
    return {**cur, "free_left": max(0, META_FREE_MONTHLY - count),
            "estimated_cost_usd": meta_cost_estimate(count),
            "notify_due": count >= META_NOTIFY_AT and not cur["notified_800"],
            "holding_non_urgent": count >= META_FREE_MONTHLY}


async def meta_cost_mark_notified(db: AsyncSession) -> None:
    """The alerts agent calls this after sending the 800-warning."""
    cur = await get_meta_cost(db)
    cur["notified_800"] = True
    await _set_val(db, META_COST_KEY, json.dumps(cur))
    await db.commit()


async def record_meta_reply(db: AsyncSession, *, urgent: bool = False) -> dict[str, Any]:
    """Count one delivered Cloud-API reply. Returns {action, count, ...} where
    action is 'ok' | 'notify' (first crossing 800) | 'hold' (≥1,000 and not
    urgent — the caller holds the NEXT non-urgent reply, never this one)."""
    cur = await get_meta_cost(db)
    cur["count"] = int(cur.get("count") or 0) + 1
    action = "ok"
    if cur["count"] >= META_FREE_MONTHLY and not urgent:
        action = "hold"
    elif cur["count"] >= META_NOTIFY_AT and not cur.get("notified_800"):
        action = "notify"
    await _set_val(db, META_COST_KEY, json.dumps(cur))
    await db.commit()
    return {"action": action, "count": cur["count"], "free_left": max(0, META_FREE_MONTHLY - cur["count"]),
            "estimated_cost_usd": meta_cost_estimate(cur["count"])}


async def meta_cost_hold(db: AsyncSession, *, urgent: bool) -> bool:
    """True when a non-urgent reply must be held for the owner (≥1,000)."""
    if urgent:
        return False
    cur = await get_meta_cost(db)
    return cur["count"] >= META_FREE_MONTHLY


async def meta_cost_summary(db: AsyncSession) -> dict[str, Any]:
    """Digest lines for the morning summary (Phase 7): monthly API replies,
    free remaining, estimated cost."""
    st = await meta_cost_status(db)
    lines = [f"WhatsApp স্বয়ংক্রিয় উত্তর এই মাসে: {brain.bn_digits(st['count'])}টি · ফ্রি বাকি: {brain.bn_digits(st['free_left'])}টি · "
             f"আনুমানিক খরচ: ${st['estimated_cost_usd']:.2f}"]
    return {"lines": lines, **st}


def window_rescue_list(contacts: list[Any], now: datetime | None = None) -> list[dict[str, Any]]:
    """Phase 7: chats whose free 24h window closes within 120 minutes —
    a regular digest part (not only behind the chief_briefing switch)."""
    now = now or utcnow()
    out = []
    for c in contacts:
        last = getattr(c, "last_inbound_at", None)
        if not last:
            continue
        left = 24 * 60 - int((now - last).total_seconds() // 60)
        if 0 < left <= 120:
            out.append({"name": getattr(c, "name", None) or getattr(c, "phone", "?"), "remaining_min": left})
    return sorted(out, key=lambda r: r["remaining_min"])


# ── Phase 7 — per-person reply timing ─────────────────────────────────────────
# The owner's own median reply delay, computed from the message history:
# greetings go fast, important messages wait a little (an instant reply to
# everything is itself an AI tell). Never faster than the owner's median.

def median_reply_delay(delays_s: list[float]) -> float | None:
    """Median of a list of reply delays (seconds); None when no data."""
    import statistics

    vals = sorted(float(d) for d in delays_s if d is not None and float(d) >= 0)
    return float(statistics.median(vals)) if vals else None


def median_delay_from_recent(recent: list[dict[str, Any]]) -> float | None:
    """Median owner reply delay from recent messages (newest first): for each
    inbound message, the seconds until the next outbound reply."""
    delays: list[float] = []
    pending_in: datetime | None = None
    for m in reversed(recent):  # oldest first
        at = m.get("created_at")
        if not isinstance(at, datetime):
            continue
        if m.get("direction") == "in":
            pending_in = at
        elif m.get("direction") == "out" and pending_in is not None and m.get("status") in ("sent", "queued", "sending"):
            delays.append((at - pending_in).total_seconds())
            pending_in = None
    return median_reply_delay(delays)


def timing_delay_for(reason: str, priority: int, median_s: float | None, base_delay: int) -> int:
    """Adjust the send delay by timing policy: greetings fast, important
    messages never faster than the owner's own median (capped at 2 min)."""
    if reason == "salam":
        return min(base_delay, 45)
    if priority >= 3 and median_s:
        return max(base_delay, min(int(median_s), 120))
    return base_delay


# ── Phase 7 — "stayed silent" log (metadata only, same audit store as Phase 0)

async def log_silence(db: AsyncSession, contact: WaContact, reason: str) -> None:
    """Record that the proactive engine chose silence — and why. Metadata
    only: contact + reason, never message content."""
    try:
        tier = privacy.TIER_LOCAL_ONLY if privacy.is_private(contact) else privacy.TIER_PLAIN
        await privacy.record_ai_audit(db, privacy.audit_entry(
            provider="brain", tier=tier, pseudonymized=False,
            message_id=str(contact.id), event=f"stayed_silent:{reason}"))
    except Exception:  # noqa: BLE001 — logging silence must never break the flow
        pass


# ── Phase 1 — record an approval / rejection / draft-edit as a learned example

TEMPLATE_PROPOSALS_KEY = "va_template_proposals"
CORRECTION_COUNTS_KEY = "va_correction_counts"


async def record_owner_correction(db: AsyncSession, contact: WaContact, inbound_text: str, draft_text: str,
                                  final_text: str, source: str, *, category: str = "", topic: str = "",
                                  family_ai: bool = False) -> dict[str, Any]:
    """Store (inbound → approved reply) in the example bank + the draft→final
    diff, and feed real corrections into style_engine.graduate(). Tier 0 is
    never stored. Returns {stored, tier, proposal} — proposal is set when 3+
    same corrections on the same topic+person propose a template (owner
    approval still required; see approve_template_proposal). The caller
    commits (this only mutates contact.profile + settings rows)."""
    from app.assistant.master_plan import style_engine as _se

    tier = privacy.classify_tier(inbound_text, is_family=bool(getattr(contact, "is_family", False)),
                                 family_ai=family_ai, category=category or getattr(contact, "category", None))
    prof, _ex, why = memory.add_example(contact.profile, inbound=inbound_text, reply=final_text,
                                         source=source, category=category or getattr(contact, "category", "") or "",
                                         topic=topic or getattr(contact, "category", "") or "",
                                         tier=tier, draft=draft_text)
    stored = _ex is not None
    if stored:
        contact.profile = prof
    proposal = None
    if stored and (source in ("owner_corrected", "telegram_edit")):
        try:
            raw = await _get_val(db, CORRECTION_COUNTS_KEY)
            counts = json.loads(raw) if raw else {}
        except ValueError:
            counts = {}
        if not isinstance(counts, dict):
            counts = {}
        fed = _se.feed_correction(counts, topic or category or "general", str(contact.id))
        await _set_val(db, CORRECTION_COUNTS_KEY, json.dumps(counts))
        if fed.get("proposal"):
            try:
                raw_p = await _get_val(db, TEMPLATE_PROPOSALS_KEY)
                props = json.loads(raw_p) if raw_p else []
            except ValueError:
                props = []
            if not isinstance(props, list):
                props = []
            fed["proposal"]["id"] = uuid.uuid4().hex[:12]
            fed["proposal"]["at"] = utcnow().isoformat(timespec="seconds")
            props.insert(0, fed["proposal"])
            await _set_val(db, TEMPLATE_PROPOSALS_KEY, json.dumps(props[:50]))
            proposal = fed["proposal"]
    return {"stored": stored, "tier": tier, "why": why, "proposal": proposal}


async def approve_template_proposal(db: AsyncSession, proposal_id: str, *,
                                    eval_correct: int = 0, eval_total: int = 0) -> dict[str, Any]:
    """Promote a proposed template to a real teach rule — ONLY through the
    98% gate AND the owner's approval (this call IS the owner's approval).
    Without a passing held-out check set the promotion is refused."""
    from app.assistant import wa_teach
    from app.assistant.master_plan import style_engine as _se

    gate = _se.evaluate_gate(eval_correct, eval_total)
    if not gate["passed"]:
        return {"ok": False, "why": gate["reason"]}
    try:
        raw = await _get_val(db, TEMPLATE_PROPOSALS_KEY)
        props = json.loads(raw) if raw else []
    except ValueError:
        props = []
    if not isinstance(props, list):
        props = []
    target = next((p for p in props if isinstance(p, dict) and p.get("id") == proposal_id), None)
    if not target:
        return {"ok": False, "why": "প্রস্তাবটি পাওয়া যায়নি"}
    rule = await wa_teach.add_rule(db, category="reply_style",
                                   title=f"তৈরি বার্তা: {target.get('topic', '')}",
                                   rule_text=f"এই ধরনের উত্তরে সবসময় এই ধাঁচে লিখবে (মালিক অনুমোদিত, {target.get('corrections', 3)} বার সংশোধন থেকে শেখা)।",
                                   source="template_promotion")
    target["status"] = "approved"
    target["rule_id"] = rule.get("id")
    await _set_val(db, TEMPLATE_PROPOSALS_KEY, json.dumps(props[:50]))
    await db.commit()
    return {"ok": True, "rule": rule}


# ── sending ───────────────────────────────────────────────────────────────────

MAX_SEND_RETRIES = 4  # retryable send failures: at most this many automatic retries, then failed


async def deliver(db: AsyncSession, msg_id: uuid.UUID) -> bool:
    """Send one queued message. Claims it first so cron and the in-process timer can never both send."""
    claimed = await db.execute(update(WaMessage).where(WaMessage.id == msg_id, WaMessage.status == "queued")
                               .values(status="sending").returning(WaMessage.id))
    if claimed.first() is None:
        await db.rollback()
        return False
    await db.commit()
    msg = await db.get(WaMessage, msg_id)
    contact = await db.get(WaContact, msg.contact_id) if msg else None
    if not msg or not contact:
        return False
    owner_approved = bool((msg.meta or {}).get("owner_approved")) or (msg.reason or "") in ("owner", "manual")
    if (msg.reason or "") not in ("owner", "manual"):
        # Master-switch recheck (Round 2): a reply queued while the switch was on must NOT go out
        # after the owner turned everything off — it stays queued and goes when he turns it back on.
        # The owner's own manual sends are not the assistant and are never blocked here. An
        # owner-approved draft is still bound by the master/emergency switch (safeguard), but not
        # by the mode/platform/channel kills below: approving that draft WAS the owner's decision.
        wcfg.use_scope(wcfg.scope_for_channel(contact.channel))
        cfg_send = await wcfg.load_config(db)
        if not wcfg.is_active(cfg_send):
            msg.status, msg.error = "queued", "সব চালু/বন্ধ সুইচ বন্ধ বা জরুরি বন্ধ চালু — পাঠানো হয়নি; চালু করলে যাবে"
            await db.commit()
            return False
        if not owner_approved:
            # Send-time kill recheck: queued while auto was on, killed before it went out.
            # Held as a visible draft (never silently sent later, never lost).
            kill = ""
            if cfg_send.get("mode") != "auto":
                kill = "সাধারণ সেটিং: এখন শুধু খসড়া — নিজে উত্তর বন্ধ থাকায় ধরে রাখা হলো"
            elif getattr(contact, "mode", None) in ("draft", "telegram", "notify"):
                kill = "ব্যক্তি: এই ব্যক্তির জন্য নিজে উত্তর বন্ধ — খসড়া ধরে রাখা হলো"
            else:
                kill = channel_kill_reason(cfg_send, contact)
            if kill:
                msg.status, msg.error, msg.send_after = "draft", kill, None
                msg.meta = {**(msg.meta or {}), "held_reason": kill, "held_at": utcnow().isoformat(timespec="seconds")}
                await db.commit()
                return False
        # N5 (single send ledger, owner plan 2026-12-17): one reply goes out ONCE, whatever the path
        # (WhatsApp Business server / phone fallback / SMS). The same assistant text to the same person
        # already sent or on its way in the last few minutes is not sent a second time.
        if await _same_reply_just_sent(db, msg):
            why = "একই উত্তর এইমাত্র এই মানুষটির কাছে গেছে — দ্বিতীয়বার পাঠানো হয়নি"
            msg.status, msg.error, msg.send_after = "skipped", why, None
            msg.meta = {**(msg.meta or {}), "dup_of_recent": True}
            await db.commit()
            return False
    if (contact.channel or "whatsapp") != "whatsapp":
        return await dispatch.deliver_other(db, msg, contact)
    if not (contact.phone or "").isdigit():
        # BSUID/username-only contact: no phone number exists to send to, but
        # that is not a terminal failure — keep it as a held draft the owner
        # can copy into WhatsApp himself (or send once a number is linked).
        held = "এই ব্যক্তি WhatsApp username ব্যবহার করছেন, ফোন নম্বর পাওয়া যায়নি — খসড়া ধরে রাখা হলো, সরাসরি WhatsApp-এ উত্তর দিন"
        msg.status, msg.error, msg.send_after = "draft", held, None
        msg.meta = {**(msg.meta or {}), "held_reason": held, "bsuid_only": True}
        await db.commit()
        return False
    assistant_reply = (msg.reason or "") not in ("owner", "manual")
    if assistant_reply and (contact.is_blocked or contact.state == "owner"):
        msg.status, msg.error = "skipped", "আপনি নিজে নিয়েছেন বা নম্বর ব্লক — পাঠানো হয়নি"
    elif contact.last_inbound_at is None or utcnow() - contact.last_inbound_at > WINDOW:
        # 24h window closed: the template-free phone path gets first chance (same helper the #131047 branch uses).
        if not await _phone_fallback(db, msg, contact, await wcfg.load_config(db)):
            msg.status, msg.error = "failed", "২৪ ঘণ্টার সময় শেষ — ফোন-পথেও পাঠানো যায়নি, তাই মালিকের কাছে ধরে রাখা হয়েছে; তৈরি বার্তা কখনো পাঠানো হয় না"
    else:
        # Phase 2 (Meta cost): at 1,000 Cloud-API replies/month, non-urgent
        # replies are held for the owner instead of billed. Urgent still sends.
        if await meta_cost_hold(db, urgent=(contact.priority == 1)):
            msg.status, msg.error = "queued", "মাসের ১,০০০ ফ্রি স্বয়ংক্রিয় উত্তর শেষ — জরুরি নয়, তাই মালিকের কাছে ধরে রাখা হয়েছে"
            await db.commit()
            return False
        try:
            creds = await wcfg.get_secrets(db)
            plain_body = privacy.unseal(msg.body) or ""
            cfg_now = await wcfg.load_config(db)
            from app.assistant import wa_voice_tts

            last_in_kind = (
                await db.execute(
                    select(WaMessage.kind)
                    .where(WaMessage.contact_id == contact.id, WaMessage.direction == "in")
                    .order_by(WaMessage.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            vpol = wa_voice_tts.resolve_voice_policy(cfg_now, inbound_is_audio=(last_in_kind == "audio"))
            if wa_voice_tts.is_script_reply(getattr(msg, "reason", None), msg.meta):
                vpol = {**vpol, "should_send_voice": False}  # owner 2026-12-22: scripted acks go as text, never robot voice
            sent_wa_id = ""
            audio_already_sent = bool((msg.meta or {}).get("audio_sent"))
            if vpol["should_send_voice"] and plain_body and not audio_already_sent:
                # Phase 0 (a): reply text is pseudonymized before it leaves for
                # Edge-TTS (Microsoft) — names/phones/numbers become placeholders
                # (sanitize_for_speech drops the bracket tokens when spoken).
                tts_text, _tts_map = privacy.pseudonymize(plain_body, names=(contact.name,) if contact.name else ())
                tts = await wa_voice_tts.synthesize_bangla_voice(tts_text, gender=vpol["gender"])
                if tts:
                    audio_bytes, audio_mime, audio_name = tts
                    media_id = await wa_send.upload_media(creds, audio_bytes, audio_mime, audio_name)
                    sent_wa_id = await wa_send.send_audio(creds, contact.phone, media_id)
                    msg.meta = {**(msg.meta or {}), "audio_sent": True}
                    if vpol["mode"] == "TEXT_AND_VOICE":
                        await wa_send.send_text(creds, contact.phone, plain_body)
                elif vpol["fallback_to_text"]:
                    sent_wa_id = await wa_send.send_text(creds, contact.phone, plain_body)
                else:
                    # F-13 (restoration 2026-12-15): voice-only, the voice could not be made and text is not allowed —
                    # nothing went out, so it must never be shown as sent. Retried like any temporary failure.
                    raise wa_send.SendError("কণ্ঠ তৈরি করা যায়নি, আর শুধু-কণ্ঠ বেছে রাখা আছে — বার্তা যায়নি", retryable=True)
            else:
                sent_wa_id = await wa_send.send_text(creds, contact.phone, plain_body)
            msg.wa_id = sent_wa_id or msg.wa_id
            msg.status, msg.sent_at, msg.delivery, msg.error = "sent", utcnow(), "sent", None
            contact.last_outbound_at = msg.sent_at
            try:  # Phase 2: count this delivered Cloud-API reply for the monthly Meta-cost counter.
                cost = await record_meta_reply(db, urgent=(contact.priority == 1))
                if cost.get("action") == "notify":
                    # N10 (2026-12-17): the 800 warning was counted but never sent — now it reaches the owner once a month.
                    await alerts.owner_notice(
                        db, f"⚠ এই মাসে WhatsApp Business-এর স্বয়ংক্রিয় উত্তর {brain.bn_digits(cost['count'])}টি হয়েছে — "
                            f"ফ্রি বাকি {brain.bn_digits(cost['free_left'])}টি। ১,০০০ পেরোলে জরুরি নয় এমন উত্তর আপনার কাছে ধরে রাখা হবে "
                            "(খরচ এড়াতে); জরুরি উত্তর যাবেই।", target="p2", open_path="alerts")
                    await meta_cost_mark_notified(db)
            except Exception:  # noqa: BLE001 — counting/warning must never break a send
                pass
            try:
                from app.assistant.master_plan import outbound_jobs as _mp_jobs

                # Phase 0 (b): the audit chain stores METADATA ONLY — contact,
                # channel, message id — never the reply text (it used to keep
                # the first 60 characters of every sent reply).
                await _mp_jobs.record_audit(db, "outbound_sent", f"{contact.name or contact.phone}:{msg.channel}:id={msg.id}:sent", cfg_now)
            except Exception:  # noqa: BLE001
                pass
        except wa_send.SendError as exc:
            err = str(exc)[:290]
            tries = max(int((msg.meta or {}).get("send_tries", 0) or 0), int((msg.meta or {}).get("rl", 0) or 0))
            retryable = bool(getattr(exc, "retryable", False)) or wa_send.is_retryable_error(err)
            if retryable and tries < MAX_SEND_RETRIES and "#131047" not in err:
                # Transient Meta/network failure: bounded exponential backoff,
                # then it becomes a plain failure the owner can retry by hand.
                # #131056 (one message per 6 s per person) backs off faster.
                delay_s = min(256, 4 ** (tries + 1)) if "#131056" in err else min(900, 60 * (2 ** tries))
                msg.status, msg.send_after = "queued", utcnow() + timedelta(seconds=delay_s)
                msg.error = f"{err} · নিজে থেকে আবার চেষ্টা হবে"[:290]
                msg.meta = {**(msg.meta or {}), "send_tries": tries + 1, "rl": tries + 1}
            elif "#131047" in err:
                # Meta says the 24h window is closed: the template-free phone path takes over (helper below).
                if not await _phone_fallback(db, msg, contact, cfg_now):
                    msg.status, msg.error = "failed", f"{err} · ফোন-পথেও পাঠানো যায়নি"[:290]
            else:
                msg.status, msg.error = "failed", err
                if any(c in err for c in AUTH_CODES):
                    await _alert_token(db)
    await db.commit()
    return msg.status == "sent"


AUTH_CODES = ("#190", "#131005", "টোকেন", "চাবি")  # errors that mean "the token is dead or not allowed to send"
DUP_REPLY_WINDOW = timedelta(minutes=10)


def _norm_reply(text: str) -> str:
    return " ".join((text or "").split()).casefold()


def _last_ten(phone: str | None) -> str:
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    return digits[-10:] if len(digits) >= 10 else ""


async def whatsapp_of_person(db: AsyncSession, contact: WaContact, person_ids: list[Any]) -> WaContact | None:
    """Owner 2026-12-22 ("মিসডকল … ওয়াটসআপ যাতে মেসেজ যায়"): the same human's WhatsApp Business chat, for answering a call that
    came in by phone or as a WhatsApp-call notification. Linked people first, then the same phone number. None = no such chat."""
    if (contact.channel or "whatsapp") == "whatsapp":
        return contact
    linked = [i for i in person_ids if i != contact.id]
    if linked:
        for c in (await db.execute(select(WaContact).where(WaContact.id.in_(linked), WaContact.channel == "whatsapp"))).scalars().all():
            if (c.phone or "").isdigit() and not c.is_blocked:
                return c
    phone = contact.phone or ""
    if phone.startswith("notif:com.whatsapp.w4b:") and (contact.name or "").strip():
        # a WhatsApp Business call notification carries only the saved name: exactly ONE real chat with that name, or none
        same = (await db.execute(select(WaContact).where(WaContact.channel == "whatsapp", WaContact.name == contact.name).limit(2))).scalars().all()
        if len(same) == 1 and (same[0].phone or "").isdigit() and not same[0].is_blocked:
            return same[0]
    tail = _last_ten(contact.phone)
    if tail:
        for c in (await db.execute(select(WaContact).where(WaContact.channel == "whatsapp", WaContact.phone.like(f"%{tail}")).limit(3))).scalars().all():
            if (c.phone or "").isdigit() and not c.is_blocked:
                return c
    return None


async def _same_reply_just_sent(db: AsyncSession, msg: WaMessage) -> bool:
    """N5: True when this person already got (or is getting) the very same assistant text in the last
    10 minutes through ANY path — a second copy would only be noise. Bodies are sealed, so the few
    recent rows are unsealed and compared in plain form; the owner's own sends never count."""
    plain = _norm_reply(privacy.unseal(msg.body) or "")
    if not plain:
        return False
    since = utcnow() - DUP_REPLY_WINDOW
    rows = (await db.execute(
        select(WaMessage.body).where(
            WaMessage.contact_id == msg.contact_id, WaMessage.direction == "out", WaMessage.id != msg.id,
            WaMessage.status.in_(("sent", "sending")), WaMessage.created_at >= since,
        ).order_by(WaMessage.created_at.desc()).limit(8))).scalars().all()
    return any(_norm_reply(privacy.unseal(b) or "") == plain for b in rows)


async def _phone_fallback(db: AsyncSession, msg: WaMessage, contact: WaContact, cfg: dict[str, Any]) -> bool:
    """Template-free phone path (Round 2): the 24h cloud window is closed, so instead of an approved
    template, record a durable phone send request (InboxCommand kind="reply", the channel PollService
    already polls) and let the owner's phone send the SAME text from his own WhatsApp app through the
    notification reply box. The phone's /device/ack marks this message sent or failed.
    Guarded by the master_plan `coex_window_guard` switch. True when the request was recorded."""
    try:
        from app.assistant.master_plan import switches

        if not switches.is_on("coex_window_guard", cfg):
            return False
        target = f"notif:com.whatsapp.w4b:{contact.name}" if contact.name else contact.phone
        # N5: one phone request per reply — a second deliver() of the same message reuses the open one.
        open_cmd = (await db.execute(select(InboxCommand.id).where(
            InboxCommand.msg_id == msg.id, InboxCommand.status.in_(("pending", "fetched"))).limit(1))).scalar_one_or_none()
        if open_cmd is None:
            await dispatch.queue_for_device(db, kind="reply", target=target,
                                            body=privacy.unseal(msg.body) or "", msg_id=msg.id)
        msg.status, msg.delivery = "sending", "device"
        msg.error = "২৪ ঘণ্টার সময় শেষ — তৈরি বার্তা ছাড়াই ফোনের নিজের WhatsApp দিয়ে পাঠানো হচ্ছে"
        msg.meta = {**(msg.meta or {}), "phone_fallback": True}
        return True
    except Exception as exc:  # noqa: BLE001 — no device / queue problem: caller keeps the plain failure
        logger.info("phone fallback unavailable: %s", type(exc).__name__)
        return False


async def _alert_token(db: AsyncSession) -> None:
    """One bell notification (at most every 6 hours) when sending fails because of the token."""
    last = brain._parse_dt(await _get_val(db, "wa_token_alert_at"))
    if last and utcnow() - last < timedelta(hours=6):
        return
    await _set_val(db, "wa_token_alert_at", utcnow().isoformat(timespec="seconds"))
    await create_notification(db, type="wa_token", severity="warning", title="WhatsApp উত্তর যাচ্ছে না — চাবি বদলাতে হবে",
                              body="Meta চাবিটি নিচ্ছে না। System user-এর স্থায়ী চাবি বানিয়ে সংযোগ ট্যাবে বসান; আটকে থাকা উত্তর নিজেই আবার যাবে।",
                              link="/sumon/whatsapp?tab=setup")
    await alerts.owner_notice(db, "⚠ WhatsApp Business-এর উত্তর যাচ্ছে না — Meta চাবিটি আর নিচ্ছে না। অ্যাপের সংযোগ পাতায় নতুন "
                                  "স্থায়ী চাবি বসান; আটকে থাকা উত্তরগুলো নিজেই আবার যাবে।", target="p2", open_path="channels")  # F-08


async def _later(msg_id: uuid.UUID, seconds: float) -> None:
    """Best-effort timer; cron is the guarantee (the free server can sleep)."""
    await asyncio.sleep(seconds)
    async with AsyncSessionLocal() as db:
        await deliver(db, msg_id)


# ── inbound ───────────────────────────────────────────────────────────────────

async def _notify(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, d: brain.Decision, recent: list[dict[str, Any]], force: bool = False) -> bool:
    if not (d.notify and cfg.get("notify", {}).get("urgent", True)):
        return False
    cut = utcnow() - timedelta(minutes=10)
    # one alert per 10 minutes per person, unless this message is MORE urgent than the one already alerted (older rows count as p1)
    if not force and any((m.get("meta") or {}).get("notified") and m["created_at"] >= cut and int((m.get("meta") or {}).get("notified_p", 1)) <= d.priority
                         for m in recent if m["direction"] == "in"):
        return False
    from app.assistant import wa_coexist as _cx  # local: wa_coexist imports this module
    if _cx.owner_is_watching(contact, utcnow()):
        # Owner 2026-12-22 (Abid): "আমি চ্যাট দেখেছি, তবু জরুরি নোটিফিকেশন" — he has this very chat open on screen,
        # so he already sees it: no alarm. It still counts as told (he is looking at it), so no second alarm follows.
        return True
    who = contact.name or contact.phone
    if wcfg.scope_for_channel(contact.channel) == "app":
        # The phone app's conversations alert only in the app (phone alarm + its Telegram bot), never in the website's bell.
        # True only when the alert really went out (held by quiet time / daily cap / the platform's own setting = False).
        return await alerts.push_owner(db, cfg, contact, d)
    await create_notification(db, type="wa_message", severity="warning" if d.priority in (1, 2, 4) else "info",
                              title=f"WhatsApp · {who} · {PRIO_LABEL.get(d.priority, '')}", body=d.summary or None,
                              link=f"/sumon/whatsapp?c={contact.id}", meta={"contact_id": str(contact.id), "priority": d.priority})
    # F-04 (restoration 2026-12-15): "told" must mean the owner was really alerted (quiet time / daily cap can hold it),
    # exactly like the app branch above — the scripted "he has been informed" depends on it.
    return await alerts.push_owner(db, cfg, contact, d)


def _media_hub_flags(cfg: dict[str, Any], *, is_family: bool = False, category: str | None = None,
                     message_id: str | None = None) -> dict[str, Any]:
    """N9 privacy flags passed explicitly to every media/voice ai_hub.run call (backed up by privacy.CALL_CONTEXT)."""
    ctx = privacy.current_call_context()
    ai_cfg = cfg.get("ai") or {}
    fam = bool(is_family or ctx.get("is_family"))
    cat = category if category is not None else ctx.get("category")
    priv = bool(fam or ctx.get("is_private") or cat == "personal")
    fam_ai = bool(ai_cfg.get("family_ai") or ctx.get("family_ai"))
    # Note: when cfg["ai"] explicitly sets private_voice=False, honor False; otherwise fall back to ctx/cfg.
    pv = ai_cfg["private_voice"] if "private_voice" in ai_cfg else ctx.get("private_voice", False)
    return {
        "is_family": fam,
        "family_ai": fam_ai,
        "private_media": bool(pv),
        "category": cat,
        "message_id": message_id or ctx.get("message_id"),
        "sensitive": priv,
        "allow_cache": not priv,
    }


async def _fetch_wa_media_with_vault(db: AsyncSession, media_id: str, *, prefer_vault: bool = False) -> tuple[str, bytes]:
    """Fetch WhatsApp media — for family/private media (`prefer_vault=True`), read from the isolated authenticated
    Cloudinary vault first when already archived (§7ক-5), falling back to Meta (`wa_send.fetch_media`)."""
    from app.assistant import media_store

    arc: dict[str, Any] | None = None
    try:
        row = (await db.execute(select(WaMessage).where(WaMessage.meta["media_id"].as_string() == media_id))).scalars().first()
        raw_arc = (row.meta or {}).get("media_archive") if row and isinstance(row.meta, dict) else None
        if isinstance(raw_arc, dict) and raw_arc.get("pid"):
            arc = raw_arc
    except Exception:  # noqa: BLE001
        arc = None
    if prefer_vault and arc:
        got = await media_store.fetch(arc, 20 * 1024 * 1024)
        if got:
            return got
    try:
        return await wa_send.fetch_media(await wcfg.get_secrets(db), media_id)
    except Exception:
        if arc:
            got = await media_store.fetch(arc, 20 * 1024 * 1024)
            if got:
                return got
        raise


STT_LANGUAGE = "bn"  # Bangla and Sylheti voice notes alike; free Whisper first, Gemini only when it hears nothing


async def _whisper_first(db: AsyncSession, cfg: dict[str, Any], data: bytes, mime: str,
                         *, is_family: bool = False) -> str | None:
    """Master Plan §2/§5-step1 (Round 2): Groq Whisper is the FIRST transcription attempt in the real
    inbound flow. N9 guard: family audio is blocked unless family_ai or private_voice is enabled."""
    flags = _media_hub_flags(cfg, is_family=is_family)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None
    try:
        from app.assistant.master_plan import stt

        # N8 measured 2026-12-17 on real Sylheti speech: left to guess, Whisper writes it as an English
        # translation or in Hindi letters (which then cost a Gemini pass). Told "bn", stt.transcribe()
        # also attaches the Sylheti + owner glossary prompt automatically.
        text, _engine = await stt.transcribe(db, data, mime, cfg, language=STT_LANGUAGE)
        return (text or "").strip() or None
    except Exception as exc:  # noqa: BLE001 — Whisper must never block the flow
        logger.info("whisper-first skipped: %s", type(exc).__name__)
        return None


async def _transcribe(db: AsyncSession, cfg: dict[str, Any], media_id: str,
                      *, is_family: bool = False, category: str | None = None,
                      message_id: str | None = None) -> tuple[str | None, str]:
    """Transcribe a WhatsApp voice note. Returns (text, reason_bn): `reason_bn`
    is a Bangla explanation when transcription was allowed but failed, so the
    thread shows why instead of silent nothing. Empty reason = not attempted
    (AI/voice switch off) or success."""
    if not (cfg.get("ai", {}).get("enabled") and cfg["ai"].get("voice")):
        return None, ""
    if not media_id:
        return None, "ভয়েস লেখা যায়নি — অডিওর ঠিকানা পাওয়া যায়নি"
    flags = _media_hub_flags(cfg, is_family=is_family, category=category, message_id=message_id)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None, ""
    try:
        from app.assistant import ai_hub

        # Phase 6 + N9: media-id cache is NEVER used in plaintext for private/family contacts.
        if not flags["sensitive"]:
            cached = ai_hub.media_cache_get(ai_hub._media_cache, media_id)
            if cached:
                return cached[:1500], ""
        try:
            mime, data = await _fetch_wa_media_with_vault(db, media_id, prefer_vault=flags["is_family"])
        except Exception:  # noqa: BLE001 — old/expired media: say so, never the raw error
            logger.info("wa transcribe: media fetch failed for %s", (media_id or "")[:12])
            return None, "ভয়েস লেখা যায়নি — অডিও ডাউনলোড হয়নি"
        text, why = await _transcribe_bytes(
            db, cfg, data, mime,
            is_family=is_family, category=category, message_id=message_id,
        )
        if text and not flags["sensitive"]:
            ai_hub.media_cache_put(ai_hub._media_cache, media_id, text)
        return text, why
    except Exception as exc:  # noqa: BLE001 — never block the flow; the owner sees the reason, not the raw error
        logger.info("wa transcribe skipped: %s", type(exc).__name__)
        return None, "ভয়েস লেখা যায়নি — AI শুনতে পারেনি"


async def _transcribe_bytes(db: AsyncSession, cfg: dict[str, Any], data: bytes, mime: str,
                            *, is_family: bool = False, category: str | None = None,
                            message_id: str | None = None) -> tuple[str | None, str]:
    """Audio bytes → text: Groq Whisper first, then Gemini listens again (Sylheti-aware) when Whisper gave nothing,
    a silence loop or the wrong script. Same (text, reason_bn) contract as _transcribe."""
    if not (cfg.get("ai", {}).get("enabled") and cfg["ai"].get("voice")):
        return None, ""
    flags = _media_hub_flags(cfg, is_family=is_family, category=category, message_id=message_id)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None, ""
    try:
        from app.assistant import ai_hub

        heard = await _whisper_first(db, cfg, data, mime, is_family=flags["is_family"])
        if heard and not transcript_suspect(heard):
            clean_heard = privacy.mask_sensitive(heard[:1500]) if flags["sensitive"] else heard[:1500]
            return clean_heard, ""
        # Second pass (restored ABO two-pass Sylheti engine, commit a951cfa8): Whisper gave nothing, a silence loop or
        # the wrong script (Hindi/Arabic letters for Sylheti speech) — Gemini listens again, told it may be Sylheti.
        out = await ai_hub.run(
            db,
            "vision",
            "Transcribe this voice message accurately in Bangla script. The speaker is from Sylhet, Bangladesh "
            "and frequently speaks Sylheti (e.g. কিতা, কিলা, অইছে, খইছইন, যাইমু, আইমু, টেখা, বাক্কা, ভালা), "
            "standard Bangla, or mixed Bangla-English. Write Bangla/Sylheti speech in clean Bangla script "
            "(never Hindi/Devanagari or Arabic letters), and keep English terms/numbers accurate. "
            "Output only the spoken text. If it is silence or unintelligible output nothing.",
            "Transcribe.",
            images=[(mime, data)],
            max_tokens=500,
            **flags,
        )
        if out.strip() and not transcript_suspect(out):
            clean_out = out.strip()[:1500]
            return (privacy.mask_sensitive(clean_out) if flags["sensitive"] else clean_out), ""
        return None, "ভয়েস স্পষ্ট বোঝা যায়নি — শুনে দেখুন" if (heard or out.strip()) else "ভয়েস লেখা যায়নি — AI কিছু শুনতে পারেনি"
    except Exception as exc:  # noqa: BLE001
        logger.info("voice transcribe skipped: %s", type(exc).__name__)
        return None, "ভয়েস লেখা যায়নি — AI শুনতে পারেনি"


def learn_owner_address(contact: Any, owner_text: str | None) -> bool:
    """Restored ABO `learn_from_owner_reply_bg` (commit 0e642dc5): when the owner answers someone himself, remember
    how HE addresses them (তুই / তুমি / আপনি) and his last few replies, so the assistant speaks the same way.
    Family/private chats keep only the pronoun (no words). Returns True when the profile changed."""
    clean = (owner_text or "").strip()
    if len(clean) < 3 or contact is None:
        return False
    prof = dict(getattr(contact, "profile", None) or {})
    before = prof.get("address_pronoun")
    if any(w in clean for w in ("তুই", "তোর", "তোকে", "আছস", "করস")):
        prof["address_pronoun"] = "তুই"
    elif any(w in clean for w in ("তুমি", "তোমার", "তোমাকে", "আছো")):
        prof["address_pronoun"] = "তুমি"
    elif any(w in clean for w in ("আপনি", "আপনার", "আপনাকে")):
        prof["address_pronoun"] = "আপনি"
    if not privacy.is_private(contact):
        prof["recent_owner_replies"] = [*list(prof.get("recent_owner_replies") or []), brain.scrub(clean)[:240]][-5:]
    prof["last_owner_reply_at"] = utcnow().isoformat(timespec="minutes")
    contact.profile = prof
    return prof.get("address_pronoun") != before


_WHISPER_LOOP_PHRASES = ("thank you for watching", "thanks for watching", "please subscribe", "subscribe to my channel",
                         "i am very excited", "like and subscribe", "ধন্যবাদ দেখার জন্য", "সাবস্ক্রাইব করুন", "amara.org")


def transcript_suspect(txt: str | None) -> bool:
    """A transcription that must not be trusted (restored from ABO `_is_hallucinated_transcript` + `_has_wrong_script`):
    empty, a known Whisper silence phrase, the same clause/word looping, or letters of a script nobody here writes in."""
    import re as _re

    raw = (txt or "").strip()
    if not raw:
        return True
    low = _re.sub(r"\s+", " ", raw).lower()
    if len(_re.sub(r"[\W_]+", "", low)) < 2 or low.rstrip(".!?।, ") in ("you", "thank you", "thanks", "mbc", "bye"):
        return True
    if any(p in low for p in _WHISPER_LOOP_PHRASES):
        return True
    for ch in raw:  # Devanagari / other Indic / Arabic script = misheard Sylheti
        cp = ord(ch)
        if (0x0900 <= cp <= 0x097F) or (0x0A00 <= cp <= 0x0DFF) or (0x0600 <= cp <= 0x06FF):
            return True
    clauses = [c.strip() for c in _re.split(r"[.!?।;\n]+", low) if len(_re.sub(r"\W+", "", c)) >= 2]
    if len(clauses) >= 3 and max(clauses.count(c) for c in clauses) >= 3:
        return True
    words = [w.strip(".,!?।:;\"'()") for w in low.split() if w.strip(".,!?।:;\"'()")]
    if len(words) >= 4 and max(words.count(w) for w in words) >= max(4, len(words) * 0.6):
        return True
    return False


def _store_transcript(msg, text: str | None, why: str) -> str | None:
    """Store a transcription — or, when it was allowed but failed, the Bangla
    reason as the visible transcript (plus machine-readable meta), so the
    thread shows why instead of silent nothing. Returns what was stored."""
    if text:
        msg.transcript = text
        return text
    if why:
        # #64 (audit 2026-12-22): the reason lives in meta only — kept as the "transcript" the app showed it as the person's
        # own words (and offered to read it out in a voice). The thread shows it as a small note instead.
        msg.meta = {**(msg.meta or {}), "transcribe_error": why}
        # The reason is for the owner's thread only: returned as a "transcript" the brain would read
        # "ভয়েস লেখা যায়নি…" as the person's own words instead of using its voice-received rule (owner audit 2026-12-14).
        return None
    return None


async def _transcribe_telegram(db: AsyncSession, cfg: dict[str, Any], file_id: str,
                               *, is_family: bool = False, category: str | None = None,
                               message_id: str | None = None) -> tuple[str | None, str]:
    if not (cfg.get("ai", {}).get("enabled") and cfg["ai"].get("voice")):
        return None, ""
    if not file_id:
        return None, "ভয়েস লেখা যায়নি — অডিওর ঠিকানা পাওয়া যায়নি"
    flags = _media_hub_flags(cfg, is_family=is_family, category=category, message_id=message_id)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None, ""
    try:
        from app.assistant import ai_hub
        from app.assistant.channels import telegram

        try:
            mime, data = await telegram.fetch_file(file_id)
        except Exception:  # noqa: BLE001
            return None, "ভয়েস লেখা যায়নি — অডিও ডাউনলোড হয়নি"
        heard = await _whisper_first(db, cfg, data, mime, is_family=flags["is_family"])
        if heard:
            clean_heard = privacy.mask_sensitive(heard[:1500]) if flags["sensitive"] else heard[:1500]
            return clean_heard, ""
        out = await ai_hub.run(db, "vision", "Transcribe this voice message exactly as spoken, in its original language (Bangla/Sylheti/English). "
                               "Output only the text. If it is unintelligible output nothing.", "Transcribe.", images=[(mime, data)], max_tokens=500,
                               **flags)
        if out.strip():
            clean_out = out.strip()[:1500]
            return (privacy.mask_sensitive(clean_out) if flags["sensitive"] else clean_out), ""
        return None, "ভয়েস লেখা যায়নি — AI কিছু শুনতে পারেনি"
    except Exception as exc:  # noqa: BLE001 - never block the flow
        logger.info("telegram transcribe skipped: %s", type(exc).__name__)
        return None, "ভয়েস লেখা যায়নি — AI শুনতে পারেনি"


def extract_doc_text(mime: str, data: bytes, filename: str = "") -> str | None:
    """Plain text out of an incoming document (Round 2). Pure-Python only: pypdf for PDF,
    zip+XML for .docx, a capped decode for text files. None when the type is not readable."""
    name = (filename or "").lower()
    try:
        if mime == "application/pdf" or name.endswith(".pdf"):
            import io

            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            return "\n".join((page.extract_text() or "") for page in reader.pages[:12])
        if "wordprocessingml" in (mime or "") or name.endswith(".docx"):
            import io
            import re as _re
            import zipfile

            with zipfile.ZipFile(io.BytesIO(data)) as z:
                xml = z.read("word/document.xml").decode("utf-8", "ignore")
            return _re.sub(r"<[^>]+>", " ", xml)
        if (mime or "").startswith("text/") or name.endswith((".txt", ".csv", ".md")):
            return data[:200_000].decode("utf-8", "ignore")
    except Exception:  # noqa: BLE001 — an unreadable file must never break the flow
        return None
    return None


async def _extract_document(db: AsyncSession, cfg: dict[str, Any], media_id: str, filename: str = "") -> str | None:
    """A document sent on WhatsApp (Coexistence): download it and read its text, so the brain
    treats it like any other message (the transcript slot carries the text into decide())."""
    if not (cfg.get("ai", {}).get("enabled") and media_id):
        return None
    try:
        mime, data = await wa_send.fetch_media(await wcfg.get_secrets(db), media_id)
        text = extract_doc_text(mime, data, filename)
        return (text or "").strip()[:4000] or None
    except wa_send.SendError as exc:  # old/expired file: never returned as "the file's text" (the brain would read it as the person's words)
        logger.info("wa document extract: fetch failed: %s", str(exc)[:60])
        return None
    except Exception as exc:  # noqa: BLE001 — never block the flow
        logger.info("wa document extract skipped: %s", type(exc).__name__)
        return None


_MEDIA_LABEL_RE = __import__("re").compile(r"^(?:.{1,60}:\s*)?(?:🎤|📷|🎥|📄|🎵|🖼|📹|\[)")


async def _describe_bytes(db: AsyncSession, cfg: dict[str, Any], mime: str, data: bytes, kind: str, caption: str = "",
                          *, is_family: bool = False, category: str | None = None,
                          message_id: str | None = None) -> str | None:
    """A photo / a frame of a video / a scanned file the PHONE found (WhatsApp's own folder or the notification picture):
    the same short Bangla understanding the WhatsApp and Telegram paths give."""
    if not ((cfg.get("ai") or {}).get("enabled") and data):
        return None
    flags = _media_hub_flags(cfg, is_family=is_family, category=category, message_id=message_id)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None
    try:
        from app.assistant import ai_hub

        what = {"video": "a still frame from a video", "doc": "a document page"}.get(kind, "an image")
        prompt = (
            f"This is {what} sent to Sumon Bhai on his phone. Describe in 2-3 short natural Bangla sentences what is inside "
            "(any visible text, receipt/payment amount, screenshot details, product, or scene) and what action or reply is needed. "
            "Never repeat full card/NID/passport/account numbers or OTP/PIN codes."
        )
        cap = (caption or "").split(" · ", 1)[1] if " · " in (caption or "") else ""
        safe_cap = privacy.mask_sensitive(cap[:200]) if cap else ""
        out = await ai_hub.run(db, "vision", prompt, f"Caption: {safe_cap}" if safe_cap else "Analyze.",
                               images=[(mime, data)], max_tokens=450, **flags)
        desc = out.strip()[:1500] or None
        return privacy.mask_sensitive(desc) if (desc and flags["sensitive"]) else desc
    except Exception as exc:  # noqa: BLE001 - never block the flow
        logger.info("phone media describe skipped: %s", type(exc).__name__)
        return None


async def _describe_media_telegram(db: AsyncSession, cfg: dict[str, Any], file_id: str, kind: str, caption: str = "",
                                   *, is_family: bool = False, category: str | None = None,
                                   message_id: str | None = None) -> str | None:
    if not (cfg.get("ai", {}).get("enabled") and file_id):
        return None
    flags = _media_hub_flags(cfg, is_family=is_family, category=category, message_id=message_id)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None
    try:
        from app.assistant import ai_hub
        from app.assistant.channels import telegram

        mime, data = await telegram.fetch_file(file_id)
        prompt = (
            "Analyze this image or video sent to Sumon Bhai. Describe in 2-3 short natural Bangla sentences what is inside "
            "(any visible text, receipt amount, screenshot details, or scene) and what action or reply is needed. "
            "Never repeat full card/NID/passport/account numbers or OTP/PIN codes."
        )
        safe_cap = privacy.mask_sensitive(caption[:200]) if caption and caption not in ("[ছবি]", "[ভিডিও]") else ""
        user_q = f"Caption: {safe_cap}" if safe_cap else "Analyze."
        out = await ai_hub.run(db, "vision", prompt, user_q, images=[(mime, data)], max_tokens=450, **flags)
        desc = out.strip()[:1500] or None
        return privacy.mask_sensitive(desc) if (desc and flags["sensitive"]) else desc
    except Exception as exc:  # noqa: BLE001 - never block the flow
        logger.info("telegram media describe skipped: %s", type(exc).__name__)
        return None


async def _describe_media_wa(db: AsyncSession, cfg: dict[str, Any], media_id: str, kind: str, caption: str = "",
                             *, is_family: bool = False, category: str | None = None,
                             message_id: str | None = None) -> str | None:
    """WhatsApp (Coexistence) photo/video: the same Bangla analysis the Telegram path gives, so the owner sees what it is and what to do."""
    if not (cfg.get("ai", {}).get("enabled") and media_id):
        return None
    flags = _media_hub_flags(cfg, is_family=is_family, category=category, message_id=message_id)
    if flags["is_family"] and not (flags["family_ai"] or flags["private_media"]):
        return None
    try:
        from app.assistant import ai_hub

        # Phase 6 + N9: media-id cache is NEVER stored in plaintext for private/family contacts.
        if not flags["sensitive"]:
            cached = ai_hub.media_cache_get(ai_hub._media_cache, media_id)
            if cached:
                return cached[:1500]
        mime, data = await _fetch_wa_media_with_vault(db, media_id, prefer_vault=flags["is_family"])
        if (mime or "").startswith("video/") and len(data) > 15 * 1024 * 1024:
            return None  # too big for any free AI reader: the owner watches it in the app, the brain uses the plain media rule
        prompt = (
            "Analyze this image or video sent to Sumon Bhai. Describe in 2-3 short natural Bangla sentences what is inside "
            "(any visible text, receipt amount, screenshot details, or scene) and what action or reply is needed. "
            "Never repeat full card/NID/passport/account numbers or OTP/PIN codes."
        )
        safe_cap = privacy.mask_sensitive(caption[:200]) if caption and caption not in ("[ছবি]", "[ভিডিও]") else ""
        user_q = f"Caption: {safe_cap}" if safe_cap else "Analyze."
        out = await ai_hub.run(db, "vision", prompt, user_q, images=[(mime, data)], max_tokens=450, **flags)
        desc = out.strip()[:1500] or None
        if desc and flags["sensitive"]:
            desc = privacy.mask_sensitive(desc)
        if desc and not flags["sensitive"]:
            ai_hub.media_cache_put(ai_hub._media_cache, media_id, desc)
        return desc
    except wa_send.SendError as exc:  # old photo/video: Meta no longer has it
        # Never return the error as the "description": the brain would read "ছবি-ভিডিও ডাউনলোড হয়নি" as the person's own
        # words (owner audit 2026-12-14). None → the plain "we received your photo" rule; the app shows its own "not available".
        logger.info("wa media describe: fetch failed: %s", str(exc)[:60])
        return None
    except Exception as exc:  # noqa: BLE001 - never block the flow
        logger.info("wa media describe skipped: %s", type(exc).__name__)
        return None


WA_BURST_WAIT_S = 5  # owner 2026-12-22: "সহকারী সাথে সাথে নিবে, সময় কেন নিবে" — answer fast; only a near-instant second line is grouped


async def _group_gate(msg_id: uuid.UUID) -> bool:
    """True = go on now. Messages from one person inside the grouping window are answered ONCE: every message waits the window,
    and only the last one of the burst carries on (it reads the whole burst, see ts.grouped_text). Urgent ones, calls and group
    chats never wait. No database connection is held while waiting (the free server has few)."""
    async with AsyncSessionLocal() as db:
        msg = await db.get(WaMessage, msg_id)
        contact = await db.get(WaContact, msg.contact_id) if msg else None
        if not msg or not contact or msg.direction != "in" or msg.status in ("imported", "discarded") or (msg.meta or {}).get("merged_into") or (msg.meta or {}).get("group") or call_ctx.is_call({"meta": msg.meta, "body": msg.body}):
            return True
        wcfg.use_scope(wcfg.scope_for_channel(contact.channel))
        cfg = await wcfg.load_config(db)
        window = ts.settings_grouping(cfg)
        if not window or not wcfg.is_active(cfg):
            return True
        body = privacy.unseal(msg.transcript or msg.body) or ""
        urgent = brain.rule_priority(body, cfg, contact, "other", False)[0] <= 2 or any(t.get("important") for t in (contact.tags or []))
        if urgent:
            return True
        contact_id, created = contact.id, msg.created_at
        is_wa = (contact.channel or "whatsapp") == "whatsapp"
        if is_wa and msg.wa_id and cfg.get("typing_indicator", True) and effective_mode(cfg, contact) == "auto":
            try:
                await wa_send.mark_read_and_typing(await wcfg.get_secrets(db), msg.wa_id, typing=True)
            except Exception:  # noqa: BLE001
                pass
    # WhatsApp: 20 s, not 5 (live 2026-12-22 — Abid wrote 4 short lines 13–15 s apart and got 3 separate replies in 40 s).
    # A person typing a few lines in a row now gets ONE reply that reads them all; "typing…" shows meanwhile.
    await asyncio.sleep(min(window * 60, WA_BURST_WAIT_S) if is_wa else window * 60)
    async with AsyncSessionLocal() as db:
        later = (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact_id, WaMessage.direction == "in", WaMessage.created_at > created)
                                  .limit(20))).scalars().all()
        skip = any(not (m.meta or {}).get("group") and not call_ctx.is_call({"meta": m.meta, "body": m.body}) for m in later)
        if skip:  # answered through the newest message of the burst: remember that, so the sweep never mistakes it for a lost one
            mine = await db.get(WaMessage, msg_id)
            if mine is not None:
                mine.meta = {**(mine.meta or {}), "grouped": True}
                await db.commit()
        return not skip


async def suggest_same_person(db: AsyncSession, contact: WaContact) -> bool:
    """Owner wish চ-১৪ (restoration 2026-12-15): one human = one chat. A number match links by itself (identity.auto_link);
    a NAME match on another channel (e.g. "Rahim Uddin" on Gmail and "রহিম উদ্দিন" on WhatsApp) is never linked
    blindly — two people can share a name — so the owner is asked ONCE, with one tap to make it one chat.
    True when a suggestion went out."""
    if not contact.name or not await identity.column_ready(db):
        return False
    prof = dict(contact.profile or {})
    if prof.get("same_person_asked"):
        return False
    if len(await identity.person_contact_ids(db, contact)) > 1:
        return False  # already one chat with someone
    # #58: the WhatsApp Business notification twin and the real WhatsApp row with the SAME name are one chat — the same
    # app, the same person. Linked by itself (no question to the owner, no "X আর X একই মানুষ" notice).
    if (contact.phone or "").startswith("notif:com.whatsapp.w4b:") or contact.channel == "whatsapp":
        twin_ch = "whatsapp" if contact.channel == "notif" else "notif"
        twin = (await db.execute(select(WaContact).where(WaContact.id != contact.id, WaContact.channel == twin_ch, WaContact.name == contact.name,
                                                         *([WaContact.phone.like("notif:com.whatsapp.w4b:%")] if twin_ch == "notif" else []))
                                 .limit(1))).scalar_one_or_none()
        if twin is not None:
            prof["same_person_asked"] = True
            contact.profile = prof
            await identity.link(db, [contact, twin], "system", "WhatsApp Business: সংযোগ ও নোটিফিকেশনের একই চ্যাট")
            await db.commit()
            return False
    first = contact.name.strip().split()[0][:20]
    pool = (await db.execute(select(WaContact).where(WaContact.id != contact.id, WaContact.channel != contact.channel,
                                                     WaContact.is_blocked == False).limit(400))).scalars().all()  # noqa: E712
    groups = await identity.group_contact_ids(db)
    match = next((r for r in pool if r.id not in groups and (first.lower() in (r.name or "").lower() or names.similar(contact.name, r.name or ""))
                  and identity.relate(contact, r).level in ("medium", "high")), None)
    if match is None:
        return False
    prof["same_person_asked"] = True
    contact.profile = prof
    await db.commit()
    here, there = _src_label(contact), _src_label(match)
    same_src = here == there
    await alerts.owner_notice(db, (f"🔗 “{contact.name}” নামে {here}-এ দুটি আলাদা খাতা আছে — একই মানুষ মনে হচ্ছে। " if same_src and contact.name == match.name
                                   else f"🔗 মনে হচ্ছে {here}-এর “{contact.name}” আর {there}-এর “{match.name}” একই মানুষ। ") +
                                  "চ্যাট খুলে “একই ব্যক্তি?” অংশে “যুক্ত করুন” চাপুন — তাহলে সব মাধ্যমের কথা এক চ্যাটে আসবে।",
                              target="p3", open_path=f"contact?id={contact.id}")
    return True


def _src_label(c: WaContact) -> str:
    ch, key = c.channel or "whatsapp", (c.phone or "").lower()
    if ch == "notif":
        return "WhatsApp Business" if "w4b" in key else "WhatsApp Personal" if "whatsapp" in key else "Messenger" if "orca" in key else "ফোনের অ্যাপ"
    return {"whatsapp": "WhatsApp Business", "sms": "SMS", "email": "Gmail/ইমেইল", "telegram": "Telegram"}.get(ch, ch)


def is_own_number(contact: Any) -> bool:
    """#62: one of the owner's OWN numbers (his shop's WhatsApp, marked profile.own_number) — never a customer to answer."""
    return bool((getattr(contact, "profile", None) or {}).get("own_number"))


QUIET_ASK_GAP = timedelta(minutes=30)


async def _running_chat_wait(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, msg: WaMessage, now: datetime) -> bool:
    """#77 (owner 2026-12-22): the chat stays in the assistant's hands. Right after the owner answered it himself the assistant
    is quiet for a short window (wa_coexist.start_owner_quiet). A new message inside that window is NOT decided now: the owner
    is asked once — "চলমান চ্যাট আছে — আপনি শেষ করবেন, নাকি আমি চালিয়ে যাব?" — and the message stays unhandled, so when the
    window ends without his answer the sweep lets the assistant carry on (his own reply renews the window and clears unread).
    Urgent words still go the normal way at once. True = wait now."""
    from app.assistant import wa_coexist  # local: wa_coexist imports this module

    prof = contact.profile or {}
    if msg.direction != "in" or (msg.meta or {}).get("group") or contact.is_blocked:
        return False
    raw = privacy.unseal(msg.body) or privacy.unseal(msg.transcript) or ""
    try:
        if raw and brain.rule_priority(raw, cfg, contact, brain.classify_kind(raw, cfg), False)[0] == 1:
            return False  # an emergency is never parked
    except Exception:  # noqa: BLE001
        pass
    in_window = contact.state == "owner" and contact.hold_until and contact.hold_until > now and prof.get("quiet_window")
    if not in_window and contact.state != "owner" and wa_coexist.owner_is_watching(contact, now):
        # the owner has this chat open in the app right now: he gets the first chance (a few minutes), then the assistant
        contact.state, contact.hold_until = "owner", now + timedelta(minutes=wa_coexist.owner_chance_minutes(cfg))
        contact.profile = prof = {**prof, "quiet_window": True}
        in_window = True
    if not in_window:
        return False
    until = contact.hold_until
    msg.meta = {**(msg.meta or {}), "owner_window": until.isoformat(timespec="seconds")}
    stamp = until.isoformat(timespec="seconds")
    # Owner 2026-12-22: "I am writing in the chat — why does it buzz again and again?" Every reply of his starts a new window
    # (and dropped quiet_asked), so a back-and-forth chat asked on every message. Now: never while he has the chat open or
    # is typing in it (he already sees it), and at most once per person per QUIET_ASK_GAP otherwise.
    asked_at = None
    try:
        asked_at = datetime.fromisoformat(str(prof.get("quiet_asked_at"))) if prof.get("quiet_asked_at") else None
        if asked_at is not None and asked_at.tzinfo is None:
            asked_at = asked_at.replace(tzinfo=timezone.utc)
    except ValueError:
        asked_at = None
    recently_asked = asked_at is not None and timedelta(0) <= now - asked_at < QUIET_ASK_GAP
    if prof.get("quiet_asked") != stamp and (wa_coexist.owner_is_watching(contact, now) or recently_asked):
        contact.profile = {**prof, "quiet_asked": stamp}
        await db.commit()
    elif prof.get("quiet_asked") != stamp:
        contact.profile = {**prof, "quiet_asked": stamp, "quiet_asked_at": now.isoformat(timespec="seconds")}
        await db.commit()
        who = contact.name or contact.phone.split(":", 1)[-1]
        mins = max(1, int((until - now).total_seconds() // 60) or 1)
        hidden = privacy.is_private(contact)
        said = "" if hidden or not raw else f" — “{raw[:80]}”"
        await alerts.owner_notice(
            db,
            f"💬 চলমান চ্যাট: {who} আবার লিখেছেন{said}\n"
            f"আপনি শেষ করবেন, নাকি আমি চালিয়ে যাব? আপনি উত্তর দিলে আমি চুপ থাকব। "
            f"{brain.bn_digits(mins)} মিনিটের মধ্যে আপনার উত্তর না এলে আমি নিজে চালিয়ে যাব — এখনই চাইলে চ্যাটে “সহকারীর হাতে দিন” চাপুন।",
            target="p2", open_path=f"contact?id={contact.id}")
    else:
        await db.commit()
    return True


async def _hear_voice(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, msg: WaMessage) -> str | None:
    """Turn one incoming voice note into text (masked; sealed in the row for private chats). Returns the plain text for
    the brain, or None. A failure keeps its Bangla reason in meta only (#64) and is not tried again."""
    meta = msg.meta or {}
    if msg.kind != "audio" or msg.transcript or meta.get("transcribe_error") or meta.get("transcribe_skipped"):
        return privacy.unseal(msg.transcript) if msg.transcript else None
    phone_voice = _VOICE_BYTES.pop(str(msg.id), None)
    if not _ai_may_hear(cfg, contact):
        # Kept private on purpose (family/personal, family_ai off): say so in the thread instead of a bare "not found".
        msg.meta = {**meta, "transcribe_skipped": "private"}
        return None
    # family/personal voice is heard only with the owner's private_voice switch (default on, owner 2026-12-16)
    if (contact.channel or "whatsapp") == "whatsapp":
        heard_raw = await _transcribe(db, cfg, meta.get("media_id", ""))
    elif contact.channel == "telegram":
        heard_raw = await _transcribe_telegram(db, cfg, meta.get("file_id", ""))
    elif phone_voice:
        heard_raw = await _transcribe_bytes(db, cfg, phone_voice[1], phone_voice[0])
    else:
        heard_raw = (None, "")
    safe_heard = privacy.mask_sensitive(heard_raw[0]) if heard_raw[0] else None
    transcript = _store_transcript(msg, safe_heard, heard_raw[1])
    if transcript and privacy.is_private(contact):
        msg.transcript = privacy.seal(transcript)  # stored sealed; the brain works on the masked plain text
    return transcript


async def _hear_first(msg_id: uuid.UUID) -> None:
    """#63 (audit 2026-12-22): every incoming voice note is written out FIRST — also when the owner handles the chat, the
    assistant is off, the platform is paused or a later message of the same burst answers for it — so the owner can always
    read it in the app, and the burst grouping and the urgent check see the words. The privacy rules (_ai_may_hear) stay."""
    async with AsyncSessionLocal() as db:
        msg = await db.get(WaMessage, msg_id)
        if not msg or msg.kind != "audio" or msg.direction != "in" or msg.transcript or msg.status in ("imported", "discarded"):
            return
        meta = msg.meta or {}
        if meta.get("merged_into") or meta.get("transcribe_error") or meta.get("transcribe_skipped") or meta.get("group") or meta.get("promo"):
            return
        contact = await db.get(WaContact, msg.contact_id)
        if not contact or contact.is_blocked:
            return
        wcfg.use_scope(wcfg.scope_for_channel(contact.channel))
        cfg = await wcfg.load_config(db)
        ai_cfg = cfg.get("ai") or {}
        names_tok = privacy.NAMES.set(tuple(n for n in (contact.name, *((contact.profile or {}).get("aliases") or [])) if n))
        ctx_tok = privacy.set_call_context(
            is_family=bool(getattr(contact, "is_family", False)), is_private=privacy.is_private(contact),
            family_ai=bool(ai_cfg.get("family_ai")), private_voice=bool(ai_cfg.get("private_voice")),
            category=getattr(contact, "category", None), message_id=str(msg.id))
        try:
            await _hear_voice(db, cfg, contact, msg)
            await db.commit()
        finally:
            privacy.CALL_CONTEXT.reset(ctx_tok)
            privacy.NAMES.reset(names_tok)


async def process_inbound(msg_id: uuid.UUID) -> None:
    """Background job started by the webhook for each new incoming message."""
    try:
        try:
            await _hear_first(msg_id)
        except Exception:  # noqa: BLE001 - a failed transcription must never stop the message
            logger.exception("wa voice transcription failed")
        if not await _group_gate(msg_id):
            return  # a newer message of the same burst will answer for all of them
        async with AsyncSessionLocal() as db:
            await _process(db, msg_id)
        wake.notify()  # a draft or a status change may be waiting: tell the phone's open screens at once
    except Exception:  # noqa: BLE001
        logger.exception("wa process_inbound failed")


async def _process(db: AsyncSession, msg_id: uuid.UUID) -> None:
    msg = await db.get(WaMessage, msg_id)
    contact = await db.get(WaContact, msg.contact_id) if msg else None
    if not msg or not contact:
        return
    if msg.status in ("imported", "discarded") or (msg.meta or {}).get("merged_into"):
        return  # history or merged listener twin: no draft, no alert, no auto-send
    if "priority" in (msg.meta or {}) or (msg.meta or {}).get("grouped") or (msg.meta or {}).get("paused"):
        return  # handled guard: already decided once (or answered through the burst's newest) — never twice
    try:
        await identity.auto_link(db, contact)  # same phone number on another channel = same human (high confidence only; logged, reversible)
    except Exception:  # noqa: BLE001 - linking must never stop a message from being processed
        logger.exception("identity auto_link failed")
        await db.rollback()
        contact = await db.get(WaContact, msg.contact_id)
    try:  # owner wish চ-১৪: same name on another channel (Gmail ↔ WhatsApp) — ask him once to make it one chat
        await suggest_same_person(db, contact)
    except Exception:  # noqa: BLE001 - a suggestion must never stop the message
        logger.exception("same-person suggestion failed")
        await db.rollback()
        contact = await db.get(WaContact, msg.contact_id)
    person_ids = await identity.person_contact_ids(db, contact)  # [contact.id] while nothing is linked
    wcfg.use_scope(wcfg.scope_for_channel(contact.channel))  # Cloud-API WhatsApp: the website's rules; everything else: the app's
    cfg = await presence.apply(db, await wcfg.load_config(db))
    _names_tok = privacy.NAMES.set(tuple(n for n in (contact.name, *((contact.profile or {}).get("aliases") or [])) if n))
    _ai_cfg = cfg.get("ai") or {}
    _ctx_tok = privacy.set_call_context(
        is_family=bool(getattr(contact, "is_family", False)),
        is_private=privacy.is_private(contact),
        family_ai=bool(_ai_cfg.get("family_ai")),
        private_voice=bool(_ai_cfg.get("private_voice")),
        category=getattr(contact, "category", None),
        message_id=str(msg.id),
    )
    async def _run() -> None:
        if not wcfg.is_active(cfg):
            # master switch off OR emergency stop: no draft, no auto-send (a plain `enabled` check would let replies through when the
            # switch was flipped back on while the stop was still set). One exception, for the owner only: a real emergency
            # ("এক্সিডেন্ট হয়েছে") still wakes him — nothing is ever sent to the person.
            try:
                raw = privacy.unseal(msg.body) or (msg.transcript or "")
                if msg.direction == "in" and raw and not contact.is_blocked and not (msg.meta or {}).get("group") and not (msg.meta or {}).get("promo"):
                    p_now, _why = brain.rule_priority(raw, cfg, contact, brain.classify_kind(raw, cfg), False)
                    if p_now == 1:
                        hidden = privacy.is_private(contact)
                        d_off = brain.Decision(priority=1, kind="urgent", lang="bn",
                                               summary="ব্যক্তিগত বার্তা (লেখা সুরক্ষিত)" if hidden else raw[:140], need="")
                        d_off.notify, d_off.reason = True, "urgent"
                        d_off.note = "সহকারী বন্ধ আছে — শুধু জরুরি খবরটি আপনাকে জানানো হলো, কাউকে কিছু পাঠানো হয়নি"
                        if await _notify(db, cfg, contact, d_off, []):
                            msg.meta = {**(msg.meta or {}), "notified": True, "notified_p": 1, "notified_while_off": True}
                        await db.commit()
            except Exception:  # noqa: BLE001 — the off-switch path must stay silent on any error
                logger.exception("urgent alert while assistant off failed")
                await db.rollback()
            return
        if (msg.meta or {}).get("promo"):
            return  # promotional (operator / shop offer): spam folder only, nothing to answer or alert
        if msg.direction == "in" and call_ctx.is_talked_call({"meta": msg.meta, "body": privacy.unseal(msg.body) or "", "kind": msg.kind}):
            # Live 2026-12-22 (Abdur Rahman 15:08): a call the owner TALKED on (the phone's call log) is not a message — he already
            # handled that person himself. It used to reach the sweep as "lost" and got an AI answer as a draft. Mark it, never answer.
            msg.meta = {**(msg.meta or {}), "talked_call": True}
            await db.commit()
            return
        if is_own_number(contact):
            # #62 (owner 2026-12-22): the owner's own shop number — not a customer. It stays in the inbox (voice already
            # written out), but the assistant never answers it, proposes no task and raises no alert.
            msg.meta = {**(msg.meta or {}), "own_number": True}
            await db.commit()
            return
        if not platforms.settings_for(cfg, platforms.platform_key(contact, cfg.get("custom_platforms")))["enabled"]:
            # Owner 2026-12-22: a missed PHONE call is answered in the person's WhatsApp chat, so a paused SMS/phone platform
            # must not swallow it — only when that WhatsApp chat exists and WhatsApp itself is on.
            _call_wa = None
            if (msg.direction == "in" and cfg.get("call_tactical_reply", True)
                    and call_ctx.is_missed_call({"meta": msg.meta, "body": privacy.unseal(msg.body) or "", "kind": msg.kind})
                    and platforms.settings_for(cfg, "whatsapp")["enabled"]):
                _call_wa = await whatsapp_of_person(db, contact, person_ids)
            if _call_wa is None or _call_wa is contact:
                return  # this platform is paused in its own settings: the message stays in the inbox, no draft, no alert
        now = utcnow()
        _skipped: list[str] = []  # F-23 (2026-12-15): safety steps that failed silently, for the decision trace
        if contact.state == "done":
            contact.state = "assistant"
        if contact.state == "owner" and contact.hold_until:
            # Master Plan §15.3 (Round 2): the owner's takeover is a mode with a TTL — approvals.mode_active
            # decides whether it is still in force; an expired mode hands the chat back to the assistant.
            try:
                from app.assistant.master_plan import approvals as _appr
                from app.assistant.master_plan import switches as _mp_switches

                _mode_on = _appr.mode_active({"on": True, "until": contact.hold_until.isoformat()}, now) if _mp_switches.is_on("approval_lock", cfg) else contact.hold_until > now
            except Exception:  # noqa: BLE001
                _mode_on = contact.hold_until > now
            if not _mode_on:
                contact.state, contact.hold_until = "assistant", None
        if await _running_chat_wait(db, cfg, contact, msg, now):
            return  # #77: the owner is in this chat right now — asked once; the sweep answers it when his short window ends
        transcript = privacy.unseal(msg.transcript) if msg.transcript else msg.transcript  # may already be heard (and sealed) by _hear_first
        phone_file = _VOICE_BYTES.pop(str(msg.id), None) if msg.kind != "audio" else None
        phone_name = _MEDIA_NAMES.pop(str(msg.id), "")
        if msg.kind == "audio" and not transcript:
            transcript = await _hear_voice(db, cfg, contact, msg)
        msg_plain = privacy.unseal(msg.body) or ""
        # Owner wish 2026-12-16: photos, videos and files are understood too — for family/personal as well (same
        # private_voice switch: understand, never auto-reply without family_ai). The text is masked and sealed for private chats.
        seen_media: str | None = None
        if msg.kind in ("image", "video") and not transcript and _ai_may_hear(cfg, contact):
            if (contact.channel or "whatsapp") == "whatsapp" and (msg.meta or {}).get("media_id"):
                seen_media = await _describe_media_wa(db, cfg, (msg.meta or {}).get("media_id", ""), msg.kind, msg_plain)
            elif contact.channel == "telegram" and (msg.meta or {}).get("file_id"):
                seen_media = await _describe_media_telegram(db, cfg, (msg.meta or {}).get("file_id", ""), msg.kind, msg_plain)
            elif phone_file:
                seen_media = await _describe_bytes(db, cfg, phone_file[0], phone_file[1], msg.kind, msg_plain)
        elif msg.kind == "doc" and not transcript and _ai_may_hear(cfg, contact):
            if (contact.channel or "whatsapp") == "whatsapp" and (msg.meta or {}).get("media_id"):
                seen_media = await _extract_document(db, cfg, (msg.meta or {}).get("media_id", ""), msg_plain)
            elif phone_file and (cfg.get("ai") or {}).get("enabled"):
                seen_media = ((extract_doc_text(phone_file[0], phone_file[1], phone_name) or "").strip()[:4000] or None)
                if not seen_media and phone_file[0] in ("application/pdf",) or (not seen_media and phone_file[0].startswith("image/")):
                    seen_media = await _describe_bytes(db, cfg, phone_file[0], phone_file[1], "doc", msg_plain)
        if seen_media:
            transcript = privacy.mask_sensitive(seen_media)
            msg.transcript = privacy.seal(transcript) if privacy.is_private(contact) else transcript
        recent = [m for m in await recent_messages(db, contact.id) if m["id"] != msg.id]
        notes = await active_notes(db, contact.id) + await abo_order_facts(db, cfg, contact, msg_plain or transcript or "")
        is_missed_call = msg.direction == "in" and call_ctx.is_missed_call({"meta": msg.meta, "body": msg_plain, "kind": msg.kind})
        if (contact.channel or "whatsapp") == "whatsapp" and msg.wa_id and not is_missed_call and not (msg.meta or {}).get("group") and cfg.get("typing_indicator", True) and effective_mode(cfg, contact) == "auto":
            try:
                await wa_send.mark_read_and_typing(await wcfg.get_secrets(db), msg.wa_id, typing=True)
            except Exception:  # noqa: BLE001
                pass
        raw_body = msg_plain.strip()
        is_media = msg.kind in ("audio", "image", "video", "doc")
        # Notification-path labels ("🎤 ভয়েস বার্তা (০:০৫)", "📷 ছবি", "রহিম: 📄 নথি") are placeholders too: without this the
        # brain read the LABEL instead of what was heard/seen (fixed 2026-12-16).
        media_placeholder = raw_body in ("", "[ছবি]", "[ভিডিও]", "[ভয়েস]", "[অডিও]", "📷 Photo", "🎥 Video", "🎤 Voice") or (
            is_media and " · " not in raw_body and bool(_MEDIA_LABEL_RE.match(raw_body)))
        if is_missed_call or (msg.meta or {}).get("group") or transcript:
            if transcript and media_placeholder:
                text_in = transcript
            elif transcript and is_media:
                text_in = f"{msg_plain}\n({transcript})"  # caption + what was heard/seen
            else:
                text_in = msg_plain
            burst_n = 1
        else:
            text_in, burst_n = ts.grouped_text(recent, msg_plain, msg.created_at, ts.settings_grouping(cfg))
        privacy.NAMES.set(tuple(n for n in (contact.name, *((contact.profile or {}).get("aliases") or [])) if n))  # masked before any AI call
        try:  # Master Plan §20 (Round 2): the dialect engine reads the incoming words first — Sylheti gets a
            # glossary hint into the brain's notes (the "[SYLHETI" prefix is internal: decide never echoes it).
            from app.assistant.master_plan import dialect as _dialect
            from app.assistant.master_plan import switches as _mp_switches

            # Owner 2026-12-16: every incoming line votes for this person's own language (Sylheti /
            # Bangla / English); the brain uses it as their default unless the owner chose one.
            if (msg.direction or "in") == "in" and not (msg.meta or {}).get("group"):
                contact.profile = _dialect.learn(contact.profile, msg_plain)
            if _mp_switches.is_on("dialect_engine", cfg) and (_dialect.detect(text_in) == "sylheti" or _dialect.learned_language(contact.profile) == "sylheti"):
                notes = notes + ["[SYLHETI] প্রেরক সিলেটি ভাষায় লিখেছেন — সিলেটি ঢঙে অর্থ বুঝুন; উত্তর স্বাভাবিক বাংলায়, প্রয়োজনে সিলেটি আদর মিশিয়ে দিন।"]
        except Exception:  # noqa: BLE001 — dialect hints must never break the flow
            _skipped.append("dialect")  # F-23: a silently skipped step is named in the trace
            pass
        try:  # Master Plan §13 (Round 2): bi-temporal memory — what we already know about this sender
            # (still inside its validity window) goes into the brain's context as talking points.
            from app.assistant.master_plan import memory_crm as _crm
            from app.assistant.master_plan import switches as _mp_switches

            if _mp_switches.is_on("bitemporal_memory", cfg) and _ai_may_read(cfg, contact):
                _facts = (contact.profile or {}).get("crm_facts") or []
                if _facts:
                    _card = _crm.crm_card({"id": str(contact.id), "name": contact.name or "", "category": contact.category or "",
                                           "channel": contact.channel or "whatsapp"}, [], _facts, at=now)
                    if _card["next_talking_points"]:
                        pts = [privacy.unseal(p) or "" for p in _card["next_talking_points"] if privacy.unseal(p)]
                        if pts:
                            notes = notes + ["[CRM] এই ব্যক্তি সম্পর্কে আগের তথ্য: " + "; ".join(pts)]
        except Exception:  # noqa: BLE001 — memory recall must never break the flow
            _skipped.append("crm_recall")  # F-23: a silently skipped step is named in the trace
            pass
        engine = brain.contact_engine(contact)
        if engine == "telegram":
            # Phase 5 (2026-12-08): the Telegram bot decides — no brain/AI reply here. The owner sees the
            # message on Telegram (via_tg card below) and answers or approves there.
            d = brain.Decision(priority=3, kind="other", lang=brain.detect_lang(text_in, getattr(contact, "lang", None)),
                               summary=(text_in or "")[:140], need=(text_in or "")[:100], notify=True, handoff=True,
                               reason="telegram_engine", note="টেলিগ্রাম বটে পাঠানো হয়েছে — সেখানে সিদ্ধান্ত নিন")
        else:
            d = await brain.decide(db, cfg, contact, text_in, msg.kind, transcript, recent, notes)
        # Phase 2/4 — degradation ladder + proposal approval. The AI leg is only a
        # PROPOSAL now: exact cache → semantic cache → smart_auto_reply, and the
        # brain (guard + confidence gate) approves or rejects it. AI never
        # overrides the brain. When every AI leg fails, the brain's own reply
        # still goes — with the honest note — instead of silence.
        _ai_leg_failed = False
        _script_before_ai: tuple[Any, Any] | None = None  # the fixed script's words, kept when the AI rewrites them
        if d.reply and d.reason not in brain.PROTECTED and (cfg.get("ai") or {}).get("enabled") and engine in ("combined", "ai") and not is_missed_call and _ai_may_read(cfg, contact, d.category):
            _gate_for_proposal = brain.confidence_gate(d, text_in, cfg)
            try:
                from app.assistant import ai_hub as _hub
                from app.assistant import wa_ai

                _cached: str | None = None
                _cache_source = ""
                if not privacy.is_private(contact, d.category):
                    _safe_in, _ = privacy.pseudonymize(text_in)
                    # F-15 (restoration 2026-12-15): only a reply made earlier FOR THIS PERSON may be reused. The old exact-key
                    # lookup could never hit (different key recipe), and the semantic one also accepted replies stored
                    # without a person (other tasks' JSON, other people's chats).
                    _cached = _hub.semantic_cache_lookup(_hub._semantic_cache, _safe_in, person=str(contact.id), topic=d.kind,
                                                         strict_person=True)
                    _cache_source = "semantic"
                _guard_pool = " ".join([*notes, text_in, brain.current_status(cfg).get("say", ""), str(cfg.get("reply_by") or ""), d.reply or ""])
                if _cached and not any(tok in _cached for tok in ("[PERSON_", "[PHONE_", "[EMAIL_", "<PII_")):
                    _checked = brain.guard_text(_cached, _guard_pool, limit=450)
                    if _checked and _gate_for_proposal["action"] != "hold":
                        _script_before_ai = (d.reply, d.source)
                        d.reply = _checked
                        brain.mark_ai_authored(d, "cache:" + _cache_source)  # F-01: cached AI words are AI words
                else:
                    thread_msgs = list(reversed((await db.execute(
                        select(WaMessage).where(WaMessage.contact_id == contact.id, WaMessage.status != "draft")
                        .order_by(WaMessage.created_at.desc()).limit(10)
                    )).scalars().all()))
                    open_t = (await db.execute(select(WaTask.title).where(WaTask.contact_id == contact.id, WaTask.is_done == False, WaTask.source != "abandoned").limit(5))).scalars().all()  # noqa: E712
                    better = await wa_ai.smart_auto_reply(db, contact, cfg, thread_msgs, notes, list(open_t))
                    if better:
                        # Brain approval: the proposal must pass guard_text AND
                        # the confidence gate must not be holding this reply.
                        _checked = brain.guard_text(better, _guard_pool, limit=450)
                        if _checked:  # restored ABO critic: status truth, no shop talk to family, unbacked promises held
                            _checked, _critic_hold = brain.critic_verify_reply(
                                _checked, body=text_in, facts=" ".join(notes), category=str(d.category or contact.category or ""),
                                active_status_key=str(brain.current_status(cfg).get("key") or "free"))
                            if _critic_hold:
                                d.hold_for_owner = True
                                d.note = (d.note + " · " if d.note else "") + "AI-র উত্তরে কথা দেওয়া আছে — পাঠানোর আগে আপনি দেখবেন"
                        if _checked and _gate_for_proposal["action"] != "hold":
                            _script_before_ai = (d.reply, d.source)
                            d.reply = _checked
                            brain.mark_ai_authored(d)  # F-01: the final gate now judges the AI's words, not the replaced script
                        else:
                            d.note = (d.note + " · " if d.note else "") + "AI প্রস্তাব সহকারীর যাচাইয়ে টেকেনি — সহকারীর উত্তর রাখা হয়েছে"
                    else:
                        _ai_leg_failed = True
            except Exception:  # noqa: BLE001 - safe fallback to brain.decide reply
                _skipped.append("ai_proposal")  # F-23: a silently skipped step is named in the trace
                _ai_leg_failed = True
        if _ai_leg_failed and d.reply:
            d.note = (d.note + " · " if d.note else "") + "AI এখন ব্যস্ত — সহকারী নিজে উত্তর দিচ্ছে"
        try:  # N1 (SUMONIX plan): a refund/exchange/warranty/demo/complaint opens a support case — one owner task per case —
            # and a reply that says such a thing is DONE is held for the owner, whoever wrote it.
            from app.assistant import support_case

            _case_person = (msg.direction == "in" and not privacy.is_private(contact, d.category)
                            and not brain.is_no_reply_sender(contact, text_in) and not (msg.meta or {}).get("group")
                            and (contact.category or "business") in ("business", "customer", "service", "partner", "lead"))
            if _case_person:
                _kind = support_case.detect(text_in)
                if _kind and _kind != "policy" and support_case.open_case(contact, _kind, now):
                    _case_title = support_case.task_title(_kind, contact.name or "", text_in)
                    d.tasks = [*(d.tasks or []), {"title": _case_title, "due": None}]
                    d.notify, d.priority = True, min(int(d.priority or 3), 3)
                    try:
                        from app.assistant import business_workflow as bw
                        await bw.create_approval_request(
                            db,
                            kind=_kind,
                            customer_name=contact.name or "",
                            contact_id=str(contact.id),
                            summary=_case_title,
                            payload={"contact_id": str(contact.id), "customer_name": contact.name or "", "kind": _kind, "text": text_in[:300]},
                            idempotency_key=f"case:{contact.id}:{_kind}",
                        )
                    except Exception:  # noqa: BLE001
                        pass
            if support_case.claims_done(d.reply):
                d.hold_for_owner = True
                d.note = (d.note + " · " if d.note else "") + "উত্তরে রিফান্ড/বদল/ডেমো 'হয়ে গেছে' বলা ছিল — সিদ্ধান্ত আপনার, তাই পাঠানো হয়নি"
        except Exception:  # noqa: BLE001 — the case step must never break the flow
            _skipped.append("support_case")
        # Phase 4 — decision gate (confidence + style gate + orchestrator risk).
        # A hold forces a draft + owner notice below (mode override); a validated
        # send must also pass style_engine.gate().
        gate_decision = brain.confidence_gate(d, text_in, cfg)
        if (gate_decision["action"] == "hold" and gate_decision.get("reason") == "low_confidence" and d.reason in SIMPLE_SCRIPT_REASONS
                and _script_before_ai is not None and (_script_before_ai[0] or "").strip()):
            # Owner 2026-12-22: "একটা অলরেডি পাঠিয়ে দিয়েছে আর আরেকটি খসড়া" — a plain salam/thanks must not end as "received" + a
            # draft with a send button. The AI's wording was unsure, so the fixed short script (certain by construction) goes instead.
            d.reply, d.source = _script_before_ai
            d.note = (d.note + " · " if d.note else "") + "AI-র লেখায় নিশ্চিত ছিল না — ছোট নির্দিষ্ট উত্তর পাঠানো হলো"
            gate_decision = brain.confidence_gate(d, text_in, cfg)
        gate_hold = gate_decision["action"] == "hold" and bool(d.reply)
        if gate_hold:
            try:
                from app.assistant import brain_orchestrator as _orc

                _risk = _orc.assess_reply(text_in, contact=contact, cfg=cfg)
                if _risk["blocked"]:
                    d.note = (d.note + " · " if d.note else "") + "ঝুঁকি বেশি — পাঠানো হয়নি, মালিক দেখবেন"
                elif _risk["approval_required"]:
                    d.note = (d.note + " · " if d.note else "") + "অনুমোদন লাগবে — মালিকের কাছে ধরা হলো"
            except Exception:  # noqa: BLE001 — risk layer must never break the flow
                _skipped.append("risk_check")  # F-23: a silently skipped step is named in the trace
                pass
            d.handoff, d.notify = True, True
        elif gate_decision["action"] == "validated_send" and d.reply:
            try:
                from app.assistant.master_plan import style_engine as _se

                if _se.gate(d.reply, d.confidence, threshold=0.70)["action"] == "draft":
                    gate_hold = True
                    d.handoff, d.notify = True, True
            except Exception:  # noqa: BLE001
                _skipped.append("style_gate")  # F-23: a silently skipped step is named in the trace
                pass
        try:  # shop_chat (owner request 2026-12-14): an order the customer completed in the chat becomes a task + a normal
            # notification (not an alarm). Read only while an order is open; one task per distinct order.
            from app.assistant import shop_chat

            if (msg.direction == "in" and shop_chat.order_open(contact.profile, now) and cfg.get("ai", {}).get("enabled")
                    and not privacy.is_private(contact, d.category)):
                _thread = list(reversed(recent[:13])) + [{"direction": "in", "body": text_in}]
                if d.reply:
                    _thread.append({"direction": "out", "body": d.reply})
                _order = await shop_chat.read_order(db, _thread)
                _last = ((contact.profile or {}).get(shop_chat.ORDER_KEY) or {}).get("last_sig")
                if _order and _order["complete"] and shop_chat.order_sig(_order) != _last:
                    _ord_title = shop_chat.order_task_title(_order)
                    d.tasks = [*(d.tasks or []), {"title": _ord_title, "due": None}]
                    d.summary = _ord_title
                    d.notify, d.priority = True, min(int(d.priority or 3), 3)
                    _sig = shop_chat.order_sig(_order)
                    shop_chat.close_order(contact, _sig, now)
                    try:
                        from app.assistant import business_workflow as bw
                        await bw.create_approval_request(
                            db,
                            kind="order_draft",
                            customer_name=str(_order.get("name") or contact.name or ""),
                            contact_id=str(contact.id),
                            summary=_ord_title,
                            payload={**_order, "contact_id": str(contact.id)},
                            idempotency_key=f"order:{contact.id}:{_sig}",
                        )
                    except Exception:  # noqa: BLE001
                        pass
        except Exception:  # noqa: BLE001 — order reading must never break the flow
            _skipped.append("shop_order")  # F-23: a silently skipped step is named in the trace
            pass
        try:  # Master Plan §13 (Round 2): after the conversation, remember what this person needs —
            # the same key's older fact is expired at the new one's start, never deleted (bi-temporal).
            from app.assistant.master_plan import memory_crm as _crm
            from app.assistant.master_plan import switches as _mp_switches

            if _mp_switches.is_on("bitemporal_memory", cfg) and msg.direction == "in" and _ai_may_read(cfg, contact, d.category):
                _val = (d.need or d.summary or "")[:160]
                if _val and not _val.startswith("ব্যক্তিগত বার্তা"):
                    _prof = dict(contact.profile or {})
                    _facts = list(_prof.get("crm_facts") or [])
                    _stored_val = privacy.seal(_val) if privacy.is_private(contact, d.category) else _val
                    _crm.remember(_facts, f"need:{contact.id}", _stored_val, now)
                    _prof["crm_facts"] = _facts[-40:]
                    contact.profile = _prof
        except Exception:  # noqa: BLE001 — remembering must never break the flow
            _skipped.append("crm_remember")  # F-23: a silently skipped step is named in the trace
            pass
        if burst_n > 1:
            d.note = (d.note + " · " if d.note else "") + f"{burst_n}টি বার্তা একসঙ্গে পড়ে একটি উত্তর"
        call_insight = None
        if is_missed_call:
            # A missed call is not a sentence: explain it from what the inbox really knows, one alert per burst (call_context.py).
            wide = [m for m in await recent_messages(db, person_ids, 60) if m["id"] != msg.id]  # the whole person: SMS + WhatsApp + ...
            tasks = [{"title": t, "due_at": due} for t, due in (await db.execute(
                select(WaTask.title, WaTask.due_at).where(WaTask.is_done == False, WaTask.source != "abandoned", WaTask.contact_id.in_(person_ids)).limit(10))).all()]  # noqa: E712
            ins = call_ctx.analyze(cfg, contact, wide, tasks, now, d.priority)
            _fam_auto = False
            if getattr(contact, "is_family", False) and cfg.get("call_tactical_reply", True):
                # Owner 2026-12-22: a family member whose WhatsApp chat the assistant answers gets the missed-call reply there too.
                _wa_c = await whatsapp_of_person(db, contact, person_ids)
                _fam_auto = _wa_c is not None and effective_mode(cfg, _wa_c) == "auto"
            if call_ctx.apply(d, ins, cfg, contact=contact, status=brain.current_status(cfg), family_auto=_fam_auto):
                call_insight = ins
        else:
            late = call_ctx.after_call_note(recent, now)
            if late:
                d.note = f"{d.note} · {late}" if d.note else late
        if msg.direction == "in" and not privacy.is_private(contact):
            import re as _re
            _links = _re.findall(r"https?://([^\s/]+)[^\s]*", msg_plain)
            if _links:  # a link is never opened by the assistant; the owner is told which site it points to
                d.note = (d.note + " · " if d.note else "") + "লিংক এসেছে (" + ", ".join(dict.fromkeys(_links[:2])) + ") — না খুলেই আপনাকে জানানো হলো"
            try:  # Master Plan §3গ / §18.2: extract address area & document/bill/warranty due dates
                from app.assistant.master_plan import digital_life as _dl
                from app.assistant.master_plan import switches as _mp_switches

                _addr = _dl.parse_address(text_in)
                if _addr.get("area"):
                    d.note = (d.note + " · " if d.note else "") + f"📍 এলাকা: {_addr['area']}"
                if _mp_switches.is_on("document_vault", cfg) and (msg.kind == "doc" or any(k in (text_in or "").lower() for k in ("warranty", "ওয়ারেন্টি", "বিল", "bill", "nid", "passport", "পাসপোর্ট", "টিকিট"))):
                    _dates = [dt for dt in _dl.extract_dates(text_in, now.astimezone(brain.DHAKA).date()) if dt.get("warn")]
                    if _dates:
                        _first = _dates[0]
                        d.note = (d.note + " · " if d.note else "") + f"📅 তারিখ সতর্কতা ({_first['kind']}): {_first['date']}"
                        d.notify = True
            except Exception:  # noqa: BLE001 — vault/address hints must never break the flow
                _skipped.append("dates_address")  # F-23: a silently skipped step is named in the trace
                pass
        plain = msg_plain or transcript or ""  # before sealing: the owner's own Telegram card shows the words
        via_tg = getattr(contact, "mode", None) == "telegram" or engine == "telegram"

        if (msg.meta or {}).get("late_delivery") and d.reply:  # F-28: arrived a day late — the owner hears it, nobody gets a stale reply
            d.reply, d.notify = None, True
            d.note = (d.note + " · " if d.note else "") + "বার্তাটি এক দিনেরও বেশি দেরিতে এসেছে — নিজে উত্তর দেওয়া হয়নি, আপনি দেখে উত্তর দিন"
        if (msg.meta or {}).get("group"):  # a group chat: you read it, you answer in the group yourself
            d.reply, d.notify, d.reason, d.note = None, False, "group", "গ্রুপের বার্তা — সহকারী উত্তর লেখে না, আপনি নিজে গ্রুপে উত্তর দেবেন"
        contact.priority, contact.lang = d.priority, d.lang
        # A one-way bank/OTP sender keeps its one-way invariants even when a hard
        # stop pre-empts the brain's one_way_sms reason (e.g. "do not share the
        # OTP" trips injection_suspect): the owner alert still fires and no reply
        # is drafted, but the contact must not stay "personal" (sealed as a
        # family chat) and stale drafts must not linger.
        one_way = brain.is_one_way_sms(contact, text_in) and not contact.is_family and not (msg.meta or {}).get("group")
        if d.category and (contact.category in (None, "", "spam", "social") or d.category == "spam" or (d.reason == "one_way_sms" and not contact.is_family) or one_way):
            contact.category = d.category  # a person sorted as business/personal keeps it until the owner changes it (one-way bank/OTP SMS stays business)
        if (msg.direction == "in" and not is_missed_call and not (msg.meta or {}).get("group") and not one_way
                and d.reason not in ("blocked", "spam", "promo") and d.category != "spam"):
            try:  # owner 2026-12-22: who is this? sure → set; a hint → ask him once (who_is.py). Never stops the message.
                from app.assistant import who_is

                await who_is.check(db, contact, text_in, d.need or d.summary or "", now)  # only reads + one notice; never rolls back the message
            except Exception:  # noqa: BLE001
                _skipped.append("who_is")
        open_titles = {t for (t,) in (await db.execute(select(WaTask.title).where(WaTask.is_done == False, WaTask.source != "abandoned", WaTask.contact_id == contact.id))).all()}  # noqa: E712
        if msg.direction == "in" and not is_missed_call and not (msg.meta or {}).get("group") and d.reason not in ("blocked", "spam"):
            private = privacy.is_private(contact, d.category)
            asked = msg_plain or transcript or ""
            try:
                from app.assistant import wa_payments
                await wa_payments.match_inbound_reply(db, contact, text_in)
                _fraud = await wa_payments.fraud_check_inbound(db, contact, text_in, cfg)  # Master Plan §14: fake payment proofs are flagged
                if _fraud and _fraud["verdict"] in ("duplicate", "not_found", "amount_mismatch"):
                    d.notify = True
                    d.note = (d.note + " · " if d.note else "") + f"⚠ পেমেন্ট যাচাই: {_fraud['note']}"
            except Exception:  # noqa: BLE001
                _skipped.append("payment_check")  # F-23: a silently skipped step is named in the trace
                pass
            # A one-way sender (bank/OTP/notifier SMS) is a machine: it never gives the owner a task or a fact about a person (B-2, 2026-12-16).
            if not private and not one_way:  # what a contact says about themselves, kept as an INFERRED fact — WhatsApp Business too (task 12, 2026-12-15)
                try:
                    for line in extract_mod.extract(text_in):
                        prof, fact, _why = memory.add(contact.profile, line, "ai", f"msg:{msg.id}", "low", now)
                        if fact:
                            contact.profile = prof
                            d.note = (d.note + " · " if d.note else "") + "নতুন তথ্য মনে রাখা হয়েছে (অনুমান, নিশ্চিত করুন)"
                except Exception:  # noqa: BLE001 - learning facts must never break the reply flow
                    logger.warning("fact extraction failed", exc_info=True)
            _tasks_made = 0
            # #34: an automatic sender (no-reply mail, notifier) never gives the owner a task, same as a one-way SMS
            no_task = one_way or (not contact.is_family and brain.is_no_reply_sender(contact, msg_plain or text_in))
            for cand in ([] if no_task else [c for c in assignments.detect(text_in, now) if c["confidence"] in ("high", "medium")]):  # only PROPOSED: the owner confirms
                title = assignments.proposal_title(contact, cand["title_body"], private)
                # owner 2026-12-22: the same thing asked again in other words (spaces, dashes, digits) adds nothing new
                if _norm_title(title) not in {_norm_title(o) for o in open_titles} and _tasks_made < 1:
                    task = WaTask(contact_id=contact.id, title=title, due_at=cand["due_at"], source=assignments.PROPOSED)
                    db.add(task)
                    await db.flush()
                    await task_details.set_details(db, task.id, status="proposed", source_msg_id=msg.id, confidence=cand["confidence"], assigner_contact_id=contact.id)
                    open_titles.add(title)
                    _tasks_made += 1
                    d.note = (d.note + " · " if d.note else "") + "কাজের অনুরোধ ধরা হয়েছে (প্রস্তাবিত, নিশ্চিত করুন)"
            ob = None if no_task else obligations.detect(text_in, cfg, now)  # domains 3/6: an official matter (dated or undated) or a DATED invitation is not forgotten
            if ob and (ob["due_at"] is not None or ob["kind"] == "official"):
                title = obligations.proposal_title(contact, ob["kind"], text_in, private)
                if _norm_title(title) not in {_norm_title(o) for o in open_titles}:
                    task = WaTask(contact_id=contact.id, title=title, due_at=ob["due_at"], source=assignments.PROPOSED)
                    db.add(task)
                    await db.flush()
                    await task_details.set_details(db, task.id, status="proposed", source_msg_id=msg.id, confidence="medium", assigner_contact_id=contact.id)
                    open_titles.add(title)
                    _tasks_made += 1
                    d.note = (d.note + " · " if d.note else "") + ("দাপ্তরিক বিষয় ধরা হয়েছে (প্রস্তাবিত, নিশ্চিত করুন)" if ob["kind"] == "official"
                                                                  else "তারিখসহ দাওয়াত ধরা হয়েছে (প্রস্তাবিত, নিশ্চিত করুন)")
            if assignments.asks_status(text_in) or assignments.asks_status(asked):
                rows = (await db.execute(select(WaTask.id, WaTask.title, WaTask.due_at, WaTask.is_done, WaTask.done_at, WaTask.source).where(WaTask.contact_id.in_(person_ids))
                                         .order_by(WaTask.created_at.desc()).limit(5))).all()
                extra = await task_details.get_details(db, [r[0] for r in rows])  # the owner's own progress/blocker notes (manual_sql/0003)
                known = [{"title": t, "due_at": due, "is_done": done, "done_at": at, "source": src, **extra.get(tid, {})} for tid, t, due, done, at, src in rows]
                d.note = (d.note + " · " if d.note else "") + assignments.status_note(known, now, private)
                d.notify = True  # the owner hears what is really on record; nothing is promised to the person
        if not call_insight:  # a call must not overwrite what we know the person needs / the conversation summary
            contact.need, contact.summary = d.need[:400] or contact.need, d.summary[:600] or contact.summary
        # Owner wish 2026-12-16: one line under EVERY incoming message — what the assistant understood from it (a machine SMS
        # is read locally: amount in/out, balance, code-came-hidden, offer). Sealed for private chats like the body.
        if msg.direction == "in" and not is_missed_call:
            try:
                from app.assistant import sms_gist
                g = sms_gist.gist(contact.name or contact.phone or "", text_in) if one_way else (d.need or "").strip()
                if g and g.strip("।. ") != (msg_plain or transcript or "").strip("।. "):
                    g = privacy.mask_sensitive(g[:200])
                    if one_way:
                        d.need = g  # the alert below shows the same plain line
                    msg.meta = {**(msg.meta or {}), "gist": privacy.seal(g) if privacy.is_private(contact, d.category) else g}
            except Exception:  # noqa: BLE001 - a missing line must never stop the message
                logger.exception("gist failed")
            if getattr(d, "w5", None):  # কে/কী/কেন/কার জন্য/কখন/কোথায়/কীভাবে — masked, sealed for private chats
                w5 = {k: privacy.mask_sensitive(v) for k, v in d.w5.items()}
                blob = json.dumps(w5, ensure_ascii=False)
                msg.meta = {**(msg.meta or {}), "w5": privacy.seal(blob) if privacy.is_private(contact, d.category) else blob}
            if not contact.is_family and brain.is_no_reply_sender(contact, msg_plain):
                contact.state = "done"  # information from a machine sender, not a person waiting for an answer
        told = bool(d.notify) and await _notify(db, cfg, contact, d, recent, force=bool(call_insight and call_insight.escalated))
        if d.reply and d.reason == "urgent" and not told:
            # the scripted urgent answer says the owner "has been informed": never claim that unless the alert really went out
            owner = cfg.get("owner_name") or ("he" if d.lang == "en" else "তিনি")
            d.reply = (f"I received your message. It looks urgent; {owner} will see it as soon as possible." if d.lang == "en"
                       else f"আপনার বার্তা পেয়েছি। বিষয়টি জরুরি মনে হচ্ছে, {owner} যত দ্রুত সম্ভব দেখবেন।")
        if told:
            msg.meta = {**(msg.meta or {}), "notified": True, "notified_p": d.priority}
            if call_insight:
                msg.meta = {**msg.meta, "call_alert": {"p": d.priority, "n": call_insight.attempts_burst}}
        _machine = one_way or (not contact.is_family and brain.is_no_reply_sender(contact, msg_plain or text_in))
        for t in ([] if (_machine or d.reason in ("salam", "thanks", "emoji", "ack", "reaction")) else d.tasks[:2]):
            _is_special_task = any(k in t["title"] for k in ("কলব্যাক করুন", "রিফান্ড", "রিটার্ন", "বদল", "ওয়ারেন্টি", "ডেমো", "অভিযোগ", "অর্ডার"))
            if "_tasks_made" in locals() and _tasks_made >= 1 and not _is_special_task:
                continue  # keep special support/order/callback tasks, avoid generic duplicate chatter tasks
            is_cb = "কলব্যাক করুন" in t["title"]
            if is_cb and await _callback_open_elsewhere(db, contact):
                continue  # the same number already has an open callback under its other spelling (+880 1312-… vs +8801312…)
            if _norm_title(t["title"]) in {_norm_title(o) for o in open_titles}:
                continue  # the same task, written a little differently (spaces, dashes, digits) — one is enough
            if t["title"] not in open_titles and not (is_cb and any("কলব্যাক করুন" in o for o in open_titles)):
                due = brain._parse_dt(t.get("due")) if t.get("due") else None
                # Brain-suggested tasks go through the SAME proposed gate as any
                # other detected request: the owner confirms (source "confirmed")
                # or deletes; the brain never creates a live obligation by itself.
                task = WaTask(contact_id=contact.id, title=t["title"][:300], due_at=due, source=assignments.PROPOSED)
                db.add(task)
                await db.flush()
                _conf = float(getattr(d, "confidence", 0.0) or 0.0)
                await task_details.set_details(db, task.id, status="proposed", source_msg_id=msg.id,
                                               confidence="high" if _conf >= 0.8 else "medium" if _conf >= 0.5 else "low",
                                               assigner_contact_id=contact.id)
                open_titles.add(t["title"])
        # Decision trace (metadata only, no message text): why this reply/draft/
        # silence happened, for the panel and for later audits.
        _role_id = getattr(d, "role", "") or ""
        if not _role_id:
            try:
                _role_id = str(brain.role_for(contact, d.category, cfg).get("id") or "")
            except Exception:  # noqa: BLE001
                _role_id = ""
        decision_trace = {
            "confidence": round(float(getattr(d, "confidence", 0.0) or 0.0), 3),
            "confidence_parts": getattr(d, "confidence_parts", None) or {},
            "role": _role_id,
            "roles": [str(x) for x in (getattr(d, "roles", None) or ([_role_id] if _role_id else []))],
            "gate": {"action": gate_decision.get("action"), "reason": gate_decision.get("reason")},
            "source": d.source,
            "provider": (getattr(d, "confidence_parts", None) or {}).get("provider") or (d.source if d.ai_used else None),
            "ai_used": bool(d.ai_used),
            "engine": engine,
            **({"skipped": _skipped} if _skipped else {}),
        }
        msg.meta = {**(msg.meta or {}), "priority": d.priority, "kind": d.kind, "reason": d.reason, "note": d.note,
                    "category": d.category, "decision": decision_trace}
        if privacy.is_private(contact, d.category):  # from now on this person's words sit encrypted in the database
            await privacy.seal_contact_messages(db, contact.id)
        await db.commit()
        await abo_lead(db, cfg, contact, d)

        if not d.reply:
            # Phase 7: staying silent is itself a logged decision (metadata only).
            if d.reason not in ("spam", "blocked"):
                try:
                    await log_silence(db, contact, d.reason)
                except Exception:  # noqa: BLE001
                    pass
            if d.reason == "one_way_sms" or (one_way and d.reason == "injection_suspect"):
                for old_d in (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact.id, WaMessage.direction == "out", WaMessage.status == "draft",
                                                                       or_(WaMessage.reason.is_(None), WaMessage.reason.notin_(("owner", "manual")))))).scalars().all():
                    old_d.status = "discarded"
                if not d.tasks and d.priority >= 3:
                    contact.unread, contact.state = 0, "done"
                await db.commit()
                return
            if d.reason not in ("spam", "blocked") and msg.direction == "in":
                stale = (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact.id, WaMessage.direction == "out", WaMessage.status == "draft")
                                          .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
                if stale:  # the owner must see that the waiting draft was written BEFORE these newer messages
                    n = int((stale.meta or {}).get("newer", 0)) + 1
                    stale.meta = {**(stale.meta or {}), "newer": n, "note": f"এই খসড়ার পরে আরও {brain.bn_digits(n)}টি বার্তা এসেছে — পাঠানোর আগে চ্যাটটা দেখে নিন"}
                    await db.commit()
            if via_tg and d.reason not in ("spam", "blocked"):  # nothing to draft, but the owner still hears it on Telegram
                await _telegram_card(db, contact, msg, plain, None)
            return
        recent_out = (await db.execute(select(func.count()).select_from(WaMessage).where(
            WaMessage.contact_id == contact.id, WaMessage.direction == "out", WaMessage.created_at >= now - timedelta(hours=1),
            WaMessage.status.in_(("sent", "queued", "sending")), WaMessage.reason.notin_(("owner", "manual"))))).scalar_one()
        # F-17 (restoration 2026-12-15, owner decision 2-ক): past the hourly limit the reply is no longer dropped in
        # silence — it becomes a draft for the owner with the reason written on it.
        capped = recent_out >= int(cfg.get("per_sender_hour", 10)) and d.priority > 1
        reply = d.reply
        greeted = reply.lstrip().lower().startswith(("আসসালামু", "assalam", "ওয়া আলাইকুম", "wa alaikum", "শুভ", "good "))
        if not greeted and d.reason not in ("urgent", "identity", "thanks", "salam", "unknown", "emoji") and (d.category == "business" or any(brain.has_any(str(t.get("label", "")), cfg.get("tag_client_words") or []) for t in (contact.tags or []))):
            _glang = "bn" if any("ঀ" <= ch <= "৿" for ch in reply) else d.lang  # greeting in the reply's own script: never "Good night." before Bangla
            reply = f"{brain.mood_prefix(now.astimezone(brain.DHAKA), _glang)} {reply}"  # time-aware greeting for clients
        if contact.profile and d.reason not in brain.PROTECTED and not d.reason.startswith("urgent") and engine in ("combined", "ai") and _ai_may_read(cfg, contact, d.category):
            reply = await brain.polish(db, cfg, reply, contact.profile)
        # Last guard (owner 2026-12-17): whatever wrote the words (rules, AI, polish), the owner's exact
        # location — map plus-code, coordinates, map link — never goes out to anyone.
        reply = privacy.strip_location(reply)
        # A missed call by phone or a WhatsApp-call notification is answered in the person's WhatsApp chat (owner 2026-12-22).
        send_to = contact
        if is_missed_call and (contact.channel or "whatsapp") != "whatsapp" and cfg.get("call_tactical_reply", True):
            send_to = await whatsapp_of_person(db, contact, person_ids) or contact
        mode, mode_rule = explain_mode(cfg, send_to)
        # Phase 4: mode-vs-engine precedence lives in ONE place (brain).
        mode, engine, _prec_reason = brain.resolve_mode_engine(cfg, send_to, mode, engine)
        if _prec_reason and mode == "draft":
            mode_rule = _prec_reason
        if mode == "draft" and d.source == "minimal_ack" and str(mode_rule).startswith("বিভাগ:"):
            # Owner rule 2026-12-14: a category kept on drafts (family/personal) still gets the short content-free "received";
            # the global test mode, the channel, the person's own draft choice and Telegram approval are still obeyed.
            mode, mode_rule = "auto", "সবাইকে ন্যূনতম উত্তর: শুধু 'বার্তা পেয়েছি', আসল উত্তর আপনার"
        if capped and mode == "auto":
            mode, mode_rule = "draft", "এক ঘণ্টায় এই ব্যক্তিকে অনেকগুলো উত্তর গেছে — এবারেরটা আপনার দেখার জন্য রাখা হলো"
        # Phase 4: the confidence gate holds this reply for the owner.
        if gate_hold and mode == "auto":
            mode, mode_rule = "draft", f"{brain.hold_reason_bn(gate_decision.get('reason'))} — পাঠানোর আগে আপনি দেখবেন"
            # Owner rule 2026-12-14: nobody is left without an answer. While the real reply waits for him, the person gets a
            # short, content-free "received" (never for a hard political/instruction-bait stop, a sender nobody reads, or twice in 3 hours).
            try:
                if (gate_decision.get("reason") not in ("injection", "political") and msg.direction == "in"
                        and not brain.is_no_reply_sender(contact, msg_plain) and not (msg.meta or {}).get("group")
                        and not ((contact.channel or "whatsapp") == "whatsapp" and not (contact.phone or "").isdigit())
                        and not brain._recent_out(recent, brain.ACK_REASONS, brain.ACK_MINUTES, now)):
                    ack = brain.minimal_ack(cfg, contact, d.lang, msg_plain)
                    ack_row = WaMessage(contact_id=contact.id, direction="out", kind="text",
                                     body=privacy.seal(ack) if privacy.is_private(contact, d.category) else ack,
                                     reason="hold_ack", status="queued", send_after=now + timedelta(seconds=4),
                                     meta={"source": "minimal_ack", "mode": "auto",
                                           "note": "আসল উত্তর আপনার অনুমোদনের অপেক্ষায় — মানুষটিকে শুধু 'বার্তা পেয়েছি' জানানো হলো"})
                    db.add(ack_row)
                    await db.commit()
                    _bg.spawn(_later(ack_row.id, 5), name="wa-ack-send")
            except Exception:  # noqa: BLE001 — the acknowledgement must never stop the draft for the owner
                logger.exception("minimal ack failed")
        if mode == "auto" and (send_to.channel or "whatsapp") == "whatsapp" and not (send_to.phone or "").isdigit():
            # BSUID/username-only: nothing can be sent to, so hold a draft instead
            # of queueing a send that can only bounce back.
            mode, mode_rule = "draft", "WhatsApp username — ফোন নম্বর নেই, তাই খসড়া ধরে রাখা হলো"
        unanswered = 1
        for m in recent:  # newest first: how many messages from this person are still unanswered (this one included)
            if m["direction"] == "out" and m["status"] in ("sent", "queued", "sending"):
                break
            if m["direction"] == "in":
                unanswered += 1
        why_parts = []
        if mode == "draft" and mode_rule:
            why_parts.append(f"কেন অটো যায়নি: {mode_rule}")
        if d.note:
            why_parts.append(d.note)
        why_parts.append(
            f"এটি এই ব্যক্তির {brain.bn_digits(unanswered)}-তম অনুত্তরিত বার্তা"
            + (" (বারবার লিখছেন)" if unanswered >= 3 else " (প্রথম বার)" if unanswered == 1 else "")
        )
        why = " · ".join(why_parts)
        private_out = privacy.is_private(contact, d.category) or (send_to is not contact and privacy.is_private(send_to))
        stored_reply = privacy.seal(reply) if private_out else reply
        if mode == "draft":
            # One draft per person: a new message UPDATES the waiting draft instead of piling up another one.
            # (never the OWNER's own draft, e.g. one made in F0: those words are his and must not be rewritten by the assistant)
            waiting = (await db.execute(select(WaMessage).where(WaMessage.contact_id == send_to.id, WaMessage.direction == "out", WaMessage.status == "draft",
                                                                or_(WaMessage.reason.is_(None), WaMessage.reason.notin_(("owner", "manual"))))
                                        .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
            if waiting:
                # Draft mutated: the old Telegram approval card shows the OLD text,
                # so its card id must go — approving it must never send unseen words.
                _wmeta = {k: v for k, v in (waiting.meta or {}).items() if k != "tg_mid"}
                waiting.body = stored_reply
                waiting.meta = {**_wmeta, "note": why, "updated": True, "rule": mode_rule, "decision": decision_trace,
                                **({"held_reason": mode_rule} if mode_rule else {})}
                await db.commit()
                if via_tg:
                    await _telegram_card(db, contact, msg, plain, waiting)
                return
            # Your own phone's chats (WhatsApp, Messenger, ...) get a draft only when there is something to answer (or the owner explicitly set this person to draft mode).
            if (send_to.channel or "whatsapp") == "notif" and d.priority >= 5 and not brain.is_question(msg_plain or transcript or "") and not via_tg and getattr(contact, "mode", None) != "draft":
                return
        delay = random.randint(int(cfg["delay"]["min"]), max(int(cfg["delay"]["min"]), int(cfg["delay"]["max"])))
        if (contact.channel or "whatsapp") == "whatsapp":
            delay = min(delay, 6)  # keep WhatsApp replies snappy while typing indicator is visible
        if d.priority == 1:
            delay = min(delay, 3 if (contact.channel or "whatsapp") == "whatsapp" else 5)  # fast reply for urgent messages
        # Phase 7: per-person reply timing — greetings fast, important messages
        # never faster than the owner's own median reply delay.
        try:
            _median = median_delay_from_recent(recent)
            delay = timing_delay_for(d.reason, d.priority, _median, delay)
            _pref_timing = str((contact.profile or {}).get("reply_timing") or "").strip()
            if _pref_timing == "now":
                delay = min(delay, 5)
            elif _pref_timing == "later" and d.priority > 1:
                delay = max(delay, 60)
        except Exception:  # noqa: BLE001 — timing must never break sending
            pass
        out = WaMessage(contact_id=send_to.id, direction="out", kind="text", body=stored_reply, reason=d.reason,
                        status="queued" if mode == "auto" else "draft", send_after=now + timedelta(seconds=delay) if mode == "auto" else None,
                        meta={"source": d.source, "ai": d.ai_used, "mode": mode, "note": why, "rule": mode_rule,
                              "decision": decision_trace,
                              **({"call_from": str(contact.id), "via": "whatsapp_for_call"} if send_to is not contact else {}),
                              **({"held_reason": mode_rule, "bsuid_only": True}
                                 if (contact.channel or "whatsapp") == "whatsapp" and not (contact.phone or "").isdigit() else
                                 {"held_reason": mode_rule} if mode == "draft" else {})})
        db.add(out)
        await db.commit()
        if mode == "auto":
            _bg.spawn(_later(out.id, delay + 1), name="wa-auto-send")
        elif via_tg:
            await _telegram_card(db, contact, msg, plain, out)

    try:
        await _run()
    finally:
        privacy.CALL_CONTEXT.reset(_ctx_tok)
        privacy.NAMES.reset(_names_tok)

async def _telegram_card(db: AsyncSession, contact: WaContact, msg: WaMessage, text: str, draft: WaMessage | None) -> None:
    from app.assistant.channels import telegram  # local: telegram imports this module
    await telegram.send_approval(db, contact, msg, text, draft)
    try:
        cfg = await wcfg.load_config(db, scope="app")
        who = contact.name or contact.phone.split(":")[-1]
        if privacy.is_private(contact):
            summary = f"📩 {who}: (ভেতরের কথা এখানে নেই, অ্যাপে দেখুন)"
        else:
            summary = f"📩 {who}: {(text or '(লেখা নেই)')[:180]}"
            draft_plain = privacy.unseal(draft.body) if draft and draft.body else ""
            if draft_plain:
                summary += f"\n✍ খসড়া উত্তর: {draft_plain[:220]}"
        await alerts.relay_to_owner_whatsapp(db, cfg, summary)
    except Exception:  # noqa: BLE001
        pass


SIMPLE_SCRIPT_REASONS = ("salam", "thanks", "emoji")  # a plain greeting/thanks: its fixed short reply is always safe to send
HANDLED = ("priority", "grouped", "swept", "paused", "own_number", "talked_call")  # "paused": kept while the phone channel was off (F-28)  # meta keys that mean "the flow already looked at this message"


async def sweep_unprocessed(db: AsyncSession, now: datetime) -> int:
    """Catch up messages the server never got to (a restart, a deploy or the free host's sleep killed the background task, possibly
    during the grouping wait). All channels, WhatsApp (Coexistence) included: a lost webhook background task must not lose the
    owner's main channel. 3+ minutes old and at most 2 hours old. Per person only the NEWEST text is processed (it reads the whole
    burst); the older ones are just marked. Missed calls are each processed (their own burst control applies). Every message is
    marked `swept` BEFORE it is processed, so nothing can ever be handled twice. A scope that is switched off is left completely
    alone (not even marked), so turning it back on still recovers its messages."""
    cfg = await wcfg.load_config(db, force=True, scope="app")
    web_cfg = await wcfg.load_config(db, force=True, scope="web")
    if not wcfg.is_active(cfg) and not wcfg.is_active(web_cfg):
        return 0
    older = now - timedelta(minutes=max(ts.settings_grouping(cfg), ts.settings_grouping(web_cfg)) + 2)
    pairs = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                              .where(WaMessage.direction == "in", WaMessage.status == "received",
                                     WaMessage.created_at <= older, WaMessage.created_at >= now - timedelta(hours=2))
                              .order_by(WaMessage.created_at.desc()).limit(200))).all()
    lost = []
    for m, c in pairs:
        meta = m.meta or {}
        if any(k in meta for k in HANDLED) or meta.get("merged_into") or meta.get("promo"):
            continue  # handled guard / merged twin / spam folder: never (re)processed
        is_wa = (c.channel or "whatsapp") == "whatsapp"
        if is_wa and not wcfg.is_active(web_cfg):
            continue
        if not is_wa and not wcfg.is_active(cfg):
            continue
        if meta.get("owner_window"):
            # #77: parked while the owner had his chance. Still open → wait; he answered after it → his, never answered twice;
            # otherwise (window over, no answer) the assistant takes it back — even if he only opened the chat (unread = 0).
            if c.state == "owner" and c.hold_until and c.hold_until > now:
                continue
            answered = (await db.execute(select(WaMessage.id).where(
                WaMessage.contact_id == c.id, WaMessage.direction == "out", WaMessage.reason.in_(("owner", "owner_voice")),
                WaMessage.created_at >= m.created_at).limit(1))).first()
            if answered:
                m.meta = {**meta, "swept": now.isoformat(timespec="seconds"), "owner_answered": True}
                continue
        elif is_wa and not (c.unread or 0):
            continue  # the owner's own number writing to itself arrives unread=0/state=done; never answer himself
        lost.append(m)
    if not lost:
        return 0
    try:  # Master Plan §14.3: 20-min stale-offline flood guard — never fire a storm of queued auto-replies after outage
        from app.assistant.master_plan import fraud_guard, outbound_jobs as _mp_jobs

        _last_raw = await _get_val(db, _mp_jobs.LAST_CRON_KEY)
        _down_since = brain._parse_dt(_last_raw) if _last_raw else None
        _flood = fraud_guard.stale_flood([{"id": str(m.id)} for m in lost], _down_since, now)
        if _flood.get("hold_for_owner") and len(lost) > 3:
            stamp = now.isoformat(timespec="seconds")
            for m in lost:
                m.meta = {**(m.meta or {}), "swept": stamp, "stale_held": True}
            await db.commit()
            await create_notification(db, type="wa_stale", severity="warning", title="অনেকক্ষণ বন্ধ ছিল — জমে থাকা বার্তা থামানো হয়েছে",
                                      body=f"{len(lost)}টি পুরোনো বার্তা একসাথে নিজে উত্তর না পাঠিয়ে আপনার দেখার জন্য রাখা হলো।", link="/sumon/whatsapp")
            await alerts.owner_notice(db, f"⏸ সহকারী কিছুক্ষণ বন্ধ ছিল। জমে থাকা {brain.bn_digits(len(lost))}টি বার্তায় একসাথে নিজে "
                                          "উত্তর পাঠানো হয়নি — অ্যাপের ইনবক্সে দেখে উত্তর দিন।", target="p2", open_path="inbox?view=waiting")  # F-08
            return 0
    except Exception:  # noqa: BLE001
        pass
    stamp = now.isoformat(timespec="seconds")
    run: list[uuid.UUID] = []
    seen_text: set[uuid.UUID] = set()
    for m in lost:  # newest first
        m.meta = {**(m.meta or {}), "swept": stamp}
        if call_ctx.is_call({"meta": m.meta, "body": m.body}):
            run.append(m.id)
        elif m.contact_id not in seen_text:
            seen_text.add(m.contact_id)
            run.append(m.id)
    await db.commit()
    done = 0
    took_back = {m.id: m.contact_id for m in lost if (m.meta or {}).get("owner_window") and m.id in run}
    for mid in reversed(run):  # oldest first, so a call alert comes before the later text
        try:
            if mid in took_back:  # #77: the owner's chance ended without his answer — say so, then the assistant goes on
                tc = await db.get(WaContact, took_back[mid])
                if tc is not None:
                    await alerts.owner_notice(db, f"🤝 {tc.name or tc.phone.split(':', 1)[-1]}-এর চ্যাটে আপনার উত্তর আসেনি — "
                                                  "সহকারী আবার নিজের হাতে নিয়ে উত্তর দিচ্ছে।", target="p3", open_path=f"contact?id={tc.id}")
            await _process(db, mid)
            done += 1
        except Exception:  # noqa: BLE001 - one bad message must not stop the others
            logger.exception("sweep: processing failed")
            await db.rollback()
    return done


async def send_task_reminders(db: AsyncSession, now: datetime) -> int:
    """A confirmed (never merely proposed) task is due soon or overdue: tell the owner once per stage. Off by default (`reminders.task_lead_min`)."""
    import json

    cfg = await wcfg.load_config(db, force=True, scope="app")
    lead = int((cfg.get("reminders") or {}).get("task_lead_min", 0) or 0)
    if not lead or not cfg.get("enabled"):
        return 0
    tasks = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned", WaTask.due_at.isnot(None), WaTask.source != assignments.PROPOSED)  # noqa: E712
                              .order_by(WaTask.due_at.asc()).limit(50))).scalars().all()
    try:
        sent_map = json.loads(await _get_val(db, "task_reminders") or "{}")
    except ValueError:
        sent_map = {}
    sent = 0
    for t in tasks:
        kind = assignments.reminder_kind(t.due_at, now, lead, sent_map.get(str(t.id)))
        if not kind:
            continue
        contact = await db.get(WaContact, t.contact_id) if t.contact_id else None
        stand_in = contact or WaContact(phone="task:", channel="device", name="আপনার কাজ", is_family=False, is_vip=False)
        text = (f"⏰ কাজের সময় ঘনিয়েছে: {t.title[:80]}" if kind == "due" else f"⏰ কাজের সময় পেরিয়ে গেছে: {t.title[:80]}")
        d = brain.Decision(priority=3, summary=text, notify=True)
        if await alerts.push_owner(db, cfg, stand_in, d, label="কাজের সময়", open_path="tasks"):
            sent_map[str(t.id)] = kind
            sent += 1
    if sent:
        live = {str(t.id) for t in tasks}
        await _set_val(db, "task_reminders", json.dumps({k: v for k, v in sent_map.items() if k in live}))
        await db.commit()
    return sent


TASK_MAYBE_DONE_TYPE = "wa_task_maybe_done"  # "মনে হচ্ছে শেষ হয়েছে — নিশ্চিত করবেন?" suggestion, never an auto-close


async def suggest_tasks_maybe_done(db: AsyncSession, contact: Any, *, commit: bool = False) -> int:
    """The owner just answered this person, so their open tasks MIGHT be done.
    Nothing is ever closed here — only a notification the owner can act on
    (confirm via /tasks/{id}/progress or toggle). At most one suggestion per
    contact per day, and none when nothing is open. Returns how many open
    tasks the suggestion names. Best-effort: a suggestion must never break
    the reply that triggered it, so any failure just means no suggestion."""
    if contact is None or not getattr(contact, "id", None):
        return 0
    try:
        open_titles = (await db.execute(select(WaTask.title).where(
            WaTask.contact_id == contact.id, WaTask.is_done == False, WaTask.source != "abandoned"))).scalars().all()  # noqa: E712
        if not open_titles:
            return 0
        since = utcnow() - timedelta(days=1)
        recent = (await db.execute(select(Notification).where(
            Notification.type == TASK_MAYBE_DONE_TYPE, Notification.is_deleted == False,  # noqa: E712
            Notification.created_at >= since).order_by(Notification.created_at.desc()).limit(20))).scalars().all()
        if any(str((getattr(n, "meta", None) or {}).get("contact_id") or "") == str(contact.id) for n in recent):
            return 0  # already suggested today for this person
        who = getattr(contact, "name", None) or (getattr(contact, "phone", "") or "").split(":")[-1]
        names = ", ".join(f"“{t[:60]}”" for t in open_titles[:3])
        await create_notification(
            db, type=TASK_MAYBE_DONE_TYPE, severity="info",
            title="মনে হচ্ছে শেষ হয়েছে — নিশ্চিত করবেন?",
            body=f"{who}-কে উত্তর দিয়েছেন। এই কাজগুলো শেষ হয়ে থাকতে পারে: {names}। নিশ্চিত করলে তবেই বন্ধ হবে।",
            link="/sumon/whatsapp", commit=commit,
            meta={"contact_id": str(contact.id), "task_titles": [t[:80] for t in open_titles[:5]]})
        return len(open_titles)
    except Exception:  # noqa: BLE001 — the reply already happened; a missing suggestion is not an error
        logger.exception("task maybe-done suggestion failed")
        return 0


async def send_unanswered_reminders(db: AsyncSession, now: datetime) -> int:
    """"Nobody answered yet" reminders for the phone app's chats (owner switch `reminders.unanswered_min`, off by default).
    It says only that NO ANSWER WAS FOUND, never that the message was read. A reminder is sent once per waiting message and stops
    by itself as soon as the owner answers (ts.assess sees the answer)."""
    cfg = await wcfg.load_config(db, force=True, scope="app")
    minutes, _ = ts.settings_reminders(cfg)
    if not minutes or not cfg.get("enabled"):
        return 0
    rows = (await db.execute(select(WaContact).where(WaContact.last_inbound_at >= now - timedelta(hours=24), WaContact.last_inbound_at <= now - timedelta(minutes=minutes),
                                                     WaContact.is_blocked == False, WaContact.state != "owner").limit(50))).scalars().all()  # noqa: E712
    sent = 0
    for c in rows:
        if wcfg.scope_for_channel(c.channel) != "app":
            continue
        st = ts.assess(await recent_messages(db, c.id, 20))
        last = await db.get(WaMessage, st.last_in_id) if st.last_in_id else None
        reason = ts.reminder_reason(cfg, c, st, now, bool(last and (last.meta or {}).get("unanswered_reminded")))
        if not reason or not last:
            continue
        d = brain.Decision(priority=max(2, min(c.priority or 4, 4)), summary=("ব্যক্তিগত বার্তা (লেখা সুরক্ষিত)" if privacy.is_private(c) else reason), notify=True)
        d.summary = reason if not privacy.is_private(c) else reason.split(" — ")[0]
        if await alerts.push_owner(db, cfg, c, d, label="উত্তর বাকি"):
            last.meta = {**(last.meta or {}), "unanswered_reminded": True}
            await db.commit()
            sent += 1
    return sent


# ── cron housekeeping ─────────────────────────────────────────────────────────

async def _get_val(db: AsyncSession, key: str) -> str:
    from app.core import settings_cache  # egress-saving: downloads the value only when its md5 changed

    return (await settings_cache.read_value(db, key)) or ""


async def _set_val(db: AsyncSession, key: str, value: str) -> None:
    from app.core import settings_cache

    row = await settings_cache.row_for_write(db, key)  # never download the old value just to replace it
    settings_cache.remember(key, value)
    if row:
        row.value, row.is_deleted = value, False
    else:
        db.add(Setting(key=key, value=value, data_type="string", is_secret=False, is_editable=False, description="WhatsApp সহকারী (স্বয়ংক্রিয়)"))


async def expire_unconfirmed_sms(db: AsyncSession, now: datetime) -> int:
    """A text message handed to the phone but never confirmed within 10 minutes is shown as FAILED (not guessed as sent, not sent
    again), so the owner can decide. This is what makes SMS at-most-once."""
    rows = (await db.execute(select(InboxCommand).where(InboxCommand.kind == "sms", InboxCommand.status == "fetched",
                                                       InboxCommand.created_at < now - timedelta(minutes=10)).limit(50))).scalars().all()
    for c in rows:
        c.status, c.done_at, c.error = "failed", now, "ফোন নিশ্চিত করেনি"
        if c.msg_id and (m := await db.get(WaMessage, c.msg_id)) and m.status in ("sending", "queued"):
            m.status, m.error = "failed", "ফোন SMS নিয়েছিল কিন্তু পাঠানো নিশ্চিত করেনি। দ্বিগুণ যাওয়া ঠেকাতে আবার পাঠানো হয়নি, দেখে নিজে আবার পাঠান।"
    if rows:
        await db.commit()
    return len(rows)


async def _expire_status_if_due(db: AsyncSession, c: dict[str, Any], scope: str, now: datetime) -> bool:
    """One scope's timed status ("busy for 30 min") ends on time: back to "free" in that scope's own settings.

    Both scopes (app + web) share this single implementation (audit S6, 2026-12-06): the rule used to be
    written twice inside run_cron, so a fix in one copy silently missed the other. Behaviour is unchanged —
    same condition, same saved value, only the caller's scope and out-key differ.
    """
    st = c.get("status") or {}
    until = brain._parse_dt(st.get("until"))
    if c.get("enabled") and st.get("key") != "free" and until and until <= now:
        await wcfg.save_config(db, {"status": {"key": "free", "until": None, "custom": ""}}, scope=scope)
        return True
    return False


def _norm_title(t: str) -> str:
    """Title for duplicate checks: Bangla digits as ASCII, no spaces/dashes/brackets/punctuation, lower case."""
    t = (t or "").translate(str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")).lower()
    return re.sub(r"[\s\-–—()\[\]+.,।:;!?\"'“”]", "", t)


async def _callback_open_elsewhere(db: AsyncSession, contact: WaContact) -> bool:
    """True when another chat of the SAME phone number (last 10 digits) already has an open callback task."""
    digits = re.sub(r"\D", "", str(contact.phone or "").split(":", 1)[-1])[-10:]
    if len(digits) < 10:
        return False
    rows = (await db.execute(select(WaContact.phone).join(WaTask, WaTask.contact_id == WaContact.id).where(
        WaTask.is_done == False, WaTask.source != "abandoned", WaTask.title.contains("কলব্যাক"), WaContact.id != contact.id))).all()  # noqa: E712
    return any(re.sub(r"\D", "", str(p or ""))[-10:] == digits for (p,) in rows)


# Owner audit 2026-12-16: automatic senders (bank/OTP SMS, GitHub/Sentry/backup e-mails) were counted as "উত্তর বাকি"
# (325 waiting). They are information, not people waiting for an answer: marked handled ("done"), still in the inbox.
async def settle_no_reply_senders(db: AsyncSession) -> int:
    rows = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_family == False)  # noqa: E712
                             .limit(3000))).scalars().all()
    n = 0
    for c in rows:
        if brain.is_no_reply_sender(c):
            c.state = "done"
            n += 1
    return n


async def set_aside_stale_drafts(db: AsyncSession, now: datetime) -> int:
    """B-4: drafts older than STALE_DRAFT_HOURS become "discarded" + meta.stale (kept in the thread, never deleted)."""
    cut = now - timedelta(hours=STALE_DRAFT_HOURS)
    rows = (await db.execute(select(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "draft",
                                                     WaMessage.created_at < cut).limit(200))).scalars().all()
    for m in rows:
        m.status = "discarded"
        m.meta = {**(m.meta or {}), "stale": True, "stale_at": now.isoformat(timespec="seconds")}
    return len(rows)


async def run_cron(db: AsyncSession) -> dict[str, Any]:
    cfg = await wcfg.load_config(db, force=True, scope="web")  # digest / token checks below belong to the website's WhatsApp
    app_cfg = await wcfg.load_config(db, force=True, scope="app")
    out: dict[str, Any] = {"sent": 0, "expired_status": False, "released": 0, "digest": False, "purged": 0}
    now = utcnow()
    # the app's own "busy for 30 min" ends on time too, in the app's settings only
    if await _expire_status_if_due(db, app_cfg, "app", now):
        out["expired_status_app"] = True
    if cfg.get("enabled") or app_cfg.get("enabled"):
        due = (await db.execute(select(WaMessage.id).where(WaMessage.status == "queued", WaMessage.send_after <= now)
                                .order_by(WaMessage.send_after).limit(20))).scalars().all()
        for mid in due:
            out["sent"] += 1 if await deliver(db, mid) else 0
        # stuck "sending" (server restarted mid-send) → failed, never silently re-sent
        # F-05 (restoration 2026-12-15): a message handed to the PHONE is not "stuck" after 10 minutes — the phone may be
        # dozing. Its own command expiry decides (below / expire_unconfirmed_sms), and a late "done" still counts.
        stuck_ids = (await db.execute(select(WaMessage.id).where(
            WaMessage.status == "sending", WaMessage.delivery.is_distinct_from("device"),
            func.coalesce(WaMessage.sent_at, WaMessage.send_after, WaMessage.created_at) < now - timedelta(minutes=10)))).scalars().all()
        if stuck_ids:
            await db.execute(update(WaMessage).where(WaMessage.id.in_(stuck_ids))
                             .values(status="failed", error="পাঠানোর মাঝখানে বন্ধ হয়েছিল — আবার পাঠাতে চাইলে নিজে পাঠান"))
            # the phone must not send it later: cancel its still-pending command(s)
            await db.execute(update(InboxCommand).where(InboxCommand.msg_id.in_(stuck_ids), InboxCommand.status == "pending")
                             .values(status="cancelled", done_at=now, error="বার্তাটি ব্যর্থ হয়েছে — বাতিল"))
        # commands the phone never fetched within the alert window are retired so they do not pile up
        # F-05: a send the phone never even fetched within the hour is shown as not sent (never silently "sending")
        never_fetched = (await db.execute(select(InboxCommand.msg_id).where(
            InboxCommand.status == "pending", InboxCommand.kind.in_(("sms", "reply", "owner_wa")), InboxCommand.msg_id.isnot(None),
            InboxCommand.created_at < now - timedelta(hours=1)))).scalars().all()
        if never_fetched:
            await db.execute(update(WaMessage).where(WaMessage.id.in_(never_fetched), WaMessage.status == "sending")
                             .values(status="failed", error="ফোন এক ঘণ্টায় নির্দেশটি নেয়নি — পাঠানো হয়নি, দেখে নিজে আবার পাঠান"))
        await db.execute(update(InboxCommand).where(
            InboxCommand.status == "pending", InboxCommand.created_at < now - timedelta(hours=1),
            # F-26: urgent alarms (p1/p2) wait a full day for an offline phone instead of expiring after an hour
            ~((InboxCommand.kind == "alert") & InboxCommand.target.in_(("p1", "p2")) & (InboxCommand.created_at >= now - timedelta(hours=24))))
                         .values(status="cancelled", done_at=now, error="মেয়াদ শেষ"))
        out["released"] = (await db.execute(update(WaContact).where(WaContact.state == "owner", WaContact.hold_until <= now)
                                            .values(state="assistant", hold_until=None))).rowcount or 0
        saved = brain._parse_dt(await _get_val(db, "wa_token_saved_at"))
        if saved:  # a new token was saved: replies that died with the old one (last 23h only, once each) get another try
            stuck = (await db.execute(select(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "failed",
                                                              WaMessage.created_at >= now - timedelta(hours=23), WaMessage.created_at < saved).limit(30))).scalars().all()
            for m in stuck:
                if any(c in (m.error or "") for c in AUTH_CODES) and not (m.meta or {}).get("auto_retried"):
                    m.status, m.error, m.send_after, m.meta = "queued", None, now, {**(m.meta or {}), "auto_retried": True}
                    out["requeued"] = out.get("requeued", 0) + 1
        if await _expire_status_if_due(db, cfg, "web", now):
            out["expired_status"] = True
    await db.commit()
    try:
        out["swept"] = await sweep_unprocessed(db, now)
    except Exception:  # noqa: BLE001 - recovery must never stop the housekeeping below
        logger.exception("sweep of unprocessed messages failed")
        await db.rollback()
    try:
        from app.assistant import ai_hub
        out["ai_keepalive"] = await ai_hub.keep_alive(db, every_minutes=20)
    except Exception:  # noqa: BLE001 - AI keep-alive must never block cron
        pass
    # Owner spec 2026-12-16 (red line): VA never polls ABO on a timer. The catalog is fetched only when a customer
    # asks (abo_store_sync.search_catalog_facts, 10-minute cache) or when the owner taps "sync". The tick only pushes
    # OUR waiting payment SMS (if any) to ABO.
    try:
        from app.assistant import abo_link
        out["abo_sms_retried"] = await abo_link.retry_queue(db)
    except Exception:  # noqa: BLE001
        await db.rollback()
    if (app_cfg.get("automation") or {}).get("auto_spam_clean", True):
        try:
            cutoff = now - timedelta(days=3)
            out["auto_spam_done"] = (await db.execute(
                update(WaContact)
                .where(WaContact.category == "spam", WaContact.state != "done", WaContact.is_family == False, WaContact.is_vip == False, WaContact.last_message_at <= cutoff)  # noqa: E712
                .values(state="done", unread=0)
            )).rowcount or 0
            await db.commit()
        except Exception:  # noqa: BLE001
            logger.exception("auto_spam_clean failed")
            await db.rollback()
    try:  # Master Plan §21 + §13.4 + §12: execute due scheduled calls/WhatsApps, dynamic knock, and fingerprint refresh
        from app.assistant.master_plan import outbound_jobs as _mp_jobs

        out["scheduled_done"] = await _mp_jobs.run_due_jobs(db, now, app_cfg)
        out["knock"] = bool(await _mp_jobs.maybe_knock(db, now, app_cfg))
        await _set_val(db, _mp_jobs.LAST_CRON_KEY, now.isoformat(timespec="seconds"))
    except Exception:  # noqa: BLE001
        logger.exception("master_plan cron jobs failed")
        await db.rollback()
    try:
        out["sms_unconfirmed"] = await expire_unconfirmed_sms(db, now)
    except Exception:  # noqa: BLE001
        logger.exception("unconfirmed SMS check failed")
        await db.rollback()
    try:
        out["task_reminded"] = await send_task_reminders(db, now)
    except Exception:  # noqa: BLE001
        logger.exception("task reminders failed")
        await db.rollback()
    try:  # Memory+Tracking: a stuck/overdue task leaves one local note for the owner (no push, no message)
        from app.assistant import memory_tracking as _mt

        out["tracking"] = await _mt.check_tracking(db, now)
    except Exception:  # noqa: BLE001 - a tracking note must never stop the housekeeping below
        logger.exception("tracking check failed")
        await db.rollback()
    try:
        out["reminded"] = await send_unanswered_reminders(db, now)
    except Exception:  # noqa: BLE001 - a reminder must never stop the housekeeping below
        logger.exception("unanswered reminders failed")
        await db.rollback()
    try:  # urgent alerts held back by the quiet time / daily cap are summarised once the owner can be told
        out["held_digest"] = await alerts.send_held_digest(db, app_cfg)
    except Exception:  # noqa: BLE001
        logger.exception("held alert digest failed")
        await db.rollback()

    local = brain.now_dhaka()
    today = local.date().isoformat()
    if cfg.get("enabled") and cfg.get("notify", {}).get("digest") and await _get_val(db, "wa_digest_last") != today:
        hh = brain._hhmm(cfg["notify"].get("digest_time", "08:00")) or 480
        if local.hour * 60 + local.minute >= hh and await send_digest(db, cfg):
            # the day-slot is set only when a digest actually went out —
            # a quiet day must not consume the slot and hide tomorrow's.
            await _set_val(db, "wa_digest_last", today)
            out["digest"] = True
    # The phone app's own daily summary (its Settings switch); before this it existed only for the website's WhatsApp.
    if app_cfg.get("enabled") and app_cfg.get("notify", {}).get("digest") and await _get_val(db, "va_app_digest_last") != today:
        hh = brain._hhmm(app_cfg["notify"].get("digest_time", "08:00")) or 480
        if local.hour * 60 + local.minute >= hh and not alerts.in_quiet_hours(app_cfg.get("limits") or {}, local):
            try:
                sent_app = await alerts.send_app_digest(db)
            except Exception:  # noqa: BLE001 - a summary must never break the minute tick
                logger.exception("app digest failed")
                await db.rollback()
                sent_app = False
            if sent_app:
                await _set_val(db, "va_app_digest_last", today)
                out["app_digest"] = True
    # Owner wish চ-১১ (restoration 2026-12-15): the end-of-day "আজ কী কী হলো" update, every channel, once a day.
    ev = app_cfg.get("notify") or {}
    if app_cfg.get("enabled") and ev.get("evening", True) and await _get_val(db, "va_evening_last") != today:
        eh = brain._hhmm(ev.get("evening_time", "21:00")) or 21 * 60
        if local.hour * 60 + local.minute >= eh:
            try:
                sent_ev = await alerts.send_evening_update(db)
            except Exception:  # noqa: BLE001 - an update must never break the minute tick
                logger.exception("evening update failed")
                await db.rollback()
                sent_ev = False
            await _set_val(db, "va_evening_last", today)  # once a day, even on a quiet day (nothing to tell = no message)
            out["evening"] = bool(sent_ev)
    if cfg.get("enabled") and await _get_val(db, "wa_token_check_last") != today:
        await _set_val(db, "wa_token_check_last", today)
        await _check_token(db)
    # Roadmap phase 4 (2026-12-16): daily health alerts (AI all down / DB near 500 MB / WhatsApp Business unopened 10 days)
    # and the weekly backup file to the owner's Telegram (OFF until the owner switches it on). Each once a day at most;
    # a failure here never breaks the minute tick.
    if local.hour >= 10 and await _get_val(db, "va_watch_last") != today:
        await _set_val(db, "va_watch_last", today)
        try:
            from app.assistant import watchdog
            out["health_alerts"] = await watchdog.run(db)
        except Exception:  # noqa: BLE001
            logger.exception("health alerts failed")
            await db.rollback()
    if local.hour >= 2 and await _get_val(db, "va_backup_on") == "1" and await _get_val(db, "va_backup_try") != today:
        last = await _get_val(db, "va_backup_last")
        if not last or (local.date() - datetime.fromisoformat(last).date()).days >= 7:
            await _set_val(db, "va_backup_try", today)  # one try a day; a failed week tries again tomorrow
            await db.commit()
            try:
                from app.assistant import backup
                res = await backup.run(db)
            except Exception:  # noqa: BLE001
                logger.exception("weekly backup failed")
                await db.rollback()
                res = {"ok": False, "why": "error"}
            await _set_val(db, "va_backup_result", json.dumps({**res, "at": now.isoformat(timespec="seconds")}, ensure_ascii=False))
            if res.get("ok"):
                await _set_val(db, "va_backup_last", today)
            out["backup"] = bool(res.get("ok"))
    # B-4 (2026-12-16): a draft nobody looked at for 48 h is out of context — approving it days later would answer a
    # conversation that has moved on. It is set aside as "discarded" with stale=True (kept in the thread, never deleted).
    if await _get_val(db, "va_noreply_settled_v1") != "1":
        out["noreply_settled"] = await settle_no_reply_senders(db)
        await _set_val(db, "va_noreply_settled_v1", "1")
    n_stale = await set_aside_stale_drafts(db, now)
    if n_stale:
        out["stale_drafts"] = n_stale
    if await _get_val(db, "wa_purge_last") != today:
        purged = 0
        for scope_cfg, on_scope in ((cfg, WaContact.channel == "whatsapp"), (app_cfg, WaContact.channel != "whatsapp")):
            for category in (scope_cfg.get("retention_by_category") or {}):  # personal chats go first, business last
                ids = select(WaContact.id).where(WaContact.category == category, WaContact.is_family == False, on_scope)  # noqa: E712
                cut = now - timedelta(days=privacy.retention_days(scope_cfg, category, False))
                purged += (await db.execute(delete(WaMessage).where(WaMessage.contact_id.in_(ids), WaMessage.created_at < cut))).rowcount or 0
            fam = select(WaContact.id).where(WaContact.is_family == True, on_scope)  # noqa: E712
            purged += (await db.execute(delete(WaMessage).where(WaMessage.contact_id.in_(fam), WaMessage.created_at < now - timedelta(days=privacy.retention_days(scope_cfg, None, True))))).rowcount or 0
            cut = now - timedelta(days=max(7, int(scope_cfg.get("retention_days", 90))))
            purged += (await db.execute(delete(WaMessage).where(WaMessage.contact_id.in_(select(WaContact.id).where(on_scope)), WaMessage.created_at < cut))).rowcount or 0
        out["purged"] = purged
        await _set_val(db, "wa_purge_last", today)
    await db.commit()
    return out


async def _check_token(db: AsyncSession) -> None:
    """Once a day: ask Meta about the token and warn in the bell if it is dead or ends within 3 days."""
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        return
    ok, res = await wa_send.graph_get(creds, "debug_token", {"input_token": creds["token"]})
    d = (res.get("data") or {}) if ok else {}
    if not ok or not d:
        return
    exp = int(d.get("expires_at") or 0)
    left = (datetime.fromtimestamp(exp, tz=timezone.utc) - utcnow()) if exp else None
    if d.get("is_valid") is False or (left is not None and left < timedelta(days=3)):
        await _alert_token(db)


async def send_digest(db: AsyncSession, cfg: dict[str, Any]) -> bool:
    """The website's morning summary (its own WhatsApp only). Returns True
    only when a digest actually went out — a quiet day sends nothing and
    must not consume the day-slot (see run_cron)."""
    now = utcnow()
    # The website's morning summary covers only the website's own WhatsApp; the phone app's chats stay in the app.
    web = (WaContact.channel == "whatsapp") | (WaContact.channel.is_(None))
    waiting = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", web)
                                .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(50))).scalars().all()
    urgent = [c for c in waiting if c.priority in (1, 2, 4)]
    tasks = (await db.execute(select(WaTask).outerjoin(WaContact, WaTask.contact_id == WaContact.id).where(
        WaTask.is_done == False, WaTask.source != "abandoned", WaTask.due_at != None, WaTask.due_at <= now + timedelta(days=1),  # noqa: E711,E712
        (WaTask.contact_id.is_(None)) | web).order_by(WaTask.due_at).limit(20))).scalars().all()
    if not waiting and not tasks:
        return False
    lines = [f"{brain.bn_digits(len(waiting))} জন অপেক্ষায়, জরুরি {brain.bn_digits(len(urgent))} জন, আজকের/মেয়াদোত্তীর্ণ কাজ {brain.bn_digits(len(tasks))}টি।"]
    lines += [f"• {(c.name or c.phone)}: {(c.need or c.summary or '')[:70]}" for c in urgent[:5]]
    lines += [f"✓ {t.title[:80]}" for t in tasks[:4]]
    try:  # Master Plan §11 (Round 2): the daily summary is composed as a Chief-of-Staff BLUF —
        # handled/waiting/promises + the "window rescue" list of chats whose free 24h window is closing.
        from app.assistant.master_plan import briefing as _briefing
        from app.assistant.master_plan import switches as _mp_switches

        if _mp_switches.is_on("chief_briefing", cfg):
            _rescue = []
            for c in waiting:
                if c.last_inbound_at:
                    _left = 24 * 60 - int((now - c.last_inbound_at).total_seconds() // 60)
                    if 0 < _left <= 120:
                        _rescue.append({"name": c.name or c.phone, "remaining_min": _left})
            _bluf = _briefing.compose_bluf({
                "handled_n": brain.bn_digits(await alerts.assistant_sent_count(db, now - timedelta(hours=24))),
                "waiting": [{"name": c.name or c.phone} for c in waiting],
                "promises": [{"title": t.title} for t in tasks],
                "window_rescue": _rescue,
            })
            lines = _bluf["lines"] + lines
    except Exception:  # noqa: BLE001 — BLUF composition must never break the digest
        pass
    # Phase 7 (server parts): digest cost accounting + the window-saving list
    # as REGULAR digest parts (not only behind the chief_briefing switch).
    try:
        _cost = await meta_cost_summary(db)
        lines += _cost["lines"]
        _rescue = window_rescue_list(waiting, now)
        if _rescue:
            lines.append("WhatsApp ফ্রি সময় শেষের পথে: " + ", ".join(
                f"{r['name']} ({brain.bn_digits(r['remaining_min'])} মিনিট বাকি)" for r in _rescue[:5]))
    except Exception:  # noqa: BLE001 — cost/window lines must never break the digest
        pass
    note = await create_notification(db, type="wa_digest", severity="info", title="সকালের WhatsApp সারাংশ",
                                     body="\n".join(lines), link="/sumon/whatsapp")
    # F-08: the owner actually receives it now (phone alert list + Telegram), not only the unread bell table.
    sent = await alerts.owner_notice(db, "☀ সকালের WhatsApp Business সারাংশ\n" + "\n".join(lines)[:3500], target="p3", open_path="digest")
    return sent or note is not None
