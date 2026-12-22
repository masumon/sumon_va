"""Tell the owner about an urgent message — loudly enough, never too often.

Limits come from cfg["limits"]: a daily cap, and quiet hours when only the most urgent (priority 1) may get through.
The alert goes to the owner's Telegram and to the phone app (as an "alert" command the app turns into a loud alarm).
Family and personal messages never put their words in an alert: only "who" and "urgent".
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import channels as ch
from app.assistant import privacy
from app.assistant import wa_brain as brain
from app.assistant import wa_flow as flow
from app.assistant.channels import platforms, telegram, wake
from app.core.config import settings
from app.models.wa import InboxCommand, WaContact

logger = logging.getLogger(__name__)

# ── Notification deep links: where a tap on the phone alert lands ─────────────
# One small vocabulary, shared with the phone (NotifUi.kt) and the app
# (src/va/deepLink.ts): a bare page name from this allowlist, "inbox?view=…"
# with a known view, or "contact?id=<uuid>" for that chat. Anything else is
# invalid and the phone safely opens the app home instead — never a crash,
# never an arbitrary route. There is no column for the destination on
# inbox_commands, so producers stamp it as a first-line marker on the alert
# body; device_poll strips the marker and sends it as the command's "open"
# field, so the marker itself never reaches the phone screen (and an old app
# build simply sees the clean body it always saw).
OPEN_PAGES = frozenset({
    "inbox", "alerts", "tasks", "digest", "health", "ai", "call-log",
    "followup", "pending", "tracking", "settings", "setup", "report",
    "login", "channels", "communication", "coex", "memory", "routine",
    "rules", "more", "profile", "about", "master-plan", "pc", "pc-approvals",
})
OPEN_INBOX_VIEWS = frozenset({
    "waiting", "urgent", "held", "drafts", "vip", "family", "business",
    "personal", "social", "failed", "spam", "done", "all",
})
_OPEN_MARKER = "[[va-open:"
_CONTACT_OPEN = re.compile(r"^contact\?id=[0-9a-fA-F-]{32,36}$")


def valid_open_path(path: str | None) -> str | None:
    """The path itself when it is a known destination, else None."""
    p = (path or "").strip().lstrip("/")
    if p in OPEN_PAGES or _CONTACT_OPEN.match(p):
        return p
    if p.startswith("inbox?view=") and p[len("inbox?view="):] in OPEN_INBOX_VIEWS:
        return p
    return None


def with_open_marker(body: str, open_path: str | None, limit: int = 400) -> str:
    """Stamp the tap destination on an alert body (first line). The marker
    rides on top of the usual `limit` chars of real text — it must never eat
    into the message itself. An invalid destination stamps nothing."""
    p = valid_open_path(open_path)
    return f"{_OPEN_MARKER}{p}]]\n{body[:limit]}" if p else body[:limit]


def split_open_marker(body: str | None) -> tuple[str | None, str | None]:
    """(destination, clean body). A malformed marker is dropped, not shown."""
    text = body or ""
    if text.startswith(_OPEN_MARKER):
        head, _, rest = text.partition("\n")
        if head.endswith("]]"):
            return valid_open_path(head[len(_OPEN_MARKER):-2]), rest
    return None, body


def infer_open_path(body: str | None, msg_id: object = None) -> str:
    """Destination for an alert queued before markers existed (they live at
    most ALERT_TTL, but a tap must still land right). Chat alerts name their
    contact in msg_id; the standalone notices are known by their first line."""
    text = body or ""
    first = text.split("\n", 1)[0]
    if msg_id is None:
        if text.startswith("☀") or text.startswith("সকালের সারাংশ"):
            return "digest"
        if text.startswith("⏸"):
            return "inbox?view=waiting"
        if text.startswith("⚠") and "AI সংযোগ" in first:
            return "ai"
    if "ABO Enterprise" in first or (msg_id is None and ("হট লিড" in text or "ABO-র" in text)):
        return "alerts"  # the ABO event itself lives in the notification centre
    if "কাজের সময়" in first or "\n⏰ কাজের সময়" in text:
        return "tasks"
    if msg_id is not None:
        return f"contact?id={msg_id}"
    return "alerts"

HARD_CEILING_EXTRA = 5  # priority-1 alerts may pass the daily cap, but never by more than this

# ── Phase 7 notification policy (defaults — the 5/day budget already existed and is kept) ──
NOTIFICATION_POLICY = {
    "default": "silence",  # stay silent unless a trigger says otherwise
    "digest": "batch",  # non-urgent items go to the morning/held digest, never as pushes
    "urgent_per_day": 5,
    "priority1_extra": HARD_CEILING_EXTRA,
    "quiet_hours": ("23:00", "07:00"),
}
SILENCE_TYPE = "proactive_silence"  # "stayed silent" decisions: metadata-only rows (no message text, ever)
MUTE_RISK_KEY = "va_mute_risk_noted_at"  # Phase 9: digest-only mute-risk note, at most once a week
MUTE_RISK_DAYS = 7

# ── Phase 10b: server-side FCM sender (OFF by default, degrades gracefully) ──
FCM_ENABLED_DEFAULT = False
FCM_SETTING_KEY = "va_fcm_enabled"  # settings key: "1" = the owner turned the FCM sender on


def _minutes(hhmm: str, fallback: int) -> int:
    v = brain._hhmm(hhmm)
    return fallback if v is None else v


def in_quiet_hours(limits: dict[str, Any], now: datetime) -> bool:
    start, end = _minutes(limits.get("quiet_from", "23:00"), 23 * 60), _minutes(limits.get("quiet_to", "07:00"), 7 * 60)
    cur = now.hour * 60 + now.minute
    return (start <= cur or cur < end) if start > end else (start <= cur < end)


_COUNT_LOCK = asyncio.Lock()  # one process (render.yaml --workers 1): serialises the daily alert counter update


async def _count_today(db: AsyncSession, today: str) -> int:
    raw = await flow._get_val(db, "inbox_alerts")
    day, _, n = raw.partition(":")
    return int(n) if day == today and n.isdigit() else 0


async def block_reason(db: AsyncSession, cfg: dict[str, Any], priority: int, now: datetime | None = None) -> str:
    """Empty when the alert may go; otherwise a plain-Bangla reason it is held back (it is never silently dropped)."""
    now = now or brain.now_dhaka()
    limits = cfg.get("limits") or {}
    if limits.get("quiet_urgent_only", True) and in_quiet_hours(limits, now) and priority > 1:
        return "নীরব সময়"
    used, cap = await _count_today(db, now.strftime("%Y-%m-%d")), int(limits.get("urgent_per_day", 5))
    if used < cap or (priority == 1 and used < cap + HARD_CEILING_EXTRA):
        return ""
    return "আজকের জানান-সীমা শেষ"


async def allowed(db: AsyncSession, cfg: dict[str, Any], priority: int, now: datetime | None = None) -> bool:
    return not await block_reason(db, cfg, priority, now)


HELD_KEY, HELD_MAX = "inbox_alerts_held", 200  # legacy blob only (items recorded before 2026-12-08)
HELD_TYPE = "held_alert"  # new held alerts live in the notifications table (no cap)


async def record_silence(db: AsyncSession, *, reason: str, who: str = "", contact_id: str | None = None,
                         channel: str = "") -> None:
    """Phase 7: a "stayed silent" decision is a logged decision, not a disappearance.
    Metadata only (reason label + name, never message text) in the existing notifications
    table as type="proactive_silence", so the Phase-0 audit store can consolidate it.
    Never raises — a logging failure must not break the reply flow."""
    from app.models.models import Notification

    try:
        db.add(Notification(
            type=SILENCE_TYPE, severity="info",
            title=f"চুপ থাকা: {reason}"[:60],
            body=f"কারণ: {reason}" + (f" — {who[:60]}" if who else ""),
            meta={"reason": reason[:80], "who": (who or "")[:60], "cid": contact_id or "", "channel": channel[:20]},
        ))
        await db.commit()
    except Exception:  # noqa: BLE001
        logger.warning("record_silence failed", exc_info=True)
        await db.rollback()


async def muted_chat_risk_line(db: AsyncSession) -> str | None:
    """Phase 9: surface the listener-only content-loss risk in the digest — muted chats
    produce no notification, so SMS/other-app messages from them vanish silently (WhatsApp
    itself still arrives via webhook). Digest-only, at most once a week, never per-message."""
    last = brain._parse_dt(await flow._get_val(db, MUTE_RISK_KEY))
    now = flow.utcnow()
    if last is not None:
        last_aware = last if last.tzinfo is not None else last.replace(tzinfo=now.tzinfo)
        if (now - last_aware) < timedelta(days=MUTE_RISK_DAYS):
            return None
    await flow._set_val(db, MUTE_RISK_KEY, now.isoformat(timespec="seconds"))
    return ("💡 মিউট করা চ্যাটের SMS/অন্য অ্যাপের বার্তা ফোনের নটিফিকেশনে আসে না — তাই সেগুলো নীরবে হারিয়ে যেতে পারে; "
            "WhatsApp-এর বার্তা সহকারীর সিস্টেমে আসে বলে সেগুলো নিরাপদ।")


async def fcm_enabled(db: AsyncSession) -> bool:
    """Phase 10b switch (local default OFF; read via the existing settings accessor)."""
    raw = await flow._get_val(db, FCM_SETTING_KEY)
    return (raw or "").strip() == "1" if raw else FCM_ENABLED_DEFAULT


async def _fcm_device_token(db: AsyncSession) -> str:
    from sqlalchemy import select

    from app.models.wa import InboxDevice

    rows = (await db.execute(select(InboxDevice).where(InboxDevice.revoked_at.is_(None))
                             .order_by(InboxDevice.last_seen_at.desc().nullslast()))).scalars().all()
    for dev in rows:
        token = str(((dev.meta or {}).get("fcm_token") or "")).strip()
        if token:
            return token
    return ""


async def fcm_status(db: AsyncSession) -> dict[str, Any]:
    """Honest FCM readiness, for status screens: every missing piece is named
    instead of a blanket "on". ``ready_to_send`` is only True when the switch,
    the Firebase env config, a registered device token AND the google-auth
    library are all present. Note the app does not register an fcm_token yet,
    so today this reports has_device_token=False until that app change lands."""
    import os

    try:
        enabled = await fcm_enabled(db)
    except Exception:  # noqa: BLE001 — a status read must never raise
        enabled = False
    configured = bool(os.environ.get("FCM_PROJECT_ID", "").strip()
                      and os.environ.get("FCM_SERVICE_ACCOUNT_JSON", "").strip())
    has_token = False
    if enabled and configured:
        try:
            has_token = bool(await _fcm_device_token(db))
        except Exception:  # noqa: BLE001
            has_token = False
    try:
        import google.auth  # noqa: F401

        auth_available = True
    except ImportError:
        auth_available = False
    return {"enabled": enabled, "configured": configured, "has_device_token": has_token,
            "auth_available": auth_available,
            "ready_to_send": bool(enabled and configured and has_token and auth_available)}


async def send_fcm_wake(db: AsyncSession, *, title: str, body: str, data: dict[str, str] | None = None) -> dict[str, Any]:
    """Phase 10b: server-side FCM high-priority wake-up for the phone (Doze/App Standby
    cannot stop a high-priority FCM message). Called from push_owner after a phone
    alert is queued. OFF by default and degrades gracefully at every missing piece —
    no credentials, no device token, or no google-auth library all return a reason
    instead of raising or sending anything. Truth: the app does not register an FCM
    token yet (paired device meta["fcm_token"] is where it must land), so until that
    app change ships this returns fcm_no_device_token even when switched on.
    Never raises."""
    if not await fcm_enabled(db):
        return {"ok": False, "reason": "fcm_off"}
    import os

    project_id = os.environ.get("FCM_PROJECT_ID", "").strip()
    creds_path = os.environ.get("FCM_SERVICE_ACCOUNT_JSON", "").strip()
    if not project_id or not creds_path:
        return {"ok": False, "reason": "fcm_not_configured"}
    token = await _fcm_device_token(db)
    if not token:
        return {"ok": False, "reason": "fcm_no_device_token"}
    try:
        import httpx
        from google.auth.transport.requests import Request as _GARequest
        from google.oauth2 import service_account
    except ImportError:
        return {"ok": False, "reason": "fcm_auth_unavailable"}
    def _refresh_token() -> str:
        if creds_path.lstrip().startswith("{"):
            creds = service_account.Credentials.from_service_account_info(
                json.loads(creds_path), scopes=["https://www.googleapis.com/auth/firebase.messaging"])
        else:
            creds = service_account.Credentials.from_service_account_file(
                creds_path, scopes=["https://www.googleapis.com/auth/firebase.messaging"])
        creds.refresh(_GARequest())
        return str(creds.token or "")

    try:
        access = await asyncio.to_thread(_refresh_token)
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "reason": "fcm_auth_failed", "detail": str(exc)[:120]}
    payload = {"message": {
        "token": token,
        "notification": {"title": title[:100], "body": body[:400]},
        "android": {"priority": "high"},
        "data": {k[:40]: str(v)[:200] for k, v in (data or {}).items()},
    }}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0)) as client:
            r = await client.post(
                f"https://fcm.googleapis.com/v1/projects/{project_id}/messages:send",
                json=payload, headers={"Authorization": f"Bearer {access}"},
            )
    except httpx.HTTPError as exc:
        return {"ok": False, "reason": "fcm_network_error", "detail": str(exc)[:120]}
    if r.status_code != 200:
        return {"ok": False, "reason": "fcm_send_failed", "detail": r.text[:120]}
    try:
        message_id = str(r.json().get("name") or "")
    except ValueError:
        message_id = ""
    return {"ok": True, "message_id": message_id}


def _load_held(raw: str) -> list[dict[str, Any]]:
    try:
        items = json.loads(raw or "{}").get("items") or []
    except (ValueError, AttributeError):
        return []
    return [i for i in items if isinstance(i, dict)]


async def _held_rows(db: AsyncSession, hours: int = 24) -> list[tuple[Any, dict[str, Any]]]:
    """(row id, item) pairs for held alerts in the window: durable DB rows plus
    legacy blob items recorded before the DB move (they age out within 24h)."""
    from sqlalchemy import select

    from app.models.models import Notification

    cut = flow.utcnow() - timedelta(hours=hours)
    out: list[tuple[Any, dict[str, Any]]] = []
    try:
        if hasattr(db, "begin_nested"):
            async with db.begin_nested():
                rows = (await db.execute(
                    select(Notification).where(Notification.type == HELD_TYPE, Notification.is_deleted == False,  # noqa: E712
                                               Notification.created_at >= cut).order_by(Notification.created_at))).scalars().all()
        else:
            rows = (await db.execute(
                select(Notification).where(Notification.type == HELD_TYPE, Notification.is_deleted == False,  # noqa: E712
                                           Notification.created_at >= cut).order_by(Notification.created_at))).scalars().all()
        out = [(r.id, {"who": r.title or "", "cid": (r.meta or {}).get("cid", ""), "p": (r.meta or {}).get("p", 3),
                       "fam": bool((r.meta or {}).get("fam")), "why": r.body or "",
                       "ts": r.created_at.isoformat(timespec="seconds")}) for r in rows]
    except Exception:  # noqa: BLE001 — a caller with a partial schema (or a stub) still gets the legacy blob
        logger.warning("held alerts: notifications table unreadable, using legacy blob only")
    cut_s = cut.isoformat(timespec="seconds")
    for i in _load_held(await flow._get_val(db, HELD_KEY)):
        if str(i.get("ts", "")) >= cut_s:
            out.append((None, i))
    out.sort(key=lambda t: str(t[1].get("ts", "")))
    return out


async def held_alerts(db: AsyncSession, hours: int = 24) -> list[dict[str, Any]]:
    """Alerts that the limits held back (not yet summarised): who, priority, reason, time. Names only, never message text."""
    return [item for _, item in await _held_rows(db, hours)]


async def active_held_alerts(db: AsyncSession, hours: int = 24) -> list[dict[str, Any]]:
    """Held alerts that are still actually waiting — the truth Home's count and
    the held list must both show. A held row stops being active once its
    contact was answered / marked done / has nothing unread, so a stale row
    can never inflate the count. One entry per contact (latest row wins), and
    P5 digest-only alerts are included: they were held too, even though the
    urgent inbox view (priorities 1/2/4) never showed them. A row with no
    live contact (deleted with spam-clear, or a legacy blob item with no
    usable id) and a spam-category contact are NOT active: the inbox list is
    contact-based and can never show them, so counting them would reopen the
    count != list bug. The raw digest (held_alerts) still keeps every row.
    Names only, never message text."""
    import uuid as _uuid

    rows = await _held_rows(db, hours)
    cids = {i.get("cid", "") for _, i in rows}
    ids = set()
    for cid in cids:
        try:
            ids.add(_uuid.UUID(str(cid)))
        except (ValueError, AttributeError, TypeError):
            continue
    contacts: dict[str, WaContact] = {}
    if ids:
        from sqlalchemy import select

        for c in (await db.execute(select(WaContact).where(WaContact.id.in_(ids)))).scalars().all():
            contacts[str(c.id)] = c
    by_contact: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    for _rid, item in rows:
        cid = str(item.get("cid") or "")
        c = contacts.get(cid)
        if c is None:
            continue  # no live contact to open or reply to — not a waiting person
        if c.unread <= 0 or c.state == "done" or c.is_blocked or c.category == "spam":
            continue  # answered / done / blocked / spam: no longer waiting, whatever the row says
        item = dict(item)
        item.update({"contact_id": str(c.id), "name": c.name, "phone": c.phone,
                     "unread": c.unread, "priority": c.priority, "state": c.state})
        key = cid
        if key not in by_contact:
            order.append(key)
        by_contact[key] = item  # latest row per contact wins
    return [by_contact[k] for k in order]


async def _record_held(db: AsyncSession, who: str, priority: int, reason: str, contact_id: str | None = None,
                       is_family: bool = False) -> None:
    """Held alerts are durable DB rows now (notifications table, type held_alert):
    the old 30-item settings blob silently dropped the 31st alert."""
    from app.models.models import Notification

    sev = "critical" if priority <= 1 else "warning" if priority == 2 else "info"
    db.add(Notification(type=HELD_TYPE, severity=sev, title=who[:60], body=reason,
                        meta={"cid": contact_id or "", "p": priority, "fam": bool(is_family)}))
    await db.commit()


def digest_only_priority(priority: int, cfg: dict[str, Any] | None = None, *, is_family: bool = False) -> bool:
    """Alarm-matrix truth (master_plan/alarm_policy): P4 is silent and P5 is
    digest-only — neither may ring the phone. Family always may (the matrix
    maps family to P1). An explicit owner override that lets that priority
    break DND (cfg master_plan.alarm.<p>.break_dnd=true) re-enables the phone."""
    if is_family or int(priority or 5) < 4:
        return False
    overrides = ((cfg or {}).get("master_plan") or {}).get("alarm") or {}
    row = overrides.get(str(int(priority))) if isinstance(overrides, dict) else None
    return not (isinstance(row, dict) and row.get("break_dnd") is True)


async def alarm_counts(db: AsyncSession, cfg: dict[str, Any] | None = None,
                       now: datetime | None = None) -> dict[str, Any]:
    """Alarm budget exposure for status screens/routes: how many phone alerts
    went out today (Dhaka date), the daily cap and what is left of it, how
    many alerts are held for the digest, and how many phone alert commands
    are still undelivered. Read-only; a missing table reports None, not 0."""
    from sqlalchemy import func, select

    now = now or brain.now_dhaka()
    today = now.strftime("%Y-%m-%d")
    cap = int(((cfg or {}).get("limits") or {}).get("urgent_per_day", NOTIFICATION_POLICY["urgent_per_day"]))
    try:
        sent_today = await _count_today(db, today)
    except Exception:  # noqa: BLE001
        sent_today = 0
    try:
        held = len(await held_alerts(db))
    except Exception:  # noqa: BLE001
        held = 0
    pending: int | None = None
    try:
        async with db.begin_nested():
            pending = int((await db.execute(
                select(func.count()).select_from(InboxCommand)
                .where(InboxCommand.kind == "alert", InboxCommand.done_at.is_(None)))).scalar_one())
    except Exception:  # noqa: BLE001 — partial schema/stub: unknown, not zero
        pending = None
    return {"date": today, "sent_today": sent_today, "daily_cap": cap,
            "remaining_today": max(0, cap - sent_today),
            "priority1_extra_remaining": max(0, cap + HARD_CEILING_EXTRA - sent_today),
            "held_for_digest": held, "pending_phone_alerts": pending}


async def clear_held_for_contact(db: AsyncSession, contact: WaContact) -> None:
    """Remove any held urgent alert for this contact and cancel unsent alert commands once the owner replied or marked done."""
    from sqlalchemy import select, update

    from app.models.models import Notification

    who = (contact.name or contact.phone.split(":", 1)[-1])[:60]
    cid = str(contact.id)
    rows = (await db.execute(
        select(Notification).where(Notification.type == HELD_TYPE, Notification.is_deleted == False))).scalars().all()  # noqa: E712
    for r in rows:
        if (r.meta or {}).get("cid") == cid:
            r.is_deleted = True
    items = _load_held(await flow._get_val(db, HELD_KEY))
    kept = [i for i in items if i.get("cid") != cid and i.get("who") != who]
    if len(kept) != len(items):
        await flow._set_val(db, HELD_KEY, json.dumps({"items": kept}, ensure_ascii=False))
    await db.execute(
        update(InboxCommand)
        .where(InboxCommand.kind == "alert", InboxCommand.msg_id == contact.id, InboxCommand.done_at.is_(None))
        .values(done_at=flow.utcnow(), status="cancelled")
    )
    # Also tell the phone to dismiss any active alert notification for this contact
    db.add(InboxCommand(device_id=None, kind="clear_alert", target=cid, body="", msg_id=contact.id))


def normalize_owner_number(raw: str) -> str:
    """Canonical digits with country code for the owner's 2nd WhatsApp number.

    The phone relay opens https://wa.me/<number> and matches notification
    reply boxes by number, so "017XXXXXXXX", "+88017XXXXXXXX" and
    "88017XXXXXXXX" must all queue as the SAME canonical target — otherwise
    the WhatsApp path misses and the report silently falls back to SMS.
    Non-number targets (a saved contact name) pass through trimmed.
    """
    num = str(raw or "").strip()
    digits = "".join(ch for ch in num if ch.isdigit())
    if digits.startswith("00"):
        digits = digits[2:]
    if digits.startswith("880") and len(digits) == 13:
        return digits
    if digits.startswith("01") and len(digits) == 11:
        return "88" + digits
    if digits.startswith("1") and len(digits) == 10:
        return "880" + digits
    return digits if 8 <= len(digits) <= 15 else num[:80]


OWNER_ALERT_DEDUP_HOURS = 6  # the same alert/report text to the owner's number at most once in this window


def owner_alert_to_number_on(cfg: dict[str, Any] | None) -> bool:
    """The owner's "নম্বরে alert পাঠান" switch. Default ON (the old behaviour,
    shown honestly in the app); only an explicit False turns it off."""
    return (cfg or {}).get("owner_alert_to_number") is not False


async def _queue_owner_whatsapp(db: AsyncSession, cfg: dict[str, Any] | None, text: str) -> bool:
    """If the owner configured a personal 2nd WhatsApp number (`owner_whatsapp`), queue a phone relay command.

    WhatsApp FIRST: the phone tries the WhatsApp reply box, then opening the
    WhatsApp chat (Business app first — the report goes FROM the business
    number TO the owner's other WhatsApp) with the opt-in auto-send tap.
    SMS is only the phone's last fallback when WhatsApp truly fails, and the
    phone reports that honestly in the command ack instead of pretending the
    WhatsApp send succeeded.

    The owner's switch gates everything here — this is the single choke
    point for alerts, digests and reports to that number, so OFF means no
    WhatsApp and no SMS fallback either. The same text is also de-duplicated:
    an identical alert already queued/sent within the cooldown window (or
    still pending) is not queued again, so one alert never nags repeatedly.
    """
    if not owner_alert_to_number_on(cfg):
        return False
    num = normalize_owner_number(str((cfg or {}).get("owner_whatsapp") or ""))
    if not num or not text:
        return False
    body = text[:600]
    from sqlalchemy import or_, select

    since = flow.utcnow() - timedelta(hours=OWNER_ALERT_DEDUP_HOURS)
    dup = (await db.execute(
        select(InboxCommand.id).where(
            InboxCommand.kind == "owner_wa",
            InboxCommand.target == num[:80],
            InboxCommand.body == body,
            or_(InboxCommand.created_at >= since, InboxCommand.done_at.is_(None)),
        ).limit(1)
    )).first()
    if dup:
        return False
    db.add(InboxCommand(device_id=None, kind="owner_wa", target=num[:80], body=body))
    return True


async def relay_to_owner_whatsapp(db: AsyncSession, cfg: dict[str, Any], text: str) -> bool:
    """Explicitly send an organized update to the owner's 2nd WhatsApp number."""
    if not await _queue_owner_whatsapp(db, cfg, text):
        return False
    await db.commit()
    wake.notify()
    return True


async def build_owner_report_text(db: AsyncSession) -> str:
    """Build a crisp Bangla summary report for the owner's 2nd WhatsApp and Telegram."""
    from sqlalchemy import func, select
    from app.models.wa import WaMessage, WaTask

    now = flow.utcnow()
    day_ago = now - timedelta(hours=24)
    n = brain.bn_digits
    waiting = (await db.execute(select(func.count()).select_from(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_blocked == False))).scalar_one()  # noqa: E712
    urgent = (await db.execute(select(func.count()).select_from(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.priority <= 2, WaContact.is_blocked == False))).scalar_one()  # noqa: E712
    sent_24 = (await db.execute(select(func.count()).select_from(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "sent", WaMessage.created_at >= day_ago))).scalar_one()
    in_24 = (await db.execute(select(func.count()).select_from(WaMessage).where(WaMessage.direction == "in", WaMessage.created_at >= day_ago))).scalar_one()
    tasks_open = (await db.execute(select(func.count()).select_from(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned"))).scalar_one()  # noqa: E712
    lines = [
        "📊 সুমন সহকারীর রিপোর্ট (গত ২৪ ঘণ্টা):",
        f"• বার্তা এসেছে: {n(in_24)}টি · উত্তর গেছে: {n(sent_24)}টি",
        f"• উত্তর বাকি: {n(waiting)} জন (জরুরি: {n(urgent)} জন)",
        f"• বাকি কাজ (Tasks): {n(tasks_open)}টি",
    ]
    return "\n".join(lines)


async def send_owner_report(db: AsyncSession, cfg: dict[str, Any]) -> dict[str, Any]:
    """Send an immediate report to the owner's 2nd WhatsApp number and Telegram."""
    text = await build_owner_report_text(db)
    tg_ok = False
    if telegram.configured() and settings.TELEGRAM_OWNER_ID:
        try:
            await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
            tg_ok = True
        except Exception:  # noqa: BLE001
            logger.warning("owner report telegram failed", exc_info=True)
    wa_ok = await _queue_owner_whatsapp(db, cfg, text)
    if wa_ok:
        await db.commit()
        wake.notify()
    # Honest channel reporting: "queued" is NOT "delivered on WhatsApp".
    # The phone sends WhatsApp first and only falls back to SMS when the
    # WhatsApp path truly fails; that fallback is recorded in the command
    # ack error, so which path the report took is always knowable.
    return {"text": text, "telegram": tg_ok, "whatsapp_queued": wa_ok,
            "channel": "whatsapp_first_sms_fallback" if wa_ok else "telegram_only" if tg_ok else "none",
            "note_bn": ("রিপোর্ট WhatsApp-এ পাঠানোর জন্য ফোনে পাঠানো হয়েছে — WhatsApp-এ না গেলে তবেই SMS যাবে, আর কোন পথে গেল তা জানা যাবে।"
                        if wa_ok else
                        "“নম্বরে alert পাঠান” বন্ধ আছে, তাই রিপোর্ট নম্বরে যায়নি (WhatsApp/SMS কোনোটাই নয়)। চালু করতে নিয়ম পাতায় বোতামটি on করুন।"
                        if not owner_alert_to_number_on(cfg) else
                        "WhatsApp রিপোর্টের নম্বর সেট করা নেই, তাই WhatsApp-এ রিপোর্ট যায়নি।"
                        if not normalize_owner_number(str((cfg or {}).get("owner_whatsapp") or "")) else
                        "একই রিপোর্ট কিছুক্ষণ আগেই নম্বরে গেছে, তাই আবার পাঠানো হয়নি।")}


async def yesterday_counts(db: AsyncSession, now: datetime | None = None) -> dict[str, int]:
    """What actually happened yesterday (Dhaka calendar day), from stored rows
    only — sent/failed replies, AI-assisted sends, stayed-silent decisions and
    held alerts. Deleted held rows still count: they happened, the digest
    consuming them does not un-happen them. Missing tables count as 0."""
    from sqlalchemy import func, select

    from app.models.models import Notification
    from app.models.wa import WaMessage

    local = now or brain.now_dhaka()
    if local.tzinfo is None:
        local = local.replace(tzinfo=brain.DHAKA)
    start_local = (local - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    start, end = start_local.astimezone(timezone.utc), (start_local + timedelta(days=1)).astimezone(timezone.utc)
    out = {"sent": 0, "sent_ai": 0, "failed": 0, "silence_decisions": 0, "held_alerts": 0}
    try:
        async with db.begin_nested():
            metas = (await db.execute(select(WaMessage.meta).where(
                WaMessage.direction == "out", WaMessage.status == "sent",
                WaMessage.created_at >= start, WaMessage.created_at < end))).scalars().all()
            out["sent"] = len(metas)
            out["sent_ai"] = sum(1 for m in metas if isinstance(m, dict) and m.get("ai"))
            out["failed"] = int((await db.execute(select(func.count()).select_from(WaMessage).where(
                WaMessage.direction == "out", WaMessage.status == "failed",
                WaMessage.created_at >= start, WaMessage.created_at < end))).scalar_one())
    except Exception:  # noqa: BLE001 — partial schema: report zeros, never break the digest
        logger.warning("yesterday message counts unreadable", exc_info=True)
    try:
        async with db.begin_nested():
            rows = (await db.execute(select(Notification.type, func.count()).where(
                Notification.type.in_([SILENCE_TYPE, HELD_TYPE]),
                Notification.created_at >= start, Notification.created_at < end)
                .group_by(Notification.type))).all()
            for typ, n in rows:
                out["silence_decisions" if typ == SILENCE_TYPE else "held_alerts"] = int(n)
    except Exception:  # noqa: BLE001
        logger.warning("yesterday decision counts unreadable", exc_info=True)
    return out


async def digest_truth_lines(db: AsyncSession, now: datetime | None = None) -> tuple[list[str], dict[str, int]]:
    """Yesterday + AI-status lines for the morning digest, in plain Bangla.
    The AI line names the real state (no connection pasted / none working /
    X of Y working) instead of implying AI is live when it is not."""
    counts = await yesterday_counts(db, now)
    n = brain.bn_digits
    lines = [f"🗓 গতকাল: উত্তর গেছে {n(counts['sent'])}টি (AI দিয়ে {n(counts['sent_ai'])}টি)"
             + (f", ব্যর্থ {n(counts['failed'])}টি" if counts["failed"] else "")
             + f" · চুপ থাকার সিদ্ধান্ত {n(counts['silence_decisions'])}টি"
             + f" · আটকে থাকা জানান {n(counts['held_alerts'])}টি।"]
    try:
        from app.assistant import ai_hub

        summary = await ai_hub.summary(db)
        total = len(summary.get("connections") or [])
        working = int(summary.get("working") or 0)
        if not total:
            lines.append("🤖 AI: কোনো সংযোগ বসানো নেই — AI উত্তর চলছে না।")
        elif not working:
            lines.append(f"🤖 AI: {n(total)}টি সংযোগের একটাও চলছে না — কীগুলো পরীক্ষা করুন।")
        else:
            lines.append(f"🤖 AI সংযোগ চলছে: {n(working)}/{n(total)}টি।")
    except Exception:  # noqa: BLE001 — unknown is stated, never guessed
        logger.warning("digest AI status unreadable", exc_info=True)
        lines.append("🤖 AI অবস্থা জানা যায়নি।")
    return lines, counts


async def send_evening_update(db: AsyncSession) -> bool:
    """Restoration 2026-12-15 (owner wish চ-১১: "সব কাজ শেষ করে নির্দিষ্ট সময় পরে আপডেট জানাতো"): one end-of-day
    update covering EVERY channel, WhatsApp Business included — what went out, what is still waiting for him, which
    tasks were finished and which are due tomorrow. Words of family/private chats never appear (names only)."""
    from sqlalchemy import func, select

    from app.models.wa import WaMessage, WaTask

    local = brain.now_dhaka()
    today = await yesterday_counts(db, local + timedelta(days=1))  # the window of "yesterday" seen from tomorrow = today
    start = local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    waiting = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_blocked == False)  # noqa: E712
                                .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(50))).scalars().all()
    waiting = [c for c in waiting if c.category != "spam"]
    drafts = int((await db.execute(select(func.count()).select_from(WaMessage).where(
        WaMessage.direction == "out", WaMessage.status == "draft"))).scalar_one())
    done = (await db.execute(select(WaTask.title).where(WaTask.is_done == True, WaTask.done_at >= start).limit(5))).scalars().all()  # noqa: E712
    tomorrow_end = (local + timedelta(days=2)).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    due = (await db.execute(select(WaTask.title).where(WaTask.is_done == False, WaTask.source != "abandoned",  # noqa: E712
                                                       WaTask.due_at.isnot(None), WaTask.due_at < tomorrow_end).limit(5))).scalars().all()
    if not any(today.values()) and not waiting and not drafts and not done and not due:
        return False
    n = brain.bn_digits
    lines = [f"🌙 আজ কী কী হলো: উত্তর গেছে {n(today['sent'])}টি (AI দিয়ে {n(today['sent_ai'])}টি)"
             + (f", যায়নি {n(today['failed'])}টি" if today["failed"] else "") + "।"]
    # Phase 2 (2026-12-16): who the assistant answered BY ITSELF today and what it said — the owner's daily check.
    # Private/family chats show the name only, never the words.
    from app.assistant import privacy as _privacy
    auto_rows = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                                  .where(WaMessage.direction == "out", WaMessage.status == "sent", WaMessage.sent_at >= start,
                                         WaMessage.reason.isnot(None), WaMessage.reason != "owner")
                                  .order_by(WaMessage.sent_at.desc()).limit(30))).all()
    auto_rows = [(m, c) for m, c in auto_rows if not (m.meta or {}).get("owner_approved")]
    if auto_rows:
        lines.append(f"🤖 সহকারী নিজে উত্তর দিয়েছে {n(len(auto_rows))} জনকে:")
        for m, c in auto_rows[:6]:
            who = c.name or (c.phone or "").split(":", 1)[-1]
            said = "" if _privacy.is_private(c) else " — " + (_privacy.unseal(m.body) or "").replace("\n", " ")[:60]
            lines.append(f"• {who}{said}")
    if waiting:
        names = ", ".join((c.name or c.phone.split(":", 1)[-1]) for c in waiting[:6])
        lines.append(f"⏳ এখনো আপনার উত্তরের অপেক্ষায় {n(len(waiting))} জন: {names}")
    if drafts:
        lines.append(f"✍ আপনার দেখার জন্য খসড়া আছে {n(drafts)}টি।")
    if done:
        lines.append("✓ আজ শেষ হওয়া কাজ: " + "; ".join(t[:50] for t in done))
    if due:
        lines.append("📌 কাল পর্যন্ত যে কাজ আছে: " + "; ".join(t[:50] for t in due))
    return await owner_notice(db, "\n".join(lines), target="p3", open_path="digest")


async def send_held_digest(db: AsyncSession, cfg: dict[str, Any]) -> int:
    """Once the quiet time is over, tell the owner ONCE what was held back.
    Skips any contact who was already answered or marked done in the meantime.
    P4/P5 (non-family) held items are digest-only: they stay held for the
    morning app digest instead of becoming a delayed phone alert here.
    Returns how many items were phone-alerted.
    """
    from sqlalchemy import select

    now = brain.now_dhaka()
    limits = cfg.get("limits") or {}
    held = await _held_rows(db)
    items = [item for _, item in held]
    if not items or in_quiet_hours(limits, now):
        return 0
    # Filter out contacts already handled/replied/done
    import uuid as _uuid

    cids = []
    for i in items:
        try:
            cids.append(_uuid.UUID(str(i.get("cid"))))
        except (ValueError, TypeError, AttributeError):
            continue  # a held item without a usable contact id stays in the digest
    still_waiting_ids: set[str] = set()
    if cids:
        rows = (await db.execute(select(WaContact).where(WaContact.id.in_(cids)))).scalars().all()
        for c in rows:
            if c.unread > 0 and c.state not in ("done", "owner") and not c.is_blocked:
                still_waiting_ids.add(str(c.id))
    def _active(i: dict[str, Any]) -> bool:
        return (not i.get("cid")) or (i["cid"] in still_waiting_ids)

    def _digest_only(i: dict[str, Any]) -> bool:
        try:
            p = int(i.get("p") or 3)
        except (TypeError, ValueError):
            p = 3
        return digest_only_priority(p, cfg, is_family=bool(i.get("fam")))

    # Still-waiting P4/P5 items are kept for the morning digest, untouched;
    # everything else (phone-alerted or already handled) is consumed here.
    kept = [(rid, i) for rid, i in held if _active(i) and _digest_only(i)]
    kept_ids = {id(i) for _, i in kept}
    phone_items = [i for i in items if _active(i) and id(i) not in kept_ids]
    await flow._set_val(db, HELD_KEY, json.dumps(
        {"items": [i for rid, i in kept if rid is None]}, ensure_ascii=False))
    consumed = [rid for rid, i in held if rid is not None and id(i) not in kept_ids]
    if consumed:  # digest ran: the held alerts are dealt with, in the DB as in the blob
        from sqlalchemy import select

        from app.models.models import Notification

        for r in (await db.execute(select(Notification).where(Notification.id.in_(consumed)))).scalars().all():
            r.is_deleted = True
    if not phone_items:
        await db.commit()
        return 0
    names = ", ".join(dict.fromkeys(i["who"] for i in phone_items))[:300]
    # #86 (audit 2026-12-22): only priority 1–2 is "জরুরি" — an ordinary (or not-yet-written) voice note is not
    def _p(i: dict[str, Any]) -> int:
        try:
            return int(i.get("p") or 3)
        except (TypeError, ValueError):
            return 3
    n_urgent = sum(1 for i in phone_items if _p(i) <= 2)
    kind_txt = (f"বার্তা (জরুরি {brain.bn_digits(n_urgent)}টি)" if 0 < n_urgent < len(phone_items)
                else "জরুরি বার্তা" if n_urgent else "বার্তা")
    text = f"⏸ {brain.bn_digits(len(phone_items))}টি {kind_txt} অপেক্ষায় ছিল ({phone_items[-1].get('why', '')}): {names}। অ্যাপে দেখুন।"
    # Owner audit 2026-12-16: the same "⏸ N waiting" alert arrived twice a minute apart. Same text within 30 min = once.
    import hashlib as _h
    import time as _t
    sig = _h.sha1(text.encode("utf-8")).hexdigest()[:16]
    last = (await flow._get_val(db, "held_digest_last") or "").split("|")
    if len(last) == 2 and last[0] == sig and last[1].isdigit() and _t.time() - int(last[1]) < 1800:
        await db.commit()
        return 0
    await flow._set_val(db, "held_digest_last", f"{sig}|{int(_t.time())}")
    if telegram.configured() and settings.TELEGRAM_OWNER_ID:
        try:
            await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
        except Exception:  # noqa: BLE001
            logger.warning("held digest telegram failed", exc_info=True)
    db.add(InboxCommand(device_id=None, kind="alert", target="p2", body=with_open_marker(text, "inbox?view=waiting")))
    await _queue_owner_whatsapp(db, cfg, text)
    await db.commit()
    wake.notify()
    return len(phone_items)


async def send_app_digest(db: AsyncSession) -> bool:
    """The phone app's own morning summary (Settings: "প্রতিদিন সারাংশ"): who is waiting and which confirmed tasks are due.

    Goes to the owner only (Telegram + the phone's alert list). Family and private chats appear by name only, never with their words.
    Includes yesterday's sent/decision counts, the real AI-connection state,
    and any P4/P5 items held digest-only (consumed here, names only).
    Returns True when something was sent (nothing waiting, nothing due and
    nothing happened yesterday = no message).
    """
    from sqlalchemy import select

    from app.assistant import assignments, privacy
    from app.models.wa import WaTask

    now = flow.utcnow()
    app = WaContact.channel != "whatsapp"  # the website's WhatsApp (Cloud API) has its own summary
    waiting = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_blocked == False, app)  # noqa: E712
                                .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(50))).scalars().all()
    waiting = [c for c in waiting if c.category != "spam"]
    urgent = [c for c in waiting if c.priority in (1, 2, 4)]
    tasks = (await db.execute(select(WaTask).outerjoin(WaContact, WaTask.contact_id == WaContact.id).where(
        WaTask.is_done == False, WaTask.source != "abandoned", WaTask.due_at.isnot(None), WaTask.source != assignments.PROPOSED,  # noqa: E712
        WaTask.due_at <= now + timedelta(days=1),
        (WaTask.contact_id.is_(None)) | app).order_by(WaTask.due_at).limit(20))).scalars().all()
    truth_lines, y_counts = await digest_truth_lines(db)
    # P4/P5 held items live here (digest-only): name them once, then consume.
    digest_held: list[tuple[Any, dict[str, Any]]] = []
    try:
        digest_held = [(rid, i) for rid, i in await _held_rows(db)
                       if digest_only_priority(int(i.get("p") or 3), None, is_family=bool(i.get("fam")))]
    except Exception:  # noqa: BLE001 — held rows unreadable: digest still goes out
        logger.warning("app digest held rows unreadable", exc_info=True)
    if not waiting and not tasks and not digest_held and not any(y_counts.values()):
        return False
    n = brain.bn_digits
    lines = [f"সকালের সারাংশ: {n(len(waiting))} জন উত্তরের অপেক্ষায় (জরুরি {n(len(urgent))} জন), আজকের/সময় পেরিয়ে গেছে কাজ {n(len(tasks))}টি।"]
    lines += truth_lines
    if digest_held:
        names = ", ".join(dict.fromkeys(str(i.get("who") or "") for _, i in digest_held if i.get("who")))[:200]
        lines.append(f"⏸ কম জরুরি বার্তা (এখন অ্যালার্ম দেয়নি, সকালের সারাংশে একসঙ্গে জানানো হলো): {names}।" if names
                     else f"⏸ কম জরুরি বার্তা: {n(len(digest_held))}টি (এখন অ্যালার্ম দেয়নি, সকালের সারাংশে একসঙ্গে জানানো হলো)।")
    for c in urgent[:5]:
        who = c.name or c.phone.split(":", 1)[-1]
        lines.append(f"• {who}" + ("" if (c.is_family or privacy.is_private(c)) else f": {(c.need or c.summary or '')[:70]}"))
    lines += [f"✓ {t.title[:80]}" for t in tasks[:4]]
    mute_line = await muted_chat_risk_line(db)  # Phase 9: mute-loss risk, digest-only, weekly
    if mute_line:
        lines.append(mute_line)
    app_cfg: dict[str, Any] | None = None
    try:
        from app.assistant import wa_config as wcfg
        from app.assistant.master_plan import briefing as _briefing
        from app.assistant.master_plan import switches as _mp_switches

        app_cfg = await wcfg.load_config(db, scope="app")
        if _mp_switches.is_on("chief_briefing", app_cfg):
            _bluf = _briefing.compose_bluf({
                "handled_n": brain.bn_digits(await assistant_sent_count(db, now - timedelta(hours=24))),
                "waiting": [{"name": c.name or c.phone} for c in waiting],
                "promises": [{"title": t.title} for t in tasks],
                "window_rescue": flow.window_rescue_list(waiting, now),
            })
            lines = _bluf["lines"] + lines
    except Exception:  # noqa: BLE001
        pass
    text = "\n".join(lines)
    if telegram.configured() and settings.TELEGRAM_OWNER_ID:
        try:
            await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
        except Exception:  # noqa: BLE001
            logger.warning("app digest telegram failed", exc_info=True)
    db.add(InboxCommand(device_id=None, kind="alert", target="p3", body=with_open_marker(text, "digest")))
    try:
        if app_cfg is None:
            from app.assistant import wa_config as wcfg

            app_cfg = await wcfg.load_config(db, scope="app")
        await _queue_owner_whatsapp(db, app_cfg, text)
    except Exception:  # noqa: BLE001
        pass
    if digest_held:  # digested = consumed, in the DB as in the legacy blob
        try:
            from app.models.models import Notification

            consumed = [rid for rid, _ in digest_held if rid is not None]
            if consumed:
                for r in (await db.execute(select(Notification).where(Notification.id.in_(consumed)))).scalars().all():
                    r.is_deleted = True
            kept_blob = [i for i in _load_held(await flow._get_val(db, HELD_KEY))
                         if not digest_only_priority(int(i.get("p") or 3), None, is_family=bool(i.get("fam")))]
            await flow._set_val(db, HELD_KEY, json.dumps({"items": kept_blob}, ensure_ascii=False))
        except Exception:  # noqa: BLE001 — a consume failure must not lose the digest itself
            logger.warning("app digest held consume failed", exc_info=True)
    await db.commit()
    wake.notify()
    return True


async def assistant_sent_count(db: AsyncSession, since: datetime) -> int:
    """#57: replies the ASSISTANT itself sent since `since` (the owner's own answers are not counted)."""
    from sqlalchemy import func, select

    from app.models.wa import WaMessage

    return int((await db.execute(select(func.count()).select_from(WaMessage).where(
        WaMessage.direction == "out", WaMessage.status == "sent", WaMessage.sent_at >= since,
        WaMessage.reason.is_(None) | ~WaMessage.reason.in_(("owner", "owner_voice"))))).scalar_one() or 0)


async def owner_notice(db: AsyncSession, text: str, *, target: str = "p3", open_path: str = "alerts") -> bool:
    """Restoration phase 4 (F-08): a system notice the owner must SEE — WhatsApp key broken, messages held after an
    outage, connection changes, the WhatsApp morning summary. These used to go only to the website-era bell
    (`notifications`), which no screen reads. Now: phone alert (lands in the app's alert list) + Telegram."""
    try:
        await telegram.ensure_loaded(db)
        if telegram.configured() and telegram.owner_id():
            try:
                await telegram.send_text(telegram.owner_id(), text[:3800])
            except Exception:  # noqa: BLE001 — Telegram failing must not stop the phone alert
                logger.warning("owner notice telegram failed", exc_info=True)
        db.add(InboxCommand(device_id=None, kind="alert", target=target, body=with_open_marker(text, valid_open_path(open_path) or "alerts")))
        await db.commit()
        wake.notify()
        return True
    except Exception:  # noqa: BLE001 — a notice must never break the caller
        logger.exception("owner notice failed")
        await db.rollback()
        return False


async def push_owner(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, d: "brain.Decision", label: str | None = None, open_path: str | None = None) -> bool:
    """Send the alert if the limits allow. Returns True when something was sent.
    P4/P5 (non-family) never ring the phone: held for the morning digest."""
    try:
        now = brain.now_dhaka()
        if not platforms.may_alert(platforms.settings_for(cfg, platforms.platform_key(contact, cfg.get("custom_platforms"))), d.priority, bool(contact.is_family)):
            # Phase 7: platform policy says stay silent — log the decision (metadata only),
            # so silence is auditable instead of invisible. No hold row: nothing is owed later.
            await record_silence(db, reason="platform_policy",
                                 who=contact.name or contact.phone.split(":", 1)[-1],
                                 contact_id=str(contact.id), channel=contact.channel or "whatsapp")
            return False
        who = contact.name or contact.phone.split(":", 1)[-1]
        if digest_only_priority(d.priority, cfg, is_family=bool(contact.is_family)):
            # Alarm matrix: P4 silent / P5 digest-only. No phone alert, no
            # Telegram, no daily-cap spend — held for the morning digest.
            await _record_held(db, who, d.priority, "এখনই জরুরি নয় — সকালের সারাংশে একসঙ্গে জানাবে", str(contact.id))
            return False
        try:  # Master Plan §10 (Round 2): the prayer quiet window — during prayer only priority-1
            # breaks through; everything else is held and summarised afterwards, never dropped.
            from app.assistant.master_plan import prayer as _prayer
            from app.assistant.master_plan import switches as _mp_switches

            _pcity = str(((cfg or {}).get("master_plan") or {}).get("prayer_city") or "")
            _plat, _plng = _prayer.coords_from_cfg(cfg)
            _pinfo = _prayer.current_period(now, _pcity or "sylhet", lat=_plat, lng=_plng) if (_plat is not None or _pcity) else _prayer.current_period(now)
            if _mp_switches.is_on("prayer_mode", cfg) and d.priority > 1 and _pinfo.get("in_prayer"):
                await _record_held(db, who, d.priority, "নামাজের সময়", str(contact.id),
                                   is_family=bool(contact.is_family))
                return False
        except Exception:  # noqa: BLE001 — the prayer window must never break alerting
            pass
        why = await block_reason(db, cfg, d.priority, now)
        if why:
            await _record_held(db, who, d.priority, why, str(contact.id),
                               is_family=bool(contact.is_family))  # held, not lost: shown in the app and summarised once the quiet time ends
            return False
        label = label or flow.PRIO_LABEL.get(d.priority, "")
        rel = str(getattr(contact, "relation", "") or "").strip()
        if rel and rel not in who and rel not in ("অচেনা", "পরিবার"):  # phase 3: "রহিম (ছোট ভাই)" — the owner sees who it is to him
            who = f"{who} ({rel})"
        # 2026-12-16 owner wish: the alert says WHAT was said / understood. "💡" = the assistant's one-line understanding
        # (for a machine SMS read locally). Family: Telegram/second WhatsApp stay wordless; only the owner's own phone
        # notification gets the short masked understanding line.
        need = privacy.mask_sensitive((d.need or "").strip()[:160])
        understood = f"\n💡 {need}" if need and need.strip("।. ") not in (d.summary or "") else ""
        w5 = getattr(d, "w5", None) or {}
        w5_line = " · ".join(f"{lbl}: {privacy.mask_sensitive(w5[k])}" for k, lbl in (("when", "🕐 কখন"), ("where", "📍 কোথায়"), ("for_whom", "👤 কার জন্য")) if w5.get(k))
        if w5_line:
            understood += f"\n{w5_line[:200]}"
        phone_text = None
        if contact.is_family:
            text = f"👪 পরিবার · {who} — {label or 'বার্তা'} (ভেতরের কথা এখানে নেই, অ্যাপে দেখুন)"
            phone_text = f"👪 পরিবার · {who} — {label or 'বার্তা'}" + (f"\n💡 {need}" if need else "\n(অ্যাপে খুলে দেখুন)")
        else:
            text = f"{ch.icon(contact.channel)} {ch.label(contact.channel)} · {who} · {label}" + (f"\n{d.summary[:200]}" if d.summary else "") + understood
        if telegram.configured() and settings.TELEGRAM_OWNER_ID:
            try:
                await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
            except Exception:  # noqa: BLE001 — a failed alert must never break the reply flow
                logger.warning("owner telegram alert failed", exc_info=True)
        target = f"p{d.priority}"
        try:  # Master Plan §10.3 (Round 2): the P1–P5 alarm matrix decides whether this alert may
            # break Do-Not-Disturb right now; when it may not, it goes as a normal (p3) alert instead.
            from app.assistant.master_plan import alarm_policy
            from app.assistant.master_plan import switches as _mp_switches

            if _mp_switches.is_on("persistent_alarm", cfg):
                _dec = alarm_policy.alarm_decision(d.priority, now, cfg, is_family=bool(contact.is_family))
                if not _dec["break_dnd"] and d.priority <= 2:
                    target = "p3"
        except Exception:  # noqa: BLE001 — the matrix must never break alerting
            pass
        # Tap destination: the caller's page when given (ABO → alerts, task → tasks),
        # else that contact's chat, else the notification centre. msg_id stays the
        # CONTACT either way — clear_alert matching depends on it.
        dest = valid_open_path(open_path) or (f"contact?id={contact.id}" if contact.id else "alerts")
        db.add(InboxCommand(device_id=None, kind="alert", target=target, body=with_open_marker(phone_text or text, dest), msg_id=contact.id))
        await _queue_owner_whatsapp(db, cfg, text)
        today = now.strftime("%Y-%m-%d")
        async with _COUNT_LOCK:  # F-16: two alerts at the same moment must both count toward the daily cap
            await flow._set_val(db, "inbox_alerts", f"{today}:{await _count_today(db, today) + 1}")
            await db.commit()
        wake.notify()
        try:  # Phase 10b: opt-in FCM wake (OFF by default; generic text only —
            # no message words ever ride the FCM payload). Never breaks alerting.
            if await fcm_enabled(db):
                await send_fcm_wake(db, title="জরুরি বার্তা", body="অ্যাপে দেখুন।",
                                    data={"priority": str(d.priority), "kind": "alert", "open": dest})
        except Exception:  # noqa: BLE001
            logger.warning("fcm wake failed", exc_info=True)
        return True
    except Exception:  # noqa: BLE001
        logger.exception("push_owner failed")
        await db.rollback()
        return False
