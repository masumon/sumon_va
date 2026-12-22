"""ABO Enterprise → Sumon VA one-way event receiver (spec: Sumon_VA_ABO_Integration_Specification_BN.md, 2026-12-06).

Which ABO module is which (audit S7, 2026-12-06): THIS is the inbound webhook (ABO pushes to
us). It is NOT `integration.py` — that one is the outbound HMAC pairing API ABO's backend calls
to manage phones. Business counters: `app/core/abo_client.py`; catalog sync:
`app/assistant/abo_store_sync.py`.

ABO's backend PUSHES two kinds of events to one URL — automation alerts (no `type` field) and hot
leads (`type: "lead"`) — fire-and-forget, 5-second timeout, NO auth header. The secret token inside
the URL path is therefore the only credential: a wrong or missing token gets a 404, as if the route
did not exist. Events are stored durably in the existing `notifications` table (type abo_alert /
abo_lead, raw payload in meta), deduplicated (leads by lead_id; alerts resurface instead of
spamming), answered 200 fast, and the owner is told afterwards in the background through the
existing alerts.push_owner path.

HARD RULES from the spec: VA never polls ABO (nothing in this module — or anywhere added for this
integration — calls ABO), nothing on the ABO side changes, and nothing here touches the WhatsApp
number / App / WABA / coexistence configuration.
"""
from __future__ import annotations

import hmac
import json
import logging
from datetime import timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant.channels import alerts
from app.core.config import settings
from app.core.database import AsyncSessionLocal, get_db
from app.core.device_auth import owner_or_device
from app.core.rate_limit import rate_limit
from app.models.models import Notification, utcnow
from app.models.wa import WaContact
from app.schemas.schemas import ApiResponse

logger = logging.getLogger(__name__)
router = APIRouter(tags=["integrations-abo"])

ALERT_TYPE = "abo_alert"
LEAD_TYPE = "abo_lead"

# Spec §3.1 — automation key → Bangla name. Unknown keys are shown as-is (never a crash).
AUTOMATION_NAMES: dict[str, str] = {
    "backup": "তথ্যের কপি (Drive)",
    "social": "সামাজিক মাধ্যমে নিজে পোস্ট",
    "ai": "AI সংযোগসমূহ",
    "cron": "সময়মতো চালানো (cron-job.org)",
    "database": "তথ্যভাণ্ডারের সংযোগ",
    "cache": "সবার জন্য জমানো তথ্য ও সেটিংস",
    "courier_sync": "কুরিয়ার অবস্থা নিজে মিলিয়ে নেওয়া",
    "auto_confirm": "পণ্য পেয়ে টাকা — নিজে নিশ্চিত করা (পরীক্ষামূলক)",
    "invoice": "ডেলিভারিতে নিজে রসিদের ইমেইল",
    "low_stock": "মজুত কমলে সতর্ক",
    "lead": "আগ্রহী ক্রেতার জবাব ও প্রতিদিনের তালিকা",
    "weekly_report": "সাপ্তাহিক ব্যবসা-রিপোর্ট",
    "content_digest": "লেখার অবস্থার সারসংক্ষেপ",
    "social_draft": "প্রকাশের জন্য সামাজিক মাধ্যমের খসড়া",
    "indexnow": "প্রকাশের সঙ্গে সঙ্গে খোঁজে জানানো",
    "blog_translate": "ব্লগের নিজে অনুবাদের খসড়া",
    "newsletter": "নিয়মিত চিঠি (স্বাগত + সময়সূচি)",
    "reconciliation": "পেমেন্ট নিজে মেলানো",
    "reviews": "মতামত চাওয়া ও নিজে অনুমোদন",
    "order_sms": "অর্ডারের SMS (নিশ্চিত/পাঠানো হয়েছে)",
    "booking_auto": "বুকিং নিজে নিশ্চিত করা ও মনে করিয়ে দেওয়া",
    "daily_summary": "দৈনিক ব্যবসা-সারসংক্ষেপ",
    "monthly_report": "মাসিক আর্থিক রিপোর্ট",
    "security": "নিরাপত্তা পর্যবেক্ষণ (লগইন)",
    "cart_followup": "অসম্পূর্ণ পেমেন্ট খোঁজ রাখা",
}

# Owner-alert priorities (alerts.push_owner scale: 1 = most urgent): a critical ABO failure is
# urgent, a hot lead is high, a warning is normal.
PRIO_CRITICAL, PRIO_LEAD, PRIO_WARNING = 1, 2, 3


def _s(value: object, limit: int = 500) -> str:
    return str(value or "").strip()[:limit]


_ISO_RE = __import__("re").compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?")


def bn_time(value: str) -> str:
    """'2026-12-08T03:45:00+06:00' → '০৮/১২ ভোর ০৩:৪৫' (Dhaka time, Bangla digits). Anything unreadable stays as is."""
    from datetime import datetime as _dt
    try:
        t = _dt.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return str(value)
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    t = t.astimezone(brain.DHAKA)
    part = "ভোর" if t.hour < 6 else "সকাল" if t.hour < 12 else "দুপুর" if t.hour < 15 else "বিকেল" if t.hour < 18 else "সন্ধ্যা" if t.hour < 20 else "রাত"
    h12 = t.hour % 12 or 12
    return f"{t:%d/%m} {part} {h12}:{t:%M}".translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))


def plain_times(text: str) -> str:
    return _ISO_RE.sub(lambda m: bn_time(m.group(0)), text or "")


def alert_text(payload: dict) -> tuple[str, str]:
    """Spec §4 message shape for an automation alert: (title, body)."""
    key = _s(payload.get("automation"), 80)
    name = AUTOMATION_NAMES.get(key, key)
    title = f"⚠️ ABO-র নিজে চলা কাজে সমস্যা — {name}"
    lines = []
    if _s(payload.get("reason_bn")):
        lines.append(f"কেন: {_s(payload.get('reason_bn'))}")
    if _s(payload.get("action_bn")):
        lines.append(f"করণীয়: {_s(payload.get('action_bn'))}")
    if _s(payload.get("at"), 60):
        lines.append(f"সময়: {bn_time(_s(payload.get('at'), 60))}")
    return title[:255], "\n".join(lines)


def lead_text(payload: dict) -> tuple[str, str]:
    """Spec §4 message shape for a hot lead: (title, body)."""
    title = f"🔥 নতুন হট লিড — {_s(payload.get('name'), 120)} ({_s(payload.get('phone'), 40)})"
    lines = []
    if _s(payload.get("interest"), 200):
        lines.append(f"আগ্রহ: {_s(payload.get('interest'), 200)}")
    if _s(payload.get("summary_bn")):
        lines.append(_s(payload.get("summary_bn")))
    return title[:255], "\n".join(lines)


EVENT_TYPE = "abo_event"
REALERT_AFTER = timedelta(hours=6)

# Owner spec 2026-12-16 (chapter 3): every ABO event kind → (icon, Bangla name, badge colour, alert priority,
# payload fields that identify it for de-duplication). Colours: red = needs you now (payment), yellow = look
# when free, green = good news (order/booking). Priorities follow alerts.push_owner: 1 = urgent … 4 = quiet.
EVENT_KINDS: dict[str, tuple[str, str, str, int, tuple[str, ...]]] = {
    "order": ("🛒", "নতুন অর্ডার", "green", 4, ("order_no", "order_id")),
    "pre_booking": ("📦", "নতুন প্রি-বুকিং", "green", 4, ("pre_booking_no", "booking_no", "order_no", "id")),
    "booking": ("📅", "নতুন সেবা-বুকিং", "green", 4, ("booking_no", "booking_id", "id")),
    "payment_match_needed": ("🔴", "টাকা এসেছে কিন্তু অর্ডারের সাথে মেলেনি — দেখে দিন", "red", 1,
                             ("trx_id", "transaction_id", "order_no", "sms_id", "id")),
    "low_stock": ("⚠️", "মজুত কমে গেছে", "yellow", 3, ("product_id", "slug", "sku", "product")),
}
UNKNOWN_KIND = ("ℹ️", "ABO থেকে নতুন খবর", "yellow", 4, ("id",))
# Shown in plain Bangla on the phone; anything else in the payload is listed after these, never crashing.
FIELD_NAMES: dict[str, str] = {
    "order_no": "অর্ডার নম্বর", "pre_booking_no": "প্রি-বুকিং নম্বর", "booking_no": "বুকিং নম্বর",
    "customer_name": "ক্রেতা", "name": "নাম", "phone": "ফোন", "customer_phone": "ফোন", "product": "পণ্য",
    "product_name": "পণ্য", "service": "সেবা", "service_name": "সেবা", "quantity": "পরিমাণ", "qty": "পরিমাণ",
    "total": "মোট", "amount": "টাকা", "advance": "অগ্রিম", "method": "মাধ্যম", "provider": "মাধ্যম",
    "trx_id": "লেনদেন নম্বর", "transaction_id": "লেনদেন নম্বর", "sender": "পাঠিয়েছে", "stock": "বাকি মজুত",
    "stock_quantity": "বাকি মজুত", "threshold": "সীমা", "date": "তারিখ", "time": "সময়", "address": "ঠিকানা",
    "area": "এলাকা", "zone": "এলাকা", "status": "অবস্থা", "note": "নোট", "reason_bn": "কেন", "action_bn": "করণীয়",
    "summary_bn": "সারাংশ", "message_bn": "খবর", "at": "সময়",
    # Owner audit 2026-12-22: support-case cards showed English keys ("reference:", "service type:", "country:")
    "reference": "রেফারেন্স নম্বর", "reference_no": "রেফারেন্স নম্বর", "case_no": "কেস নম্বর", "service_type": "সেবার ধরন",
    "email": "ই-মেইল", "whatsapp": "হোয়াটসঅ্যাপ", "country": "দেশ", "age_band": "বয়স", "summary": "সারাংশ",
    "message": "খবর", "subject": "বিষয়", "category": "ধরন", "city": "শহর", "nationality": "জাতীয়তা",
}
_SKIP_FIELDS = {"type", "token", "secret", "code", "otp", "password", "pin"}


def utcnow_aware():
    from datetime import datetime as _dt
    return _dt.now(timezone.utc)


def _when(value: object):
    from datetime import datetime as _dt
    try:
        t = _dt.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _color_of_alert(severity: str) -> str:
    return "red" if severity == "critical" else "yellow"


def event_kind(payload: dict) -> tuple[str, tuple[str, str, str, int, tuple[str, ...]]]:
    kind = _s(payload.get("type"), 40).lower()
    return kind, EVENT_KINDS.get(kind, UNKNOWN_KIND)


def event_key(payload: dict) -> str:
    """The identity of one event for de-duplication: the first known id field, else a hash of the payload."""
    import hashlib
    kind, (_i, _n, _c, _p, fields) = event_kind(payload)
    for f in fields:
        v = _s(payload.get(f), 120)
        if v:
            return f"{kind}:{f}:{v}"
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str)
    return f"{kind}:hash:{hashlib.sha256(raw.encode()).hexdigest()[:24]}"


def event_text(payload: dict) -> tuple[str, str]:
    """(title, body) in plain Bangla for any ABO event; unknown fields are listed, never a crash."""
    _kind, (icon, name, _c, _p, _f) = event_kind(payload)
    who = _s(payload.get("customer_name") or payload.get("name"), 80)
    what = _s(payload.get("product_name") or payload.get("product") or payload.get("service_name")
              or payload.get("service"), 120)
    head = " — ".join(x for x in (who, what) if x)
    title = f"{icon} {name}" + (f" — {head}" if head else "")
    lines = []
    for k, v in payload.items():
        if k in _SKIP_FIELDS or v in (None, "", [], {}):
            continue
        if isinstance(v, (dict, list)):
            v = json.dumps(v, ensure_ascii=False, default=str)
        label = FIELD_NAMES.get(k) or FIELD_NAMES.get(str(k).strip().lower().replace(" ", "_").replace("-", "_"), k)
        lines.append(f"{label}: {plain_times(_s(v, 200))}")
    return title[:255], "\n".join(lines[:14])


async def _store_kind_event(db: AsyncSession, payload: dict) -> tuple[Notification, bool]:
    """order / pre_booking / booking / payment_match_needed / low_stock / anything new ABO adds later.
    The same event (same order/booking/transaction number) is never stored or told twice; a repeat refreshes
    the row and is told again only after 6 hours (e.g. stock still low)."""
    kind, (_i, _n, color, _p, _f) = event_kind(payload)
    key = event_key(payload)
    title, body = event_text(payload)
    severity = {"red": "critical", "yellow": "warning"}.get(color, "info")
    rows = (await db.execute(select(Notification).where(Notification.type == EVENT_TYPE,
                                                        Notification.is_deleted == False))).scalars().all()  # noqa: E712
    for row in rows:
        meta = row.meta or {}
        if meta.get("key") == key:
            told = _when(meta.get("notified_at"))
            again = told is None or utcnow_aware() - told >= REALERT_AFTER
            if again or kind == "low_stock":
                row.title, row.body = title, body or None
                row.is_read, row.read_at = False, None
                row.created_at = utcnow()
            row.meta = {**meta, "payload": payload, "repeats": int(meta.get("repeats") or 1) + 1,
                        **({"notified_at": utcnow_aware().isoformat()} if again else {})}
            await db.commit()
            await db.refresh(row)
            return row, again
    row = Notification(type=EVENT_TYPE, severity=severity, title=title, body=body or None,
                       meta={"source": "abo", "kind": kind or "unknown", "key": key, "color": color, "repeats": 1,
                             "payload": payload, "notified_at": utcnow_aware().isoformat()})
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row, True


async def _store_event(db: AsyncSession, payload: dict) -> tuple[Notification | None, bool]:
    """Store one event in the notifications table with dedup. Returns (row, created_new).

    Lead: an already-seen lead_id returns the existing row with created_new=False.
    Alert: a re-alert (same automation + severity) refreshes the existing row — new body, fresh
    created_at, unread again — instead of a new row, so a persisting problem never spams the list.
    """
    if payload.get("type") == "lead":
        lead_id = _s(payload.get("lead_id"), 120)
        rows = (await db.execute(select(Notification).where(Notification.type == LEAD_TYPE,
                                                            Notification.is_deleted == False))).scalars().all()  # noqa: E712
        for row in rows:
            if (row.meta or {}).get("lead_id") == lead_id:
                return row, False
        title, body = lead_text(payload)
        row = Notification(type=LEAD_TYPE, severity="warning", title=title, body=body or None,
                           meta={"source": "abo", "lead_id": lead_id, "payload": payload, "color": "yellow", "kind": "lead"})
        db.add(row)
        await db.commit()
        await db.refresh(row)
        return row, True

    key = _s(payload.get("automation"), 80)
    severity = "critical" if payload.get("severity") == "critical" else "warning"
    title, body = alert_text(payload)
    rows = (await db.execute(select(Notification).where(Notification.type == ALERT_TYPE,
                                                        Notification.is_deleted == False)  # noqa: E712
                             .order_by(Notification.created_at.desc()))).scalars().all()
    for row in rows:
        meta = row.meta or {}
        if meta.get("automation") == key:
            # Owner spec 2026-12-16: one alert per automation, told again at most once in 6 hours; a warning that
            # turns critical updates the same row (and, being worse, is told right away).
            worse = severity == "critical" and meta.get("severity") != "critical"
            row.title, row.body = title, body or None
            row.severity = severity
            row.is_read, row.read_at = False, None
            row.created_at = utcnow()  # resurface: a persisting problem climbs back to the top
            told = _when(meta.get("notified_at"))
            again = worse or told is None or utcnow_aware() - told >= REALERT_AFTER
            row.meta = {**meta, "severity": severity, "color": _color_of_alert(severity), "payload": payload,
                        "repeats": int(meta.get("repeats") or 1) + 1,
                        **({"notified_at": utcnow_aware().isoformat()} if again else {})}
            await db.commit()
            await db.refresh(row)
            return row, again
    row = Notification(type=ALERT_TYPE, severity=severity, title=title, body=body or None,
                       meta={"source": "abo", "automation": key, "severity": severity, "repeats": 1, "payload": payload,
                             "color": _color_of_alert(severity), "notified_at": utcnow_aware().isoformat()})
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row, True


async def _notify_owner_bg(text: str, priority: int) -> None:
    """Tell the owner through the existing alert path (own session: the request's is already closed).
    Best-effort by design — push_owner itself never raises, and this wrapper keeps it that way."""
    try:
        async with AsyncSessionLocal() as db:
            cfg = await wcfg.load_config(db, scope="app")
            stand_in = WaContact(phone="abo:alerts", channel="device", name="ABO Enterprise",
                                 is_family=False, is_vip=False)
            d = brain.Decision(priority=priority, summary=text, notify=True)
            await alerts.push_owner(db, cfg, stand_in, d, label="ABO", open_path="alerts")
    except Exception:  # noqa: BLE001 — a failed owner alert must never surface anywhere
        logger.exception("ABO owner notify failed")


def lead_first_message(payload: dict) -> str:
    """A polite, professional first message for an ABO hot lead. No price, date or promise: only facts the lead gave."""
    name = _s(payload.get("name"), 60)
    interest = _s(payload.get("interest"), 120)
    hello = f"আসসালামু আলাইকুম{' ' + name if name else ''}।"
    about = f"ABO Enterprise-এ “{interest}” নিয়ে আগ্রহ দেখানোর জন্য ধন্যবাদ।" if interest else "ABO Enterprise-এ যোগাযোগের জন্য ধন্যবাদ।"
    return f"{hello} {about} আপনার ঠিক কী দরকার, কতটুকু, আর কোথায় নেবেন জানালে বিস্তারিত তথ্য দিয়ে সাহায্য করতে পারব।"


async def link_lead(db: AsyncSession, payload: dict) -> dict:
    """Owner request 2026-12-14: an ABO lead becomes a known customer in the inbox, not just an alert.

    The person (found by phone, else added as a business contact) gets what they were interested in remembered
    (crm_facts → the brain sees it as "[CRM]" when they write), and ONE first-message draft waits for the owner's tap.
    Nothing is sent from here: ABO's own "lead" automation may already have answered, and WhatsApp allows a plain
    message only inside 24 hours of the customer's own last message. Family/private contacts are never touched."""
    from datetime import datetime as _dt

    from app.assistant import privacy
    from app.assistant.master_plan import memory_crm as crm
    from app.models.wa import WaMessage

    digits = brain.normalize_phone(_s(payload.get("phone"), 40))
    if len(digits) < 10:
        return {"linked": False, "why": "no_phone"}
    rows = (await db.execute(select(WaContact).where(WaContact.phone.like(f"%{digits[-10:]}")))).scalars().all()
    c = next((r for r in rows if (r.channel or "whatsapp") == "whatsapp"), None) or (rows[0] if rows else None)
    created = False
    if c is None:
        c = WaContact(phone=digits, name=_s(payload.get("name"), 120) or None, channel="whatsapp", category="business")
        db.add(c)
        await db.flush()
        created = True
    if c.is_family or c.is_blocked or privacy.is_private(c):
        return {"linked": False, "why": "private"}
    if not c.category:
        c.category = "business"
    now = _dt.now(timezone.utc)
    want = "; ".join(x for x in (_s(payload.get("interest"), 120), _s(payload.get("summary_bn"), 200)) if x)
    prof = dict(c.profile or {})
    facts = list(prof.get("crm_facts") or [])
    crm.remember(facts, f"abo_lead:{c.id}", f"ABO ওয়েবসাইটে আগ্রহী ক্রেতা — {want or 'বিস্তারিত দেননি'}", now)
    prof["crm_facts"] = facts[-40:]
    prof["abo_lead_id"] = _s(payload.get("lead_id"), 120)
    c.profile = prof
    waiting = (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out",
                                                        WaMessage.status == "draft").limit(1))).scalar_one_or_none()
    drafted = False
    if waiting is None:
        open_window = bool(c.last_inbound_at and now - (c.last_inbound_at if c.last_inbound_at.tzinfo else c.last_inbound_at.replace(tzinfo=timezone.utc)) <= timedelta(hours=24))
        note = "ABO-র নতুন আগ্রহী ক্রেতা — আপনি অনুমোদন করলে তবেই যাবে" + (
            "" if open_window else "। ইনি ২৪ ঘণ্টার মধ্যে WhatsApp-এ লেখেননি, তাই এখন সাধারণ বার্তা নাও যেতে পারে — দরকারে কল করুন")
        db.add(WaMessage(contact_id=c.id, direction="out", channel=c.channel or "whatsapp", kind="text",
                         body=lead_first_message(payload), status="draft", reason="abo_lead",
                         meta={"via": "abo_lead", "note": note}))
        drafted = True
    await db.commit()
    return {"linked": True, "contact_id": str(c.id), "created": created, "drafted": drafted}


async def _link_lead_bg(payload: dict) -> None:
    try:
        async with AsyncSessionLocal() as db:
            await link_lead(db, payload)
    except Exception:  # noqa: BLE001 — the alert is already stored; linking is a bonus
        logger.exception("ABO lead link failed")


@router.post("/integrations/abo/webhook/{token}", dependencies=[Depends(rate_limit("abo_webhook", 60, 60))])
async def abo_webhook(token: str, request: Request, background: BackgroundTasks,
                      db: AsyncSession = Depends(get_db)):
    """The one receiver. Wrong token → 404 (the route does not exist). Invalid JSON / payload → 400.
    A valid event is stored first, answered 200 immediately, and the owner is notified in the
    background — ABO's 5-second fire-and-forget window is never at risk."""
    stored = (await wcfg.get_abo_secrets(db)).get("webhook_token") or ""
    if not stored or not hmac.compare_digest(token.encode(), stored.encode()):
        return JSONResponse(status_code=404, content={"detail": "Not Found"})
    try:
        payload = json.loads(await request.body())
    except (ValueError, UnicodeDecodeError):
        return JSONResponse(status_code=400, content={"detail": "invalid JSON"})
    if not isinstance(payload, dict):
        return JSONResponse(status_code=400, content={"detail": "invalid payload"})

    if payload.get("type") == "lead":
        if not _s(payload.get("lead_id"), 120):
            return JSONResponse(status_code=400, content={"detail": "lead_id missing"})
        priority = PRIO_LEAD
    elif payload.get("type") in (None, ""):
        if not _s(payload.get("automation"), 80):
            return JSONResponse(status_code=400, content={"detail": "automation missing"})
        priority = PRIO_CRITICAL if payload.get("severity") == "critical" else PRIO_WARNING
    elif payload.get("type") == "customer_otp":
        # Chapter 7: the code goes straight to the customer's WhatsApp; it is never stored or logged.
        from app.assistant import abo_link
        result = await abo_link.deliver(db, payload)
        return JSONResponse(status_code=200 if result.get("sent") else result.get("status", 502),
                            content={"ok": bool(result.get("sent")), **{k: v for k, v in result.items() if k != "status"}})
    else:
        row, created = await _store_kind_event(db, payload)
        if created:
            _k, (_i, _n, _c, prio, _f) = event_kind(payload)
            text = row.title + (f"\n{row.body}" if row.body else "")
            background.add_task(_notify_owner_bg, text, prio)
        return JSONResponse(status_code=200, content={"ok": True})

    row, created = await _store_event(db, payload)
    if created and row is not None:
        text = row.title + (f"\n{row.body}" if row.body else "")
        background.add_task(_notify_owner_bg, text, priority)
        if payload.get("type") == "lead":
            background.add_task(_link_lead_bg, payload)
    return JSONResponse(status_code=200, content={"ok": True})


# Path lives under /admin/wa/ on purpose: the phone bridge's path allow-list already permits
# /admin/wa/*, so the app can read this status with no native change (same trick as master-plan).
@router.get("/admin/wa/integrations/abo/status", response_model=ApiResponse)
async def abo_integration_status(_a: str = Depends(owner_or_device("wa.manage")),
                                 db: AsyncSession = Depends(get_db)):
    """Owner-only: the full webhook URL (token included — this authenticated route is the ONLY
    place it is ever shown), plus how much ABO has sent so far. The first call generates the token."""
    token = await wcfg.ensure_abo_webhook_token(db)
    base = settings.FRONTEND_URL.rstrip("/")
    types = (ALERT_TYPE, LEAD_TYPE, EVENT_TYPE)
    total = (await db.execute(select(func.count()).select_from(Notification)
                              .where(Notification.type.in_(types), Notification.is_deleted == False))).scalar_one()  # noqa: E712
    unread = (await db.execute(select(func.count()).select_from(Notification)
                               .where(Notification.type.in_(types), Notification.is_deleted == False,  # noqa: E712
                                      Notification.is_read == False))).scalar_one()  # noqa: E712
    last = (await db.execute(select(func.max(Notification.created_at))
                             .where(Notification.type.in_(types), Notification.is_deleted == False))).scalar_one()  # noqa: E712
    if last is not None and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    return ApiResponse(data={
        "configured": bool(token),
        "webhook_url": f"{base}/api/v1/integrations/abo/webhook/{token}",
        "total": int(total),
        "unread": int(unread),
        "last_received_at": last.isoformat() if last else None,
    })


# ── Owner spec 2026-12-16: the "ABO বিজ্ঞপ্তি" inbox, the kill switch, the keys, actions and connection state ──
# All under /admin/wa/ (the phone bridge's allow-list) and owner/device-only. Tokens are never returned.

_ALL_TYPES = (ALERT_TYPE, LEAD_TYPE, EVENT_TYPE)


def _event_out(n: Notification) -> dict:
    meta = n.meta or {}
    color = meta.get("color") or ("red" if n.severity == "critical" else "yellow")
    created = n.created_at.replace(tzinfo=timezone.utc) if n.created_at and n.created_at.tzinfo is None else n.created_at
    return {"id": str(n.id), "kind": meta.get("kind") or ("lead" if n.type == LEAD_TYPE else "alert"),
            "color": color, "title": n.title, "body": plain_times(n.body or ""), "read": bool(n.is_read),
            "repeats": int(meta.get("repeats") or 1), "at": created.isoformat() if created else None}


@router.get("/admin/wa/integrations/abo/events", response_model=ApiResponse)
async def abo_events(limit: int = 60, _a: str = Depends(owner_or_device("wa.manage")),
                     db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Notification).where(Notification.type.in_(_ALL_TYPES),
                                                        Notification.is_deleted == False)  # noqa: E712
                             .order_by(Notification.created_at.desc()).limit(max(1, min(limit, 200))))).scalars().all()
    return ApiResponse(data={"items": [_event_out(n) for n in rows]})


@router.post("/admin/wa/integrations/abo/events/read", response_model=ApiResponse)
async def abo_events_read(_a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Notification).where(Notification.type.in_(_ALL_TYPES),
                                                        Notification.is_read == False))).scalars().all()  # noqa: E712
    for n in rows:
        n.is_read, n.read_at = True, utcnow()
    await db.commit()
    return ApiResponse(data={"read": len(rows)})


@router.get("/admin/wa/integrations/abo/link", response_model=ApiResponse)
async def abo_link_status(check: bool = False, _a: str = Depends(owner_or_device("wa.manage")),
                          db: AsyncSession = Depends(get_db)):
    """Connection state for the page. `check=1` (sent once when the owner opens the page) adds ONE look at ABO."""
    from app.assistant import abo_link
    st = await abo_link.state(db)
    keys = await wcfg.get_abo_secrets(db)
    last_event = (await db.execute(select(func.max(Notification.created_at))
                                   .where(Notification.type.in_(_ALL_TYPES)))).scalar_one()
    if last_event is not None and last_event.tzinfo is None:
        last_event = last_event.replace(tzinfo=timezone.utc)
    sms_status = st.get("last_sms_status") or ""
    act_res = st.get("last_action_result") or ""
    return ApiResponse(data={
        "stopped": await abo_link.is_stopped(db),
        "keys": {"sms": bool(settings.ABO_SMS_TOKEN or keys.get("sms_token")),
                 "actions": bool(settings.ABO_VA_ACTIONS_TOKEN or keys.get("actions_token"))},
        "last_event_at": last_event.isoformat() if last_event else None,
        "last_sms_at": st.get("last_sms_at"),
        "last_sms_text": abo_link.SMS_STATUS_BN.get(sms_status, ""),
        "sms_counts": st.get("sms_counts") or {},
        "waiting_sms": len(await abo_link._queue(db)),
        "last_action_at": st.get("last_action_at"),
        "last_action_text": abo_link.ACTION_RESULT_BN.get(act_res, ""),
        "last_otp_at": st.get("last_otp_at"),
        "last_otp_ok": st.get("last_otp_ok"),
        "reachable": (await abo_link.reachable(db)) if check else None,
        "audit": list(reversed((st.get("audit") or [])[-30:])),
    })


@router.post("/admin/wa/integrations/abo/stop", response_model=ApiResponse)
async def abo_link_stop(body: dict, _a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    from app.assistant import abo_link
    await abo_link.set_stopped(db, bool(body.get("stopped")))
    return ApiResponse(data={"stopped": await abo_link.is_stopped(db)})


@router.post("/admin/wa/integrations/abo/keys", response_model=ApiResponse)
async def abo_link_keys(body: dict, _a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    """Save the SMS / actions keys (encrypted). Only "is set" comes back — the key itself is never shown again."""
    patch = {k: _s(body.get(k), 600) for k in ("sms_token", "actions_token") if _s(body.get(k), 600)}
    data = await wcfg.save_abo_secrets(db, patch) if patch else await wcfg.get_abo_secrets(db)
    return ApiResponse(data={"sms": bool(data.get("sms_token")), "actions": bool(data.get("actions_token"))})


@router.post("/admin/wa/integrations/abo/action", response_model=ApiResponse)
async def abo_link_action(body: dict, _a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    from app.assistant import abo_link
    action = _s(body.get("action"), 40)
    data = body.get("data") if isinstance(body.get("data"), dict) else {}
    return ApiResponse(data=await abo_link.act(db, action, data))


@router.get("/admin/wa/integrations/abo/approvals", response_model=ApiResponse)
async def abo_approvals(status: str | None = None, limit: int = 40,
                        _a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    """List pending/recent business workflow items (orders, returns, refunds, warranty, demo) awaiting owner decision."""
    from app.assistant import business_workflow as bw
    items = await bw.list_approvals(db, status=status, limit=limit)
    return ApiResponse(data={"items": items})


@router.post("/admin/wa/integrations/abo/approvals/{approval_id}/decide", response_model=ApiResponse)
async def abo_approval_decide(approval_id: str, body: dict,
                              _a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    """Approve or reject a pending business request with idempotent state validation and verified abo_link execution."""
    from app.assistant import business_workflow as bw
    decision = _s(body.get("decision"), 20)
    note = _s(body.get("note"), 200)
    execute_abo = bool(body.get("execute_abo", True))
    res = await bw.decide_approval(db, approval_id, decision=decision, note=note, execute_abo=execute_abo)
    return ApiResponse(data=res)
