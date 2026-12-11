"""Master Plan §21 + §13.4 + §12 + §19.4 runtime store & execution helpers.

Uses existing `Setting` JSON rows only (zero DB schema migrations):
* mp_scheduled_jobs   — §21 voice-scheduled outbound calls / WhatsApp follow-ups
* mp_audit_chain      — §19.4 tamper-evident HMAC-SHA256 audit chain
* mp_last_knock_at    — §13.4 dynamic "Knock on the Door" throttle
* mp_rule_graduations — §12.3 3-tier rule graduation (recall -> pinned -> hook)
* mp_style_fingerprint — §12.1 cached micro-style metrics from owner messages
"""
from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_brain as brain
from app.core.config import settings
from app.models.models import Setting
from app.models.wa import WaContact, WaMessage, WaTask

logger = logging.getLogger(__name__)

JOBS_KEY = "mp_scheduled_jobs"
AUDIT_KEY = "mp_audit_chain"
KNOCK_KEY = "mp_last_knock_at"
GRAD_KEY = "mp_rule_graduations"
FP_KEY = "mp_style_fingerprint"
LAST_CRON_KEY = "mp_last_cron_at"

_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


async def _get_json(db: AsyncSession, key: str, default: Any) -> Any:
    row = (await db.execute(select(Setting).where(Setting.key == key, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712
    if not row or not row.value:
        return default
    try:
        return json.loads(row.value)
    except ValueError:
        return default


async def _set_json(db: AsyncSession, key: str, value: Any, desc: str = "মাস্টার প্ল্যান ডেটা") -> None:
    payload = json.dumps(value, ensure_ascii=False)
    row = (await db.execute(select(Setting).where(Setting.key == key))).scalar_one_or_none()
    if row:
        row.value, row.is_deleted = payload, False
    else:
        db.add(Setting(key=key, value=payload, data_type="json", is_secret=False, is_editable=False, description=desc))


# ── §21: Voice-scheduled time parsing (Asia/Dhaka) ───────────────────────────

# An EXPLICIT time expression only — a bare number is never a time. Before
# this, the first number in the text won ("2 জনকে কাল কল করো" scheduled
# 02:00). Accepted: 10:30 / ৫টা / 10am / "at 5" / a part-of-day word with a
# number ("সকাল ১০"). Anything else → None: the caller must ask the owner
# for a time instead of inventing one.
_TIME_EXPLICIT = re.compile(
    r"(\d{1,2})\s*[:.]\s*(\d{2})"  # 10:30
    r"|(\d{1,2})\s*(?:টায়|টায়|টা|am|pm)"  # ৫টা / 10am
    r"|\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b"  # at 5 / at 5pm
    r"|(?:সকাল|দুপুর|বিকাল|বিকেল|সন্ধ্যা|রাত|ভোর|morning|afternoon|evening|night)\s+(\d{1,2})(?::(\d{2}))?",  # সকাল ১০
    re.I,
)
_PART_WORDS = ("দুপুর", "বিকাল", "বিকেল", "সন্ধ্যা", "রাত")


def parse_schedule_time_dhaka(text: str, now: datetime | None = None) -> datetime | None:
    """Parse natural Bangla/Banglish/English schedule phrases into Asia/Dhaka datetime.

    Examples: "কাল সকাল ১০টায়", "আগামীকাল 10:30", "আজ বিকেল ৫টা", "tomorrow 10am".
    Returns None when the text names no explicit time — no invented default:
    a job must never be scheduled for a guessed hour.
    """
    base = (now or brain.now_dhaka()).astimezone(brain.DHAKA)
    t = (text or "").translate(_BN_DIGITS).lower()

    day_offset = 0
    if any(w in t for w in ("পরশু", "day after tomorrow")):
        day_offset = 2
    elif any(w in t for w in ("আগামীকাল", "আগামিকাল", "কালকে", "কাইল", "tomorrow", "tmrw")) or re.search(r"(?<![ঀ-৿])কাল(?![ঀ-৿])", t):
        day_offset = 1

    m = _TIME_EXPLICIT.search(t)
    if not m:
        return None
    if m.group(1) is not None:  # HH:MM
        hour, minute = int(m.group(1)), int(m.group(2))
    elif m.group(3) is not None:  # Nটা / N am|pm
        hour, minute = int(m.group(3)), 0
    elif m.group(4) is not None:  # at N[:MM] [am|pm]
        hour, minute = int(m.group(4)), int(m.group(5) or 0)
    else:  # part-of-day word + number
        hour, minute = int(m.group(7)), int(m.group(8) or 0)
    if minute >= 60:
        minute = 0
    is_pm = ("pm" in t or any(w in t for w in _PART_WORDS)) and hour < 12
    is_am = ("am" in t or any(w in t for w in ("সকাল", "ভোর"))) and hour == 12
    if is_pm and not (any(w in t for w in ("দুপুর",)) and hour == 12):
        hour += 12
    elif is_am:
        hour = 0
    hour = max(0, min(23, hour))

    target = (base + timedelta(days=day_offset)).replace(hour=hour, minute=minute, second=0, microsecond=0)
    if day_offset == 0 and target <= base:
        target += timedelta(days=1)
    return target


async def schedule_job(
    db: AsyncSession,
    *,
    contact_id: str | None,
    name: str,
    phone: str,
    when_dt: datetime,
    message: str,
    channel: str = "auto",
) -> dict[str, Any]:
    """Create one durable scheduled call/WhatsApp job with idempotency key (§21.2)."""
    from app.assistant.master_plan import live_call

    when_dhaka = when_dt.astimezone(brain.DHAKA)
    when_iso = when_dhaka.isoformat(timespec="minutes")
    idem = live_call.idempotency_key(phone or name, when_iso, message[:80])
    jobs: list[dict[str, Any]] = await _get_json(db, JOBS_KEY, [])
    existing = next((j for j in jobs if j.get("idempotency_key") == idem and j.get("status") != "cancelled"), None)
    if existing:
        return existing
    job = {
        "id": str(uuid.uuid4())[:10],
        "idempotency_key": idem,
        "contact_id": contact_id or "",
        "name": (name or phone)[:80],
        "phone": (phone or "")[:60],
        "channel": channel if channel in ("call", "whatsapp", "auto") else "auto",
        "when_iso": when_iso,
        "message": message.strip()[:500],
        "attempts": 0,
        "status": "pending",
        "result": "",
        "created_at": brain.now_dhaka().isoformat(timespec="seconds"),
    }
    jobs.insert(0, job)
    await _set_json(db, JOBS_KEY, jobs[:100], "নির্ধারিত কল ও ফলো-আপ তালিকা")
    await db.commit()
    return job


async def list_jobs(db: AsyncSession) -> list[dict[str, Any]]:
    jobs = await _get_json(db, JOBS_KEY, [])
    return jobs if isinstance(jobs, list) else []


async def cancel_job(db: AsyncSession, job_id: str) -> bool:
    jobs = await list_jobs(db)
    changed = False
    for j in jobs:
        if j.get("id") == job_id and j.get("status") in ("pending", "paused_quiet"):
            j["status"] = "cancelled"
            j["result"] = "মালিক বাতিল করেছেন"
            changed = True
    if changed:
        await _set_json(db, JOBS_KEY, jobs[:100])
        await db.commit()
    return changed


async def run_due_jobs(db: AsyncSession, now: datetime, cfg: dict[str, Any]) -> int:
    """Execute due scheduled outbound calls/WhatsApps from 1-minute cron (§21.2–§21.3)."""
    from app.assistant import wa_config as wcfg
    from app.assistant.channels import alerts, telegram
    from app.assistant.master_plan import live_call, switches
    from app.core.config import settings as core_settings

    if not wcfg.is_active(cfg):
        return 0
    jobs = await list_jobs(db)
    if not jobs:
        return 0
    now_dhaka = now.astimezone(brain.DHAKA)
    secrets = await wcfg.get_call_secrets(db)
    call_ready = live_call.ready(cfg, secrets)
    processed = 0
    changed = False

    for j in jobs:
        if j.get("status") not in ("pending", "paused_quiet"):
            continue
        due = brain._parse_dt(j.get("when_iso"))
        if not due or due > now_dhaka:
            continue
        if not live_call.quiet_hours_ok(now_dhaka) and j.get("channel") in ("call", "auto"):
            # Never dial clients during night quiet hours (23:00-08:00 Dhaka)
            next_8am = now_dhaka.replace(hour=8, minute=5, second=0, microsecond=0)
            if next_8am <= now_dhaka:
                next_8am += timedelta(days=1)
            j["when_iso"] = next_8am.isoformat(timespec="minutes")
            j["status"] = "paused_quiet"
            j["result"] = "রাতের নীরব সময় (২৩:০০–০৮:০০) — সকাল ০৮:০৫-এ সরানো হয়েছে"
            changed = True
            continue

        j["attempts"] = int(j.get("attempts") or 0) + 1
        want_call = j.get("channel") in ("call", "auto") and switches.is_on("scheduled_outbound", cfg) and call_ready["switch_on"] and call_ready["env_ready"]
        done = False
        if want_call and j.get("phone"):
            room = f"scheduled-{j['id']}"
            res = await live_call.create_outbound_call(j["phone"], room, cfg=cfg, secrets=secrets)
            if res.get("ok"):
                j["status"] = "done"
                j["result"] = "লাইভ কল সংযুক্ত হয়েছে (LiveKit SIP)"
                done = True
            else:
                plan = live_call.amd_fallback_plan("no_answer", j["attempts"] - 1)
                if plan["action"] == "retry":
                    j["when_iso"] = (now_dhaka + timedelta(minutes=int(plan["after_minutes"]))).isoformat(timespec="minutes")
                    j["status"] = "pending"
                    j["result"] = f"কল যায়নি ({res.get('reason')}) — ১৫ মিনিট পর আবার"
                else:
                    want_call = False  # fall through to WhatsApp/phone message fallback
        if not done and not want_call:
            # Fallback to WhatsApp / phone reply queue if contact exists
            cid = j.get("contact_id")
            contact = None
            if cid:
                try:
                    contact = await db.get(WaContact, uuid.UUID(cid))
                except ValueError:
                    contact = None
            if contact is not None:
                from app.assistant import privacy, wa_flow

                raw_body = j["message"]
                stored_body = privacy.seal(raw_body) if privacy.is_private(contact) else raw_body
                msg = WaMessage(
                    contact_id=contact.id,
                    direction="out",
                    kind="text",
                    body=stored_body,
                    reason="scheduled_job",
                    status="queued",
                    send_after=now,
                    meta={"via": "scheduled_job", "job_id": j["id"]},
                )
                db.add(msg)
                await db.flush()
                ok = await wa_flow.deliver(db, msg.id)
                j["status"] = "done" if (ok or msg.status in ("sending", "sent")) else "failed"
                j["result"] = "WhatsApp/ফোন বার্তায় পাঠানো হয়েছে" if j["status"] == "done" else (msg.error or "পাঠানো যায়নি")
            else:
                j["status"] = "failed"
                j["result"] = "লাইভ কল চালু নেই ও কন্টাক্ট মেলেনি"

        processed += 1
        changed = True
        if telegram.configured() and core_settings.TELEGRAM_OWNER_ID:
            try:
                await telegram.send_text(
                    core_settings.TELEGRAM_OWNER_ID,
                    f"📅 নির্ধারিত কাজ ({j['name']}): {j['result']}\nবার্তা: {j['message'][:120]}",
                )
            except Exception:  # noqa: BLE001
                pass

    if changed:
        await _set_json(db, JOBS_KEY, jobs[:100])
        await db.commit()
    return processed


# ── §19.4: Tamper-evident Audit Chain persistence ────────────────────────────

async def record_audit(db: AsyncSession, event: str, detail: str, cfg: dict[str, Any] | None = None) -> dict[str, Any] | None:
    from app.assistant.master_plan import security_guard, switches

    if not switches.is_on("hash_chain_audit", cfg):
        return None
    entries: list[dict[str, Any]] = await _get_json(db, AUDIT_KEY, [])
    if not isinstance(entries, list):
        entries = []
    chain = security_guard.AuditChain(settings.SECRET_KEY)
    # Keep verification consistent on a bounded ring buffer by resetting cleanly if sliced
    entry = chain.append(entries, event[:60], detail[:200])
    await _set_json(db, AUDIT_KEY, entries[-100:], "অপরিবর্তনীয় HMAC অডিট চেইন")
    return entry


async def read_audit(db: AsyncSession) -> dict[str, Any]:
    from app.assistant.master_plan import security_guard

    entries: list[dict[str, Any]] = await _get_json(db, AUDIT_KEY, [])
    if not isinstance(entries, list):
        entries = []
    # For ring-sliced lists whose seq[0] > 1, verify consecutive link hashes starting from entries[0]["prev"]
    chain = security_guard.AuditChain(settings.SECRET_KEY)
    verified = True
    if entries:
        prev = entries[0].get("prev", "GENESIS")
        for e in entries:
            if e.get("prev") != prev or e.get("hash") != chain._mac(prev, f"{e.get('event')}|{e.get('detail')}"):
                verified = False
                break
            prev = e["hash"]
    return {"verified": verified, "total": len(entries), "entries": list(reversed(entries[-30:]))}


# ── §13.4: Dynamic "Knock on the Door" in cron ───────────────────────────────

async def maybe_knock(db: AsyncSession, now: datetime, cfg: dict[str, Any]) -> dict[str, Any] | None:
    from app.assistant.channels import telegram
    from app.assistant.master_plan import memory_crm, switches

    if not switches.is_on("knock_mode", cfg):
        return None
    last_raw = await _get_json(db, KNOCK_KEY, "")
    last_dt = brain._parse_dt(last_raw) if isinstance(last_raw, str) else None
    waiting = (await db.execute(
        select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_blocked == False)  # noqa: E712
        .order_by(WaContact.priority, WaContact.last_inbound_at.desc().nullslast()).limit(10)
    )).scalars().all()
    pending = [
        {"title": f"{c.name or c.phone} অপেক্ষায় ({c.unread}টি)", "priority": int(c.priority or 5),
         "at": c.last_inbound_at.isoformat() if c.last_inbound_at else ""}
        for c in waiting
    ]
    res = memory_crm.knock(now.astimezone(brain.DHAKA), pending, last_dt)
    if not res:
        return None
    await _set_json(db, KNOCK_KEY, now.isoformat(timespec="seconds"))
    await db.commit()
    if telegram.configured() and settings.TELEGRAM_OWNER_ID:
        try:
            await telegram.send_text(settings.TELEGRAM_OWNER_ID, f"🚪 {res['item']['title']} (মোট অপেক্ষায় {res['waiting']}টি)")
        except Exception:  # noqa: BLE001
            pass
    return res


# ── §12.1 + §12.3: Cached micro-style fingerprint & rule graduation ──────────

async def record_rule_graduation(db: AsyncSession, topic: str) -> str:
    from app.assistant.master_plan import style_engine

    counts: dict[str, int] = await _get_json(db, GRAD_KEY, {})
    if not isinstance(counts, dict):
        counts = {}
    tier = style_engine.graduate(counts, (topic or "style")[:60])
    await _set_json(db, GRAD_KEY, counts, "৩-ধাপের নিয়ম শিক্ষা")
    await db.commit()
    return tier


async def cached_fingerprint(db: AsyncSession) -> dict[str, Any] | None:
    from app.assistant.master_plan import style_engine

    cached = await _get_json(db, FP_KEY, None)
    now = brain.now_dhaka()
    if isinstance(cached, dict) and cached.get("at"):
        at = brain._parse_dt(cached["at"])
        if at and (now - at) < timedelta(hours=6):
            return cached.get("fp")
    rows = (await db.execute(
        select(WaMessage.body).where(WaMessage.direction == "out", WaMessage.reason.in_(("owner", "manual")))
        .order_by(WaMessage.created_at.desc()).limit(60)
    )).scalars().all()
    fp = style_engine.fingerprint([str(r) for r in rows if r])
    await _set_json(db, FP_KEY, {"at": now.isoformat(timespec="seconds"), "fp": fp}, "লেখার আঙুলের ছাপ")
    return fp
