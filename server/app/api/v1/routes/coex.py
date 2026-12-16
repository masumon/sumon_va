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
    """(kind, body, media_id) for one webhook message — fully shape-defensive:
    a nested field of the wrong JSON type degrades to empty, never raises."""
    msg = coexist.as_dict(m)

    def _body(value: Any, limit: int = 10000) -> str:
        return value[:limit] if isinstance(value, str) else coexist.scalar_str(value, limit)

    t = coexist.scalar_str(msg.get("type"), 40) or "text"
    sub = coexist.as_dict(msg.get(t))
    if t == "text":
        return "text", _body(sub.get("body")), ""
    if t == "audio":
        return "audio", "", coexist.scalar_str(sub.get("id"), 120)
    if t in ("image", "video", "document"):
        body = _body(sub.get("caption"), 4000) or coexist.scalar_str(sub.get("filename"), 300) or f"[{t}]"
        return t if t != "document" else "doc", body, coexist.scalar_str(sub.get("id"), 120)
    if t == "button":
        return "text", _body(sub.get("text"), 4000), ""
    if t == "interactive":
        reply = coexist.as_dict(sub.get("button_reply")) or coexist.as_dict(sub.get("list_reply"))
        return "text", _body(reply.get("title"), 4000), ""
    if t == "location":
        label = " — ".join(p for p in (coexist.scalar_str(sub.get("name"), 200),
                                        coexist.scalar_str(sub.get("address"), 300)) if p)
        lat, lon = sub.get("latitude"), sub.get("longitude")
        coords = f"{lat},{lon}" if isinstance(lat, (int, float)) and not isinstance(lat, bool) else ""
        return "other", f"[জায়গা: {label or coords or 'জায়গা'}]", ""
    if t == "sticker":
        return "other", "[স্টিকার]", coexist.scalar_str(sub.get("id"), 120)
    if t == "reaction":
        return "other", f"[ইমোজি সাড়া: {coexist.scalar_str(sub.get('emoji'), 12) or '👍'}]", ""
    if t == "contacts":  # Phase 9: parse the vCard (name/phone) instead of dropping it to "[contacts]"
        return "other", coexist.parse_contact_card(msg)[0], ""
    if t in ("poll", "poll_update"):  # Phase 9: parse question/options/votes instead of "[poll]"
        return "other", coexist.parse_poll(msg)[0], ""
    if t in ("errors", "system", "unsupported"):
        return "other", "[সিস্টেম বার্তা]", ""
    return "other", f"[{t}]", ""


def _rich_text_of(m: dict[str, Any]) -> tuple[str, str, str, dict[str, Any]]:
    """_text_of plus the structured meta for parsed types (contact card / poll)."""
    msg = coexist.as_dict(m)
    kind, body, media = _text_of(msg)
    extra: dict[str, Any] = {}
    if msg.get("type") == "contacts":
        extra.update(coexist.parse_contact_card(msg)[1])
    elif msg.get("type") in ("poll", "poll_update"):
        extra.update(coexist.parse_poll(msg)[1])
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
    try:
        declared_len = int(request.headers.get("content-length") or 0)
    except (TypeError, ValueError):
        declared_len = 0
    if declared_len > MAX_HOOK_BYTES:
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

    if not isinstance(payload, dict):
        return {"ok": True}

    # Poison-item isolation: every entry/change/message/status/echo is handled
    # inside its own savepoint. One malformed item (wrong JSON shapes, absurd
    # timestamps, a duplicate racing the dedup check) is skipped and rolled
    # back alone — its valid siblings in the same payload still land, and the
    # webhook still answers 200 so Meta does not redeliver the poison forever.
    new_ids: list[uuid.UUID] = []
    # (media_id, message_id, transcribe_owner_voice) — inbound audio is
    # transcribed by process_inbound; an owner voice echo has no inbound
    # processing, so its media task transcribes too.
    media_tasks: list[tuple[str, uuid.UUID, bool]] = []

    async def _safe_record_event(field: str, detail: str, pid: str) -> None:
        try:
            async with db.begin_nested():
                await _record_hook_event(db, field, detail, pid)
        except Exception:  # noqa: BLE001 — the event log must never lose messages
            pass

    for raw_entry in coexist.as_list(payload.get("entry")):
        entry = coexist.as_dict(raw_entry)
        if not entry:
            continue
        entry_id = coexist.scalar_str(entry.get("id"), 80)
        for raw_change in coexist.as_list(entry.get("changes")):
            change = coexist.as_dict(raw_change)
            if not change:
                continue
            val = coexist.as_dict(change.get("value"))
            field = coexist.scalar_str(change.get("field"), 60)
            if not val or not field:
                continue
            profiles = coexist.contact_profiles(val)
            metadata = coexist.as_dict(val.get("metadata"))
            pid = coexist.scalar_str(metadata.get("phone_number_id"), 80)
            allowed_pids = (creds["phone_number_id"],) if settings.APP_ENV == "production" else (creds["phone_number_id"], META_SAMPLE_PHONE_ID)
            if field in ("messages", "history", "smb_app_state_sync", "smb_message_echoes") and pid and creds.get("phone_number_id") and pid not in allowed_pids:
                continue

            if field == "messages":
                biz_phone = coexist.phone_key(metadata.get("display_phone_number"))
                for raw_m in coexist.as_list(val.get("messages")):
                    m = coexist.as_dict(raw_m)
                    if not m:
                        continue
                    pending_media: list[tuple[str, uuid.UUID, bool]] = []
                    pending_new: list[uuid.UUID] = []
                    try:
                        async with db.begin_nested():
                            if await coexist.edit_or_revoke(db, m, _text_of):
                                continue
                            key, bsuid = coexist.identity_key(m.get("from"), m.get("from_user_id"))
                            profile = coexist.profile_for(profiles, m.get("from"), m.get("from_user_id"))
                            ts, ts_valid = coexist.webhook_timestamp(m.get("timestamp"))
                            # unsupported/system/errors: recorded + deduplicated,
                            # never queued for automation.
                            if await coexist.record_only_message(
                                    db, m, key=key, bsuid=bsuid, profile=profile, ts=ts):
                                continue
                            wid = coexist.scalar_str(m.get("id"), 120)
                            if not wid or not key:
                                continue
                            if (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == wid))).first():
                                continue
                            # Phase 9: a reaction is linked to its original message, never a standalone line.
                            if await coexist.link_reaction(db, m, key, ts):
                                continue
                            contact = await flow.upsert_contact(
                                db, key, coexist.scalar_str(profile.get("name"), 120) or None)
                            coexist.apply_profile_meta(contact, profile, bsuid)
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
                            is_self = bool(biz_phone and key == biz_phone)
                            stored_body = privacy.seal(safe_body) if privacy.is_private(contact) else safe_body
                            # Phase 9: group tag (so wa_flow's group gate refuses auto-reply),
                            # reply/status-reply context, mute signal, parsed contact/poll meta.
                            reply_meta = await coexist.reply_context_meta(db, m)
                            msg_meta: dict[str, Any] = {
                                **rich_meta,
                                **coexist.identity_meta(key, bsuid, profile),
                                **({"media_id": media} if media else {}),
                                **({"masked": True} if masked else {}),
                                **mp_flags,
                                **({"group": True} if coexist.is_group_message(m, val) else {}),
                                **reply_meta,
                                **({"muted": True} if coexist.is_muted_signal(m) else {}),
                                **({} if ts_valid else {"timestamp_invalid": True}),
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
                                contact.unread = int(contact.unread or 0) + 1
                                # The old need/summary described the previous message; a new one makes it stale (owner audit 2026-12-14:
                                # the card kept saying "মাথার ব্যথা…" after newer messages). The brain writes a fresh one when it reads this.
                                contact.need, contact.summary = None, None
                            # Out-of-order delivery must not move contact times backwards.
                            if contact.last_inbound_at is None or ts > coexist.aware_dt(contact.last_inbound_at):
                                contact.last_inbound_at = ts
                            if contact.last_message_at is None or ts > coexist.aware_dt(contact.last_message_at):
                                contact.last_message_at = ts
                            await db.flush()
                            if coexist.as_dict(rich_meta.get("poll")).get("is_update"):
                                await coexist.refresh_poll_original(db, contact.id, rich_meta)
                            if kind == "audio" and not is_self:
                                # Phase 9: join the webhook audio row with the listener's
                                # duration row (same voice note) — best effort, never fatal.
                                try:
                                    async with db.begin_nested():
                                        await coexist.merge_webhook_audio(db, key, msg, ts)
                                except Exception:  # noqa: BLE001
                                    pass
                            if media and not is_self:
                                # Phase 9: fetch the bytes promptly (media IDs die in 7 days)
                                # in a background task, so the webhook's 200 stays fast.
                                pending_media.append((media, msg.id, False))
                            if (_now() - ts) <= flow.WINDOW and not is_self:
                                pending_new.append(msg.id)
                            elif not is_self and ts_valid and (_now() - ts) <= timedelta(days=7):
                                # F-28 (restoration 2026-12-15): delivered more than a day late (webhook outage) — the owner
                                # still hears about it and its tasks are kept; no automatic reply (the 24-hour window is closed).
                                msg.meta = {**(msg.meta or {}), "late_delivery": True}
                                pending_new.append(msg.id)
                    except Exception:  # noqa: BLE001 — poison-item isolation (incl. IntegrityError)
                        continue
                    media_tasks.extend(pending_media)
                    new_ids.extend(pending_new)

                for raw_s in coexist.as_list(val.get("statuses")):
                    s = coexist.as_dict(raw_s)
                    status_wid = coexist.scalar_str(s.get("id"), 120)
                    if not s or not status_wid:
                        continue
                    try:
                        async with db.begin_nested():
                            row = (await db.execute(
                                select(WaMessage).where(WaMessage.wa_id == status_wid))).scalar_one_or_none()
                            if row:
                                # Monotonic delivery + pricing/conversation meta.
                                coexist.apply_delivery_status(row, s)
                                await db.flush()
                    except Exception:  # noqa: BLE001 — poison-status isolation
                        continue

            elif field == "smb_message_echoes":
                hold_hrs = _owner_hold_hours(cfg)  # Phase 9: aligned to 12h — same "owner took over" as the notification path
                for raw_m in coexist.as_list(val.get("message_echoes")):
                    m = coexist.as_dict(raw_m)
                    if not m:
                        continue
                    pending_media: list[tuple[str, uuid.UUID, bool]] = []
                    try:
                        async with db.begin_nested():
                            ts, ts_valid = coexist.webhook_timestamp(m.get("timestamp"))
                            # Echo parity: the owner's own edit/revoke/reaction is
                            # NOT a new reply — apply it to the original row (an
                            # outbound row for edit/revoke; the reacted-to row for
                            # a reaction, by="owner"), with no fake bubble, no
                            # hold and no cancelling queued assistant replies.
                            if await coexist.edit_or_revoke(db, m, _text_of, direction="out"):
                                continue
                            if await coexist.link_reaction(db, m, "owner", ts):
                                continue
                            wid = coexist.scalar_str(m.get("id"), 120)
                            key, bsuid = coexist.identity_key(m.get("to"), m.get("to_user_id"))
                            if not wid or not key:
                                continue
                            if (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == wid))).first():
                                continue  # duplicate echo: no second hold, no cancelling newer replies
                            profile = coexist.profile_for(profiles, m.get("to"), m.get("to_user_id"))
                            contact = await flow.upsert_contact(
                                db, key, coexist.scalar_str(profile.get("name"), 120) or None)
                            coexist.apply_profile_meta(contact, profile, bsuid)
                            # Echo parity with inbound: rich parsing (contact
                            # card/poll meta), reply context, media arrival
                            # meta + expiry, masked flag.
                            kind, body, media, rich_meta = _rich_text_of(m)
                            safe_echo, masked = privacy.mask_secrets((body or "")[:4000])
                            stored_echo = privacy.seal(safe_echo) if privacy.is_private(contact) else safe_echo
                            reply_meta = await coexist.reply_context_meta(db, m)
                            echo_meta: dict[str, Any] = {
                                **rich_meta,
                                **coexist.identity_meta(key, bsuid, profile),
                                **({"media_id": media} if media else {}),
                                **({"masked": True} if masked else {}),
                                **reply_meta,
                                **({} if ts_valid else {"timestamp_invalid": True}),
                            }
                            if media:
                                echo_meta = coexist.media_arrival_meta(echo_meta, media, kind, _now())
                            echo_row = WaMessage(
                                contact_id=contact.id, direction="out", wa_id=wid, kind=kind,
                                body=stored_echo, status="sent", reason="owner", sent_at=ts, created_at=ts,
                                meta=echo_meta or None,
                            )
                            db.add(echo_row)
                            await db.flush()
                            if media:
                                # Fetch the bytes promptly (media IDs die in 7
                                # days) in the background, like inbound; an
                                # owner voice note is also transcribed there.
                                pending_media.append((media, echo_row.id, kind == "audio"))
                            if kind == "text" and safe_echo:
                                # The same reply may already exist via the
                                # notification self_replied path — discard that
                                # twin so it is not shown twice. Secondary: a
                                # dedup failure never loses the echo itself.
                                try:
                                    async with db.begin_nested():
                                        await coexist.discard_notification_self_reply_twin(
                                            db, contact=contact, body_plain=safe_echo,
                                            ts=ts, echo_wa_id=wid)
                                except Exception:  # noqa: BLE001
                                    pass
                            # The owner answered personally: any assistant reply still
                            # queued for this person is now redundant — cancel it. A
                            # delayed old echo only cancels replies queued before it.
                            if kind == "text" and safe_echo:
                                flow.learn_owner_address(contact, safe_echo)  # phase 3: speak to them the way the owner does
                            fresh_echo = (_now() - ts) <= timedelta(minutes=15)
                            await coexist.cancel_queued_assistant_replies(
                                db, contact.id, echo_wa_id=wid,
                                cutoff=None if fresh_echo else ts + timedelta(seconds=120))
                            if fresh_echo or contact.last_message_at is None or ts >= coexist.aware_dt(contact.last_message_at):
                                contact.unread = 0
                                contact.state = "owner"
                                contact.hold_until = _now() + timedelta(hours=coexist.takeover_hours(contact, cfg, hold_hrs))
                            if contact.last_outbound_at is None or ts > coexist.aware_dt(contact.last_outbound_at):
                                contact.last_outbound_at = ts
                            if contact.last_message_at is None or ts > coexist.aware_dt(contact.last_message_at):
                                contact.last_message_at = ts
                            try:
                                async with db.begin_nested():
                                    await alerts_mod.clear_held_for_contact(db, contact)
                            except Exception:  # noqa: BLE001 — held-alert cleanup is secondary
                                pass
                    except Exception:  # noqa: BLE001 — poison-echo isolation
                        continue
                    media_tasks.extend(pending_media)

            elif field == "history":
                try:
                    async with db.begin_nested():
                        await coexist.history(db, cfg, val, _text_of)
                except Exception:  # noqa: BLE001 — a poison history change loses only itself
                    continue
                await _safe_record_event(field, "পুরোনো চ্যাট মিলিয়ে নেওয়া", pid)
            elif field == "smb_app_state_sync":
                try:
                    async with db.begin_nested():
                        await coexist.contacts_sync(db, val)
                except Exception:  # noqa: BLE001
                    continue
                await _safe_record_event(field, "ফোনের পরিচিতজন মিলিয়ে নেওয়া", pid)
            elif field == "account_update":
                # Identifiers, when present, must match this account (entry id = WABA id).
                expected = {"phone_number_id": creds.get("phone_number_id"), "waba_id": creds.get("waba_id")}
                if not coexist.account_update_identifiers_ok({**val, "_entry_id": entry_id or None}, expected):
                    continue
                try:
                    async with db.begin_nested():
                        await coexist.account_update(db, {**val, "_entry_id": entry_id or None}, expected)
                except Exception:  # noqa: BLE001
                    continue
                await _safe_record_event(field, "অ্যাকাউন্ট অবস্থা পরিবর্তন", pid)

            if field == "messages":
                m_cnt = len(coexist.as_list(val.get("messages")))
                s_cnt = len(coexist.as_list(val.get("statuses")))
                if m_cnt:
                    await _safe_record_event(field, f"নতুন বার্তা ({m_cnt}টি)", pid)
                elif s_cnt:
                    await _safe_record_event(field, f"ডেলিভারি অবস্থা ({s_cnt}টি)", pid)
            elif field == "smb_message_echoes" and coexist.as_list(val.get("message_echoes")):
                await _safe_record_event(
                    field, f"আপনার ফোন থেকে পাঠানো ({len(coexist.as_list(val.get('message_echoes')))}টি)", pid)

    await db.commit()
    wake.notify()
    for media_id, message_id, owner_voice in media_tasks:
        if owner_voice:
            background.add_task(
                coexist.download_and_transcribe_owner_media, media_id, message_id, creds,
                allow_storage=coexist.media_storage_enabled(cfg), cfg=cfg,
                keep_copy=coexist.media_keep_copy(cfg),
            )
        else:
            background.add_task(
                coexist.download_and_record_media, media_id, message_id, creds,
                allow_storage=coexist.media_storage_enabled(cfg),
                keep_copy=coexist.media_keep_copy(cfg),
            )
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
    # AI ready means a usable AI can actually answer — not just the switch
    # sitting on (it defaults on). A resting/limited hub and no legacy key =
    # not ready, even with the switch on.
    ai_on = bool((cfg.get("ai") or {}).get("enabled", True))
    ai_connected = False
    if ai_on:
        try:
            from app.assistant import ai_hub as _hub

            ai_connected = await _hub.has_connections(db)
        except Exception:  # noqa: BLE001 — status must never break on the AI check
            ai_connected = False
        if not ai_connected:
            try:
                from app.assistant import ai_gemini as _ag

                _gcfg = await _ag.load_config(db)
                ai_connected = bool(_gcfg.get("enabled") and _gcfg.get("key"))
            except Exception:  # noqa: BLE001
                ai_connected = False
    ai_ready = ai_on and ai_connected
    # The master switch is only really on when the emergency stop is off too:
    # `enabled` alone said "চালু" while every auto-reply was stopped.
    emergency_stopped = bool((cfg.get("master_plan") or {}).get("emergency_stop"))
    master_on = wcfg.is_active(cfg)
    voice_cfg = cfg.get("voice") or {"mode": "TEXT_AND_VOICE", "gender": "male", "on_text_inbound": False, "fallback_to_text": True}
    checks = [
        {"key": "creds", "label": "নম্বরের আইডি ও গোপন চাবি", "ok": has_creds, "detail": "দুটোই বসানো আছে" if has_creds else "চাবি বসানো বাকি"},
        {"key": "app_secret", "label": "গোপন সংকেত যাচাই", "ok": has_secret, "detail": "সুরক্ষিতভাবে সংরক্ষিত" if has_secret else "গোপন সংকেত বসানো বাকি"},
        {"key": "coex_active", "label": "WhatsApp Business সংযোগ (ফোন + সহকারীর সিস্টেম)", "ok": coex_ok, "detail": "যুক্ত ও সচল" if coex_ok else (lost or "সংযোগ চালু হয়নি")},
        {"key": "history", "label": "পুরোনো চ্যাটের ইতিহাস", "ok": bool(hist_msgs or hist_dict.get("done")), "detail": f"{hist_msgs}টি বার্তা ({hist_pct}%)" if hist_msgs else "এখনও মিলিয়ে নেওয়া হয়নি"},
        {"key": "webhook_verified", "label": "Meta সংযোগ যাচাই", "ok": bool(hook_verified), "detail": f"যাচাই হয়েছে: {hook_verified}" if hook_verified else "Meta-তে নতুন সংযোগের ঠিকানা বসাতে হবে"},
        {"key": "last_meta_msg", "label": "Meta থেকে সরাসরি খবর", "ok": bool(hook_ok), "detail": f"সর্বশেষ: {hook_ok}" if hook_ok else "এখনও খবর আসেনি"},
        {"key": "ai_ready", "label": "AI বুদ্ধি ও সারাংশ", "ok": ai_ready, "detail": "চালু আছে" if ai_ready else ("AI সুইচ বন্ধ আছে" if not ai_on else "কোনো AI সংযোগ এখন উত্তর দিতে পারছে না")},
        {"key": "abo_cache", "label": "ABO দোকান পণ্যের তালিকা মিলিয়ে নেওয়া", "ok": bool(abo_snap.get("synced_at")), "detail": f"হালনাগাদ: {abo_snap.get('synced_at')}" if abo_snap.get("synced_at") else "এখনও মিলিয়ে নেওয়া হয়নি"},
        {"key": "teach_voice", "label": "শেখানো নিয়ম ও বাংলা ভয়েস", "ok": True, "detail": f"{len(rules)}টি নিয়ম · ভয়েস: {'লেখা ও ভয়েস' if voice_cfg.get('mode', 'TEXT_AND_VOICE') == 'TEXT_AND_VOICE' else 'শুধু ভয়েস' if voice_cfg.get('mode') == 'VOICE' else 'শুধু লেখা'}"},
        {"key": "master_switch", "label": "সহকারীর সব চালু/বন্ধ সুইচ", "ok": master_on, "detail": "জরুরি বন্ধ চালু আছে — নিজে উত্তর থেমে আছে" if emergency_stopped else ("চালু (নিজে উত্তর)" if cfg.get('mode', 'auto') == 'auto' else "চালু (শুধু খসড়া)" if master_on else "নিরাপদে বন্ধ (প্রস্তুত হলে চালু করবেন)")},
    ]
    from app.assistant import media_store as _ms

    _keep = _ms.configured() and coexist.media_keep_copy(cfg)
    checks.append({"key": "media_copy", "label": "ভয়েস/ছবি/ভিডিও স্থায়ীভাবে রাখা", "ok": _keep,
                   "detail": "চালু — ৭ দিন পরেও অ্যাপে চালানো যাবে" if _keep else (
                       "বন্ধ রাখা আছে" if _ms.configured() else "Cloudinary-র চাবি সার্ভারে বসানো নেই — ৭ দিন পর পুরোনো ফাইল চলবে না")})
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
    return ApiResponse(data={"secrets": wcfg.masked(saved)}, message="WhatsApp Business গোপন তথ্য সংরক্ষিত হয়েছে")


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
<title>সুমন VA · WhatsApp Business সংযোগ</title>
<style>body{{font-family:system-ui,sans-serif;background:#071913;color:#ecfdf5;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:20px}}
.card{{max-width:440px;width:100%;background:#0f241d;border:1px solid rgba(52,211,153,.28);border-radius:22px;padding:28px;text-align:center}}
button{{background:linear-gradient(135deg,#059669,#0d9488);color:#fff;border:0;border-radius:14px;padding:14px 22px;font-size:15px;font-weight:700;width:100%;cursor:pointer;margin-top:16px}}
p{{color:#a7f3d0;font-size:13px;line-height:1.6}}</style></head>
<body><div class="card"><h2>📱 সুমন VA · WhatsApp সংযোগ</h2>
<p>ফোনের WhatsApp Business অ্যাপ চালু রেখেই ২৪ ঘণ্টা সহকারী যুক্ত রাখতে নিচের বোতামে চাপুন।</p>
<button onclick="launch()">WhatsApp সংযোগ শুরু করুন</button><p id="st"></p></div>
<script src="https://connect.facebook.net/en_US/sdk.js" async defer></script>
<script>
let metaInfo={{}};
window.fbAsyncInit=function(){{FB.init({{appId:"{app_id}",autoLogAppEvents:true,xfbml:false,version:"v21.0"}});}};
window.addEventListener("message",e=>{{if(!e.origin.endsWith("facebook.com"))return;try{{const d=JSON.parse(e.data);if(d.type==="WA_EMBEDDED_SIGNUP"&&d.data)metaInfo=d.data;}}catch(_){{}}}});
function launch(){{
  const st=document.getElementById("st");
  if(!"{app_id}"||!"{es_cfg}"){{st.textContent="প্রথমে সুমন VA অ্যাপে অ্যাপের পরিচিতি নম্বর ও সংযোগের নম্বর সংরক্ষণ করুন।";return;}}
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
        await wcfg.save_config_all(db, {"abo": {"api_base_url": abo_store_sync.normalize_api_base(api_url)}})  # F-03
    res = await abo_store_sync.sync_abo_store(db, api_base_url=api_url or None)
    _audit(db, admin_id, "wa_abo_cache_sync", None, {"ok": res.get("ok"), "counts": res.get("counts")})
    await db.commit()
    counts = res.get("counts") or {}
    msg = (
        f"পণ্যের তালিকার জমানো তথ্য হালনাগাদ হয়েছে: পণ্য {counts.get('products', 0)}টি, সেবা {counts.get('services', 0)}টি, কম্বো {counts.get('combos', 0)}টি"
        if res.get("ok")
        else f"সংযোগ হয়নি ({res.get('last_error') or 'ত্রুটি'}) — আগের জমানো তথ্য অক্ষত আছে"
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
    except LookupError:
        raise HTTPException(status_code=404, detail="পেমেন্ট রেকর্ড পাওয়া যায়নি")
    except ValueError as exc:
        # Internal codes (payment_already_closed, contact_required_for_send, …) must never reach the app as raw text.
        code = str(exc)
        detail = ("এই পেমেন্টের কাজ শেষ হয়ে গেছে" if code == "payment_already_closed" else
                  "পেমেন্ট পাঠাতে ব্যক্তি দরকার — আগে ব্যক্তি ঠিক করুন" if code == "contact_required_for_send" else
                  "পেমেন্ট জিজ্ঞাসার বার্তা খালি — কিছু লিখুন" if code == "empty_confirmation_message" else
                  "জরুরি বন্ধ চালু আছে — পেমেন্ট জিজ্ঞাসা পাঠানো যাবে না" if code == "emergency_stop_active" else
                  "পেমেন্ট জিজ্ঞাসা পাঠানো যায়নি")
        raise HTTPException(status_code=400, detail=detail)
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
        raise HTTPException(status_code=400, detail="এই ফাইলটি খুঁজে পাওয়া যায়নি")
    creds = await wcfg.get_secrets(db)
    fail: HTTPException | None = None
    got: tuple[str, bytes] | None = None
    if not wa_send.ready(creds):
        fail = HTTPException(status_code=503, detail="WhatsApp Business সংযোগ চালু নেই")
    else:
        try:
            got = await wa_send.fetch_media(creds, mid)
        except wa_send.SendError as exc:
            fail = HTTPException(status_code=502, detail=str(exc))
    if got is None:
        # Meta's copy is gone (7 days) or unreachable: the private Cloudinary copy, if one was kept (owner decision 2026-12-14).
        from app.assistant import media_store
        from app.models.wa import WaMessage

        row = (await db.execute(select(WaMessage).where(WaMessage.meta["media_id"].as_string() == mid)
                                .order_by(WaMessage.created_at.desc()).limit(1))).scalars().first()
        arc = (row.meta or {}).get("media_archive") if row is not None and isinstance(row.meta, dict) else None
        got = await media_store.fetch(arc, MAX_INLINE_MEDIA_BYTES) if arc else None
        if got is None:
            raise fail or HTTPException(status_code=404, detail="এই ফাইলটি খুঁজে পাওয়া যায়নি")
    mime, raw = got
    if len(raw) > MAX_INLINE_MEDIA_BYTES:
        raise HTTPException(status_code=413, detail="ফাইলটি অনেক বড় — সরাসরি WhatsApp খুলে দেখুন")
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
        raise HTTPException(status_code=409, detail="সহকারী বন্ধ আছে বা জরুরি বন্ধ চালু আছে — আগে ঠিক করুন")
    c = await db.get(WaContact, body.contact_id)
    if not c:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    if c.is_blocked:
        raise HTTPException(status_code=409, detail="এই ব্যক্তি ব্লক করা আছেন")
    if c.channel != "whatsapp":
        raise HTTPException(status_code=400, detail="ভয়েস নোট সরাসরি শুধু WhatsApp চ্যাটে পাঠানো যায়")
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        raise HTTPException(status_code=503, detail="WhatsApp Business সংযোগ চালু নেই")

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
        raise HTTPException(status_code=400, detail="ইমোজি সাড়া শুধু WhatsApp চ্যাটে কাজ করে")
    creds = await wcfg.get_secrets(db)
    if not wa_send.ready(creds):
        raise HTTPException(status_code=503, detail="WhatsApp Business সংযোগ চালু নেই")
    res_id = await wa_send.send_reaction(creds, c.phone, body.wa_id, body.emoji)
    if not res_id:
        raise HTTPException(status_code=502, detail="ইমোজি সাড়া পাঠানো যায়নি")
    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == body.wa_id, WaMessage.contact_id == c.id))).scalar_one_or_none()
    if row:
        row.meta = {**(row.meta or {}), "reaction": body.emoji}
        await db.commit()
    return ApiResponse(data={"ok": True, "emoji": body.emoji}, message=f"ইমোজি সাড়া পাঠানো হয়েছে {body.emoji}")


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
