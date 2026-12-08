"""Tell the owner about an urgent message — loudly enough, never too often.

Limits come from cfg["limits"]: a daily cap, and quiet hours when only the most urgent (priority 1) may get through.
The alert goes to the owner's Telegram and to the phone app (as an "alert" command the app turns into a loud alarm).
Family and personal messages never put their words in an alert: only "who" and "urgent".
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import channels as ch
from app.assistant import wa_brain as brain
from app.assistant import wa_flow as flow
from app.assistant.channels import platforms, telegram, wake
from app.core.config import settings
from app.models.wa import InboxCommand, WaContact

logger = logging.getLogger(__name__)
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
    return "আজকের অ্যালার্ট-সীমা শেষ"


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
            "WhatsApp-এর বার্তা সার্ভারে (webhook) আসে বলে সেগুলো নিরাপদ।")


async def fcm_enabled(db: AsyncSession) -> bool:
    """Phase 10b switch (local default OFF; read via the existing settings accessor)."""
    raw = await flow._get_val(db, FCM_SETTING_KEY)
    return (raw or "").strip() == "1" if raw else FCM_ENABLED_DEFAULT


async def send_fcm_wake(db: AsyncSession, *, title: str, body: str, data: dict[str, str] | None = None) -> dict[str, Any]:
    """Phase 10b: server-side FCM high-priority wake-up for the phone (Doze/App Standby
    cannot stop a high-priority FCM message). OFF by default and degrades gracefully at
    every missing piece — no credentials, no device token, or no google-auth library all
    return a reason instead of raising or sending anything. The app-side receiver is a
    separate (app) change; the phone's FCM token is expected in the paired device's
    meta["fcm_token"]. Never raises."""
    if not await fcm_enabled(db):
        return {"ok": False, "reason": "fcm_off"}
    import os

    project_id = os.environ.get("FCM_PROJECT_ID", "").strip()
    creds_path = os.environ.get("FCM_SERVICE_ACCOUNT_JSON", "").strip()
    if not project_id or not creds_path:
        return {"ok": False, "reason": "fcm_not_configured"}
    from sqlalchemy import select

    from app.models.wa import InboxDevice

    rows = (await db.execute(select(InboxDevice).where(InboxDevice.revoked_at.is_(None))
                             .order_by(InboxDevice.last_seen_at.desc().nullslast()))).scalars().all()
    token = ""
    for dev in rows:
        token = str(((dev.meta or {}).get("fcm_token") or "")).strip()
        if token:
            break
    if not token:
        return {"ok": False, "reason": "fcm_no_device_token"}
    try:
        import httpx
        from google.auth.transport.requests import Request as _GARequest
        from google.oauth2 import service_account
    except ImportError:
        return {"ok": False, "reason": "fcm_auth_unavailable"}
    def _refresh_token() -> str:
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
    return {"ok": True, "message_id": str(r.json().get("name") or "")}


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
                       "why": r.body or "", "ts": r.created_at.isoformat(timespec="seconds")}) for r in rows]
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


async def _record_held(db: AsyncSession, who: str, priority: int, reason: str, contact_id: str | None = None) -> None:
    """Held alerts are durable DB rows now (notifications table, type held_alert):
    the old 30-item settings blob silently dropped the 31st alert."""
    from app.models.models import Notification

    sev = "critical" if priority <= 1 else "warning" if priority == 2 else "info"
    db.add(Notification(type=HELD_TYPE, severity=sev, title=who[:60], body=reason,
                        meta={"cid": contact_id or "", "p": priority}))
    await db.commit()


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


def _queue_owner_whatsapp(db: AsyncSession, cfg: dict[str, Any] | None, text: str) -> bool:
    """If the owner configured a personal 2nd WhatsApp number (`owner_whatsapp`), queue a phone relay command."""
    num = str((cfg or {}).get("owner_whatsapp") or "").strip()
    if not num or not text:
        return False
    db.add(InboxCommand(device_id=None, kind="owner_wa", target=num[:80], body=text[:600]))
    return True


async def relay_to_owner_whatsapp(db: AsyncSession, cfg: dict[str, Any], text: str) -> bool:
    """Explicitly send an organized update to the owner's 2nd WhatsApp number."""
    if not _queue_owner_whatsapp(db, cfg, text):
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
    tasks_open = (await db.execute(select(func.count()).select_from(WaTask).where(WaTask.is_done == False))).scalar_one()  # noqa: E712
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
    wa_ok = _queue_owner_whatsapp(db, cfg, text)
    if wa_ok:
        await db.commit()
        wake.notify()
    return {"text": text, "telegram": tg_ok, "whatsapp_queued": wa_ok}


async def send_held_digest(db: AsyncSession, cfg: dict[str, Any]) -> int:
    """Once the quiet time is over (and the daily cap has room), tell the owner ONCE what was held back.
    Skips any contact who was already answered or marked done in the meantime.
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
    active_items = [i for i in items if (not i.get("cid")) or (i["cid"] in still_waiting_ids)]
    await flow._set_val(db, HELD_KEY, json.dumps({"items": []}))
    consumed = [rid for rid, _ in held if rid is not None]
    if consumed:  # digest ran: the held alerts are dealt with, in the DB as in the blob
        from sqlalchemy import select

        from app.models.models import Notification

        for r in (await db.execute(select(Notification).where(Notification.id.in_(consumed)))).scalars().all():
            r.is_deleted = True
    if not active_items:
        await db.commit()
        return 0
    names = ", ".join(dict.fromkeys(i["who"] for i in active_items))[:300]
    text = f"⏸ {brain.bn_digits(len(active_items))}টি জরুরি বার্তা অপেক্ষায় ছিল ({active_items[-1].get('why', '')}): {names}। অ্যাপে দেখুন।"
    if telegram.configured() and settings.TELEGRAM_OWNER_ID:
        try:
            await telegram.send_text(settings.TELEGRAM_OWNER_ID, text)
        except Exception:  # noqa: BLE001
            logger.warning("held digest telegram failed", exc_info=True)
    db.add(InboxCommand(device_id=None, kind="alert", target="p2", body=text[:400]))
    _queue_owner_whatsapp(db, cfg, text)
    await db.commit()
    wake.notify()
    return len(active_items)


async def send_app_digest(db: AsyncSession) -> bool:
    """The phone app's own morning summary (Settings: "প্রতিদিন সারাংশ"): who is waiting and which confirmed tasks are due.

    Goes to the owner only (Telegram + the phone's alert list). Family and private chats appear by name only, never with their words.
    Returns True when something was sent (nothing waiting and nothing due = no message).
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
    tasks = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.due_at.isnot(None), WaTask.source != assignments.PROPOSED,  # noqa: E712
                                                   WaTask.due_at <= now + timedelta(days=1)).order_by(WaTask.due_at).limit(20))).scalars().all()
    if not waiting and not tasks:
        return False
    n = brain.bn_digits
    lines = [f"☀ সকালের সারাংশ: {n(len(waiting))} জন উত্তরের অপেক্ষায় (জরুরি {n(len(urgent))} জন), আজকের/মেয়াদোত্তীর্ণ কাজ {n(len(tasks))}টি।"]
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
                "waiting": [{"name": c.name or c.phone} for c in waiting],
                "promises": [{"title": t.title} for t in tasks],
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
    db.add(InboxCommand(device_id=None, kind="alert", target="p3", body=text[:400]))
    try:
        if app_cfg is None:
            from app.assistant import wa_config as wcfg

            app_cfg = await wcfg.load_config(db, scope="app")
        _queue_owner_whatsapp(db, app_cfg, text)
    except Exception:  # noqa: BLE001
        pass
    await db.commit()
    wake.notify()
    return True


async def push_owner(db: AsyncSession, cfg: dict[str, Any], contact: WaContact, d: "brain.Decision", label: str | None = None) -> bool:
    """Send the alert if the limits allow. Returns True when something was sent."""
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
        try:  # Master Plan §10 (Round 2): the prayer quiet window — during prayer only priority-1
            # breaks through; everything else is held and summarised afterwards, never dropped.
            from app.assistant.master_plan import prayer as _prayer
            from app.assistant.master_plan import switches as _mp_switches

            if _mp_switches.is_on("prayer_mode", cfg) and d.priority > 1 and _prayer.current_period(now).get("in_prayer"):
                await _record_held(db, who, d.priority, "নামাজের সময়", str(contact.id))
                return False
        except Exception:  # noqa: BLE001 — the prayer window must never break alerting
            pass
        why = await block_reason(db, cfg, d.priority, now)
        if why:
            await _record_held(db, who, d.priority, why, str(contact.id))  # held, not lost: shown in the app and summarised once the quiet time ends
            return False
        label = label or flow.PRIO_LABEL.get(d.priority, "")
        if contact.is_family:
            text = f"👪 পরিবার · {who} — {label or 'বার্তা'} (ভেতরের কথা এখানে নেই, অ্যাপে দেখুন)"
        else:
            text = f"{ch.icon(contact.channel)} {ch.label(contact.channel)} · {who} · {label}" + (f"\n{d.summary[:200]}" if d.summary else "")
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
        db.add(InboxCommand(device_id=None, kind="alert", target=target, body=text[:400], msg_id=contact.id))  # alerts: msg_id = the CONTACT, so a tap opens that chat
        _queue_owner_whatsapp(db, cfg, text)
        today = now.strftime("%Y-%m-%d")
        await flow._set_val(db, "inbox_alerts", f"{today}:{await _count_today(db, today) + 1}")
        await db.commit()
        wake.notify()
        return True
    except Exception:  # noqa: BLE001
        logger.exception("push_owner failed")
        await db.rollback()
        return False
