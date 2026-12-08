"""Unified WhatsApp Coexistence, ABO Local Cache, Bangladeshi Voice, Teach/Sylheti,
Payment Verification, 1-Page QR Pairing, and OTP Password Reset routes for Sumon VA.

All app-facing endpoints live under `/admin/wa/coex/*` (`Depends(owner_or_device(OWNER))`)
so the Android native `VaBridgeModule` allowlist (`/admin/wa/*`) permits them seamlessly.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, PlainTextResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.routes.wa_assistant import OWNER, _api_base, _audit
from app.assistant import abo_store_sync
from app.assistant import privacy
from app.assistant import wa_brain as brain
from app.assistant import wa_coexist as coexist
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow as flow
from app.assistant import wa_payments, wa_send, wa_teach, wa_voice_tts
from app.assistant.channels import alerts as alerts_mod
from app.assistant.channels import wake
from app.core.config import settings
from app.core.database import get_db
from app.core.device_auth import owner_or_device
from app.core.rate_limit import rate_limit
from app.core.security import hash_password
from app.models.models import ActivityLog
from app.models.wa import WaContact, WaMessage
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["whatsapp-coexistence"])
MAX_HOOK_BYTES = 5_000_000
META_SAMPLE_PHONE_ID = "123456123"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _pair_token_sign(exp_ts: int) -> str:
    msg = f"coex-pair:{exp_ts}".encode("utf-8")
    sig = hmac.new(settings.SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()[:32]
    return f"{exp_ts}.{sig}"


def _pair_token_verify(tok: str) -> bool:
    parts = (tok or "").strip().split(".", 1)
    if len(parts) != 2 or not parts[0].isdigit():
        return False
    exp_ts = int(parts[0])
    if exp_ts < int(time.time()):
        return False
    expected = _pair_token_sign(exp_ts)
    return hmac.compare_digest(tok.strip(), expected)


def _text_of(m: dict[str, Any]) -> tuple[str, str, str]:
    t = m.get("type", "text")
    if t == "text":
        return "text", (m.get("text") or {}).get("body", ""), ""
    if t == "audio":
        return "audio", "", (m.get("audio") or {}).get("id", "")
    if t in ("image", "video", "document"):
        x = m.get(t) or {}
        return t if t != "document" else "doc", x.get("caption") or x.get("filename") or f"[{t}]", x.get("id", "")
    if t == "button":
        return "text", (m.get("button") or {}).get("text", ""), ""
    if t == "interactive":
        i = m.get("interactive") or {}
        r = i.get("button_reply") or i.get("list_reply") or {}
        return "text", r.get("title", ""), ""
    if t == "location":
        loc = m.get("location") or {}
        label = " — ".join(p for p in (loc.get("name"), loc.get("address")) if p)
        coords = f"{loc.get('latitude')},{loc.get('longitude')}" if loc.get("latitude") is not None else ""
        return "other", f"[লোকেশন: {label or coords or 'লোকেশন'}]", ""
    if t == "sticker":
        return "other", "[স্টিকার]", (m.get("sticker") or {}).get("id", "")
    if t == "reaction":
        return "other", f"[রিঅ্যাকশন: {(m.get('reaction') or {}).get('emoji') or '👍'}]", ""
    if t == "contacts":  # Phase 9: parse the vCard (name/phone) instead of dropping it to "[contacts]"
        return "other", coexist.parse_contact_card(m)[0], ""
    if t in ("poll", "poll_update"):  # Phase 9: parse question/options/votes instead of "[poll]"
        return "other", coexist.parse_poll(m)[0], ""
    if t in ("errors", "system", "unsupported"):
        return "other", "[সিস্টেম বার্তা]", ""
    return "other", f"[{t}]", ""


def _rich_text_of(m: dict[str, Any]) -> tuple[str, str, str, dict[str, Any]]:
    """_text_of plus the structured meta for parsed types (contact card / poll)."""
    kind, body, media = _text_of(m)
    extra: dict[str, Any] = {}
    if m.get("type") == "contacts":
        extra.update(coexist.parse_contact_card(m)[1])
    elif m.get("type") in ("poll", "poll_update"):
        extra.update(coexist.parse_poll(m)[1])
    return kind, body, media, extra


# One "owner took over" semantic, both paths (Phase 9): the notification path already
# holds 12h (wa_config hold_hours); the webhook echo path used to fall back to 0.25h.
OWNER_TAKEOVER_HOLD_HOURS = coexist.OWNER_TAKEOVER_HOLD_HOURS


def _owner_hold_hours(cfg: dict[str, Any]) -> float:
    """Owner-takeover hold in hours: the configured hold_hours, or 12h when unset."""
    return float(cfg.get("hold_hours") or OWNER_TAKEOVER_HOLD_HOURS)


# ── 1. Official Meta WhatsApp Cloud / Coexistence Webhook ────────────────────

async def _record_hook_event(db: AsyncSession, field: str, detail: str, pid: str = "") -> None:
    """Append a privacy-safe webhook event (no message bodies or full phone numbers) to `wa_recent_events`."""
    try:
        raw = await flow._get_val(db, "wa_recent_events")
        events = json.loads(raw) if raw else []
        if not isinstance(events, list):
            events = []
    except ValueError:
        events = []
    events.insert(0, {
        "ts": _now().isoformat(timespec="seconds"),
        "field": field[:40],
        "detail": detail[:100],
        "pid_tail": pid[-4:] if pid else "",
    })
    await flow._set_val(db, "wa_recent_events", json.dumps(events[:20], ensure_ascii=False))


@router.get("/wa/webhook")
async def verify_meta_webhook(request: Request, db: AsyncSession = Depends(get_db)):
    q = request.query_params
    expected = (await wcfg.get_secrets(db)).get("verify_token", "")
    if q.get("hub.mode") == "subscribe" and expected and hmac.compare_digest(q.get("hub.verify_token", ""), expected):
        await flow._set_val(db, "wa_hook_verified_at", _now().isoformat(timespec="seconds"))
        await db.commit()
        return PlainTextResponse(q.get("hub.challenge", ""))
    raise HTTPException(status_code=403, detail="forbidden")


@router.post("/wa/webhook", dependencies=[Depends(rate_limit("wa-hook", 1500, 60))])
async def receive_meta_webhook(request: Request, background: BackgroundTasks, db: AsyncSession = Depends(get_db)):
    if int(request.headers.get("content-length") or 0) > MAX_HOOK_BYTES:
        raise HTTPException(status_code=413, detail="too large")
    raw = await request.body()
    if len(raw) > MAX_HOOK_BYTES:
        raise HTTPException(status_code=413, detail="too large")
    creds = await wcfg.get_secrets(db)
    if not creds.get("app_secret"):
        raise HTTPException(status_code=503, detail="not configured")
    if not wa_send.verify_signature(creds["app_secret"], raw, request.headers.get("x-hub-signature-256")):
        raise HTTPException(status_code=403, detail="bad signature")

    await flow._set_val(db, "wa_hook_last_ok_at", _now().isoformat(timespec="seconds"))
    cfg = await wcfg.load_config(db)
    try:
        payload = json.loads(raw)
    except ValueError:
        return {"ok": True}

    new_ids: list[uuid.UUID] = []
    for entry in payload.get("entry") or []:
        for ch in entry.get("changes") or []:
            val, field = ch.get("value") or {}, ch.get("field")
            names = {c.get("wa_id"): (c.get("profile") or {}).get("name") for c in val.get("contacts") or []}
            pid = str((val.get("metadata") or {}).get("phone_number_id") or "")
            allowed_pids = (creds["phone_number_id"],) if settings.APP_ENV == "production" else (creds["phone_number_id"], META_SAMPLE_PHONE_ID)
            if field in ("messages", "history", "smb_app_state_sync", "smb_message_echoes") and pid and creds.get("phone_number_id") and pid not in allowed_pids:
                continue

            if field == "messages":
                biz_phone = brain.normalize_phone(str((val.get("metadata") or {}).get("display_phone_number") or ""))
                for m in val.get("messages") or []:
                    if await coexist.edit_or_revoke(db, m, _text_of) or await coexist.unsupported(db, m):
                        continue
                    wid = m.get("id")
                    if not wid or (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == wid))).first():
                        continue
                    phone = brain.normalize_phone(m.get("from", "")) or str(m.get("from_user_id") or "")[:20]
                    if not phone:
                        continue
                    ts = datetime.fromtimestamp(int(m.get("timestamp") or _now().timestamp()), tz=timezone.utc)
                    # Phase 9: a reaction is linked to its original message, never a standalone line.
                    if await coexist.link_reaction(db, m, phone, ts):
                        continue
                    try:
                        async with db.begin_nested():
                            contact = await flow.upsert_contact(db, phone, names.get(m.get("from")))
                            kind, body, media, rich_meta = _rich_text_of(m)
                            safe_body, masked = privacy.mask_secrets((body or "")[:4000])
                            mp_flags: dict[str, Any] = {}
                            try:
                                from app.assistant.master_plan import digital_life, security_guard

                                if security_guard.looks_like_trap(safe_body):
                                    mp_flags["injection_suspect"] = True
                                if digital_life.scam_check(safe_body)["scam_risk"]:
                                    mp_flags["scam_risk"] = True
                            except Exception:  # noqa: BLE001
                                mp_flags = {}
                            is_self = bool(biz_phone and phone == biz_phone)
                            stored_body = privacy.seal(safe_body) if privacy.is_private(contact) else safe_body
                            # Phase 9: group tag (so wa_flow's group gate refuses auto-reply),
                            # reply/status-reply context, mute signal, parsed contact/poll meta.
                            reply_meta = await coexist.reply_context_meta(db, m)
                            msg_meta: dict[str, Any] = {
                                **rich_meta,
                                **({"media_id": media} if media else {}),
                                **({"masked": True} if masked else {}),
                                **mp_flags,
                                **({"group": True} if coexist.is_group_message(m, val) else {}),
                                **reply_meta,
                                **({"muted": True} if coexist.is_muted_signal(m) else {}),
                            }
                            if media:
                                # Phase 9: media metadata + 7-day expiry recorded on arrival (meta JSON).
                                msg_meta = coexist.media_arrival_meta(msg_meta, media, kind, _now())
                            msg = WaMessage(
                                contact_id=contact.id, direction="in", wa_id=wid, kind=kind,
                                body=stored_body, status="received",
                                meta=msg_meta, created_at=ts,
                            )
                            db.add(msg)
                            if is_self:
                                contact.unread = 0
                                contact.state = "done"
                            else:
                                contact.unread += 1
                            contact.last_inbound_at = contact.last_message_at = ts
                            await db.flush()
                            if rich_meta.get("poll", {}).get("is_update"):
                                await coexist.refresh_poll_original(db, contact.id, rich_meta)
                            if kind == "audio" and not is_self:
                                # Phase 9: join the webhook audio row with the listener's
                                # duration row (same voice note) — best effort, never fatal.
                                try:
                                    await coexist.merge_webhook_audio(db, phone, msg, ts)
                                except Exception:  # noqa: BLE001
                                    pass
                            if media and not is_self:
                                # Phase 9: fetch the bytes promptly (media IDs die in 7 days)
                                # in a background task, so the webhook's 200 stays fast.
                                background.add_task(
                                    coexist.download_and_record_media, media, msg.id, creds,
                                    allow_storage=coexist.media_storage_enabled(cfg),
                                )
                            if (_now() - ts) <= flow.WINDOW and not is_self:
                                new_ids.append(msg.id)
                    except IntegrityError:
                        continue

                for s in val.get("statuses") or []:
                    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == s.get("id")))).scalar_one_or_none()
                    if row:
                        st_val = str(s.get("status", ""))[:12]
                        row.delivery = st_val
                        if st_val == "failed":
                            row.status, row.error = "failed", str((s.get("errors") or [{}])[0].get("title", ""))[:290]

            elif field == "smb_message_echoes":
                hold_hrs = _owner_hold_hours(cfg)  # Phase 9: aligned to 12h — same "owner took over" as the notification path
                for m in val.get("message_echoes") or []:
                    wid = m.get("id")
                    to_ph = brain.normalize_phone(str(m.get("to") or ""))
                    if not wid or not to_ph or (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == wid))).first():
                        continue
                    try:
                        async with db.begin_nested():
                            contact = await flow.upsert_contact(db, to_ph, None)
                            kind, body, _ = _text_of(m)
                            safe_echo, _ = privacy.mask_secrets((body or "")[:4000])
                            stored_echo = privacy.seal(safe_echo) if privacy.is_private(contact) else safe_echo
                            ts = datetime.fromtimestamp(int(m.get("timestamp") or _now().timestamp()), tz=timezone.utc)
                            db.add(WaMessage(
                                contact_id=contact.id, direction="out", wa_id=wid, kind=kind,
                                body=stored_echo, status="sent", reason="owner", sent_at=ts, created_at=ts,
                            ))
                            contact.unread = 0
                            contact.state = "owner"
                            contact.hold_until = _now() + timedelta(hours=max(0.1, hold_hrs))
                            contact.last_outbound_at = contact.last_message_at = ts
                            await alerts_mod.clear_held_for_contact(db, contact)
                    except IntegrityError:
                        continue

            elif field == "history":
                await coexist.history(db, cfg, val, _text_of)
                await _record_hook_event(db, field, "পুরোনো চ্যাট সিঙ্ক", pid)
            elif field == "smb_app_state_sync":
                await coexist.contacts_sync(db, val)
                await _record_hook_event(db, field, "ফোনের কন্ট্যাক্ট সিঙ্ক", pid)
            elif field == "account_update":
                await coexist.account_update(db, val)
                await _record_hook_event(db, field, "অ্যাকাউন্ট অবস্থা পরিবর্তন", pid)

            if field == "messages":
                m_cnt = len(val.get("messages") or [])
                s_cnt = len(val.get("statuses") or [])
                if m_cnt:
                    await _record_hook_event(db, field, f"নতুন বার্তা ({m_cnt}টি)", pid)
                elif s_cnt:
                    await _record_hook_event(db, field, f"ডেলিভারি অবস্থা ({s_cnt}টি)", pid)
            elif field == "smb_message_echoes" and (val.get("message_echoes") or []):
                await _record_hook_event(db, field, f"আপনার ফোন থেকে পাঠানো ({len(val.get('message_echoes') or [])}টি)", pid)

    await db.commit()
    wake.notify()
    for mid in new_ids:
        background.add_task(flow.process_inbound, mid)
    return {"ok": True}


# ── 2. Coexistence Status, Secrets & Self-Contained 1-Page QR Pairing ────────

class CoexSecretsIn(BaseModel):
    token: str = Field(default="", max_length=600)
    phone_number_id: str = Field(default="", max_length=80)
    waba_id: str = Field(default="", max_length=80)
    app_secret: str = Field(default="", max_length=200)
    app_id: str = Field(default="", max_length=80)
    es_config_id: str = Field(default="", max_length=80)
    verify_token: str = Field(default="", max_length=120)


@router.get("/admin/wa/coex/status", response_model=ApiResponse)
async def coex_status(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    creds = await wcfg.get_secrets(db)
    verify_tok = await wcfg.ensure_verify_token(db)
    cfg = await wcfg.load_config(db)
    abo_snap = await abo_store_sync.get_cached_store(db)
    rules = await wa_teach.list_rules(db)
    pays = await wa_payments.list_payments(db)
    try:
        hist = json.loads(await flow._get_val(db, coexist.STATE_KEY) or "{}")
    except ValueError:
        hist = {}
    lost = await flow._get_val(db, coexist.LOST_KEY)
    hook_ok = await flow._get_val(db, "wa_hook_last_ok_at") or await flow._get_val(db, "wa_hook_ok_at")
    hook_verified = await flow._get_val(db, "wa_hook_verified_at")
    try:
        raw_ev = await flow._get_val(db, "wa_recent_events")
        recent_events = json.loads(raw_ev) if raw_ev else []
        if not isinstance(recent_events, list):
            recent_events = []
    except ValueError:
        recent_events = []

    hist_dict = hist if isinstance(hist, dict) else {}
    hist_msgs = int(hist_dict.get("messages") or hist_dict.get("count") or 0)
    hist_pct = int(hist_dict.get("pct") or hist_dict.get("progress") or (100 if hist_dict.get("done") else 0))
    if "messages" not in hist_dict and hist_msgs:
        hist_dict = {**hist_dict, "messages": hist_msgs, "pct": hist_pct}
    has_creds = bool(creds.get("phone_number_id") and creds.get("token"))
    has_secret = bool(creds.get("app_secret"))
    coex_ok = wa_send.ready(creds) and not bool(lost)
    ai_on = bool((cfg.get("ai") or {}).get("enabled", True))
    master_on = bool(cfg.get("enabled"))
    voice_cfg = cfg.get("voice") or {"mode": "TEXT_AND_VOICE", "gender": "male", "on_text_inbound": False, "fallback_to_text": True}
    checks = [
        {"key": "creds", "label": "Phone Number ID ও Access Token", "ok": has_creds, "detail": "দুটোই বসানো আছে" if has_creds else "চাবি বসানো বাকি"},
        {"key": "app_secret", "label": "App Secret যাচাই", "ok": has_secret, "detail": "সুরক্ষিতভাবে সংরক্ষিত" if has_secret else "App Secret বসানো বাকি"},
        {"key": "coex_active", "label": "Coexistence সংযোগ (ফোন + সার্ভার)", "ok": coex_ok, "detail": "যুক্ত ও সচল" if coex_ok else (lost or "সংযোগ চালু হয়নি")},
        {"key": "history", "label": "পুরোনো চ্যাটের ইতিহাস", "ok": bool(hist_msgs or hist_dict.get("done")), "detail": f"{hist_msgs}টি বার্তা ({hist_pct}%)" if hist_msgs else "এখনও সিঙ্ক হয়নি"},
        {"key": "webhook_verified", "label": "Meta Webhook যাচাই", "ok": bool(hook_verified), "detail": f"যাচাই হয়েছে: {hook_verified}" if hook_verified else "Meta-তে নতুন Webhook URL বসাতে হবে"},
        {"key": "last_meta_msg", "label": "Meta থেকে লাইভ সিগন্যাল", "ok": bool(hook_ok), "detail": f"সর্বশেষ: {hook_ok}" if hook_ok else "এখনও সিগন্যাল আসেনি"},
        {"key": "ai_ready", "label": "AI ব্রেইন ও সারাংশ", "ok": ai_on, "detail": "চালু আছে" if ai_on else "বন্ধ আছে"},
        {"key": "abo_cache", "label": "ABO দোকান ক্যাটালগ সিঙ্ক", "ok": bool(abo_snap.get("synced_at")), "detail": f"হালনাগাদ: {abo_snap.get('synced_at')}" if abo_snap.get("synced_at") else "এখনও সিঙ্ক হয়নি"},
        {"key": "teach_voice", "label": "শেখানো নিয়ম ও বাংলা ভয়েস", "ok": True, "detail": f"{len(rules)}টি নিয়ম · ভয়েস: {voice_cfg.get('mode', 'TEXT_AND_VOICE')}"},
        {"key": "master_switch", "label": "সহকারী মূল সুইচ", "ok": master_on, "detail": f"চালু ({cfg.get('mode', 'auto')})" if master_on else "নিরাপদে বন্ধ (প্রস্তুত হলে চালু করবেন)"},
    ]
    ok_count = sum(1 for c in checks if c["ok"])

    return ApiResponse(data={
        "connected": coex_ok,
        "webhook_url": f"{_api_base()}/api/v1/wa/webhook",
        "verify_token": verify_tok,
        "hook_verified_at": hook_verified or None,
        "last_webhook_at": hook_ok or None,
        "lost_reason": lost or None,
        "history_state": hist_dict,
        "recent_events": recent_events[:20],
        "health": {"ok_count": ok_count, "total": len(checks), "checks": checks},
        "secrets": wcfg.masked(creds),
        "voice": voice_cfg,
        "abo": cfg.get("abo") or {},
        "abo_cache": {
            "synced_at": abo_snap.get("synced_at"),
            "counts": abo_snap.get("counts") or {},
            "last_error": abo_snap.get("last_error"),
        },
        "teach_count": len(rules),
        "payments_total": pays.get("total", 0),
    })


@router.post("/admin/wa/coex/secrets", response_model=ApiResponse)
async def coex_save_secrets(body: CoexSecretsIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    patch = {k: v for k, v in body.model_dump().items() if v.strip()}
    saved = await wcfg.save_secrets(db, patch)
    _audit(db, admin_id, "wa_coex_secrets", None, {"fields": list(patch.keys())})
    await db.commit()
    return ApiResponse(data={"secrets": wcfg.masked(saved)}, message="WhatsApp Coexistence গোপন তথ্য সংরক্ষিত হয়েছে")


@router.post("/admin/wa/coex/test", response_model=ApiResponse)
async def coex_test_connection(sync_history: bool = Query(False), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    creds = await wcfg.get_secrets(db)
    chk = await wa_send.check(creds)
    sync_res = None
    if chk.get("ok") and sync_history:
        sync_res = await wa_send.trigger_coexistence_sync(creds)
    return ApiResponse(data={**chk, "sync": sync_res}, message=chk.get("message") or "পরীক্ষা সম্পন্ন")


@router.post("/admin/wa/coex/pair-link", response_model=ApiResponse)
async def coex_create_pair_link(_a: str = Depends(owner_or_device(OWNER))):
    exp = int(time.time()) + 900
    tok = _pair_token_sign(exp)
    return ApiResponse(
        data={"pair_url": f"{_api_base()}/api/v1/wa/coexist-pair?t={tok}", "expires_in": 900},
        message="১৫ মিনিটের নিরাপদ সংযোগ লিংক তৈরি হয়েছে",
    )


class EmbeddedCompleteIn(BaseModel):
    t: str = Field(..., max_length=120)
    code: str = Field(default="", max_length=1000)
    phone_number_id: str = Field(default="", max_length=80)
    waba_id: str = Field(default="", max_length=80)


@router.post("/wa/coexist-pair/complete", response_model=ApiResponse)
async def coex_complete_pair(body: EmbeddedCompleteIn, db: AsyncSession = Depends(get_db)):
    if not _pair_token_verify(body.t):
        raise HTTPException(status_code=403, detail="লিংকের মেয়াদ শেষ — অ্যাপ থেকে নতুন লিংক নিন")
    creds = await wcfg.get_secrets(db)
    patch: dict[str, str] = {}
    if body.phone_number_id.strip():
        patch["phone_number_id"] = body.phone_number_id.strip()
    if body.waba_id.strip():
        patch["waba_id"] = body.waba_id.strip()
    if body.code.strip() and creds.get("app_id") and creds.get("app_secret"):
        tok = await wa_send.exchange_es_code(creds["app_id"], creds["app_secret"], body.code.strip())
        if tok:
            patch["token"] = tok
    saved = await wcfg.save_secrets(db, patch)
    if wa_send.ready(saved):
        await wa_send.trigger_coexistence_sync(saved)
    return ApiResponse(data={"connected": wa_send.ready(saved)}, message="ফোনের WhatsApp সফলভাবে যুক্ত হয়েছে!")


@router.get("/wa/coexist-pair", include_in_schema=False)
async def coex_pair_html(t: str = Query(..., max_length=120), db: AsyncSession = Depends(get_db)):
    if not _pair_token_verify(t):
        return HTMLResponse("<h3>লিংকটির মেয়াদ শেষ। অনুগ্রহ করে সুমন VA অ্যাপ থেকে আবার খুলুন।</h3>", status_code=403)
    creds = await wcfg.get_secrets(db)
    app_id = creds.get("app_id", "")
    es_cfg = creds.get("es_config_id", "")
    html = f"""<!DOCTYPE html>
<html lang="bn"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>সুমন VA · WhatsApp Coexistence সংযোগ</title>
<style>body{{font-family:system-ui,sans-serif;background:#071913;color:#ecfdf5;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:20px}}
.card{{max-width:440px;width:100%;background:#0f241d;border:1px solid rgba(52,211,153,.28);border-radius:22px;padding:28px;text-align:center}}
button{{background:linear-gradient(135deg,#059669,#0d9488);color:#fff;border:0;border-radius:14px;padding:14px 22px;font-size:15px;font-weight:700;width:100%;cursor:pointer;margin-top:16px}}
p{{color:#a7f3d0;font-size:13px;line-height:1.6}}</style></head>
<body><div class="card"><h2>📱 সুমন VA · WhatsApp সংযোগ</h2>
<p>ফোনের WhatsApp Business অ্যাপ চালু রেখেই ২৪ ঘণ্টা ক্লাউড সহকারী যুক্ত করতে নিচের বাটনে চাপুন।</p>
<button onclick="launch()">WhatsApp সংযোগ শুরু করুন</button><p id="st"></p></div>
<script src="https://connect.facebook.net/en_US/sdk.js" async defer></script>
<script>
let metaInfo={{}};
window.fbAsyncInit=function(){{FB.init({{appId:"{app_id}",autoLogAppEvents:true,xfbml:false,version:"v21.0"}});}};
window.addEventListener("message",e=>{{if(!e.origin.endsWith("facebook.com"))return;try{{const d=JSON.parse(e.data);if(d.type==="WA_EMBEDDED_SIGNUP"&&d.data)metaInfo=d.data;}}catch(_){{}}}});
function launch(){{
  const st=document.getElementById("st");
  if(!"{app_id}"||!"{es_cfg}"){{st.textContent="প্রথমে সুমন VA অ্যাপে App ID ও Config ID সংরক্ষণ করুন।";return;}}
  FB.login(r=>{{
    const code=r&&r.authResponse&&r.authResponse.code;
    if(!code){{st.textContent="সংযোগ বাতিল হয়েছে।";return;}}
    st.textContent="সংযোগ সংরক্ষণ হচ্ছে…";
    fetch("/api/v1/wa/coexist-pair/complete",{{method:"POST",headers:{{"Content-Type":"application/json"}},body:JSON.stringify({{t:"{t}",code:code,phone_number_id:metaInfo.phone_number_id||"",waba_id:metaInfo.waba_id||""}})}})
      .then(x=>x.json()).then(j=>{{st.textContent=j.message||"সম্পন্ন! এখন সুমন VA অ্যাপে ফিরে যান।";}}).catch(()=>{{st.textContent="সংরক্ষণে ত্রুটি হয়েছে।";}});
  }},{{config_id:"{es_cfg}",response_type:"code",override_default_response_type:true,extras:{{setup:{{}},featureType:"whatsapp_business_app_onboarding",sessionInfoVersion:"3"}}}});
}}
</script></body></html>"""
    return HTMLResponse(
        content=html,
        headers={
            "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://connect.facebook.net; style-src 'self' 'unsafe-inline'; connect-src 'self' https://www.facebook.com https://graph.facebook.com; frame-src https://www.facebook.com;",
            "X-Frame-Options": "SAMEORIGIN",
        },
    )


# ── 3. ABO Enterprise Local Cache Sync & Quick Catalog ───────────────────────

class AboSyncIn(BaseModel):
    api_base_url: str | None = Field(default=None, max_length=300)


@router.get("/admin/wa/coex/abo-cache", response_model=ApiResponse)
async def get_abo_cache(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    cfg = await wcfg.load_config(db)
    abo = cfg.get("abo") or {}
    snap = await abo_store_sync.get_cached_store(db)
    return ApiResponse(data={
        "synced_at": snap.get("synced_at"),
        "source_url": snap.get("source_url") or abo.get("api_base_url") or abo_store_sync.DEFAULT_API_BASE,
        "last_error": snap.get("last_error"),
        "is_stale": abo_store_sync.is_cache_stale(snap, int(abo.get("sync_interval_minutes") or 360)),
        "counts": snap.get("counts") or {},
        "store": snap.get("store") or {},
    })


@router.post("/admin/wa/coex/abo-sync", response_model=ApiResponse)
async def sync_abo_cache(body: AboSyncIn | None = None, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    api_url = (body.api_base_url or "").strip() if body else ""
    if api_url:
        await wcfg.save_config(db, {"abo": {"api_base_url": abo_store_sync.normalize_api_base(api_url)}})
    res = await abo_store_sync.sync_abo_store(db, api_base_url=api_url or None)
    _audit(db, admin_id, "wa_abo_cache_sync", None, {"ok": res.get("ok"), "counts": res.get("counts")})
    await db.commit()
    counts = res.get("counts") or {}
    msg = (
        f"ক্যাটালগ ক্যাশ হালনাগাদ হয়েছে: পণ্য {counts.get('products', 0)}টি, সেবা {counts.get('services', 0)}টি, কম্বো {counts.get('combos', 0)}টি"
        if res.get("ok")
        else f"API সংযোগ হয়নি ({res.get('last_error') or 'ত্রুটি'}) — আগের ক্যাশ অক্ষত আছে"
    )
    return ApiResponse(data=res, message=msg)


@router.get("/admin/wa/coex/catalog-quick", response_model=ApiResponse)
async def catalog_quick(q: str = Query("", max_length=60), limit: int = Query(15, ge=1, le=30), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    return ApiResponse(data=await abo_store_sync.quick_catalog_items(db, q=q, limit=limit))


# ── 4. Teach Rules, Sylheti Glossary, Payments & Voice Preview ───────────────

class TeachIn(BaseModel):
    category: str = Field(default="owner_preference", max_length=40)
    title: str = Field(..., min_length=2, max_length=120)
    rule_text: str = Field(..., min_length=3, max_length=800)
    context_scope: str = Field(default="BOTH", pattern="^(PERSONAL|BUSINESS|BOTH)$")


@router.get("/admin/wa/coex/teach", response_model=ApiResponse)
async def list_teach_rules(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    return ApiResponse(data={"items": await wa_teach.list_rules(db), "categories": list(wa_teach.TEACH_CATEGORIES)})


@router.post("/admin/wa/coex/teach", response_model=ApiResponse)
async def create_teach_rule(body: TeachIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    rule = await wa_teach.add_rule(db, category=body.category, title=body.title, rule_text=body.rule_text, context_scope=body.context_scope)
    _audit(db, admin_id, "wa_teach_add", None, {"id": rule["id"]})
    await db.commit()
    return ApiResponse(data=rule, message="নতুন নিয়ম শেখানো হয়েছে")


@router.delete("/admin/wa/coex/teach/{rid}", response_model=ApiResponse)
async def remove_teach_rule(rid: str, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    await wa_teach.delete_rule(db, rid)
    return ApiResponse(data={"deleted": True}, message="নিয়ম মুছে ফেলা হয়েছে")


class SylhetiIn(BaseModel):
    term: str = Field(..., min_length=1, max_length=60)
    meaning_bn: str = Field(..., min_length=1, max_length=120)


@router.get("/admin/wa/coex/sylheti", response_model=ApiResponse)
async def get_sylheti(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    return ApiResponse(data={"items": await wa_teach.list_sylheti_glossary(db)})


@router.post("/admin/wa/coex/sylheti", response_model=ApiResponse)
async def save_sylheti(body: SylhetiIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    items = await wa_teach.upsert_sylheti_term(db, term=body.term, meaning_bn=body.meaning_bn)
    return ApiResponse(data={"items": items}, message="সিলেটি শব্দের অর্থ সংরক্ষিত হয়েছে")


class PaymentIn(BaseModel):
    target_query: str = Field(..., min_length=1, max_length=120)
    amount: float = Field(..., gt=0)
    method: str = Field(default="বিকাশ", max_length=60)
    note: str = Field(default="", max_length=200)
    contact_id: str | None = Field(default=None, max_length=60)


class PaymentApproveIn(BaseModel):
    contact_id: str | None = Field(default=None, max_length=60)
    custom_message: str | None = Field(default=None, max_length=800)


class PaymentResolveIn(BaseModel):
    action: str = Field(pattern="^(verify|cancel)$")
    note: str = Field(default="", max_length=160)


@router.get("/admin/wa/coex/payments", response_model=ApiResponse)
async def get_payments(state: str = Query("ALL", max_length=40), db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    return ApiResponse(data=await wa_payments.list_payments(db, state=state))


@router.post("/admin/wa/coex/payments/check", response_model=ApiResponse)
async def create_payment_check(body: PaymentIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    rec = await wa_payments.initiate_payment_check(
        db, target_query=body.target_query, amount=body.amount, method=body.method, note=body.note, contact_id=body.contact_id,
    )
    return ApiResponse(data=rec, message="পেমেন্ট যাচাই প্রস্তুত হয়েছে")


@router.post("/admin/wa/coex/payments/{pid}/approve", response_model=ApiResponse)
async def approve_payment_check(pid: str, body: PaymentApproveIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    try:
        rec = await wa_payments.approve_and_send_confirmation(db, pid, contact_id=body.contact_id, custom_message=body.custom_message)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return ApiResponse(data=rec, message="পেমেন্ট জিজ্ঞাসা পাঠানো হয়েছে")


@router.post("/admin/wa/coex/payments/{pid}/resolve", response_model=ApiResponse)
async def resolve_payment_check(pid: str, body: PaymentResolveIn, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    try:
        rec = await wa_payments.verify_or_cancel(db, pid, action=body.action, note=body.note)
    except LookupError:
        raise HTTPException(status_code=404, detail="পেমেন্ট রেকর্ড পাওয়া যায়নি")
    return ApiResponse(data=rec, message="পেমেন্ট অবস্থা হালনাগাদ হয়েছে")


class VoiceTestIn(BaseModel):
    text: str = Field(default="আসসালামু আলাইকুম সুমন ভাই, আপনার একীভূত সহকারী প্রস্তুত আছে।", min_length=2, max_length=1200)
    gender: str = Field(default="male", pattern="^(male|female)$")


@router.post("/admin/wa/coex/voice-preview", response_model=ApiResponse)
async def voice_preview_b64(body: VoiceTestIn, _a: str = Depends(owner_or_device(OWNER))):
    tts = await wa_voice_tts.synthesize_bangla_voice(body.text, gender=body.gender)
    if not tts:
        raise HTTPException(status_code=503, detail="ভয়েস তৈরি করা যায়নি")
    audio_bytes, mime, _ = tts
    return ApiResponse(data={"mime": mime, "audio_b64": base64.b64encode(audio_bytes).decode("ascii")})


MAX_INLINE_MEDIA_BYTES = 6 * 1024 * 1024  # 6 MB cap for base64 JSON preview in the phone app


class CoexVoiceSendIn(BaseModel):
    contact_id: uuid.UUID
    text: str = Field(..., min_length=1, max_length=1200)
    gender: str = Field(default="male", pattern="^(male|female)$")


class CoexReactIn(BaseModel):
    contact_id: uuid.UUID
    wa_id: str = Field(..., min_length=4, max_length=160)
    emoji: str = Field(..., min_length=1, max_length=12)


@router.get("/admin/wa/coex/media/{media_id}", response_model=ApiResponse)
async def coex_fetch_media(
    media_id: str,
    db: AsyncSession = Depends(get_db),
    _a: str = Depends(owner_or_device(OWNER)),
):
    mid = (media_id or "").strip()
    if not mid or len(mid) > 120 or "/" in mid or ".." in mid:
        raise HTTPException(status_code=400, detail="সঠিক মিডিয়া আইডি নয়")
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        raise HTTPException(status_code=503, detail="WhatsApp Coexistence সংযোগ চালু নেই")
    try:
        mime, raw = await wa_send.fetch_media(creds, mid)
    except wa_send.SendError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    if len(raw) > MAX_INLINE_MEDIA_BYTES:
        raise HTTPException(status_code=413, detail="ফাইলটি ৬ MB-এর বড় — সরাসরি WhatsApp অ্যাপে দেখুন")
    return ApiResponse(data={
        "media_id": mid,
        "mime": mime,
        "size": len(raw),
        "data_b64": base64.b64encode(raw).decode("ascii"),
    })


@router.post("/admin/wa/coex/send-voice", response_model=ApiResponse)
async def coex_send_voice(
    body: CoexVoiceSendIn,
    db: AsyncSession = Depends(get_db),
    _a: str = Depends(owner_or_device(OWNER)),
):
    from app.assistant import privacy

    cfg = await wcfg.load_config(db)
    if not wcfg.is_active(cfg):
        raise HTTPException(status_code=409, detail="মূল সহকারী বা ইমার্জেন্সি স্টপ বন্ধ অবস্থায় আছে — আগে চালু করুন")
    c = await db.get(WaContact, body.contact_id)
    if not c:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    if c.is_blocked:
        raise HTTPException(status_code=409, detail="এই ব্যক্তি ব্লক করা আছেন")
    if c.channel != "whatsapp":
        raise HTTPException(status_code=400, detail="ভয়েস নোট সরাসরি শুধু WhatsApp চ্যাটে পাঠানো যায়")
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        raise HTTPException(status_code=503, detail="WhatsApp Coexistence সংযোগ চালু নেই")

    tts = await wa_voice_tts.synthesize_bangla_voice(body.text, gender=body.gender)
    if not tts:
        raise HTTPException(status_code=503, detail="বাংলা ভয়েস তৈরি করা যায়নি")
    audio_bytes, mime, filename = tts
    try:
        media_id = await wa_send.upload_media(creds, audio_bytes, mime, filename=filename)
        wa_msg_id = await wa_send.send_audio(creds, c.phone, media_id)
    except wa_send.SendError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    now = _now()
    stored_body = privacy.seal(body.text.strip()) if privacy.is_private(c) else body.text.strip()
    msg = WaMessage(
        contact_id=c.id,
        direction="out",
        wa_id=wa_msg_id or None,
        kind="audio",
        body=stored_body,
        transcript=stored_body,
        reason="owner_voice",
        status="sent",
        delivery="sent",
        sent_at=now,
        created_at=now,
        meta={"media_id": media_id, "via": "coex_voice", "gender": body.gender},
    )
    db.add(msg)
    c.unread = 0
    c.state = "owner"
    c.hold_until = now + timedelta(hours=int((await wcfg.load_config(db)).get("hold_hours", 12)))
    c.last_outbound_at = c.last_message_at = now
    await alerts_mod.clear_held_for_contact(db, c)
    await db.commit()
    return ApiResponse(
        data={"id": str(msg.id), "wa_id": wa_msg_id, "media_id": media_id},
        message="✓ বাংলা ভয়েস নোট পাঠানো হয়েছে",
    )


@router.post("/admin/wa/coex/react", response_model=ApiResponse)
async def coex_send_reaction(
    body: CoexReactIn,
    db: AsyncSession = Depends(get_db),
    _a: str = Depends(owner_or_device(OWNER)),
):
    c = await db.get(WaContact, body.contact_id)
    if not c:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    if c.channel != "whatsapp":
        raise HTTPException(status_code=400, detail="রিঅ্যাকশন শুধু WhatsApp চ্যাটে কাজ করে")
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        raise HTTPException(status_code=503, detail="WhatsApp Coexistence সংযোগ চালু নেই")
    res_id = await wa_send.send_reaction(creds, c.phone, body.wa_id, body.emoji)
    if not res_id:
        raise HTTPException(status_code=502, detail="রিঅ্যাকশন পাঠানো যায়নি")
    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == body.wa_id, WaMessage.contact_id == c.id))).scalar_one_or_none()
    if row:
        row.meta = {**(row.meta or {}), "reaction": body.emoji}
        await db.commit()
    return ApiResponse(data={"ok": True, "emoji": body.emoji}, message=f"রিঅ্যাকশন পাঠানো হয়েছে {body.emoji}")


# ── 5. OTP Password Reset for Owner Account ──────────────────────────────────

class OtpResetReqIn(BaseModel):
    email: EmailStr
    channel: str = Field(default="messenger", pattern="^(messenger|email|both)$")


class OtpResetConfirmIn(BaseModel):
    email: EmailStr
    otp_code: str = Field(..., min_length=6, max_length=10)
    new_password: str = Field(..., min_length=8, max_length=128)


@router.post("/device/otp-reset/request", response_model=ApiResponse, dependencies=[Depends(rate_limit("va-otp-req", 6, 600))])
async def request_otp_reset(body: OtpResetReqIn, db: AsyncSession = Depends(get_db)):
    from app.core import otp_reset

    res = await otp_reset.request_password_reset_otp(db, str(body.email), body.channel)
    if not res.get("sent"):
        raise HTTPException(status_code=503, detail="কোড পাঠানো যায়নি — টেলিগ্রাম বা ইমেইল সংযোগ পরীক্ষা করুন")
    return ApiResponse(data=res, message=f"৬-সংখ্যার কোড পাঠানো হয়েছে ({res.get('delivered_via')})")


@router.post("/device/otp-reset/confirm", response_model=ApiResponse, dependencies=[Depends(rate_limit("va-otp-cfm", 10, 600))])
async def confirm_otp_reset(body: OtpResetConfirmIn, db: AsyncSession = Depends(get_db)):
    from app.core import otp_reset

    user = await otp_reset.verify_and_consume_otp(db, str(body.email), body.otp_code)
    if not user:
        raise HTTPException(status_code=400, detail="কোডটি সঠিক নয় বা মেয়াদ শেষ")
    user.password_hash = hash_password(body.new_password)
    user.token_version = int(user.token_version or 0) + 1
    user.failed_login_count = 0
    user.locked_until = None
    db.add(ActivityLog(admin_id=user.id, action="update", entity_type="admin_user", entity_id=user.id, new_values={"action": "password_reset_otp"}))
    await db.commit()
    return ApiResponse(data={"reset": True}, message="পাসওয়ার্ড সফলভাবে বদলে গেছে!")
