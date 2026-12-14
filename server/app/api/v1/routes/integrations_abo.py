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
        lines.append(f"সময়: {_s(payload.get('at'), 60)}")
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
                           meta={"source": "abo", "lead_id": lead_id, "payload": payload})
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
        if meta.get("automation") == key and meta.get("severity") == severity:
            row.title, row.body = title, body or None
            row.severity = severity
            row.is_read, row.read_at = False, None
            row.created_at = utcnow()  # resurface: a persisting problem climbs back to the top
            row.meta = {**meta, "payload": payload, "repeats": int(meta.get("repeats") or 1) + 1}
            await db.commit()
            await db.refresh(row)
            return row, False
    row = Notification(type=ALERT_TYPE, severity=severity, title=title, body=body or None,
                       meta={"source": "abo", "automation": key, "severity": severity, "repeats": 1, "payload": payload})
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
    else:
        return JSONResponse(status_code=400, content={"detail": "unknown event type"})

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
    types = (ALERT_TYPE, LEAD_TYPE)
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
