"""Sumon's personal WhatsApp assistant — Meta webhook (public) + admin panel API (super admin only).

Public:  GET/POST /wa/webhook (Meta verifies with a token; every POST is checked against the app secret),
         GET /wa/cron (cron-job.org, every minute: sends delayed replies, morning summary, clean-up).
Admin:   /admin/wa/* — settings, contacts/inbox, notes, tasks, simulator, learning, report, setup.
Nothing happens until the owner switches the assistant on in the panel.
"""
from __future__ import annotations

import json

import hashlib
import hmac
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import f0 as f0_mod
from app.assistant import followup as followup_mod
from app.assistant import history_import
from app.assistant import wa_coexist as coexist
from app.assistant import owner_memory as owner_memory_mod
from app.assistant import task_details
from app.assistant import identity, memory, presence, privacy, relationship
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow as flow
from app.assistant import wa_send
from app.assistant.channels import alerts as alerts_mod
from app.assistant.channels import wake
from app.assistant.channels import platforms
from app.core.config import settings
from app.core.database import get_db
from app.core.device_auth import owner_or_device
from app.core.rate_limit import rate_limit
from app.core.security import require_role
from app.models.models import ActivityLog, Notification
from app.models.wa import WaContact, WaMessage, WaNote, WaTask
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["whatsapp-assistant"])
OWNER = "wa.manage"
MAX_HOOK_BYTES = 5_000_000  # normal payloads are a few KB; a phone-app history sync can carry thousands of messages
META_SAMPLE_PHONE_ID = "123456123"  # the id inside Meta's dashboard "Send to My Server" sample  # held only by super_admin ("*") — these are private chats


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _api_base() -> str:
    return (os.environ.get("BACKUP_API_URL") or settings.FRONTEND_URL).rstrip("/")  # this server's own public address


def cron_token() -> str:
    return hmac.new(settings.SECRET_KEY.encode(), b"wa-cron", hashlib.sha256).hexdigest()[:32]


_NO_ADMIN = uuid.UUID(int=0)


def _audit(db: AsyncSession, admin_id: str, action: str, entity_id: uuid.UUID | None = None, values: dict | None = None) -> None:
    """Owner action trail. F-09 (restoration 2026-12-15): F0 / Telegram call these handlers directly with a placeholder
    id ("000…0", "f0"); activity_logs.admin_id is a foreign key to admin_users, so such a row made the whole action fail
    on Postgres (e.g. "স্প্যাম মোছো" from F0). Those calls are logged instead — the action itself always completes."""
    try:
        aid = uuid.UUID(str(admin_id))
    except (ValueError, TypeError):
        aid = _NO_ADMIN
    if aid == _NO_ADMIN:
        logging.getLogger(__name__).info("owner action via F0/Telegram: %s %s", action, values or "")
        return
    db.add(ActivityLog(admin_id=aid, action=action, entity_type="wa_assistant", entity_id=entity_id, new_values=values))


# WhatsApp Cloud API webhook (verify/receive) deleted 2026-11-07: owner dropped the Cloud API


@router.get("/wa/cron", response_model=ApiResponse, dependencies=[Depends(rate_limit("wa-cron", 30, 60))])
async def cron(token: str = Query(default="", max_length=64), db: AsyncSession = Depends(get_db)):
    """cron-job.org, every minute."""
    if not hmac.compare_digest(token, cron_token()):
        raise HTTPException(status_code=403, detail="forbidden")
    try:
        from app.core.service_health import mark_cron

        await mark_cron(db, "wa")
    except Exception:  # noqa: BLE001 — bookkeeping must never block the work
        await db.rollback()
    return ApiResponse(data=await flow.run_cron(db))


# ── shapes ──────────────────────────────────────────────────────────────────────

def _iso(d: datetime | None) -> str | None:
    return d.isoformat() if d else None


def _aw(d: datetime | None) -> datetime | None:
    """SQLite returns naive datetimes; Postgres returns aware ones. Normalise so Python-side comparisons never crash."""
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


def _ago_bn(d: datetime | None) -> str:
    if not d:
        return ""
    dt = d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    secs = max(0, int((_now() - dt).total_seconds()))
    n = brain.bn_digits
    if secs < 60:
        return "এইমাত্র"
    mins = secs // 60
    if mins < 60:
        return f"{n(mins)} মিনিট আগে"
    hrs = mins // 60
    if hrs < 24:
        return f"{n(hrs)} ঘণ্টা আগে"
    days = hrs // 24
    return f"{n(days)} দিন আগে"


# Owner 2026-12-16: the two WhatsApps are always named apart — ~90% of the work comes through the
# business number (WhatsApp Business app + this system on one number = "Co Existence").
WA_BUSINESS = "WhatsApp Business"  # #66: label only — the coexistence link itself is unchanged
WA_PERSONAL = "WhatsApp Personal"


def _source_bn(c: WaContact) -> str:
    ch = c.channel or "whatsapp"
    raw_phone = (c.phone or "").strip()
    p = raw_phone.lower()
    # Extract the actual sender identifier (email address, phone number, or handle)
    parts = raw_phone.split(":")
    ident = parts[-1].strip() if len(parts) >= 2 else raw_phone
    # Don't repeat if ident is identical to name and has no digits/@
    show_ident = ident if ("@" in ident or any(d.isdigit() for d in ident)) else ""
    if ch == "notif":
        if "whatsapp.w4b" in p:
            app_lbl = WA_BUSINESS
        elif "whatsapp" in p:
            app_lbl = WA_PERSONAL
        elif "orca" in p or "mlite" in p:
            app_lbl = "Messenger"
        elif "telegram" in p:
            app_lbl = "Telegram"
        elif "instagram" in p:
            app_lbl = "Instagram"
        elif "gmail" in p or ".gm" in p:
            app_lbl = "Gmail"
        else:
            app_lbl = "ফোন অ্যাপ"
        return f"{app_lbl} · {show_ident}" if show_ident else app_lbl
    base = {"whatsapp": WA_BUSINESS, "telegram": "Telegram", "sms": "SMS", "email": "Gmail / ইমেইল", "webhook": "ওয়েব"}.get(ch, ch)
    return f"{base} · {show_ident}" if show_ident else base


def _learned_lang(c: WaContact) -> str | None:
    from app.assistant.master_plan.dialect import learned_language

    return learned_language(c.profile) or None


def _contact(c: WaContact, preview: str | None = None, draft_id: Any = None, draft_body: str | None = None) -> dict[str, Any]:
    window_left = None
    if c.last_inbound_at:
        window_left = max(0, int((c.last_inbound_at + flow.WINDOW - _now()).total_seconds() // 60))
    raw_prev = (privacy.unseal(preview) or "")[:120]
    purpose = (c.need or c.summary or "").strip()[:140]
    if not purpose and raw_prev:
        if "মিসড কল" in raw_prev:
            purpose = "কল করেছিলেন, ধরা হয়নি — দরকার হলে ফিরতি কল দিন"  # #59: say what happened, not "দেখুন"
        else:
            from app.assistant import draft_writer as dw
            pat = dw.read_pattern(raw_prev)
            # A generic "কিছু জানাচ্ছে / প্রশ্ন করছে" hides the newest message; the card then shows that message itself.
            purpose = "" if pat.kind in ("statement", "question") else pat.label
    return {"id": str(c.id), "channel": c.channel or "whatsapp", "category": c.category, "tags": c.tags or [], "phone": c.phone, "name": c.name, "calls_him": c.calls_him, "relation": c.relation, "gender": c.gender,
            "mode": c.mode, "engine": brain.contact_engine(c), "is_vip": c.is_vip, "is_family": c.is_family, "is_blocked": c.is_blocked, "state": c.state,
            "hold_until": _iso(c.hold_until), "priority": c.priority, "need": c.need, "summary": c.summary, "profile": c.profile,
            "unread": c.unread, "lang": c.lang, "lang_learned": _learned_lang(c), "last_message_at": _iso(c.last_message_at), "window_minutes_left": window_left,
            "ago": _ago_bn(c.last_message_at), "source_label": _source_bn(c), "purpose": purpose,
            "preview": raw_prev,
            "draft_id": str(draft_id) if draft_id else None,
            "draft_body": (privacy.unseal(draft_body) or "")[:160] if draft_body else None}


def _tag(m: WaMessage) -> str | None:
    """A small label for special messages and transparent reply-origin badge (Cloud AI / Local LLM / Brain rules / Combined)."""
    meta = m.meta or {}
    if meta.get("revoked"):
        return "মুছে ফেলা হয়েছে"
    if meta.get("edited"):
        return "এডিট করা হয়েছে"
    if m.status == "imported":
        return "পুরনো চ্যাট"
    if m.direction == "out" and (m.reason or "") not in ("", "owner", "manual") and meta.get("delivery") != "manual":
        src = str(meta.get("source") or "").lower()
        eng = str(meta.get("engine") or "").lower()
        ai_on = bool(meta.get("ai"))
        if src in ("local_llm", "on_phone", "local"):
            return "সহকারী লিখেছে (ফোনের AI)"
        if ai_on and (eng == "combined" or src == "combined"):
            return "সহকারী লিখেছে (AI-এর সাহায্যে)"
        if ai_on or src in ("ai", "cloud"):
            return "সহকারী লিখেছে (AI)"
        if src == "minimal_ack":
            return "সহকারী: অপেক্ষার বার্তা"
        if src in ("rules", "brain", "faq", "pattern") or eng in ("rules", "brain") or (m.reason or "") in (
            "salam", "ask1", "ask2", "ask3", "ask4", "thanks", "unknown", "urgent", "voice", "media_ack", "hold_ack",
        ):
            return "সহকারী: তৈরি উত্তর"
        return "সহকারী"
    return None


def _w5(raw: Any) -> dict[str, str] | None:
    if not raw:
        return None
    try:
        data = json.loads(privacy.unseal(raw) or "")
        return {k: str(v) for k, v in data.items() if v} if isinstance(data, dict) else None
    except (ValueError, TypeError):
        return None


# Owner request 2026-12-16: every incoming message says which app it came from (shown under the bubble).
_APP_NAMES: tuple[tuple[str, str], ...] = (
    ("whatsapp.w4b", WA_BUSINESS), ("whatsapp", WA_PERSONAL), ("orca", "Messenger"), ("mlite", "Messenger Lite"),
    ("katana", "Facebook"), ("facebook", "Facebook"), ("imoim", "imo"), ("imo", "imo"), ("viber", "Viber"),
    ("telegram", "Telegram"), ("instagram", "Instagram"), ("gm", "Gmail"), ("gmail", "Gmail"), ("email", "ই-মেইল"),
    ("skype", "Skype"), ("teams", "Teams"), ("linkedin", "LinkedIn"), ("botim", "Botim"), ("signal", "Signal"),
    ("mms", "SMS"), ("messaging", "SMS"), ("dialer", "ফোন কল"), ("telecom", "ফোন কল"),
)
_CHANNEL_NAMES = {"whatsapp": WA_BUSINESS, "telegram": "Telegram", "sms": "SMS", "email": "ই-মেইল", "webhook": "ওয়েবসাইট",
                  "device": "ফোন"}


def app_label(channel: str | None, meta: dict[str, Any] | None, kind: str | None = None) -> str:
    """Plain name of the app a message came from: WhatsApp, Messenger, imo, SMS, ফোন কল …"""
    meta = meta or {}
    if kind == "call" or meta.get("call"):
        pkg = str(meta.get("app") or "").lower()
        for needle, name in _APP_NAMES:
            if needle in pkg and name not in ("SMS", "ফোন কল"):
                return f"{name} কল"
        return "ফোন কল"
    pkg = str(meta.get("app") or "").lower()
    if pkg:
        for needle, name in _APP_NAMES:
            if needle in pkg.split(".")[-1] or (needle in pkg and len(needle) > 3):
                return name
    return _CHANNEL_NAMES.get(channel or "whatsapp", "") or ("ফোনের অ্যাপ" if channel == "notif" else "")


def _message(m: WaMessage) -> dict[str, Any]:
    meta = m.meta or {}
    return {"source": app_label(getattr(m, "channel", None), meta, getattr(m, "kind", None)) if getattr(m, "direction", None) == "in" else None,"id": str(m.id), "wa_id": m.wa_id, "direction": m.direction, "kind": m.kind, "body": privacy.unseal(m.body), "transcript": _heard(m, meta), "status": m.status,
            "reason": m.reason, "delivery": m.delivery, "error": m.error, "feedback": m.feedback, "created_at": _iso(m.created_at),
            "send_after": _iso(m.send_after), "note": meta.get("note"), "ai": meta.get("ai"), "tag": _tag(m),
            "held_reason": meta.get("held_reason"), "decision": meta.get("decision"), "stale": bool(meta.get("stale")), "gist": privacy.unseal(meta.get("gist")) if meta.get("gist") else None, "w5": _w5(meta.get("w5")),
            "media_id": meta.get("media_id"), "reaction": meta.get("reaction"),
            # মিডিয়ার মেয়াদ/ধরন/আকার — meta-তেই আগে থেকে আছে (schema বদল নয়);
            # অ্যাপ এগুলো দিয়ে মেয়াদ-শেষ অবস্থা আগেই সৎভাবে দেখাতে পারে।
            # A file kept on Cloudinary never runs out: no expiry, so the app still offers to play it.
            "media_expires_at": None if meta.get("media_archive") else meta.get("media_expires_at"),
            "media_mime": meta.get("media_mime"), "media_size": meta.get("media_size"),
            "voice_duration_sec": meta.get("voice_duration_sec"),
            "transcribe_skipped": meta.get("transcribe_skipped"),
            "transcribe_error": meta.get("transcribe_error"),
            "audio_sent": bool(meta.get("audio_sent"))}  # #67: the reply also went as a voice note


def _heard(m: WaMessage, meta: dict[str, Any]) -> str | None:
    """The written-out words of a voice note. Older rows kept the failure reason as the transcript (#64): that is not
    the person's words, so it is sent as transcribe_error only."""
    text = privacy.unseal(m.transcript)
    if text and meta.get("transcribe_error") and text.strip() == str(meta.get("transcribe_error")).strip():
        return None
    return text


async def _get_contact(db: AsyncSession, cid: uuid.UUID) -> WaContact:
    c = await db.get(WaContact, cid)
    if not c:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    return c


# ── settings / setup ────────────────────────────────────────────────────────────

class ConfigIn(BaseModel):
    config: dict[str, Any]


@router.get("/admin/wa/config", response_model=ApiResponse)
async def get_config(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    from app.assistant import media_store  # read-only flag for the app's private-vault card (no secret is returned)

    return ApiResponse(data={"config": await wcfg.load_config(db, force=True), "status_now": brain.current_status(await wcfg.load_config(db)),
                             "vault": {"family_store_separate": media_store.family_configured()}})


@router.put("/admin/wa/config", response_model=ApiResponse)
async def put_config(body: ConfigIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    before = await wcfg.load_config(db, force=True)
    preview = wcfg.deep_merge(before, wcfg.sanitize(body.config, wcfg.DEFAULT_CONFIG))
    if preview["readiness"].get("target") not in ("test", "main"):
        raise HTTPException(status_code=400, detail="নম্বরের ধরন ‘পরীক্ষার’ বা ‘মূল’ হতে হবে")
    problem = wcfg.readiness_problem(preview)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    # Unified single-owner server (F-03): every saved choice applies to WhatsApp Business (web) and the app alike.
    cfg = await wcfg.save_config_all(db, body.config)
    changed = [k for k in cfg if cfg[k] != before.get(k)]
    _audit(db, admin_id, "wa_config", values={"changed": changed})
    await db.commit()
    return ApiResponse(data={"config": cfg, "status_now": brain.current_status(cfg)}, message="সংরক্ষণ হয়েছে")


# Owner 2026-12-22: "the app must be fully autonomous". One tap turns every switch that decides
# whether the assistant really answers on its own: master on, emergency stop off, auto replies,
# AI on, AI may read and hear family/personal chats. Both scopes (F-03), audited like any save.
FULL_AUTO_PATCH: dict[str, Any] = {
    "enabled": True, "mode": "auto", "master_plan": {"emergency_stop": False},
    "ai": {"enabled": True, "family_ai": True, "private_voice": True},
}


def full_auto_patch(cfg: dict[str, Any]) -> dict[str, Any]:
    """FULL_AUTO_PATCH plus: a "শুধু জরুরি" (auto_level low) role holds every non-urgent reply for the
    owner, whatever the other switches say — so it is taken off. Every other role stays as it is."""
    roles = {str(r.get("id")): r for r in wcfg._role_list(cfg)}
    ids = wcfg.active_role_ids(cfg)
    keep = [i for i in ids if str((roles.get(i) or {}).get("auto_level") or "balanced") != "low"]
    if keep == ids:
        return dict(FULL_AUTO_PATCH)
    if not keep:
        keep = [i for i in ("personal_secretary", "shop_manager") if i in roles] or [next(iter(roles))]
    return {**FULL_AUTO_PATCH, "active_roles": keep}


@router.post("/admin/wa/full-auto", response_model=ApiResponse)
async def full_auto(db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    before = await wcfg.load_config(db, force=True)
    patch = full_auto_patch(before)
    cfg = await wcfg.save_config_all(db, patch)
    changed = [k for k in cfg if cfg[k] != before.get(k)]
    _audit(db, admin_id, "wa_full_auto", values={"changed": changed})
    await db.commit()
    return ApiResponse(data={"config": cfg, "active": wcfg.is_active(cfg)}, message="সহকারী এখন পুরোপুরি নিজে চলছে")


@router.post("/admin/wa/config/reset", response_model=ApiResponse)
async def reset_config(section: str = Query(max_length=40), db: AsyncSession = Depends(get_db), admin_id: str = Depends(require_role(OWNER))):
    try:
        cfg = await wcfg.reset_section(db, section)
    except KeyError:
        raise HTTPException(status_code=400, detail="এই অংশ চেনা যায়নি")
    _audit(db, admin_id, "wa_config_reset", values={"section": section})
    await db.commit()
    return ApiResponse(data={"config": cfg}, message="আগের ডিফল্টে ফেরানো হয়েছে")


class AlignIn(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=60)
    source: str = Field(default="app", pattern="^(app|web)$")


@router.get("/admin/wa/config/scope-diff", response_model=ApiResponse)
async def config_scope_diff(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """F-03 / task 10 (read-only): which settings differ between WhatsApp Business and the rest of the app."""
    diff = await wcfg.scope_differences(db)
    return ApiResponse(data={"count": len(diff), "items": diff},
                       message="সব সেটিংস মিলে আছে" if not diff else f"{len(diff)}টি সেটিং দুই জায়গায় আলাদা")


@router.post("/admin/wa/config/align", response_model=ApiResponse)
async def config_align(body: AlignIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """F-03 / task 10: copy the settings the owner picked from one side to the other (owner decision 4)."""
    done = await wcfg.align_scopes(db, [k[:40] for k in body.keys], body.source)
    _audit(db, admin_id, "wa_config_align", values={"keys": done, "source": body.source})
    await db.commit()
    return ApiResponse(data={"aligned": done}, message=f"{len(done)}টি সেটিং দুই জায়গায় এক করা হলো" if done else "কিছু বদলানোর দরকার হয়নি")


# WhatsApp Cloud API removed (owner decision 2026-11-07): setup route deleted


# WhatsApp Cloud API removed (owner decision 2026-11-07): health route deleted


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    contact_id: uuid.UUID | None = None


class SuggestIn(BaseModel):
    instruction: str = Field(default="", max_length=300)
    tone: str = Field(default="auto", max_length=10)  # auto | short | warm | formal
    avoid: list[str] = Field(default_factory=list, max_length=3)  # drafts the owner rejected ("আরেকটি লিখুন")
    variant: int = Field(default=0, ge=0, le=50)


@router.post("/admin/wa/ask", response_model=ApiResponse, dependencies=[Depends(rate_limit("wa-ai", 40, 300))])
async def ask_ai(body: AskIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner's AI helper: answers from a short summary of his own messages and tasks (read-only)."""
    from app.assistant import ai_hub, wa_ai

    try:
        return ApiResponse(data={"answer": await wa_ai.ask(db, body.question.strip(), body.contact_id)})
    except ai_hub.HubError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message_bn)


@router.post("/admin/wa/contacts/{cid}/suggest", response_model=ApiResponse, dependencies=[Depends(rate_limit("wa-ai", 40, 300))])
async def suggest(cid: uuid.UUID, body: SuggestIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """A draft reply for one person, written for the owner to read, change and send himself."""
    from app.assistant import ai_hub, wa_ai

    try:
        return ApiResponse(data=await wa_ai.suggest_reply(db, cid, body.instruction.strip(), body.tone, [a[:600] for a in body.avoid], body.variant))
    except LookupError:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    except ai_hub.HubError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message_bn)


# WhatsApp Cloud API removed (owner decision 2026-11-07): events route deleted


# Cloud API secrets / webhook binding helpers deleted 2026-11-07


# ── overview / inbox ────────────────────────────────────────────────────────────

@router.get("/admin/wa/overview", response_model=ApiResponse)
async def overview(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    cfg = await wcfg.load_config(db)
    now = _now()
    # three queries (one per table) instead of eight: conditional counts
    waiting_c = (WaContact.unread > 0) & (WaContact.state != "done") & WaContact.category.is_distinct_from("spam") & (WaContact.is_blocked == False) \
        & platforms.visible_condition(cfg, WaContact)  # noqa: E712 — blocked people and paused platforms never count as waiting
    waiting, urgent = (await db.execute(select(
        func.count().filter(waiting_c), func.count().filter(waiting_c & WaContact.priority.in_((1, 2, 4)))).select_from(WaContact))).one()
    # the same chats the inbox lists: a paused platform's old drafts are not counted where they cannot be opened
    shown_ids = select(WaContact.id).where(platforms.visible_condition(cfg, WaContact))
    drafts, queued, failed = (await db.execute(select(
        func.count().filter(WaMessage.status == "draft"), func.count().filter(WaMessage.status == "queued"),
        func.count().filter((WaMessage.status == "failed") & (WaMessage.created_at >= now - timedelta(days=1)))).select_from(WaMessage)
        .where(WaMessage.status.in_(("draft", "queued", "failed")), WaMessage.contact_id.in_(shown_ids)))).one()
    tasks_open, tasks_late = (await db.execute(select(
        func.count(), func.count().filter(WaTask.due_at.isnot(None) & (WaTask.due_at < now) & WaTask.source.is_distinct_from("proposed"))).select_from(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned"))).one()  # noqa: E712  # #2/#17: a proposal is not late
    closing = (await db.execute(select(WaContact).where(
        platforms.visible_condition(cfg, WaContact), WaContact.unread > 0, WaContact.state != "done", WaContact.last_inbound_at != None,  # noqa: E711
        WaContact.last_inbound_at < now - timedelta(hours=20), WaContact.last_inbound_at > now - timedelta(hours=24)).limit(10))).scalars().all()
    creds = await wcfg.get_secrets(db)
    # sent today (Dhaka day), AI status, and why drafts are held — counts and
    # rule labels only, never message text.
    day_start = now.astimezone(brain.DHAKA).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
    sent_today = (await db.execute(select(func.count()).select_from(WaMessage).where(
        WaMessage.direction == "out", WaMessage.status == "sent", WaMessage.sent_at >= day_start,
        WaMessage.reason.is_(None) | ~WaMessage.reason.in_(("owner", "owner_voice"))))).scalar_one()  # #57: the assistant's own, like the morning brief
    held_reasons: dict[str, int] = {}
    # No row cap: the reasons must add up to the `drafts` count above — the
    # old LIMIT 200 silently dropped reasons past 200, so the breakdown never
    # matched the count the app showed next to it.
    for (meta,) in (await db.execute(select(WaMessage.meta).where(
            WaMessage.direction == "out", WaMessage.status == "draft", WaMessage.contact_id.in_(shown_ids)))).all():
        reason = str((meta or {}).get("held_reason") or (meta or {}).get("rule") or "").strip()
        held_reasons[reason or "কারণ লেখা নেই"] = held_reasons.get(reason or "কারণ লেখা নেই", 0) + 1
    ai_cfg = cfg.get("ai") or {}
    ai_connected = False
    try:
        from app.assistant import ai_hub

        ai_connected = bool(await ai_hub.has_connections(db))
    except Exception:  # noqa: BLE001 — status must never break the overview
        ai_connected = False
    # Held alerts: count and list come from the SAME active list, so Home can
    # never show "157 held" above an empty list again. urgent_total counts
    # distinct people (urgent-priority OR held), never the same person twice.
    active_held = await alerts_mod.active_held_alerts(db)
    held_ids = [uuid.UUID(i["contact_id"]) for i in active_held if i.get("contact_id")]
    urgent_total = urgent
    if held_ids:
        urgent_total = (await db.execute(select(func.count()).select_from(WaContact).where(
            waiting_c & (WaContact.priority.in_((1, 2, 4)) | WaContact.id.in_(held_ids))))).scalar_one()
    return ApiResponse(data={
        "enabled": cfg["enabled"], "active": wcfg.is_active(cfg),
        "emergency_stop": bool((cfg.get("master_plan") or {}).get("emergency_stop")),
        "mode": cfg["mode"], "status_now": brain.current_status(cfg), "connected": wa_send.ready(creds),
        "waiting": waiting, "urgent": urgent, "urgent_total": urgent_total, "drafts": drafts, "queued": queued, "failed_24h": failed,
        "sent_today": sent_today,
        "ai": {"enabled": bool(ai_cfg.get("enabled")), "connected": ai_connected, "voice": bool(ai_cfg.get("voice")),
               "family_ai": bool(ai_cfg.get("family_ai"))},
        "urgent_only_role": any(str(r.get("auto_level") or "") == "low" for r in wcfg.active_role_objs(cfg)),
        "held": {"count": drafts, "reasons": held_reasons},
        "tasks_open": tasks_open, "tasks_late": tasks_late, "window_closing": [_contact(c) for c in closing],
        "presence": await presence.summary(db),
        "alerts_held": {"count": len(active_held), "items": active_held[-5:]},
        "recent_auto": await _recent_auto(db, day_start),
    })


async def _recent_auto(db: AsyncSession, day_start: datetime) -> list[dict[str, Any]]:
    """#45/#50 (owner 2026-12-22): Home shows what the assistant itself sent today — ONE row per person (owner: "একক
    ব্যক্তির একাধিক হবে না"), newest person first: who, the latest reply and when, how many today, and the chat to open
    (tap = all the detail). A private chat shows only "ব্যক্তিগত উত্তর". The owner's own answers are not here."""
    try:
        rows = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id).where(
            WaMessage.direction == "out", WaMessage.status == "sent", WaMessage.sent_at >= day_start,
            WaMessage.reason.is_(None) | ~WaMessage.reason.in_(("owner", "owner_voice")))
            .order_by(WaMessage.sent_at.desc()).limit(200))).all()
    except Exception:  # noqa: BLE001 — Home must never break on this list
        return []
    out: list[dict[str, Any]] = []
    seen: dict[str, dict[str, Any]] = {}
    for m, c in rows:  # newest first, so the first row of a person is his latest reply
        name = c.name or c.phone.split(":", 1)[-1]
        key = " ".join(name.lower().split())  # the same person on two numbers/channels is still one row
        if key in seen:
            seen[key]["count"] += 1
            continue
        if len(out) >= 5:
            continue
        private = privacy.is_private(c)
        text = "" if private else (privacy.unseal(m.body) or privacy.unseal(m.transcript) or "")
        row = {"contact_id": str(c.id), "name": name, "at": _iso(m.sent_at), "count": 1,
               "text": (text[:160] if text else ("ব্যক্তিগত উত্তর (লেখা সুরক্ষিত)" if private else "")),
               "voice": m.kind == "audio", "reason": m.reason}
        seen[key] = row
        out.append(row)
    return out


@router.get("/admin/wa/held-alerts", response_model=ApiResponse)
async def held_alerts_list(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The real held-alerts list: one entry per contact still waiting, P5
    digest-only alerts included. Count == len(items) by construction, so the
    Home card and this list can never disagree. Names only, never text."""
    active = await alerts_mod.active_held_alerts(db)
    return ApiResponse(data={"count": len(active), "items": active})


@router.get("/admin/wa/pending", response_model=ApiResponse)
async def pending_work(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """One honest "what still needs me" list: waiting people, held alerts,
    drafts, failed replies (24h) and open tasks — with counts. Held data
    comes from the SAME active_held_alerts() list as /held-alerts, so the
    two can never disagree. Long-overdue tasks (3+ days past due) are
    flagged, never silently dropped. Abandoned tasks are counted separately
    and never listed as open. Read-only: nothing is confirmed or closed here."""
    now = _now()
    day_ago = now - timedelta(days=1)
    cfg = await wcfg.load_config(db)
    waiting_c = (WaContact.unread > 0) & (WaContact.state != "done") & WaContact.category.is_distinct_from("spam") \
        & platforms.visible_condition(cfg, WaContact)  # a paused platform's chats are kept but not shown (plan §8)
    waiting, urgent = (await db.execute(select(
        func.count().filter(waiting_c), func.count().filter(waiting_c & WaContact.priority.in_((1, 2, 4)))).select_from(WaContact))).one()
    waiting_rows = (await db.execute(select(WaContact).where(waiting_c).order_by(WaContact.priority, WaContact.last_message_at.desc().nullslast()).limit(30))).scalars().all()
    active_held = await alerts_mod.active_held_alerts(db)
    drafts_rows = (await db.execute(select(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "draft")
                                    .order_by(WaMessage.created_at.desc()).limit(30))).scalars().all()
    failed_rows = (await db.execute(select(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "failed", WaMessage.created_at >= day_ago)
                                    .order_by(WaMessage.created_at.desc()).limit(30))).scalars().all()
    queued = (await db.execute(select(func.count()).select_from(WaMessage).where(WaMessage.status == "queued"))).scalar_one()
    open_tasks = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned")  # noqa: E712
                                   .order_by(WaTask.due_at.asc().nullslast(), WaTask.created_at.desc()).limit(50))).scalars().all()
    tasks_abandoned = (await db.execute(select(func.count()).select_from(WaTask).where(WaTask.source == "abandoned"))).scalar_one()
    suggestions = (await db.execute(select(Notification).where(Notification.type == flow.TASK_MAYBE_DONE_TYPE, Notification.is_deleted == False,  # noqa: E712
                                                               Notification.created_at >= now - timedelta(days=7))
                                    .order_by(Notification.created_at.desc()).limit(10))).scalars().all()
    # names for the message rows (one query, no text beyond the owner's own draft preview)
    msg_cids = {m.contact_id for m in drafts_rows + failed_rows if m.contact_id}
    names = {c.id: (c.name or (c.phone or "").split(":", 1)[-1]) for c in
             (await db.execute(select(WaContact).where(WaContact.id.in_(msg_cids)))).scalars().all()} if msg_cids else {}
    tasks_late = [t for t in open_tasks if t.due_at and _aw(t.due_at) < now and t.source != "proposed"]  # #26: proposals are not late
    tasks_long = [t for t in tasks_late if _aw(t.due_at) < now - timedelta(days=3)]
    tasks_proposed = [t for t in open_tasks if t.source == "proposed"]
    items: list[dict[str, Any]] = []
    for m in failed_rows:
        items.append({"kind": "failed", "id": str(m.id), "contact_id": str(m.contact_id) if m.contact_id else None,
                      "title": names.get(m.contact_id, ""), "detail": (m.error or "পাঠানো যায়নি")[:120],
                      "priority": None, "due_at": None, "created_at": _iso(m.created_at),
                      "late": False, "long_overdue": False, "proposed": False, "unread": None})
    for c in waiting_rows:
        items.append({"kind": "waiting", "id": str(c.id), "contact_id": str(c.id),
                      "title": c.name or (c.phone or "").split(":", 1)[-1], "detail": (c.need or c.summary or "")[:120],
                      "priority": c.priority, "due_at": None, "created_at": _iso(c.last_message_at),
                      "late": False, "long_overdue": False, "proposed": False, "unread": c.unread})
    for h in active_held:
        items.append({"kind": "held", "id": str(h.get("contact_id") or ""), "contact_id": h.get("contact_id"),
                      "title": h.get("name") or h.get("who") or "", "detail": str(h.get("why") or "")[:120],
                      "priority": h.get("p") or h.get("priority"), "due_at": None, "created_at": h.get("ts"),
                      "late": False, "long_overdue": False, "proposed": False, "unread": h.get("unread")})
    for m in drafts_rows:
        items.append({"kind": "draft", "id": str(m.id), "contact_id": str(m.contact_id) if m.contact_id else None,
                      "title": names.get(m.contact_id, ""), "detail": (privacy.unseal(m.body) or "")[:120],
                      "priority": None, "due_at": None, "created_at": _iso(m.created_at),
                      "late": False, "long_overdue": False, "proposed": False, "unread": None})
    for t in sorted(open_tasks, key=lambda x: (0 if (x.due_at and _aw(x.due_at) < now) else 1, _aw(x.due_at) or datetime.max.replace(tzinfo=timezone.utc))):
        items.append({"kind": "task", "id": str(t.id), "contact_id": str(t.contact_id) if t.contact_id else None,
                      "title": t.title, "detail": names.get(t.contact_id, "") if t.contact_id else "",
                      "priority": None, "due_at": _iso(t.due_at), "created_at": _iso(t.created_at),
                      "late": bool(t.due_at and _aw(t.due_at) < now), "long_overdue": bool(t.due_at and _aw(t.due_at) < now - timedelta(days=3)),
                      "proposed": t.source == "proposed", "unread": None})
    for n in suggestions:
        items.append({"kind": "suggestion", "id": str(n.id), "contact_id": str((n.meta or {}).get("contact_id") or "") or None,
                      "title": n.title, "detail": (n.body or "")[:200],
                      "priority": None, "due_at": None, "created_at": _iso(n.created_at),
                      "late": False, "long_overdue": False, "proposed": False, "unread": None})
    # B-3 (2026-12-16): the lists above are capped for the screen; the COUNTS are real database counts, so this page
    # and the home page ("বাকি কাজ") can never disagree again.
    _open_t = (WaTask.is_done == False, WaTask.source != "abandoned")  # noqa: E712
    n_drafts = (await db.execute(select(func.count()).select_from(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "draft"))).scalar_one()
    n_failed = (await db.execute(select(func.count()).select_from(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "failed",
                                                                                   WaMessage.created_at >= day_ago))).scalar_one()
    n_open = (await db.execute(select(func.count()).select_from(WaTask).where(*_open_t))).scalar_one()
    n_proposed = (await db.execute(select(func.count()).select_from(WaTask).where(WaTask.is_done == False, WaTask.source == "proposed"))).scalar_one()  # noqa: E712
    n_late = (await db.execute(select(func.count()).select_from(WaTask).where(*_open_t, WaTask.due_at.isnot(None), WaTask.due_at < now))).scalar_one()
    n_long = (await db.execute(select(func.count()).select_from(WaTask).where(*_open_t, WaTask.due_at.isnot(None),
                                                                               WaTask.due_at < now - timedelta(days=3)))).scalar_one()
    counts = {"waiting": waiting, "urgent": urgent, "held": len(active_held), "drafts": n_drafts, "queued": queued,
              "failed_24h": n_failed, "tasks_open": n_open, "tasks_proposed": n_proposed,
              "tasks_late": n_late, "tasks_long_overdue": n_long, "tasks_abandoned": tasks_abandoned,
              "suggestions": len(suggestions),
              # held people are (almost always) already inside "waiting", so they are not added again here.
              "total": waiting + n_drafts + n_failed + n_open + len(suggestions)}
    return ApiResponse(data={"counts": counts, "items": items})


@router.post("/admin/wa/spam/clear", response_model=ApiResponse)
async def clear_spam(db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """The owner empties the spam folder now (it also empties itself after 3 days). Family and VIP are never touched; a person
    with notes or tasks keeps the row (only the messages go)."""
    ids = [r[0] for r in (await db.execute(select(WaContact.id).where(WaContact.category == "spam", WaContact.is_family == False, WaContact.is_vip == False))).all()]  # noqa: E712
    if not ids:
        return ApiResponse(data={"messages": 0, "people": 0}, message="স্প্যাম ফোল্ডার খালি")
    gone = (await db.execute(delete(WaMessage).where(WaMessage.contact_id.in_(ids)))).rowcount or 0
    keep = {r[0] for r in (await db.execute(select(WaNote.contact_id).where(WaNote.contact_id.in_(ids)))).all()} | \
           {r[0] for r in (await db.execute(select(WaTask.contact_id).where(WaTask.contact_id.in_(ids)))).all()}
    drop = [i for i in ids if i not in keep]
    if drop:
        await db.execute(delete(WaContact).where(WaContact.id.in_(drop)))
    if keep:
        await db.execute(update(WaContact).where(WaContact.id.in_(list(keep))).values(unread=0))
    _audit(db, admin_id, "wa_spam_clear", None, {"messages": gone, "people": len(drop)})
    await db.commit()
    return ApiResponse(data={"messages": gone, "people": len(drop)}, message=f"স্প্যাম মুছে ফেলা হলো: {gone}টি বার্তা")


@router.get("/admin/wa/contacts", response_model=ApiResponse)
async def contacts(view: str = Query("all", max_length=20), q: str = Query("", max_length=60), page: int = Query(1, ge=1, le=500),
                   src: str = Query("", max_length=300),
                   db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    preview = select(func.coalesce(WaMessage.transcript, WaMessage.body)).where(WaMessage.contact_id == WaContact.id) \
        .order_by(WaMessage.created_at.desc()).limit(1).scalar_subquery()
    draft_id_sub = select(WaMessage.id).where(WaMessage.contact_id == WaContact.id, WaMessage.direction == "out", WaMessage.status == "draft") \
        .order_by(WaMessage.created_at.desc()).limit(1).scalar_subquery()
    draft_body_sub = select(WaMessage.body).where(WaMessage.contact_id == WaContact.id, WaMessage.direction == "out", WaMessage.status == "draft") \
        .order_by(WaMessage.created_at.desc()).limit(1).scalar_subquery()
    stmt = select(WaContact, preview, draft_id_sub, draft_body_sub)
    # Plan §8 (owner 2026-12-17): only switched-on platforms appear; a paused one's chats stay saved and come back when switched on
    stmt = stmt.where(platforms.visible_condition(await wcfg.load_config(db), WaContact))
    if view not in ("spam", "blocked"):
        stmt = stmt.where(WaContact.category.is_distinct_from("spam"))  # spam lives only in its own folder
    if view == "urgent":
        stmt = stmt.where(WaContact.unread > 0, WaContact.state != "done", WaContact.priority.in_((1, 2, 4)))
    elif view == "held":  # people with a still-waiting held alert — same active list as /held-alerts, P5 included
        held_ids = [uuid.UUID(i["contact_id"]) for i in await alerts_mod.active_held_alerts(db) if i.get("contact_id")]
        stmt = stmt.where(WaContact.id.in_(held_ids)) if held_ids else stmt.where(WaContact.unread < 0)
    elif view == "waiting":
        stmt = stmt.where(WaContact.unread > 0, WaContact.state != "done")
    elif view == "owner":
        stmt = stmt.where(WaContact.state == "owner")
    elif view == "done":
        stmt = stmt.where(WaContact.state == "done")
    elif view == "drafts":  # people with a reply waiting for the owner's approval
        stmt = stmt.where(WaContact.id.in_(select(WaMessage.contact_id).where(WaMessage.status == "draft")))
    elif view == "failed":  # people whose reply could not be sent in the last day: the "N replies failed" warning opens this
        stmt = stmt.where(WaContact.id.in_(select(WaMessage.contact_id).where(WaMessage.status == "failed", WaMessage.created_at >= _now() - timedelta(days=1))))
    elif view == "blocked":
        stmt = stmt.where(WaContact.is_blocked == True)  # noqa: E712
    elif view == "family":
        stmt = stmt.where(or_(WaContact.is_family == True, WaContact.category == "family"))  # noqa: E712
    elif view in ("business", "partner", "office", "service", "relative", "friend", "personal", "social", "finance", "medical", "religious", "official", "expat", "spam"):
        stmt = stmt.where(WaContact.category == view)
    elif view == "vip":
        stmt = stmt.where(WaContact.is_vip == True)  # noqa: E712
    elif view == "work":  # business: people asking about new work
        stmt = stmt.where(WaContact.priority == 3, WaContact.state != "done")
    # One module = one or more sources: a channel ("telegram") or one phone app's chats ("notif:com.whatsapp").
    tokens = [t.strip() for t in src.split(",") if t.strip()][:12]
    if tokens:
        conds = []
        for t in tokens:
            if t.startswith("notif:"):
                conds.append(WaContact.phone.like(f"{t.replace('%', '').replace('_', '')}:%"))
            else:
                conds.append(WaContact.channel == t)
        stmt = stmt.where(or_(*conds))
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(WaContact.name.ilike(like), WaContact.phone.like(like), WaContact.need.ilike(like)))
    total = (await db.execute(select(func.count()).select_from(stmt.order_by(None).subquery()))).scalar_one()
    order = (
        ((WaContact.unread > 0).desc(), WaContact.priority, WaContact.last_message_at.desc().nullslast())
        if view == "urgent"
        else (WaContact.last_message_at.desc().nullslast(), (WaContact.unread > 0).desc(), WaContact.priority)
    )
    rows = (await db.execute(stmt.order_by(*order).offset((page - 1) * 30).limit(30))).all()
    # Owner wish চ-১৪ (restoration 2026-12-15): ONE row per human. Contacts linked to the same person (WhatsApp Business,
    # SMS, Gmail, calls, Telegram…) collapse into the newest one; unread is the sum, and the row says every channel.
    pmap: dict[Any, Any] = {}
    try:
        from app.assistant import identity as _identity

        if await _identity.column_ready(db):
            pmap = await _identity.person_map(db)
    except Exception:  # noqa: BLE001 — linking is a bonus; the plain list always works
        pmap = {}
    items: list[dict[str, Any]] = []
    seen_person: set[Any] = set()
    for c, p, did, dbody in rows:
        person = pmap.get(c.id)
        if person is not None and person in seen_person:
            continue  # this human is already shown by his newest channel
        item = _contact(c, p, did, dbody)
        if person is not None:
            seen_person.add(person)
            linked_ids = [k for k, v in pmap.items() if v == person]
            if len(linked_ids) > 1:
                linked = (await db.execute(select(WaContact).where(WaContact.id.in_(linked_ids)))).scalars().all()
                item["unread"] = sum(int(x.unread or 0) for x in linked)
                item["source_label"] = " · ".join(dict.fromkeys(_source_bn(x).split(" · ")[0] for x in linked))
                item["linked_count"] = len(linked)
        items.append(item)
    return ApiResponse(data={"items": items, "total": total, "page": page})


@router.get("/admin/wa/contacts/{cid}", response_model=ApiResponse)
async def contact_detail(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    # Restoration phase 5 (F-24, owner wish চ-১৪): ONE chat per human. Messages from every channel this person is linked
    # on (WhatsApp Business, SMS, calls, Gmail, Telegram…) appear together, each saying where it came from.
    try:
        from app.assistant import identity as _identity

        ids = list(await _identity.person_contact_ids(db, c)) or [cid]
    except Exception:  # noqa: BLE001 — linking is a bonus; the person's own chat always shows
        ids = [cid]
    # Owner 2026-12-22: no mixing — a linked chat on another app adds only its CALLS here (he called), never its texts.
    _own = or_(WaMessage.contact_id == cid, WaMessage.kind == "call") if len(ids) > 1 else WaMessage.contact_id == cid
    msgs = (await db.execute(select(WaMessage).where(WaMessage.contact_id.in_(ids), _own).order_by(WaMessage.created_at.desc()).limit(120))).scalars().all()
    via: dict[Any, str] = {}
    if len(ids) > 1:
        for other in (await db.execute(select(WaContact).where(WaContact.id.in_(ids)))).scalars().all():
            via[other.id] = _source_bn(other)
            if other.unread and other.id != cid:
                other.unread = 0
    notes = (await db.execute(select(WaNote).where(WaNote.contact_id.in_(ids)).order_by(WaNote.created_at.desc()).limit(30))).scalars().all()
    tasks = (await db.execute(select(WaTask).where(WaTask.contact_id.in_(ids)).order_by(WaTask.is_done, WaTask.due_at.asc().nullslast()).limit(30))).scalars().all()
    if c.unread or via:
        c.unread = 0
        await db.commit()

    def _msg(m: WaMessage) -> dict[str, Any]:
        out = _message(m)
        if via:  # only when more than one channel is joined: the note line tells where this message came from
            label = via.get(m.contact_id, "")
            out["via"] = label
            out["note"] = f"{label}{' · ' + out['note'] if out.get('note') else ''}" if label else out.get("note")
        return out

    return ApiResponse(data={
        "contact": _contact(c), "messages": [_msg(m) for m in reversed(msgs)],
        "linked_channels": sorted(set(via.values())),
        "notes": [{"id": str(n.id), "text": n.text, "until": _iso(n.until), "is_active": n.is_active} for n in notes],
        "tasks": [{"id": str(t.id), "title": t.title, "due_at": _iso(t.due_at), "is_done": t.is_done, "source": t.source} for t in tasks]})


class TagIn(BaseModel):
    label: str = Field(min_length=1, max_length=40)
    value: str = Field(default="", max_length=200)
    important: bool = False


class ContactPatch(BaseModel):
    tags: list[TagIn] | None = Field(default=None, max_length=12)
    name: str | None = Field(default=None, max_length=120)
    calls_him: str | None = Field(default=None, max_length=40)
    relation: str | None = Field(default=None, max_length=40)
    gender: str | None = Field(default=None, pattern="^(male|female|unknown)?$")
    mode: str | None = Field(default=None, pattern="^(inherit|auto|draft|notify|telegram)$")
    engine: str | None = Field(default=None, pattern="^(combined|ai|rules|brain|telegram)$")  # Phase 5: per-contact engine, stored in profile["engine"]
    is_vip: bool | None = None
    is_family: bool | None = None
    is_blocked: bool | None = None
    state: str | None = Field(default=None, pattern="^(assistant|owner|done)$")
    category: str | None = Field(default=None, pattern="^(business|partner|office|service|family|relative|friend|personal|social|finance|medical|religious|official|expat|spam)?$")


@router.patch("/admin/wa/contacts/{cid}", response_model=ApiResponse)
async def patch_contact(cid: uuid.UUID, body: ContactPatch, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    data = body.model_dump(exclude_unset=True)
    if "engine" in data:  # not a column: merge into profile JSON (no schema change)
        eng = data.pop("engine")
        if eng is not None:
            c.profile = {**(c.profile or {}), "engine": eng}
    if "tags" in data:
        data["tags"] = [{"label": t["label"].strip(), "value": t["value"].strip(), "important": bool(t["important"])} for t in (data["tags"] or []) if t["label"].strip()]
    for k, v in data.items():
        setattr(c, k, v)
    if privacy.is_private(c):
        await privacy.seal_contact_messages(db, c.id)
    if data.get("state") == "owner":  # the owner chose "আমি নিজে দেখব" on purpose: the long hold, no "running chat" question
        c.hold_until = _now() + timedelta(hours=int((await wcfg.load_config(db)).get("hold_hours", 12)))
        c.profile = {k: v for k, v in (c.profile or {}).items() if k not in ("quiet_window", "quiet_asked")}
    elif "state" in data:
        c.hold_until = None
        c.profile = {k: v for k, v in (c.profile or {}).items() if k not in ("quiet_window", "quiet_asked")}
        if data["state"] == "done":
            c.unread = 0
    if data.get("state") in ("done", "owner"):
        await alerts_mod.clear_held_for_contact(db, c)
    _audit(db, admin_id, "wa_contact", c.id, {k: v for k, v in data.items() if k != "name"})
    await db.commit()
    return ApiResponse(data=_contact(c), message="সংরক্ষণ হয়েছে")


# ── per-person profile card (Phase 1/3) ───────────────────────────────────────
# The app's profile card (routes/profile.tsx) reads these fields from the TOP
# level of WaContact.profile — lang, tone, reply_length, address,
# sensitive_topics, reply_timing — and saves them here. The same values are
# also synced into the teach backend's settings store (va_person_profiles,
# wa_teach.save_person_profile) so "শেখাও" sees the same preferences; that
# sync is best-effort — the contact's own profile is the source of truth and
# must never fail because of it. No politics anywhere: the app already blocks
# it client-side, the server refuses it again here.

PROFILE_SENSITIVE_TOPICS = ("money", "religion", "family", "health", "personal")
_PROFILE_POLITICS_WORDS = ("রাজনীতি", "politics", "political", "দল", "ভোট", "নির্বাচন")
_PROFILE_KEYS = ("lang", "tone", "reply_length", "address", "sensitive_topics", "reply_timing")


class ProfilePatch(BaseModel):
    lang: str | None = Field(default=None, pattern="^(bn|sylheti|en)$")
    tone: str | None = Field(default=None, pattern="^(auto|short|warm|formal)$")
    reply_length: str | None = Field(default=None, pattern="^(short|medium|detailed)$")
    reply_timing: str | None = Field(default=None, pattern="^(now|normal|later)$")
    address: str | None = Field(default=None, max_length=80)
    sensitive_topics: list[str] | None = Field(default=None, max_length=10)


def _profile_view(c: WaContact) -> dict[str, Any]:
    """The profile fields exactly as the app's card reads them back."""
    prof = c.profile or {}
    return {k: prof[k] for k in _PROFILE_KEYS if k in prof}


def _profile_has_politics(text: str) -> bool:
    import re as _re

    t = (text or "").lower()
    if any(w in t for w in ("রাজনীতি", "politics", "political", "ভোট", "নির্বাচন")):
        return True
    return bool(_re.search(r"(?:^|[^\w\u0980-\u09FF])দল(?:$|[^\w\u0980-\u09FF])", t))


@router.patch("/admin/wa/contacts/{cid}/profile", response_model=ApiResponse)
async def patch_contact_profile(cid: uuid.UUID, body: ProfilePatch, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Save one person's profile card. Only the six app fields are stored;
    unknown keys can never be smuggled in (Pydantic drops nothing silently —
    the model only has these fields)."""
    c = await _get_contact(db, cid)
    data = body.model_dump(exclude_unset=True)
    if not data:
        return ApiResponse(data={"contact_id": str(c.id), "profile": _profile_view(c)}, message="কিছু বদলানো হয়নি")
    topics = data.get("sensitive_topics")
    if topics is not None:
        topics = [str(t).strip()[:40] for t in topics]
        unknown = [t for t in topics if t not in PROFILE_SENSITIVE_TOPICS]
        if unknown:
            raise HTTPException(status_code=400, detail=f"অচেনা সংবেদনশীল বিষয়: {', '.join(unknown)}")
        data["sensitive_topics"] = topics
    if data.get("address") is not None:
        data["address"] = str(data["address"]).strip()
    if (data.get("address") and _profile_has_politics(data["address"])) or any(_profile_has_politics(t) for t in (topics or [])):
        raise HTTPException(status_code=400, detail="রাজনৈতিক বিষয় সহকারী কখনো মনে রাখে না")
    c.profile = {**(c.profile or {}), **data}
    _audit(db, admin_id, "wa_contact_profile", c.id, {"fields": sorted(data)})
    await db.commit()
    try:  # best-effort sync into the teach backend's store (its own commit)
        from app.assistant import wa_teach as teach

        await teach.save_person_profile(db, str(c.id), {
            target: data[source] for target, source in
            (("language", "lang"), ("tone", "tone"), ("style", "reply_length"),
             ("timing", "reply_timing"), ("address", "address"),
             ("sensitive_topics", "sensitive_topics")) if source in data})
    except Exception:  # noqa: BLE001 — the contact's own profile is already saved above
        pass
    return ApiResponse(data={"contact_id": str(c.id), "profile": _profile_view(c)}, message="তথ্য সংরক্ষণ হয়েছে")


@router.delete("/admin/wa/contacts/{cid}", response_model=ApiResponse)
async def erase_contact(cid: uuid.UUID, db: AsyncSession = Depends(get_db), admin_id: str = Depends(require_role(OWNER))):
    c = await _get_contact(db, cid)
    _audit(db, admin_id, "wa_contact_erase", c.id)
    await db.delete(c)  # messages and notes go with it (ON DELETE CASCADE)
    await db.commit()
    return ApiResponse(data={"ok": True}, message="এই ব্যক্তির সব তথ্য মুছে ফেলা হয়েছে")


# ── replies ─────────────────────────────────────────────────────────────────────

class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=3000)


@router.post("/admin/wa/contacts/{cid}/reply", response_model=ApiResponse)
async def owner_reply(cid: uuid.UUID, body: TextIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    raw_text = body.text.strip()
    stored_body = privacy.seal(raw_text) if privacy.is_private(c) else raw_text
    m = WaMessage(contact_id=c.id, direction="out", kind="text", body=stored_body, reason="owner", status="queued", send_after=_now())
    db.add(m)
    # he wrote his own answer: the assistant's waiting draft is no longer needed (kept in the thread, never deleted)
    for d in (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out",
                                                       WaMessage.status == "draft"))).scalars().all():
        d.status = "discarded"
        d.meta = {**(d.meta if isinstance(d.meta, dict) else {}), "discarded_why": "owner_replied"}
    c.unread = 0
    coexist.start_owner_quiet(c, await wcfg.load_config(db), _now())  # #77: short, renewed per owner reply
    c.last_message_at = _now()
    await _promise_task(db, c, raw_text)
    await flow.suggest_tasks_maybe_done(db, c)  # answered them: their open tasks MIGHT be done — suggest, never auto-close
    await alerts_mod.clear_held_for_contact(db, c)
    await db.commit()
    ok = await flow.deliver(db, m.id)
    await db.refresh(m)
    return ApiResponse(data=_message(m), message="পাঠানো হয়েছে" if ok else (m.error or "পাঠানো যায়নি"))


async def _promise_task(db: AsyncSession, contact: WaContact | None, text: str | None) -> None:
    """The owner's own commitment ("কাল পাঠাব") becomes a task. Never blocks sending."""
    try:
        from app.assistant import promises
        await promises.track_promise(db, contact, text or "")
    except Exception:  # noqa: BLE001
        pass


@router.post("/admin/wa/contacts/{cid}/watching", response_model=ApiResponse)
async def owner_watching(cid: uuid.UUID, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """#77 (owner 2026-12-22): the owner has this chat open in the app, or is typing an answer. The app says so about once a
    minute; while that is fresh, a new message from this person gives him the first chance (the assistant waits, tells him,
    and takes the chat back if he does not answer). Only a time stamp is stored — nothing is sent, the chat state is unchanged."""
    c = await _get_contact(db, cid)
    c.profile = {**(c.profile or {}), "owner_watching": _now().isoformat(timespec="seconds")}
    await db.commit()
    return ApiResponse(data={"ok": True})


@router.post("/admin/wa/contacts/{cid}/sent-by-hand", response_model=ApiResponse)
async def sent_by_hand(cid: uuid.UUID, body: TextIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """The owner sent this answer himself in the chat app ("open the chat" button). Keep the thread whole: record it as sent by the
    owner, drop the assistant's waiting draft, and let the assistant step back for a while. Nothing is sent from here."""
    c = await _get_contact(db, cid)
    now = _now()
    for d in (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out", WaMessage.status.in_(("draft", "failed"))))).scalars().all():
        d.status = "discarded"
    raw_text = body.text.strip()
    stored_body = privacy.seal(raw_text) if privacy.is_private(c) else raw_text
    db.add(WaMessage(contact_id=c.id, direction="out", kind="text", body=stored_body, reason="owner", status="sent", delivery="manual",
                     sent_at=now, meta={"via": "by-hand"}))
    c.unread = 0
    coexist.start_owner_quiet(c, await wcfg.load_config(db), now)  # #77: short, renewed per owner reply
    c.last_message_at = c.last_outbound_at = now
    await _promise_task(db, c, raw_text)
    await flow.suggest_tasks_maybe_done(db, c)  # answered them himself: their open tasks MIGHT be done — suggest, never auto-close
    await alerts_mod.clear_held_for_contact(db, c)
    await db.commit()
    return ApiResponse(message="চ্যাটে লিখে রাখা হলো")


@router.post("/admin/wa/messages/{mid}/approve", response_model=ApiResponse)
async def approve(mid: uuid.UUID, body: TextIn | None = None, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    m = await db.get(WaMessage, mid)
    if not m or m.direction != "out" or m.status not in ("draft", "failed"):  # failed = "আবার পাঠান"
        raise HTTPException(status_code=404, detail="এই বার্তা আর পাঠানোর অপেক্ষায় নেই")
    c = await db.get(WaContact, m.contact_id)
    if c and (c.channel or "whatsapp") == "whatsapp" and not (c.phone or "").isdigit():
        # BSUID/username-only: approving cannot send anywhere — keep the held
        # draft (with any edit applied) instead of queueing a doomed send.
        if body and body.text.strip():
            m.body = privacy.seal(body.text.strip()) if privacy.is_private(c) else body.text.strip()
        held = "এই ব্যক্তি WhatsApp username ব্যবহার করছেন, ফোন নম্বর পাওয়া যায়নি — খসড়া ধরে রাখা হলো, সরাসরি WhatsApp-এ উত্তর দিন"
        m.status, m.error = "draft", held
        m.meta = {k: v for k, v in (m.meta or {}).items() if k != "tg_mid"}
        m.meta = {**m.meta, "held_reason": held, "bsuid_only": True}
        await db.commit()
        return ApiResponse(data=_message(m), message=held)
    is_priv = bool(c and privacy.is_private(c))
    old_draft = privacy.unseal(m.body) or ""
    edited = bool(body and body.text.strip() and body.text.strip() != old_draft.strip())
    m.error = None
    if body and body.text.strip():
        # Edited words are not the words on the Telegram card: drop the card id.
        m.meta = {k: v for k, v in (m.meta or {}).items() if k != "tg_mid"}
        m.meta = {**m.meta, "edited": True}
        raw_text = body.text.strip()
        m.body = privacy.seal(raw_text) if is_priv else raw_text
    elif is_priv and m.body:
        m.body = privacy.seal(privacy.unseal(m.body))
    final_plain = privacy.unseal(m.body) or ""
    if c and final_plain:
        try:
            _cfg = await wcfg.load_config(db)
            _inb = (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "in")
                                     .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
            _inb_txt = privacy.unseal(_inb.transcript or _inb.body) if _inb else ""
            if _inb_txt:
                async with db.begin_nested():
                    await flow.record_owner_correction(
                        db, c, _inb_txt, old_draft, final_plain,
                        "owner_corrected" if edited else "owner_approved",
                        category=c.category or "", family_ai=bool((_cfg.get("ai") or {}).get("family_ai")),
                    )
        except Exception:  # noqa: BLE001 — learning must never block approval
            pass
    if "{" in final_plain:
        # An older saved draft may still carry a raw {owner} mark — the person
        # must receive the owner's real name, never the mark itself.
        cleaned = wcfg.fill_owner_placeholders(final_plain, await wcfg.load_config(db))
        if cleaned != final_plain:
            m.body = privacy.seal(cleaned) if is_priv else cleaned
            final_plain = cleaned
    # Owner-approved marker: deliver's mode/platform/channel kill recheck must
    # not second-guess this approval (master/emergency switch still applies).
    m.meta = {**(m.meta or {}), "owner_approved": True, "owner_approved_at": _now().isoformat(timespec="seconds")}
    m.status, m.send_after = "queued", _now()
    await _promise_task(db, c, privacy.unseal(m.body))
    if c:
        c.unread = 0
        await flow.suggest_tasks_maybe_done(db, c)  # approved a reply to them: their open tasks MIGHT be done — suggest, never auto-close
        await alerts_mod.clear_held_for_contact(db, c)
    await db.commit()
    ok = await flow.deliver(db, m.id)
    await db.refresh(m)
    return ApiResponse(data=_message(m), message="পাঠানো হয়েছে" if ok else (m.error or "পাঠানো যায়নি"))


@router.post("/admin/wa/messages/{mid}/discard", response_model=ApiResponse)
async def discard(mid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    m = await db.get(WaMessage, mid)
    if not m or m.status not in ("draft", "queued"):
        raise HTTPException(status_code=404, detail="এই বার্তা আর অপেক্ষায় নেই")
    try:
        c = await db.get(WaContact, m.contact_id)
        _draft_txt = privacy.unseal(m.body) or ""
        if c and _draft_txt:
            _cfg = await wcfg.load_config(db)
            _inb = (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "in")
                                     .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
            _inb_txt = privacy.unseal(_inb.transcript or _inb.body) if _inb else ""
            if _inb_txt:
                async with db.begin_nested():
                    await flow.record_owner_correction(
                        db, c, _inb_txt, _draft_txt, _draft_txt, "telegram_reject",
                        category=c.category or "", family_ai=bool((_cfg.get("ai") or {}).get("family_ai")),
                    )
    except Exception:  # noqa: BLE001
        pass
    m.status = "discarded"
    await db.commit()
    return ApiResponse(data=_message(m), message="বাদ দেওয়া হয়েছে")


class FeedbackIn(BaseModel):
    good: bool


@router.post("/admin/wa/messages/{mid}/feedback", response_model=ApiResponse)
async def feedback(mid: uuid.UUID, body: FeedbackIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    m = await db.get(WaMessage, mid)
    if not m:
        raise HTTPException(status_code=404, detail="বার্তা পাওয়া যায়নি")
    new = 1 if body.good else -1
    changed = m.feedback != new
    m.feedback = new
    # The owner's 👍/👎 on an assistant reply teaches the brain the same way a Telegram approve/reject does:
    # 👍 stores (their message → this reply) as a good example, 👎 as a rejected one (never repeated as a model reply).
    # Only once per verdict; privacy tiers are applied inside record_owner_correction (tier 0 is never stored).
    if changed and m.direction == "out":
        try:
            c = await db.get(WaContact, m.contact_id)
            reply = privacy.unseal(m.body) or ""
            if c and reply:
                cfg = await wcfg.load_config(db)
                inb = (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "in",
                                                                WaMessage.created_at <= m.created_at)
                                        .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
                inb_txt = privacy.unseal(inb.transcript or inb.body) if inb else ""
                if inb_txt:
                    async with db.begin_nested():
                        await flow.record_owner_correction(
                            db, c, inb_txt, reply, reply, "owner_approved" if body.good else "telegram_reject",
                            category=c.category or "", family_ai=bool((cfg.get("ai") or {}).get("family_ai")),
                        )
        except Exception:  # noqa: BLE001 - the verdict itself is always saved
            pass
    await db.commit()
    return ApiResponse(data={"feedback": m.feedback})


# ── notes & tasks ───────────────────────────────────────────────────────────────

class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    until: datetime | None = None


@router.post("/admin/wa/contacts/{cid}/notes", response_model=ApiResponse)
async def add_note(cid: uuid.UUID, body: NoteIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    await _get_contact(db, cid)
    n = WaNote(contact_id=cid, text=body.text.strip(), until=body.until)
    db.add(n)
    await db.commit()
    return ApiResponse(data={"id": str(n.id)}, message="নোট রাখা হয়েছে — এই ব্যক্তি লিখলে সহকারী এটাই জানাবে")


@router.delete("/admin/wa/notes/{nid}", response_model=ApiResponse)
async def remove_note(nid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    n = await db.get(WaNote, nid)
    if n:
        await db.delete(n)
        await db.commit()
    return ApiResponse(data={"ok": True})


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    due_at: datetime | None = None
    contact_id: uuid.UUID | None = None


@router.get("/admin/wa/tasks", response_model=ApiResponse)
async def tasks(show: str = Query("open", max_length=6), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    stmt = select(WaTask, WaContact.name, WaContact.phone).outerjoin(WaContact, WaContact.id == WaTask.contact_id)
    if show == "done":  # done OR abandoned (closed without being done — shown here, never as open)
        stmt = stmt.where((WaTask.is_done == True) | (WaTask.source == "abandoned"))  # noqa: E712
    else:  # open: abandoned tasks are closed, not open work
        stmt = stmt.where(WaTask.is_done == False, WaTask.source != "abandoned")  # noqa: E712
    stmt = stmt.order_by(WaTask.due_at.asc().nullslast(), WaTask.created_at.desc()).limit(500)
    return ApiResponse(data=[{"id": str(t.id), "title": t.title, "due_at": _iso(t.due_at), "is_done": t.is_done, "source": t.source,
                              "contact_id": str(t.contact_id) if t.contact_id else None, "who": n or p, "contact_name": n,
                              "late": bool(t.due_at and not t.is_done and _aw(t.due_at) < _now()),
                              "proposed": t.source == "proposed", "abandoned": t.source == "abandoned"} for t, n, p in (await db.execute(stmt)).all()])


@router.get("/admin/wa/trust", response_model=ApiResponse)
async def trust_report(days: int = 7, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Phase 2 trust ladder: how often the assistant's replies went out unchanged, per kind of person (see trust.py)."""
    from app.assistant import trust as trust_mod
    days = max(1, min(int(days or 7), 60))
    since = _now() - timedelta(days=days)
    rows = (await db.execute(select(WaContact.category, WaMessage.status, WaMessage.meta)
                             .join(WaContact, WaContact.id == WaMessage.contact_id)
                             .where(WaMessage.direction == "out", WaMessage.created_at >= since,
                                    WaMessage.reason.isnot(None), WaMessage.reason != "owner").limit(5000))).all()
    cfg = await wcfg.load_config(db)
    auto_on = {k: bool((v or {}).get("auto")) for k, v in (cfg.get("categories") or {}).items()} if (cfg.get("enabled") and cfg.get("mode") == "auto") else {}
    data = trust_mod.summarize([(r[0], r[1], r[2]) for r in rows], auto_on)
    data.update({"days": days, "assistant_on": bool(cfg.get("enabled")), "mode": cfg.get("mode")})
    return ApiResponse(data=data)


class TrustStartIn(BaseModel):
    category: str


@router.post("/admin/wa/trust/start", response_model=ApiResponse)
async def trust_start(body: TrustStartIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner's one tap: automatic replies ON only for kinds of person that earned it; every other kind stays drafts.
    Refused unless the chosen kind is really "ready" (enough decided drafts, >= 95% unchanged)."""
    from app.assistant import trust as trust_mod
    rep = (await trust_report(days=14, db=db, _a=_a)).data
    rows = {r["category"]: r for r in rep["by_category"]}
    target = rows.get(body.category)
    if not target or not target["ready"]:
        raise HTTPException(status_code=409, detail="এই ধরনে এখনো যথেষ্ট প্রমাণ নেই — আরও কিছু খসড়া দেখে অনুমোদন করুন")
    cfg = await wcfg.load_config(db)
    cats = {k: {"auto": bool(k == body.category or (k in rows and rows[k]["ready"] and rows[k]["auto_on"]))}
            for k in (cfg.get("categories") or {})}
    cats[body.category] = {"auto": True}
    await wcfg.save_config_all(db, {"enabled": True, "mode": "auto", "categories": cats})
    await db.commit()
    on = [trust_mod.CATEGORY_BN.get(k, k) for k, v in cats.items() if v["auto"]]
    return ApiResponse(data={"auto_categories": [k for k, v in cats.items() if v["auto"]]},
                       message="সহকারী চালু — নিজে উত্তর দেবে শুধু: " + ", ".join(on) + "। বাকি সব খসড়া থাকবে।")


@router.get("/admin/wa/learned", response_model=ApiResponse)
async def learned_examples(limit: int = 60, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Phase 2 "কী শিখল": the newest examples the brain keeps (good and rejected), newest first. Private chats show no words."""
    out: list[dict[str, Any]] = []
    rows = (await db.execute(select(WaContact).where(WaContact.profile.isnot(None))
                             .order_by(WaContact.last_message_at.desc().nulls_last()).limit(400))).scalars().all()
    for c in rows:
        private = privacy.is_private(c)
        for ex in memory.examples_of(c.profile):
            out.append({"contact_id": str(c.id), "name": c.name or (c.phone or "").split(":")[-1], "id": ex.get("id"),
                        "status": ex.get("status"), "source": ex.get("source"), "at": ex.get("at"),
                        "input": "" if private else (ex.get("input_text") or "")[:200],
                        "output": "" if private else (ex.get("output_text") or "")[:300], "private": private})
    out.sort(key=lambda e: e.get("at") or "", reverse=True)
    return ApiResponse(data=out[:max(1, min(limit, 200))])


class ForgetIn(BaseModel):
    contact_id: uuid.UUID
    example_id: str


@router.post("/admin/wa/learned/forget", response_model=ApiResponse)
async def forget_example(body: ForgetIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner says "this was wrong to learn": the example is marked forgotten (never reused), not erased."""
    c = await db.get(WaContact, body.contact_id)
    if not c:
        raise HTTPException(status_code=404, detail="মানুষটি পাওয়া যায়নি")
    exs = [dict(e) for e in memory.examples_of(c.profile)]  # a fresh copy, so the JSON column really sees the change
    hit = False
    for ex in exs:
        if ex.get("id") == body.example_id and ex.get("status") != "forgotten":
            ex["status"], hit = "forgotten", True
    if not hit:
        raise HTTPException(status_code=404, detail="উদাহরণটি পাওয়া যায়নি")
    c.profile = memory._with_examples(dict(c.profile or {}), exs)
    from sqlalchemy.orm.attributes import flag_modified
    flag_modified(c, "profile")
    await db.commit()
    return ApiResponse(data={"ok": True}, message="ভুলে যাওয়া হয়েছে — আর ব্যবহার হবে না")


class CleanMachineIn(BaseModel):
    dry_run: bool = False


MACHINE_CLEANUP_KEY = "task_machine_cleanup"


class BackupSwitchIn(BaseModel):
    on: bool


async def _backup_state(db: AsyncSession) -> dict[str, Any]:
    from app.assistant.channels import telegram as tg
    await tg.ensure_loaded(db)
    raw = await flow._get_val(db, "va_backup_result")
    try:
        result = json.loads(raw) if raw else None
    except ValueError:
        result = None
    return {"on": await flow._get_val(db, "va_backup_on") == "1", "last_ok_day": await flow._get_val(db, "va_backup_last") or None,
            "last": result, "telegram_ready": bool(tg.configured() and tg.owner_id()),
            "store_ready": _store_ready()}


def _store_ready() -> bool:
    """#87: the private online store (Cloudinary) can keep the weekly backup when Telegram is not used."""
    try:
        from app.assistant import media_store
        return bool(media_store.configured())
    except Exception:  # noqa: BLE001
        return False


@router.get("/admin/wa/backup", response_model=ApiResponse)
async def backup_status(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Roadmap phase 4: weekly backup file to the owner's own Telegram — is it on, when did it last succeed."""
    return ApiResponse(data=await _backup_state(db))


@router.post("/admin/wa/backup/switch", response_model=ApiResponse)
async def backup_switch(body: BackupSwitchIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    await flow._set_val(db, "va_backup_on", "1" if body.on else "0")
    await db.commit()
    return ApiResponse(data=await _backup_state(db), message="সাপ্তাহিক ব্যাকআপ চালু হয়েছে" if body.on else "সাপ্তাহিক ব্যাকআপ বন্ধ হয়েছে")


@router.post("/admin/wa/backup/now", response_model=ApiResponse)
async def backup_now(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Make, check and send the backup file right now (works even while the weekly switch is off)."""
    from app.assistant import backup
    res = await backup.run(db)
    await flow._set_val(db, "va_backup_result", json.dumps({**res, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}, ensure_ascii=False))
    if res.get("ok"):
        await flow._set_val(db, "va_backup_last", brain.now_dhaka().date().isoformat())
    await db.commit()
    msg = {"telegram-not-connected": "টেলিগ্রাম যুক্ত নেই — আগে টেলিগ্রাম যুক্ত করুন",
           "verify-failed": "ফাইল যাচাইয়ে মেলেনি — পাঠানো হয়নি", "send-failed": "টেলিগ্রামে পাঠানো যায়নি — পরে আবার চেষ্টা করুন"}
    return ApiResponse(data=await _backup_state(db), message="ব্যাকআপ টেলিগ্রামে পাঠানো হয়েছে ✓" if res.get("ok") else msg.get(res.get("why", ""), "ব্যাকআপ হয়নি"))


@router.post("/admin/wa/tasks/clean-machine", response_model=ApiResponse)
async def clean_machine_tasks(body: CleanMachineIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """B-2 (2026-12-16): open tasks the ASSISTANT made from a one-way sender (bank/OTP/notifier SMS) are closed as
    "abandoned" — never deleted, never the owner's own tasks — and the list is kept so one tap undoes it."""
    from app.assistant import wa_brain as _brain
    rows = (await db.execute(select(WaTask, WaContact).join(WaContact, WaContact.id == WaTask.contact_id)
                             .where(WaTask.is_done == False, WaTask.source.in_(("proposed", "ai"))))).all()  # noqa: E712
    junk = [(t, c) for t, c in rows if _brain.is_one_way_sms(c)]
    if body.dry_run:
        return ApiResponse(data={"count": len(junk)})
    saved = [{"id": str(t.id), "source": t.source} for t, _c in junk]
    for t, _c in junk:
        t.source = "abandoned"
    if saved:
        await flow._set_val(db, MACHINE_CLEANUP_KEY, json.dumps({"at": _now().isoformat(timespec="seconds"), "items": saved}))
    await db.commit()
    return ApiResponse(data={"count": len(saved)}, message=f"{len(saved)}টি যন্ত্র-বার্তার কাজ সরানো হয়েছে")


@router.post("/admin/wa/tasks/clean-machine/undo", response_model=ApiResponse)
async def undo_clean_machine_tasks(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    raw = await flow._get_val(db, MACHINE_CLEANUP_KEY)
    try:
        items = (json.loads(raw) if raw else {}).get("items") or []
    except (ValueError, AttributeError):
        items = []
    back = 0
    for it in items:
        try:
            t = await db.get(WaTask, uuid.UUID(str(it.get("id"))))
        except ValueError:
            continue
        if t and t.source == "abandoned" and not t.is_done:
            t.source = str(it.get("source") or "proposed")[:10]
            back += 1
    await flow._set_val(db, MACHINE_CLEANUP_KEY, json.dumps({"items": []}))
    await db.commit()
    return ApiResponse(data={"count": back}, message=f"{back}টি কাজ ফেরানো হয়েছে")


@router.post("/admin/wa/tasks", response_model=ApiResponse)
async def add_task(body: TaskIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    t = WaTask(title=body.title.strip(), due_at=body.due_at, contact_id=body.contact_id, source="manual")
    db.add(t)
    await db.commit()
    return ApiResponse(data={"id": str(t.id)}, message="কাজ যোগ হয়েছে")


# ── Muse-মতো Memory / Tracking / Follow-up (2026-12-11) ─────────────────────
# Owner memory lives in the existing Setting row "va_owner_memory" (JSON list);
# no schema change. Follow-up counts come from the tables that already exist.
OWNER_MEMORY_KEY = "va_owner_memory"


async def _owner_memory(db: AsyncSession) -> list[dict[str, Any]]:
    import json

    try:
        raw = await flow._get_val(db, OWNER_MEMORY_KEY)
        data = json.loads(raw) if raw else []
        return data if isinstance(data, list) else []
    except ValueError:
        return []


async def _save_owner_memory(db: AsyncSession, entries: list[dict[str, Any]]) -> None:
    import json

    await flow._set_val(db, OWNER_MEMORY_KEY, json.dumps(entries, ensure_ascii=False))
    await db.commit()


class OwnerMemoryIn(BaseModel):
    # ``kind`` (single, old app) and/or ``kinds`` (one or more, new app).
    kind: str | None = Field(default=None, max_length=12)
    kinds: list[str] | None = Field(default=None, max_length=4)
    text: str = Field(min_length=3, max_length=300)
    entry_id: str | None = Field(default=None, max_length=20)
    pinned: bool | None = None


class OwnerMemoryPinIn(BaseModel):
    pinned: bool


@router.get("/admin/wa/owner-memory", response_model=ApiResponse)
async def owner_memory(q: str = "", kind: str = "", pinned: bool = False,
                       db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Owner memory; optional খোঁজা (q), ধরন ছাঁকনি (kind, comma list), শুধু গুরুত্বপূর্ণ."""
    entries = await _owner_memory(db)
    try:
        found = owner_memory_mod.search(
            entries, q, [k for k in kind.split(",") if k] or None, pinned)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return ApiResponse(data={"entries": found,
                             "summary": owner_memory_mod.summary_bn(entries)})


@router.post("/admin/wa/owner-memory", response_model=ApiResponse)
async def owner_memory_add(body: OwnerMemoryIn, db: AsyncSession = Depends(get_db),
                           _a: str = Depends(owner_or_device(OWNER))):
    """Add (one or more kinds), or correct one (entry_id → old kept as history)."""
    entries = await _owner_memory(db)
    kinds = body.kinds or ([body.kind] if body.kind else None)
    try:
        if body.entry_id:
            entries = owner_memory_mod.correct(entries, body.entry_id, body.text,
                                               kinds=kinds, pinned=body.pinned)
        else:
            entries = owner_memory_mod.add(entries, kinds or [], body.text,
                                           pinned=bool(body.pinned))
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    await _save_owner_memory(db, entries)
    return ApiResponse(data={"entries": owner_memory_mod.active(entries)}, message="মনে রাখা হয়েছে")


@router.delete("/admin/wa/owner-memory/{entry_id}", response_model=ApiResponse)
async def owner_memory_remove(entry_id: str, db: AsyncSession = Depends(get_db),
                              _a: str = Depends(owner_or_device(OWNER))):
    """মুছে ফেলা (soft-delete; no longer in force, history row kept)."""
    entries = await _owner_memory(db)
    try:
        entries = owner_memory_mod.remove(entries, entry_id)
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    await _save_owner_memory(db, entries)
    return ApiResponse(data={"entries": owner_memory_mod.active(entries)}, message="মুছে ফেলা হয়েছে")


@router.post("/admin/wa/owner-memory/{entry_id}/pin", response_model=ApiResponse)
async def owner_memory_pin(entry_id: str, body: OwnerMemoryPinIn,
                           db: AsyncSession = Depends(get_db),
                           _a: str = Depends(owner_or_device(OWNER))):
    """গুরুত্বপূর্ণ চিহ্ন দেওয়া/তোলা।"""
    entries = await _owner_memory(db)
    try:
        entries = owner_memory_mod.set_pinned(entries, entry_id, body.pinned)
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    await _save_owner_memory(db, entries)
    return ApiResponse(data={"entries": owner_memory_mod.active(entries)},
                       message="গুরুত্বপূর্ণ করা হয়েছে" if body.pinned else "গুরুত্বপূর্ণ চিহ্ন তোলা হয়েছে")


@router.get("/admin/wa/follow-up", response_model=ApiResponse)
async def follow_up(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """One truth: done / pending / blocked, percent, waiting, next actions."""
    now = _now()
    cfg = await wcfg.load_config(db, force=True, scope="app")
    tasks_open, tasks_late = (await db.execute(select(
        func.count(), func.count().filter(WaTask.due_at.isnot(None) & (WaTask.due_at < now) & WaTask.source.is_distinct_from("proposed"))).select_from(WaTask).where(
            WaTask.is_done == False, WaTask.source.is_distinct_from("abandoned")))).one()  # noqa: E712  # one truth with the overview (#53)
    tasks_done = (await db.execute(select(func.count()).select_from(WaTask).where(WaTask.is_done == True))).scalar_one()  # noqa: E712
    tasks_proposed = (await db.execute(select(func.count()).select_from(WaTask).where(
        WaTask.is_done == False, WaTask.source == "proposed"))).scalar_one()  # noqa: E712
    waiting_c = (WaContact.unread > 0) & (WaContact.state != "done") & WaContact.category.is_distinct_from("spam") \
        & platforms.visible_condition(cfg, WaContact)
    waiting, urgent = (await db.execute(select(
        func.count().filter(waiting_c), func.count().filter(waiting_c & WaContact.priority.in_((1, 2, 4)))).select_from(WaContact))).one()
    nxt = (await db.execute(select(WaTask).where(WaTask.is_done == False).order_by(  # noqa: E712
        WaTask.due_at.asc().nullslast(), WaTask.created_at.desc()).limit(5))).scalars().all()
    lead = int(((cfg.get("reminders") or {}).get("task_lead_min", 0) or 0))
    return ApiResponse(data=followup_mod.compute(
        tasks_open=int(tasks_open), tasks_done=int(tasks_done), tasks_late=int(tasks_late),
        tasks_proposed=int(tasks_proposed), waiting=int(waiting), urgent=int(urgent),
        next_tasks=[{"id": str(t.id), "title": t.title, "due_at": _iso(t.due_at),
                     "late": bool(t.due_at and t.due_at < now)} for t in nxt]) | {
        "reminders_on": bool(lead and cfg.get("enabled")),
        "reminders_lead_min": lead,
    })


@router.post("/admin/wa/follow-up/auto-do", response_model=ApiResponse)
async def follow_up_auto_do(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Assistant does what it safely can by itself (app closed or not): run the
    approved background sweep — due queued replies, held digests, task reminders.
    It never completes a task on the owner's behalf; that still needs the owner."""
    out = await flow.run_cron(db)
    return ApiResponse(data={"ran": out}, message="সহকারী নিজে যা পারত তা করে নিয়েছে")


class F0In(BaseModel):
    text: str = Field(min_length=1, max_length=600)


@router.post("/admin/wa/f0/command", response_model=ApiResponse, dependencies=[Depends(rate_limit("wa-f0", 60, 300))])
async def f0_command(body: F0In, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner's command box. Reads real data; a "tell X ..." command only makes a DRAFT, sending stays on /messages/{id}/approve."""
    return ApiResponse(data=await f0_mod.run(db, body.text))


class FactIn(BaseModel):
    text: str = Field(min_length=3, max_length=300)


@router.get("/admin/wa/contacts/{cid}/facts", response_model=ApiResponse)
async def contact_facts(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    return ApiResponse(data=memory.view(c.profile, privacy.unseal))


def _seal_fact_text(c: WaContact, text: str) -> str:
    return privacy.seal(text) if privacy.is_private(c) else text  # a private person's facts are stored encrypted like their messages


@router.post("/admin/wa/contacts/{cid}/facts", response_model=ApiResponse)
async def add_fact(cid: uuid.UUID, body: FactIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    existing = [{**f, "text": privacy.unseal(f.get("text", ""))} for f in memory.facts_of(c.profile)]
    prof, fact, why = memory.add({**(c.profile or {}), "facts": existing}, body.text, "owner", "owner")
    if not fact:
        return ApiResponse(data=None, message=why)
    c.profile = {**prof, "facts": [{**f, "text": _seal_fact_text(c, f["text"])} for f in prof["facts"]]}
    await db.commit()
    return ApiResponse(data={"id": fact["id"]}, message="তথ্যটি আপনার নিজের বলে মনে রাখা হলো")


@router.post("/admin/wa/contacts/{cid}/facts/{fid}/correct", response_model=ApiResponse)
async def correct_fact(cid: uuid.UUID, fid: str, body: FactIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    plain = {**(c.profile or {}), "facts": [{**f, "text": privacy.unseal(f.get("text", "")), "history": [{**h, "was": privacy.unseal(h["was"]) if h.get("was") else h.get("was")} for h in f.get("history", [])]} for f in memory.facts_of(c.profile)]}
    prof, new = memory.correct(plain, fid, body.text)
    if not new:
        raise HTTPException(status_code=404, detail="তথ্য পাওয়া যায়নি")
    c.profile = {**prof, "facts": [{**f, "text": _seal_fact_text(c, f["text"]), "history": [{**h, "was": _seal_fact_text(c, h["was"]) if h.get("was") else h.get("was")} for h in f.get("history", [])]} for f in prof["facts"]]}
    await db.commit()
    return ApiResponse(data={"id": new["id"]}, message="সংশোধন হলো, পুরোনোটি ইতিহাসে আছে")


@router.delete("/admin/wa/contacts/{cid}/facts/{fid}", response_model=ApiResponse)
async def delete_fact(cid: uuid.UUID, fid: str, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    prof, removed = memory.remove(c.profile, fid)
    if not removed:
        raise HTTPException(status_code=404, detail="তথ্য পাওয়া যায়নি")
    c.profile = prof
    await db.commit()
    return ApiResponse(message="তথ্যটি সম্পূর্ণ মুছে ফেলা হলো")


@router.get("/admin/wa/contacts/{cid}/aliases", response_model=ApiResponse)
async def get_aliases(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    return ApiResponse(data={"aliases": list((c.profile or {}).get("aliases") or [])})


class AliasesIn(BaseModel):
    aliases: list[str] = Field(default_factory=list, max_length=10)


@router.put("/admin/wa/contacts/{cid}/aliases", response_model=ApiResponse)
async def set_aliases(cid: uuid.UUID, body: AliasesIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner's own other names for this person ("বড় ভাই", "Rahim"): the surest way to tell the assistant two chats are one person.
    A match is only ever a suggestion; linking still needs the owner."""
    c = await _get_contact(db, cid)
    clean = list(dict.fromkeys(a.strip()[:60] for a in body.aliases if a.strip()))[:10]
    c.profile = {**(c.profile or {}), "aliases": clean}
    await db.commit()
    return ApiResponse(data={"aliases": clean}, message="ডাকনাম সেভ হলো")


@router.get("/admin/wa/contacts/{cid}/relationship", response_model=ApiResponse)
async def contact_relationship(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Signs, not scores: every line is a hypothesis with the evidence it rests on (the whole linked person, all channels)."""
    c = await _get_contact(db, cid)
    msgs = await flow.recent_messages(db, await identity.person_contact_ids(db, c), 400)
    return ApiResponse(data={"observations": relationship.observe(msgs, _now()), "note": "এগুলো অনুমান, নিশ্চিত তথ্য নয়"})


class LinkIn(BaseModel):
    contact_ids: list[uuid.UUID] = Field(min_length=2, max_length=6)


def _who(c: WaContact) -> dict[str, Any]:
    return {"id": str(c.id), "name": c.name, "channel": c.channel, "key": c.phone.split(":", 1)[-1] if ":" in c.phone else c.phone}


async def _identity_ready(db: AsyncSession) -> None:
    if not await identity.column_ready(db):
        raise HTTPException(status_code=409, detail="পরিচয় যুক্ত করার জন্য তথ্যভাণ্ডারে manual_sql/0002 এখনো চালানো হয়নি")


@router.get("/admin/wa/identity/suggestions", response_model=ApiResponse)
async def identity_suggestions(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER)), cid: uuid.UUID | None = None):
    """People who may be the SAME human on different channels. Medium confidence = only a suggestion, the owner decides.
    `cid` (one open chat): only pairs with that person — the global list is capped at 50, so a busy inbox used to hide them."""
    await _identity_ready(db)
    contacts = (await db.execute(select(WaContact).where(WaContact.name.isnot(None))
                                 .order_by(WaContact.last_message_at.desc().nulls_last()).limit(3000))).scalars().all()
    if cid is not None and not any(c.id == cid for c in contacts):
        me = await db.get(WaContact, cid)
        if me is not None and me.name:
            contacts = [*contacts, me]
    pairs = identity.suggestions(contacts, await identity.group_contact_ids(db), await identity.person_map(db))
    if cid is not None:
        pairs = [p for p in pairs if p["a"].id == cid or p["b"].id == cid]
    return ApiResponse(data=[{"a": _who(p["a"]), "b": _who(p["b"]), "level": p["level"], "reasons": p["reasons"]} for p in pairs[:50]])


@router.post("/admin/wa/identity/link", response_model=ApiResponse)
async def identity_link(body: LinkIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner says these contacts are one human. Refused for groups and for contacts whose phone numbers differ."""
    await _identity_ready(db)
    ids = list(dict.fromkeys(body.contact_ids))
    contacts = [await _get_contact(db, i) for i in ids]
    groups = await identity.group_contact_ids(db)
    if any(c.id in groups for c in contacts):
        raise HTTPException(status_code=422, detail="গ্রুপ চ্যাট কোনো ব্যক্তির সঙ্গে যুক্ত করা যায় না")
    numbers = {identity.number_of(c.phone) for c in contacts} - {None}
    if len(numbers) > 1:
        raise HTTPException(status_code=422, detail="এই দুই জনের ফোন নম্বর আলাদা, তাই একজন ব্যক্তি হিসেবে যুক্ত করা হলো না")
    pid = await identity.link(db, contacts, "owner", "মালিকের নিশ্চিতকরণ")
    await db.commit()
    return ApiResponse(data={"person_id": str(pid), "contacts": [_who(c) for c in contacts]}, message="একজন ব্যক্তি হিসেবে যুক্ত হলো (আবার আলাদা করা যাবে)")


@router.post("/admin/wa/identity/unlink/{cid}", response_model=ApiResponse)
async def identity_unlink(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    await _identity_ready(db)
    await _get_contact(db, cid)
    done = await identity.unlink(db, cid, "owner")
    await db.commit()
    return ApiResponse(data={"unlinked": done}, message="আলাদা করা হলো, কোনো বার্তা বা কাজ মোছা হয়নি" if done else "এটি কারও সঙ্গে যুক্ত ছিল না")


@router.get("/admin/wa/contacts/{cid}/identity", response_model=ApiResponse)
async def contact_identity(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    ids = await identity.person_contact_ids(db, c)
    rows = (await db.execute(select(WaContact).where(WaContact.id.in_(ids)))).scalars().all()
    return ApiResponse(data={"linked": [_who(r) for r in rows if r.id != c.id]})


class ProgressIn(BaseModel):
    status: str | None = Field(default=None, max_length=12)
    progress: str | None = Field(default=None, max_length=500)
    blocker: str | None = Field(default=None, max_length=500)


@router.post("/admin/wa/tasks/{tid}/progress", response_model=ApiResponse)
async def task_progress(tid: uuid.UUID, body: ProgressIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The owner records progress / a blocker / a status. Only the owner can: completion is his confirmation, never a guess."""
    t = await db.get(WaTask, tid)
    if not t:
        raise HTTPException(status_code=404, detail="কাজ পাওয়া যায়নি")
    if body.status and body.status not in task_details.STATUSES:
        raise HTTPException(status_code=422, detail="অবস্থার নাম ঠিক নয়")
    if not await task_details.ready(db):
        raise HTTPException(status_code=409, detail="অগ্রগতি রাখার জন্য তথ্যভাণ্ডারে manual_sql/0003 এখনো চালানো হয়নি")
    await task_details.set_details(db, t.id, status=body.status, progress=body.progress, blocker=body.blocker)
    if body.status == "completed":
        t.is_done, t.done_at = True, _now()
    elif body.status in ("in_progress", "not_started", "blocked", "delayed") and t.is_done:
        t.is_done, t.done_at = False, None
    if t.source == "proposed" and body.status and body.status != "proposed":
        t.source = "confirmed"  # the owner working on it IS his confirmation
    await db.commit()
    return ApiResponse(message="কাজের অবস্থা হালনাগাদ হলো")


@router.post("/admin/wa/tasks/{tid}/confirm", response_model=ApiResponse)
async def confirm_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """A task the assistant only PROPOSED (someone asked the owner for something) becomes a real obligation by the owner's word."""
    t = await db.get(WaTask, tid)
    if not t:
        raise HTTPException(status_code=404, detail="কাজ পাওয়া যায়নি")
    if t.source != "proposed":
        return ApiResponse(data={"source": t.source}, message="এটি আগেই নিশ্চিত বা আপনার নিজের লেখা কাজ")
    t.source = "confirmed"
    await db.commit()
    return ApiResponse(data={"source": t.source}, message="কাজটি নিশ্চিত করা হলো")


@router.post("/admin/wa/tasks/{tid}/toggle", response_model=ApiResponse)
async def toggle_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    t = await db.get(WaTask, tid)
    if not t:
        raise HTTPException(status_code=404, detail="কাজ পাওয়া যায়নি")
    t.is_done = not t.is_done
    t.done_at = _now() if t.is_done else None
    await db.commit()
    return ApiResponse(data={"is_done": t.is_done})


@router.delete("/admin/wa/tasks/{tid}", response_model=ApiResponse)
async def remove_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    t = await db.get(WaTask, tid)
    if t:
        await db.delete(t)
        await db.commit()
    return ApiResponse(data={"ok": True})


# ── simulator (nothing is stored or sent) ───────────────────────────────────────

class SimIn(BaseModel):
    text: str = Field(min_length=1, max_length=1500)
    contact_id: uuid.UUID | None = None
    name: str = Field(default="", max_length=80)
    kind: str = Field(default="text", pattern="^(text|audio)$")
    use_ai: bool = True
    status_key: str | None = Field(default=None, max_length=30)
    note: str = Field(default="", max_length=600)
    relation: str = Field(default="", max_length=40)  # owner 2026-12-22: test "as if মা / ভাই / গ্রাহক sent it"


SIM_FAMILY = ("মা", "বাবা", "ভাই", "বোন", "স্ত্রী", "আত্মীয়")


@router.post("/admin/wa/simulate", response_model=ApiResponse)
async def simulate(body: SimIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    cfg = await wcfg.load_config(db, force=True)
    if not body.use_ai:
        cfg["ai"]["enabled"] = False
    if body.status_key:
        cfg["status"] = {"key": body.status_key, "until": None, "custom": ""}
    recent: list[dict[str, Any]] = []
    notes = [body.note.strip()] if body.note.strip() else []
    c: Any
    if body.contact_id:
        c = await _get_contact(db, body.contact_id)
        recent = await flow.recent_messages(db, c.id)
        notes += await flow.active_notes(db, c.id)
    else:
        rel = body.relation.strip()
        family = rel in SIM_FAMILY
        c = SimpleNamespace(id=None, phone="", tags=None, calls_him=None, name=body.name or None, lang=None, is_blocked=False, state="assistant",
                            hold_until=None, mode="inherit", is_family=family, is_vip=False, profile=None, relation=rel or None,
                            category=("personal" if family or rel in ("বন্ধু", "প্রতিবেশী") else "business" if rel == "গ্রাহক" else None),
                            gender=("female" if rel in ("মা", "বোন", "স্ত্রী") else "male" if rel in ("বাবা", "ভাই") else None))
    try:  # same shop/catalog facts a live chat gets (e.g. "printer আছে?" → not in the catalog → polite no)
        notes += await flow.abo_order_facts(db, cfg, c, body.text)
    except Exception:  # noqa: BLE001 — the test page must never fail because of catalog lookup
        pass
    d = await brain.decide(db, cfg, c, body.text, body.kind, None, recent, notes)
    # Owner 2026-12-22: the test page showed only the brain's first reply, while a real chat then lets the AI
    # rewrite it with the relation/role/identity (wa_flow → smart_auto_reply). Run that same step here so
    # "উত্তর পরখ" shows what would really go. Any failure keeps the brain's reply, exactly like the live flow.
    if d.reply and d.reason not in brain.PROTECTED and (cfg.get("ai") or {}).get("enabled") and brain.contact_engine(c) in ("combined", "ai"):
        try:
            from app.assistant import wa_ai

            now = datetime.now(timezone.utc)
            thread = [SimpleNamespace(direction=m.get("direction"), body=m.get("body"), transcript=None, created_at=m.get("created_at") or now)
                      for m in recent[-9:] if isinstance(m, dict)]
            thread.append(SimpleNamespace(direction="in", body=body.text, transcript=None, created_at=now))
            better = await wa_ai.smart_auto_reply(db, c, cfg, thread, notes, [])
            checked = brain.guard_text(better, " ".join([*notes, body.text, brain.current_status(cfg).get("say", ""), d.reply]), limit=450) if better else None
            if checked:
                d.reply, d.ai_used = checked, True
        except Exception:  # noqa: BLE001 — the test page must never fail because the AI leg did
            pass
    mode = "auto" if cfg["mode"] == "auto" and getattr(c, "mode", "inherit") != "draft" else "draft"
    action = "silent" if not d.reply else ("send" if (mode == "auto" and cfg["enabled"]) else "draft")
    return ApiResponse(data={"reply": d.reply, "reason": d.reason, "priority": d.priority, "kind": d.kind, "summary": d.summary, "need": d.need,
                             "notify": d.notify, "handoff": d.handoff, "lang": d.lang, "ai_used": d.ai_used, "tasks": d.tasks,
                             "note": d.note, "action": action, "status_now": brain.current_status(cfg)})


# ── learn a person from an exported chat ────────────────────────────────────────

class ImportIn(BaseModel):
    chat_text: str = Field(min_length=20, max_length=2_000_000)
    owner_speaker: str | None = Field(default=None, max_length=80)
    days: int = Field(default=7)  # 0 = everything in the file; else 1, 3, 5, 7, 15 or 30
    consent_private: bool = False


@router.post("/admin/wa/contacts/{cid}/import-history", response_model=ApiResponse)
async def import_history(cid: uuid.UUID, body: ImportIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Old messages from a chat the owner exported himself. Context only: never answered, never alerted, safe to run again (no duplicates)."""
    c = await _get_contact(db, cid)
    if body.days not in history_import.PERIODS:
        raise HTTPException(status_code=422, detail="সময়সীমা ঠিক নয়: ১, ৩, ৫, ৭, ১৫, ৩০ দিন অথবা ০ (ফাইলের সবটুকু)")
    if privacy.is_private(c) and not body.consent_private:
        return ApiResponse(data={"need_consent": True}, message="এটি ব্যক্তিগত/পরিবারের চ্যাট — ইতিহাস রাখতে আপনার স্পষ্ট অনুমতি লাগবে")
    rows, stats = history_import.parse_dated(body.chat_text)
    if len(rows) < 2:
        raise HTTPException(status_code=400, detail="চ্যাট ফাইলটি চেনা যায়নি — WhatsApp → চ্যাট → Export chat (ছবি-ভিডিও ছাড়া) থেকে নেওয়া .txt ফাইলের লেখা দিন")
    speakers = history_import.speakers_of(rows)
    if not body.owner_speaker or body.owner_speaker not in speakers:
        return ApiResponse(data={"need_owner": True, "speakers": speakers[:6], "messages": len(rows)}, message="কোনটি আপনার নাম বেছে দিন")
    cfg = await wcfg.load_config(db)
    rep = await history_import.import_rows(db, c, rows, body.owner_speaker, body.days, int(cfg.get("retention_days", 90)), _now())
    rep.update(system_lines=stats["system"], undated=stats["undated"])
    _audit(db, admin_id, "wa_import_history", c.id, {k: rep[k] for k in ("found", "imported", "duplicates")})
    await db.commit()
    return ApiResponse(data=rep, message=f"{rep['imported']}টি নতুন বার্তা ইতিহাসে রাখা হলো, {rep['duplicates']}টি আগেই ছিল")


class SmsItem(BaseModel):
    a: str = Field(min_length=1, max_length=40)       # address (number or sender id)
    b: str = Field(default="", max_length=4000)      # body
    t: int = Field(ge=0)                             # time, ms since epoch
    k: int = Field(default=1, ge=1, le=6)            # Telephony type: 1 inbox, 2 sent


class SmsImportIn(BaseModel):
    items: list[SmsItem] = Field(default_factory=list, max_length=3000)
    days: int = Field(default=30)


@router.post("/admin/wa/sms/import", response_model=ApiResponse)
async def sms_import(body: SmsImportIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Old SMS read on the phone (READ_SMS, the owner's choice). Context only, like an exported chat: never answered, never
    alerted, safe to run again. Codes are masked; operator/shop promotions are left out."""
    from app.assistant import promo

    if body.days not in history_import.PERIODS:
        raise HTTPException(status_code=422, detail="সময়সীমা ঠিক নয়: ১, ৩, ৫, ৭, ১৫, ৩০ দিন অথবা ০ (সবটুকু)")
    cfg = await wcfg.load_config(db, scope="app")
    per: dict[str, list[dict]] = {}
    skipped = 0
    for it in body.items:
        text, _m = privacy.mask_secrets(it.b)
        if promo.is_promo("sms", f"sms:{it.a}", it.a, text, cfg):
            skipped += 1
            continue
        per.setdefault(it.a.strip(), []).append({"at": datetime.fromtimestamp(it.t / 1000, tz=timezone.utc), "speaker": "me" if it.k == 2 else "them", "text": text})
    total = {"people": 0, "found": len(body.items), "imported": 0, "duplicates": 0, "promotions_left_out": skipped}
    for addr, rows in per.items():
        contact = await flow.upsert_contact(db, f"sms:{addr}", None)
        if not contact.channel:
            contact.channel = "sms"
        rep = await history_import.import_rows(db, contact, rows, "me", body.days, int(cfg.get("retention_days", 90)), _now())
        total["people"] += 1
        total["imported"] += rep["imported"]
        total["duplicates"] += rep["duplicates"]
    _audit(db, admin_id, "wa_sms_import", None, {k: total[k] for k in ("people", "imported", "duplicates")})
    await db.commit()
    return ApiResponse(data=total, message=f"{total['imported']}টি পুরোনো SMS রাখা হলো ({total['people']} জন)")


class LearnIn(BaseModel):
    chat_text: str = Field(min_length=20, max_length=400_000)
    owner_speaker: str | None = Field(default=None, max_length=80)
    consent_private: bool = False  # family/personal chats are only read by the AI when the owner says so, each time


@router.post("/admin/wa/contacts/{cid}/learn", response_model=ApiResponse)
async def learn(cid: uuid.UUID, body: LearnIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    if privacy.is_private(c) and not body.consent_private:
        return ApiResponse(data={"need_consent": True}, message="এটি ব্যক্তিগত/পরিবারের চ্যাট — AI-কে পড়তে দিতে আপনার স্পষ্ট অনুমতি লাগবে")
    rows, speakers = brain.parse_export(body.chat_text)
    if len(rows) < 3:
        raise HTTPException(status_code=400, detail="চ্যাট ফাইলটি চেনা যায়নি — WhatsApp → চ্যাট → Export chat (ছবি-ভিডিও ছাড়া) থেকে নেওয়া .txt ফাইলের লেখা দিন")
    if not body.owner_speaker or body.owner_speaker not in speakers:
        return ApiResponse(data={"need_owner": True, "speakers": speakers[:6], "messages": len(rows)}, message="কোনটি আপনার নাম বেছে দিন")
    try:
        prof = await brain.learn_profile(db, rows, body.owner_speaker)
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=503, detail="এই মুহূর্তে AI পাওয়া যাচ্ছে না — Admin → AI সংযোগ দেখে আবার চেষ্টা করুন")
    prof["learned_at"], prof["messages"] = _now().isoformat(timespec="minutes"), len(rows)
    c.profile = {**prof, **{k: c.profile[k] for k in ("facts", "aliases", "crm_facts", "context_type") if (c.profile or {}).get(k)}}  # only this summary is kept (the chat text itself is never stored); the owner's remembered facts survive
    for field in ("calls_him", "relation", "gender"):
        if prof.get(field) and not getattr(c, field):
            setattr(c, field, str(prof[field])[:40])
    if prof.get("sensitive"):
        c.is_family = c.is_family or prof.get("relation") == "family"
    _audit(db, admin_id, "wa_learn", c.id, {"messages": len(rows)})
    await db.commit()
    return ApiResponse(data={"profile": prof, "contact": _contact(c)}, message="ব্যক্তিটিকে চেনা হয়েছে — চ্যাটের লেখা সংরক্ষণ করা হয়নি")


@router.get("/admin/wa/contacts/{cid}/export", response_model=ApiResponse)
async def export_chat(cid: uuid.UUID, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """This person's whole saved chat as plain text, in the same shape WhatsApp's own "Export chat" uses (so it can be imported again)."""
    c = await _get_contact(db, cid)
    msgs = (await db.execute(select(WaMessage).where(WaMessage.contact_id == cid, WaMessage.status.notin_(("draft", "discarded"))).order_by(WaMessage.created_at))).scalars().all()
    who = (c.name or c.phone.split(":")[-1])[:60].replace(":", " ")
    sumon, lines = "Sumon", []  # the assistant's own replies carry another name so a re-import never learns the owner's style from them
    for m in msgs:
        text = (privacy.unseal(m.transcript or m.body) or "").replace("\n", " ").strip()
        if text:
            lines.append(f"{m.created_at.astimezone(brain.DHAKA):%d/%m/%Y, %H:%M} - {(sumon if m.reason in ('owner', 'manual') else 'Assistant') if m.direction == 'out' else who}: {text}")
    _audit(db, admin_id, "wa_export_chat", c.id, {"messages": len(lines)})
    await db.commit()
    return ApiResponse(data={"filename": f"chat-{who}.txt".replace(" ", "_")[:80], "text": "\n".join(lines), "messages": len(lines)})


# ── weekly report ───────────────────────────────────────────────────────────────

REPORT_CAP = 20000


@router.get("/admin/wa/report", response_model=ApiResponse)
async def report(days: int = Query(7, ge=1, le=30), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    since = _now() - timedelta(days=days)
    rows = (await db.execute(select(WaMessage.direction, WaMessage.status, WaMessage.reason, WaMessage.feedback, WaMessage.created_at, WaMessage.sent_at)
                             .where(WaMessage.created_at >= since, WaMessage.status != "imported").limit(REPORT_CAP + 1))).all()
    truncated = len(rows) > REPORT_CAP
    rows = rows[:REPORT_CAP]
    per_day: dict[str, dict[str, int]] = {}
    counts = {"in": 0, "sent": 0, "draft": 0, "discarded": 0, "failed": 0, "good": 0, "bad": 0}
    by_reason: dict[str, int] = {}
    delays: list[float] = []
    for direction, status, reason, fb, created, sent in rows:
        day = created.astimezone(brain.DHAKA).date().isoformat()
        slot = per_day.setdefault(day, {"in": 0, "out": 0})
        if direction == "in":
            counts["in"] += 1
            slot["in"] += 1
            continue
        slot["out"] += 1
        if status in ("sent", "draft", "failed", "discarded"):
            counts[status] += 1
        if reason and reason not in ("owner", "manual"):
            by_reason[reason] = by_reason.get(reason, 0) + 1
            if sent and status == "sent":
                delays.append((sent - created).total_seconds())
        if fb == 1:
            counts["good"] += 1
        elif fb == -1:
            counts["bad"] += 1
    reviewed = counts["sent"] + counts["discarded"]
    return ApiResponse(data={"days": days, "counts": counts, "per_day": [{"day": k, **v} for k, v in sorted(per_day.items())],
                             "by_reason": by_reason, "avg_reply_seconds": round(sum(delays) / len(delays)) if delays else None,
                             "approval_rate": round(100 * counts["sent"] / reviewed) if reviewed else None,
                             "truncated": truncated})


class AnalyzeMediaIn(BaseModel):
    mime: str = Field(min_length=3, max_length=80)
    data_b64: str = Field(min_length=4, max_length=12_000_000)
    name: str = Field(default="", max_length=120)
    caption: str = Field(default="", max_length=500)


@router.post("/admin/wa/analyze-media", response_model=ApiResponse)
async def analyze_media(body: AnalyzeMediaIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Transcribe a shared voice note or describe a shared image/video in simple Bangla using the connected vision AI."""
    import base64
    from app.assistant import ai_hub
    from app.assistant import draft_writer as dw

    mime = body.mime.split(";")[0].strip().lower()
    if not (mime.startswith("audio/") or mime.startswith("image/") or mime.startswith("video/")):
        raise HTTPException(status_code=422, detail="শুধুমাত্র অডিও (ভয়েস), ছবি বা ভিডিও দেওয়া যাবে")
    try:
        raw = base64.b64decode(body.data_b64, validate=True)
    except Exception:
        raise HTTPException(status_code=422, detail="ফাইলটি পড়া যায়নি, আবার চেষ্টা করুন")
    max_bytes = 8_000_000 if mime.startswith("video/") else 5_000_000
    if not raw or len(raw) > max_bytes:
        limit_mb = "৮" if mime.startswith("video/") else "৫"
        raise HTTPException(status_code=413, detail=f"ফাইলটি {limit_mb} MB-এর বেশি হওয়ায় পড়া যায়নি")

    is_audio = mime.startswith("audio/")
    is_video = mime.startswith("video/")
    kind = "audio" if is_audio else "video" if is_video else "image"
    if is_audio:
        system = (
            "You are Sumon's personal assistant. Listen to this voice message. "
            "First write the exact words spoken (in Bangla/Sylheti/English as spoken), then add a short 1-line simple Bangla summary of what the person wants, "
            "and a polite 1-line suggested Bangla reply. Never invent anything not heard in the audio."
        )
        prompt = f"Voice note{f' ({body.name})' if body.name else ''}. {body.caption}".strip()
    elif is_video:
        system = (
            "You are Sumon's personal assistant. Watch and listen to this video clip and explain clearly in simple Bangla what is happening, "
            "any spoken words or visible text, and what reply or action is needed. Never invent details."
        )
        prompt = f"Video{f' ({body.name})' if body.name else ''}. {body.caption}".strip()
    else:
        system = (
            "You are Sumon's personal assistant. Look at this image and explain clearly in simple Bangla what is in it. "
            "If there is any text, receipt, money amount, date, or phone number, list it clearly. Never invent details not visible in the image."
        )
        prompt = f"Image{f' ({body.name})' if body.name else ''}. {body.caption}".strip()

    # Master Plan §2/§5-ধাপ১: voice notes go to Groq Whisper first (free,
    # fast) when a Groq connection exists; the hub's Gemini-audio vision
    # path below stays as the backup and is used unchanged on any failure.
    # For video: if ffmpeg is available, safely extract audio (for STT) + 1 key frame (JPEG)
    # so we can understand speech & visuals even without native video AI; never invent details.
    stt_text, stt_engine = (None, "")
    video_frame: bytes | None = None
    if is_audio:
        try:
            from app.assistant.master_plan import stt as mp_stt

            stt_text, stt_engine = await mp_stt.transcribe(db, raw, mime, language="bn")
        except Exception:  # noqa: BLE001 — STT is an upgrade, never a blocker
            stt_text, stt_engine = (None, "")
    elif is_video:
        import asyncio
        import shutil
        import tempfile
        from pathlib import Path

        if shutil.which("ffmpeg"):
            try:
                with tempfile.TemporaryDirectory() as td:
                    in_v = Path(td) / "clip.mp4"
                    out_a = Path(td) / "audio.mp3"
                    out_f = Path(td) / "frame.jpg"
                    in_v.write_bytes(raw)
                    p1 = await asyncio.create_subprocess_exec(
                        "ffmpeg", "-y", "-i", str(in_v), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", str(out_a),
                        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                    )
                    await asyncio.wait_for(p1.wait(), timeout=15.0)
                    p2 = await asyncio.create_subprocess_exec(
                        "ffmpeg", "-y", "-i", str(in_v), "-vf", "select=eq(n\\,0)", "-vframes", "1", "-q:v", "4", str(out_f),
                        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                    )
                    await asyncio.wait_for(p2.wait(), timeout=10.0)
                    if out_a.exists() and out_a.stat().st_size > 256:
                        from app.assistant.master_plan import stt as mp_stt

                        stt_text, stt_engine = await mp_stt.transcribe(db, out_a.read_bytes(), "audio/mpeg", language="bn")
                    if out_f.exists() and out_f.stat().st_size > 256:
                        video_frame = out_f.read_bytes()
            except Exception:  # noqa: BLE001
                stt_text, video_frame = (None, None)
    try:
        if is_video and (stt_text or video_frame):
            extra = f"\nভিডিওর কথা ({stt_engine}): {stt_text}" if stt_text else ""
            imgs = [("image/jpeg", video_frame)] if video_frame else None
            if imgs:
                summary = (await ai_hub.run(db, "vision", system, f"{prompt}{extra}", images=imgs, max_tokens=700) or "").strip()
            else:
                summary = (await ai_hub.run(db, "chat", system, f"{prompt}{extra}", max_tokens=700) or "").strip()
        elif stt_text:
            summary = (await ai_hub.run(
                db, "chat",
                "You are Sumon's personal assistant. Below is the exact transcript of a voice message. "
                "Write in simple Bangla: (1) the exact words spoken, (2) a short 1-line summary of what the person wants, "
                "and (3) a polite 1-line suggested Bangla reply. Never invent anything not in the transcript.",
                f"Transcript ({stt_engine}):\n{stt_text}", max_tokens=700) or "").strip()
        else:
            summary = (await ai_hub.run(db, "vision", system, prompt, images=[(mime, raw)], max_tokens=700) or "").strip()
    except ai_hub.HubError as e:
        if is_video:
            return ApiResponse(data={
                "ok": False,
                "kind": kind,
                "summary": "ভিডিওটি এখন পুরোপুরি বিশ্লেষণ করা যায়নি — সরাসরি ভিডিও বুঝতে Gemini-র ছবি-ভিডিও বোঝার চাবি বা সহকারীর সিস্টেমে ভিডিও বোঝার ব্যবস্থা চালু থাকতে হবে। বানিয়ে কিছু বলা হয়নি।",
                "pattern": "ভিডিও",
                "suggested_reply": "",
                "stt_engine": "",
            })
        raise HTTPException(e.status, e.message_bn)
    pat = dw.read_pattern(f"{body.caption} {summary}")
    suggested = dw.rule_draft(pat, "bn", "আপনি", False, 0)
    return ApiResponse(data={
        "ok": True,
        "kind": kind,
        "summary": summary,
        "pattern": pat.label,
        "suggested_reply": suggested,
        "stt_engine": (stt_engine or "gemini_audio") if is_audio else "",
    })


@router.post("/admin/wa/report/send-owner", response_model=ApiResponse)
async def send_owner_report_now(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Send an instant report to the owner's 2nd WhatsApp number and Telegram."""
    cfg = await wcfg.load_config(db, force=True)
    res = await alerts_mod.send_owner_report(db, cfg)
    if not res["whatsapp_queued"] and not res["telegram"]:
        raise HTTPException(status_code=400, detail="২য় WhatsApp নম্বর বা Telegram সেট করা নেই")
    msg = "রিপোর্ট ২য় WhatsApp-এ পাঠানো হয়েছে" if res["whatsapp_queued"] else "রিপোর্ট Telegram-এ পাঠানো হয়েছে"
    return ApiResponse(data=res, message=msg)


class BulkInboxIn(BaseModel):
    action: str = Field(pattern="^(auto_organize|approve_all_drafts|mark_done|delete_contacts)$")
    contact_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)


@router.post("/admin/wa/inbox/bulk", response_model=ApiResponse)
async def bulk_inbox_action(body: BulkInboxIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Bulk AI & bot inbox actions: auto-organize waiting chats, approve drafts in batch, mark done, or delete selected."""
    from app.assistant import wa_ai

    n = brain.bn_digits
    if body.action == "approve_all_drafts":
        app_cfg = await wcfg.load_config(db, scope="app")
        web_cfg = await wcfg.load_config(db, scope="web")
        q = select(WaMessage).where(WaMessage.direction == "out", WaMessage.status == "draft")
        if body.contact_ids:
            q = q.where(WaMessage.contact_id.in_(body.contact_ids))
        drafts = (await db.execute(q.limit(40))).scalars().all()
        sent_n = 0
        for m in drafts:
            c = await db.get(WaContact, m.contact_id)
            if c and c.is_blocked:
                continue
            if c and brain.is_no_reply_sender(c):
                continue  # bank SMS / automatic mail: nobody reads a reply, the draft stays unsent
            plain_chk = privacy.unseal(m.body) or ""
            if not wa_ai._clean_draft(plain_chk) or wa_ai.has_context_tag(plain_chk):
                continue  # an internal tag or an AI refusal inside: never sent by a bulk tap
            sc_cfg = web_cfg if (c and (c.channel or "whatsapp") == "whatsapp") else app_cfg
            if not wcfg.is_active(sc_cfg):
                continue
            if c and (c.channel or "whatsapp") == "whatsapp" and not (c.phone or "").isdigit():
                continue  # BSUID-only: stays a held draft, bulk approval cannot send it
            plain = privacy.unseal(m.body) or ""
            if "{" in plain:  # old drafts: real name in, never a raw {owner} mark
                cleaned = wcfg.fill_owner_placeholders(plain, sc_cfg)
                if cleaned != plain:
                    m.body = privacy.seal(cleaned) if (c and privacy.is_private(c)) else cleaned
            m.meta = {**(m.meta or {}), "owner_approved": True, "owner_approved_at": _now().isoformat(timespec="seconds")}
            m.status, m.send_after = "queued", _now()
            if c:
                c.unread = 0
                await alerts_mod.clear_held_for_contact(db, c)
            await db.commit()
            if await flow.deliver(db, m.id):
                sent_n += 1
        return ApiResponse(data={"sent": sent_n, "total": len(drafts)}, message=f"{n(sent_n)}টি খসড়া পাঠানো হয়েছে")

    if body.action == "mark_done":
        if not body.contact_ids:
            return ApiResponse(data={"count": 0}, message="কোনো চ্যাট বাছা হয়নি")
        rows = (await db.execute(select(WaContact).where(WaContact.id.in_(body.contact_ids)))).scalars().all()
        for c in rows:
            c.state, c.unread, c.hold_until = "done", 0, None
            await alerts_mod.clear_held_for_contact(db, c)
        await db.commit()
        return ApiResponse(data={"count": len(rows)}, message=f"{n(len(rows))}টি চ্যাট শেষ হয়েছে")

    if body.action == "delete_contacts":
        if not body.contact_ids:
            return ApiResponse(data={"count": 0}, message="কোনো চ্যাট বাছা হয়নি")
        rows = (await db.execute(select(WaContact).where(WaContact.id.in_(body.contact_ids)))).scalars().all()
        cnt = 0
        for c in rows:
            if c.is_family or c.is_vip:
                continue  # safety: never bulk-delete family or VIP
            await alerts_mod.clear_held_for_contact(db, c)
            await db.delete(c)
            cnt += 1
        await db.commit()
        _audit(db, admin_id, "wa_bulk_delete", None, {"count": cnt})
        return ApiResponse(data={"count": cnt}, message=f"{n(cnt)}টি চ্যাট মুছে ফেলা হয়েছে")

    if body.action == "auto_organize":
        waiting = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_blocked == False).limit(30))).scalars().all()  # noqa: E712
        drafted, done_cnt, spam_cnt = 0, 0, 0
        # Old drafts nobody should ever get (bank SMS / automatic mail, an internal tag, an AI refusal) are set aside the same
        # way the owner's own "বাতিল" does it: status "discarded", nothing deleted.
        bad_n = 0
        for m, c in (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                                      .where(WaMessage.direction == "out", WaMessage.status == "draft").limit(300))).all():
            txt = privacy.unseal(m.body) or ""
            if brain.is_no_reply_sender(c) or (txt and (not wa_ai._clean_draft(txt) or wa_ai.has_context_tag(txt))):
                m.status = "discarded"
                m.meta = {**(m.meta or {}), "discarded_by": "auto_organize"}
                bad_n += 1
        for c in waiting:
            if c.category == "spam":
                c.state, c.unread = "done", 0
                spam_cnt += 1
                continue
            if brain.is_no_reply_sender(c):
                continue  # no draft for a bank SMS or an automatic mail sender
            has_draft = (await db.execute(select(WaMessage.id).where(WaMessage.contact_id == c.id, WaMessage.status == "draft").limit(1))).first() is not None
            if not has_draft and not privacy.is_private(c):
                try:
                    res = await wa_ai.suggest_reply(db, c.id)
                    if res.get("text"):
                        db.add(WaMessage(contact_id=c.id, direction="out", kind="text", body=res["text"], reason="auto_organize", status="draft"))
                        drafted += 1
                except Exception:  # noqa: BLE001
                    pass
        await db.commit()
        return ApiResponse(data={"drafted": drafted, "spam_cleared": spam_cnt, "done": done_cnt, "bad_drafts": bad_n},
                           message=f"সাজানো হয়েছে: {n(drafted)}টি নতুন খসড়া, {n(spam_cnt)}টি স্প্যাম আলাদা"
                                   + (f", {n(bad_n)}টি অকাজের খসড়া বাতিল" if bad_n else ""))
    return ApiResponse(data={}, message="কোনো কাজ করা হয়নি")


@router.post("/admin/wa/tasks/clean-old", response_model=ApiResponse)
async def clean_old_tasks(days: int = Query(7, ge=1, le=365), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Open tasks whose due time passed more than `days` days ago are marked ABANDONED — closed without being done, never
    falsely "completed" (is_done stays False, done_at stays empty). Nothing is deleted; the owner can still see them
    under show=done and reopen one by confirming it. Already-abandoned tasks are not counted again."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    rows = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned", WaTask.due_at.is_not(None), WaTask.due_at < cutoff))).scalars().all()  # noqa: E712
    for t in rows:
        t.source = "abandoned"
    await db.commit()
    return ApiResponse(data={"abandoned": len(rows)}, message=f"{brain.bn_digits(len(rows))}টি পুরোনো কাজ পরিত্যক্ত হিসেবে চিহ্নিত করা হলো (শেষ হয়েছে বলে নয়)")


@router.post("/admin/wa/tasks/smart-organize", response_model=ApiResponse)
async def smart_organize_tasks(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """Summarise open tasks by urgency for the owner to act on. It NEVER confirms anything: a proposed task stays
    proposed until the owner confirms it (POST /tasks/{id}/confirm) — an automatic "confirmed" here would be a lie,
    since no confidence check ever ran. Returns the proposed tasks so the owner can confirm or delete each one."""
    from app.assistant import assignments

    now = _now()
    open_tasks = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned"))).scalars().all()  # noqa: E712
    proposed = [t for t in open_tasks if t.source == assignments.PROPOSED]
    overdue = [t for t in open_tasks if t.due_at and _aw(t.due_at) < now]
    n = brain.bn_digits
    return ApiResponse(data={"confirmed": 0, "proposed": len(proposed), "total_open": len(open_tasks), "overdue": len(overdue),
                             "items": [{"id": str(t.id), "title": t.title, "due_at": _iso(t.due_at)} for t in proposed[:20]]},
                       message=f"খোলা কাজ {n(len(open_tasks))}টি (সময় পেরিয়ে গেছে {n(len(overdue))}টি) — প্রস্তাবিত {n(len(proposed))}টি আপনার নিশ্চিতকরণের অপেক্ষায়, কোনোটিই নিজে থেকে নিশ্চিত করা হয়নি")


# ── Phase 0 — "AI কী দেখল" (AI disclosure audit) ─────────────────────────────
# The stored log (privacy.read_ai_audit) is metadata only by construction:
# {at, event, provider, tier (0/1/2), pseudonymized, message_id}. It never
# recorded a char count or a model name, so those come back as 0 / null —
# honestly, not invented. "stayed_silent:*" rows share the same store but are
# silence logs, not AI disclosures, so they are left out here. Only the known
# keys are ever returned, so no stored field can leak content by accident.

_AUDIT_TIER_LABEL = {0: "tier0-local", 1: "tier1-masked", 2: "tier2-pass"}


def _audit_at(raw: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(raw))
    except (TypeError, ValueError):
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


@router.get("/admin/wa/privacy/ai-audit", response_model=ApiResponse)
async def ai_audit(days: int = Query(7, ge=1, le=90), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """What the AI saw, in the last `days` days — metadata only, newest first."""
    entries = await privacy.read_ai_audit(db)
    cutoff = _now() - timedelta(days=days)
    items: list[dict[str, Any]] = []
    for e in entries:
        if not isinstance(e, dict):
            continue
        event = str(e.get("event") or "ai_call")
        if event.startswith("stayed_silent:"):
            continue  # a silence log, not an AI disclosure
        at = _audit_at(e.get("at"))
        if at is not None and at < cutoff:
            continue
        tier = e.get("tier")
        items.append({
            "at": str(e.get("at") or ""),
            "provider": str(e.get("provider") or ""),
            "model": e.get("model") if e.get("model") else None,
            "kind": str(e.get("kind") or "chat"),
            "chars": int(e.get("chars") or 0),
            "pseudonymized": bool(e.get("pseudonymized")),
            "tier": _AUDIT_TIER_LABEL.get(tier if isinstance(tier, int) else 2, "tier2-pass"),
        })
    items.sort(key=lambda it: it["at"], reverse=True)
    return ApiResponse(data={"days": days, "total": len(items), "items": items})


# ── Phase 7 — সকালের ডাইজেস্ট (latest) ────────────────────────────────────────
@router.get("/admin/wa/digest/latest", response_model=ApiResponse)
async def digest_latest(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The morning summary, computed fresh — the same lines the scheduled
    send_app_digest sends (who is waiting, which confirmed tasks are due),
    plus this month's WhatsApp-API cost estimate. Read-only: it never sends
    anything and never marks the weekly mute-risk note (that write belongs
    to the real send). When nothing is waiting and nothing is due, lines is
    empty and the app shows its own computed digest instead.

    `pending` is the digest screen's "আজ বাকি" list: window-rescue people
    first (free 24h window closing, via flow.window_rescue_list), then the
    waiting people, then the due confirmed tasks — the same app-scoped
    waiting/tasks the lines are built from, so the website's WhatsApp work
    can never leak in. Item shape matches the unified /admin/wa/pending
    items ({kind, id, contact_id, title, detail, ...}); rescue items add
    remaining_min. A rescue person is not repeated as a waiting item.
    Family/private chats appear by name only, never with their words —
    the same rule as the lines. Empty list when nothing is left today."""
    from app.assistant import assignments

    now = flow.utcnow()
    app_channel = WaContact.channel != "whatsapp"  # the website's WhatsApp has its own summary
    waiting = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.is_blocked == False, app_channel)  # noqa: E712
                                .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(50))).scalars().all()
    waiting = [c for c in waiting if c.category != "spam"]
    urgent = [c for c in waiting if c.priority in (1, 2, 4)]
    # Tasks are joined to their contact so the website's WhatsApp tasks never leak into the app's summary
    # (a task with no contact is the owner's own — it belongs to both). Abandoned tasks are not open work.
    tasks = (await db.execute(select(WaTask).outerjoin(WaContact, WaTask.contact_id == WaContact.id).where(
        WaTask.is_done == False, WaTask.source != "abandoned", WaTask.due_at.isnot(None), WaTask.source != assignments.PROPOSED,  # noqa: E712
        WaTask.due_at <= now + timedelta(days=1),
        (WaTask.contact_id.is_(None)) | app_channel).order_by(WaTask.due_at).limit(20))).scalars().all()
    n = brain.bn_digits
    lines: list[str] = []
    if waiting or tasks:
        lines = [f"সকালের সারাংশ: {n(len(waiting))} জন উত্তরের অপেক্ষায় (জরুরি {n(len(urgent))} জন), আজকের/সময় পেরিয়ে গেছে কাজ {n(len(tasks))}টি।"]
        for c in urgent[:5]:
            who = c.name or c.phone.split(":", 1)[-1]
            lines.append(f"• {who}" + ("" if (c.is_family or privacy.is_private(c)) else f": {(c.need or c.summary or '')[:70]}"))
        lines += [f"✓ {t.title[:80]}" for t in tasks[:4]]
    # "আজ বাকি" list for the app's digest card, from the SAME app-scoped
    # waiting/tasks as the lines above (no extra query, no web leak).
    # window_rescue_list is called per contact so each rescue item keeps its
    # exact contact_id; the selection rule itself stays in wa_flow.
    pending: list[dict[str, Any]] = []
    rescue_ids: set[Any] = set()
    for c in waiting:
        # _aw: a naive last_inbound_at (SQLite) must not crash the subtraction inside window_rescue_list.
        rescue = flow.window_rescue_list([SimpleNamespace(name=c.name, phone=c.phone, last_inbound_at=_aw(c.last_inbound_at))], now)
        if not rescue:
            continue
        rescue_ids.add(c.id)
        remaining = int(rescue[0]["remaining_min"])
        pending.append({"kind": "window_rescue", "id": str(c.id), "contact_id": str(c.id),
                        "title": c.name or c.phone.split(":", 1)[-1],
                        "detail": f"ফ্রি জানালা বন্ধ হতে {n(remaining)} মিনিট বাকি — তার আগে উত্তর দিন",
                        "priority": c.priority, "due_at": None, "created_at": _iso(c.last_message_at),
                        "late": False, "long_overdue": False, "proposed": False, "unread": c.unread,
                        "remaining_min": remaining})
    pending.sort(key=lambda it: it["remaining_min"])  # closing soonest first
    for c in [c for c in waiting if c.id not in rescue_ids][:10]:
        pending.append({"kind": "waiting", "id": str(c.id), "contact_id": str(c.id),
                        "title": c.name or c.phone.split(":", 1)[-1],
                        "detail": "" if (c.is_family or privacy.is_private(c)) else (c.need or c.summary or "")[:120],
                        "priority": c.priority, "due_at": None, "created_at": _iso(c.last_message_at),
                        "late": False, "long_overdue": False, "proposed": False, "unread": c.unread})
    for t in tasks[:10]:
        due = _aw(t.due_at)
        pending.append({"kind": "task", "id": str(t.id), "contact_id": str(t.contact_id) if t.contact_id else None,
                        "title": t.title, "detail": "", "priority": None, "due_at": _iso(t.due_at),
                        "created_at": _iso(t.created_at), "late": bool(due and due < now),
                        "long_overdue": bool(due and due < now - timedelta(days=3)),
                        "proposed": False, "unread": None})
    cfg = await wcfg.load_config(db, scope="app")  # app-scoped content: the app's own morning summary time, never the website's
    digest_time = str((cfg.get("notify") or {}).get("digest_time") or "08:00")
    cost = await flow.meta_cost_status(db)
    cost_note = (f"এই মাসে {n(int(cost['count']))}টি স্বয়ংক্রিয় উত্তর · ফ্রি বাকি আনুমানিক {n(int(cost['free_left']))}টি"
                 f" · আনুমানিক খরচ ${float(cost['estimated_cost_usd']):.2f}")
    return ApiResponse(data={"at": None, "time": digest_time, "lines": lines, "cost_note": cost_note, "pending": pending})
