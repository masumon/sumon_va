"""Unified inbox: Telegram webhook, the private phone app ("Sumon's virtual assistant"), and the owner's control endpoints.

Security shape:
* Telegram: secret header only (see channels/telegram.py).
* Phone: a random token per phone; only its SHA-256 is stored; revoking a phone cuts it off at once. Pairing codes are
  single-use, valid 10 minutes, and rate limited.
* Owner endpoints need the same private permission as the WhatsApp panel (wa.manage = super admin).
"""
from __future__ import annotations

import json
import logging
import base64
import binascii
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.routes.wa_assistant import OWNER, _api_base, _audit
from app.assistant import abo_link
from app.assistant import channels as ch
from app.assistant import privacy
from app.assistant import wa_coexist as coexist
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow as flow
from app.assistant.channels import alerts, email_filter, imap_mail, phone_login, telegram, wake
from app.assistant.channels.ingest import ingest
from app.assistant.wa_send import SendError
from app.core.login_guard import _client_ip, _clear_failures, _is_locked, _record_failure, _register_account_failure
from app.core.admin_security import LOCK_MINUTES, is_locked as account_locked, verify_totp_once
from app.core.security import verify_password
from app.core.config import settings
from app.core.email import send_email
from app.core.rbac import has_permission
from app.core.totp_crypto import decrypt_totp_secret
from app.core.database import get_db
from app.core.device_auth import device_from_token, hash_token, new_token, owner_or_device
from app.core.rate_limit import rate_limit
from app.core.security import require_role
from app.models.models import AdminUser
from app.models.wa import InboxCommand, InboxDevice, InboxPairCode, WaContact, WaMessage
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["inbox"])
logger = logging.getLogger(__name__)
MAX_BYTES = 1_000_000
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/I: the owner types it from a screen
ALERT_TTL = timedelta(hours=1)
URGENT_ALERT_TTL = timedelta(hours=24)  # F-26 (restoration 2026-12-15)
URGENT_TARGETS = ("p1", "p2")


def _now() -> datetime:
    return datetime.now(timezone.utc)


_sha = hash_token  # one hashing rule for codes and tokens


# ── Telegram (public, secret-header protected) ───────────────────────────────

TG_SEEN_KEY, TG_SEEN_MAX = "tg_seen_updates", 300


async def _tg_seen(db: AsyncSession, uid: object) -> bool:
    """Telegram re-sends an update when we answered too slowly (Render waking up). Already handled = True."""
    if not isinstance(uid, int):
        return False
    try:
        return uid in json.loads(await flow._get_val(db, TG_SEEN_KEY) or "[]")
    except ValueError:
        return False


async def _tg_mark(db: AsyncSession, uid: object) -> None:
    """Remember a handled update id (last 300), only AFTER it was handled, so a failed one may still be retried."""
    if not isinstance(uid, int):
        return
    try:
        try:
            seen = json.loads(await flow._get_val(db, TG_SEEN_KEY) or "[]")
        except ValueError:
            seen = []
        seen = [u for u in seen if isinstance(u, int)][-(TG_SEEN_MAX - 1):] + [uid]
        await flow._set_val(db, TG_SEEN_KEY, json.dumps(seen))
        await db.commit()
    except Exception:  # noqa: BLE001 - bookkeeping must never fail the webhook
        await db.rollback()


ONLY_PHONE_APP = "com.whatsapp.w4b"  # the one phone app the assistant reads (owner 2026-12-17)

@router.post("/telegram/webhook", dependencies=[Depends(rate_limit("tg-hook", 600, 60))])
async def telegram_webhook(request: Request, background: BackgroundTasks, db: AsyncSession = Depends(get_db)):
    await telegram.ensure_loaded(db)
    if not telegram.configured():
        raise HTTPException(status_code=503, detail="not configured")
    if not telegram.verify_secret(request.headers.get("x-telegram-bot-api-secret-token")):
        raise HTTPException(status_code=403, detail="bad secret")
    wcfg.use_scope("app")  # the Telegram bot belongs to the phone app
    raw = await request.body()
    if len(raw) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="too large")
    try:
        update = json.loads(raw)
    except ValueError:
        return {"ok": True}
    uid = update.get("update_id") if isinstance(update, dict) else None
    if await _tg_seen(db, uid):  # a retry of something already handled: never send an owner reply twice
        return {"ok": True}
    cb = update.get("callback_query") if isinstance(update, dict) else None
    if isinstance(cb, dict) and str(cb.get("data") or "").startswith(("l:", "v:", "vy:", "vn:")):  # login approval / phone revoke
        # The owner answers "may this phone sign in?". This must work even while the assistant itself is still switched off
        # (a fresh server has everything off, and without this the very first sign-in could never be approved).
        await telegram.handle_callback(db, cb)
        await _tg_mark(db, uid)
        return {"ok": True}
    cfg = await wcfg.load_config(db)
    if not (cfg.get("enabled") and (cfg.get("channels", {}).get("telegram") or {}).get("enabled")):
        # Audit 2026-12-16: the OWNER's own direct chat with the bot is the control room — it keeps working while the
        # assistant is off, otherwise "▶️ সহকারী চালু করো" could never switch it back on from Telegram.
        own = update.get("message") if isinstance(update, dict) else None
        own_cb = isinstance(cb, dict) and telegram.is_owner((cb.get("from") or {}).get("id"))
        if (isinstance(own, dict) and telegram.is_owner((own.get("from") or {}).get("id"))
                and (own.get("chat") or {}).get("type", "private") == "private") or own_cb:
            await telegram.handle_update(db, update)
            await db.commit()
            await _tg_mark(db, uid)
        return {"ok": True}  # switched off: Telegram still gets a 200 so it does not retry; strangers' messages are not stored
    ids = await telegram.handle_update(db, update)
    try:
        await db.commit()
    except IntegrityError:  # the same update twice at once (Telegram retry)
        await db.rollback()
        return {"ok": True}
    await _tg_mark(db, uid)
    wake.notify()
    for mid in ids:
        background.add_task(flow.process_inbound, mid)
    return {"ok": True}


# ── The phone ────────────────────────────────────────────────────────────────

async def current_device(authorization: str | None = Header(default=None), db: AsyncSession = Depends(get_db)) -> InboxDevice:
    dev = await device_from_token(db, (authorization or "").removeprefix("Bearer ").strip())
    if not dev:
        raise HTTPException(status_code=401, detail="device not recognised")
    if settings.APP_ENV == "production" and not dev.admin_id:
        raise HTTPException(status_code=401, detail="device owner missing")
    if dev.admin_id is not None:
        from app.models.models import AdminUser
        owner = (await db.execute(select(AdminUser).where(
            AdminUser.id == dev.admin_id, AdminUser.is_active == True, AdminUser.is_deleted == False  # noqa: E712
        ))).scalar_one_or_none()
        if not owner:
            raise HTTPException(status_code=401, detail="Admin account not active")
    wcfg.use_scope("app")  # everything the phone sends or asks is the app's business, under the app's own settings
    return dev


class PairIn(BaseModel):
    code: str = Field(min_length=6, max_length=12)
    name: str = Field(default="আমার ফোন", max_length=80)
    app_version: str | None = Field(default=None, max_length=20)


@router.post("/device/pair", dependencies=[Depends(rate_limit("dev-pair", 10, 600))])
async def device_pair(body: PairIn, db: AsyncSession = Depends(get_db)):
    row = await db.get(InboxPairCode, _sha(body.code.strip().upper()))
    if not row or row.used_at or row.expires_at < _now():
        raise HTTPException(status_code=400, detail="কোডটি ভুল বা মেয়াদ শেষ — অ্যাডমিন থেকে নতুন কোড নিন")
    token = new_token()
    dev = InboxDevice(name=body.name.strip() or "আমার ফোন", admin_id=row.admin_id, token_hash=_sha(token), app_version=body.app_version, last_seen_at=_now())
    row.used_at = _now()
    db.add(dev)
    await db.commit()
    return {"device_id": str(dev.id), "token": token}  # the only time the token is ever shown


class IngestItem(BaseModel):
    # seen = notification dismissed; self_replied = owner replied directly in chat app;
    # guard = protection touched; record = a fact to store only (owner's outgoing SMS/call,
    # an answered call) — never an alert, never an auto-reply, never unread.
    type: str = Field(default="msg", pattern="^(msg|call|seen|guard|self_replied|record)$")
    channel: str = Field(pattern="^(sms|notif)$")
    sender: str = Field(min_length=1, max_length=60)      # SMS number, or the person's name shown in the notification
    app: str | None = Field(default=None, max_length=60)  # package name, for notif
    name: str | None = Field(default=None, max_length=120)  # the name saved in the phone's contacts, when there is one
    group: bool = False  # the notification belongs to a group chat
    body: str = Field(default="", max_length=4000)
    ext_id: str = Field(min_length=1, max_length=80)      # the phone's own id: a resend can never create a second message
    at: int | None = None
    direction: str = Field(default="in", pattern="^(in|out|unknown)$")  # unknown only for a call seen mid-way (see record)
    kind: str | None = Field(default=None, pattern="^(text|call|voice|photo|video|document|sticker|gif|location|contact|audio|image|doc)$")
    duration_sec: int | None = Field(default=None, ge=0, le=86_400)  # call / voice / video length when the phone really knows it
    # 2026-12-16: the voice note itself, found by the phone in WhatsApp's own folder ("all files" permission) — base64,
    # at most ~2 MB of audio. Only turned into text in memory; the audio is never stored.
    audio_b64: str | None = Field(default=None, max_length=2_900_000)
    audio_mime: str | None = Field(default=None, max_length=40)
    # the same for a photo (or one frame of a video, or a small document) — "media_name" is the file name for documents
    media_b64: str | None = Field(default=None, max_length=2_900_000)
    media_mime: str | None = Field(default=None, max_length=80)
    media_name: str | None = Field(default=None, max_length=120)


class IngestIn(BaseModel):
    items: list[IngestItem] = Field(max_length=50)


_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_BN_TO_ASCII = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_ASCII_TO_BN = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")
# WhatsApp's notification text is the ONLY place a voice note's length exists:
# the Coexistence webhook audio object carries no duration, and Meta's Graph
# media endpoint does not return one either. So parse it here, from the text
# the phone already sends — never guessed, never faked.
_VOICE_NOTIF_RE = re.compile(
    r"^(?:(.{1,60}):\s*)?(?:🎤\s*)?(?:Voice message|ভয়েস মেসেজ|ভয়েস নোট)\s*\(\s*(\d+)\s*:\s*(\d{1,2})\s*\)\s*$",
    re.IGNORECASE,
)


def _voice_note_seconds(text: str) -> int | None:
    """Seconds from a WhatsApp voice-note notification ("Voice message (0:24)").
    None when the text is not a voice-note notification."""
    m = _VOICE_NOTIF_RE.match((text or "").strip().translate(_BN_TO_ASCII))
    if not m:
        return None
    try:
        return int(m.group(2)) * 60 + int(m.group(3))
    except ValueError:
        return None


def _voice_note_label(text: str, secs: int) -> str:
    """Bangla thread label for a notification-path voice note, e.g. "🎤 ভয়েস মেসেজ (০:২৪)"."""
    m = _VOICE_NOTIF_RE.match((text or "").strip().translate(_BN_TO_ASCII))
    prefix = f"{m.group(1).strip()}: " if m and m.group(1) else ""
    return f"{prefix}🎤 ভয়েস বার্তা ({secs // 60}:{secs % 60:02d})".translate(_ASCII_TO_BN)


# A chat app's notification is often only a media placeholder ("📷 Photo",
# "🎥 Video (0:12)", "📄 Document"). Keep the honest kind (and a video/audio
# length when the text carries one) instead of filing it as plain text.
# Anchored on purpose: a caption or a sentence mentioning a photo stays text.
_MEDIA_NOTIF = (
    ("image", "📷 ছবি", r"(?:📷|🖼️?|🌄)\s*(?:Photo|ছবি)|Photo|ছবি"),
    ("video", "🎥 ভিডিও", r"(?:🎥|📹|🎬)\s*(?:Video|ভিডিও)|Video|ভিডিও"),
    ("doc", "📄 নথি", r"(?:📄|📎|📁)\s*(?:Document|File|নথি|ফাইল)|Document|নথি"),
    ("sticker", "স্টিকার", r"Sticker|স্টিকার"),
    ("gif", "GIF", r"GIF"),
    ("location", "📍 অবস্থান", r"(?:📍|📌)\s*(?:Location|লোকেশন|অবস্থান)|Location|লোকেশন|অবস্থান"),
    ("contact", "👤 কন্টাক্ট", r"(?:👤|📇)\s*(?:Contact(?:\s*card)?|কন্টাক্ট)|Contact\s*card|কন্টাক্ট"),
    ("audio", "🎵 অডিও", r"(?:🎵|🎧)\s*(?:Audio|অডিও)|Audio|অডিও"),
    ("audio", "🎤 ভয়েস বার্তা", r"(?:🎤\s*)?(?:Voice message|ভয়েস মেসেজ|ভয়েস নোট)"),
)
_MEDIA_RES = tuple(
    (kind, label, re.compile(
        rf"^(?:(.{{1,60}}):\s*)?(?:{words})"
        rf"(?:\s*\(\s*([0-9০-৯]+)\s*:\s*([0-9০-৯]{{1,2}})\s*\))?"
        rf"(?:\s*[·\-–—:]\s*(.{{1,500}}))?$", re.IGNORECASE))
    for kind, label, words in _MEDIA_NOTIF
)


def _media_notif(text: str) -> tuple[str, str, int | None] | None:
    """(kind, Bangla label, duration_sec|None) for a media-placeholder notification, else None."""
    t = (text or "").strip()
    if not t or len(t) > 600:
        return None
    for kind, label, rx in _MEDIA_RES:
        m = rx.match(t)
        if not m:
            continue
        dur = None
        if m.group(2) is not None:
            dur = int(m.group(2).translate(_BN_TO_ASCII)) * 60 + int(m.group(3).translate(_BN_TO_ASCII))
            label = f"{label} ({dur // 60}:{dur % 60:02d})".translate(_ASCII_TO_BN)
        prefix = f"{m.group(1).strip()}: " if m.group(1) else ""
        caption = (m.group(4) or "").strip()
        return kind, prefix + label + (f" · {caption}" if caption else ""), dur
    return None


_TALKED_DUR_RE = re.compile(r"কথা:\s*(?:([0-9০-৯]+)\s*মিনিট)?\s*(?:([0-9০-৯]+)\s*সেকেন্ড)?")


def _talked_seconds(text: str) -> int | None:
    """Seconds from a talked-call label ("[কথা: ২ মিনিট ৫ সেকেন্ড]"), else None."""
    m = _TALKED_DUR_RE.search(text or "")
    if not m or (m.group(1) is None and m.group(2) is None):
        return None
    return int((m.group(1) or "0").translate(_BN_TO_ASCII)) * 60 + int((m.group(2) or "0").translate(_BN_TO_ASCII))


def _item_at(at_ms: int | None) -> datetime | None:
    """The phone's event time, clamped to something believable (a wrong phone clock must not file a call next year)."""
    if not at_ms or at_ms <= 10**11:
        return None
    at = datetime.fromtimestamp(at_ms / 1000, tz=timezone.utc)
    now = _now()
    return min(max(at, now - timedelta(days=90)), now + timedelta(minutes=5))


async def _call_twin(db: AsyncSession, key: str, at: datetime, duration_sec: int | None, direction: str) -> bool:
    """True when this call is already stored from another path (call receiver vs call-log sync
    vs notification): same person, overlapping [start, start+duration] window (±90 s slack for
    ring time / write delay). Two genuinely separate calls minutes apart never overlap."""
    c = (await db.execute(select(WaContact).where(WaContact.phone == key).limit(1))).scalar_one_or_none()
    if not c:
        return False
    lo, hi = at - timedelta(hours=5), at + timedelta(hours=5)
    rows = (await db.execute(select(WaMessage).where(
        WaMessage.contact_id == c.id, WaMessage.created_at >= lo, WaMessage.created_at <= hi).limit(50))).scalars().all()
    start, end = at, at + timedelta(seconds=duration_sec or 0)
    for m in rows:
        meta = m.meta or {}
        if not (meta.get("call") or meta.get("talked") or meta.get("call_record") or m.kind == "call"):
            continue
        stored_dir = meta.get("call_direction") or m.direction
        if direction != "unknown" and stored_dir not in (direction, "unknown"):
            continue
        m_at = m.created_at if m.created_at.tzinfo else m.created_at.replace(tzinfo=timezone.utc)
        m_dur = meta.get("duration_sec")
        # A receiver row is stamped at hang-up, a sync row at call start: compare intervals,
        # and when the stored row has no duration treat its stamp as the end.
        m_start = m_at - timedelta(seconds=int(m_dur)) if isinstance(m_dur, int) and meta.get("via") != "phone-record" else m_at
        m_end = m_at + timedelta(seconds=int(m_dur or 0)) if meta.get("via") == "phone-record" else m_at
        if start <= m_end + timedelta(seconds=90) and m_start - timedelta(seconds=90) <= end:
            return True
    return False


async def _outgoing_sms_twin(db: AsyncSession, key: str, at: datetime, body: str) -> bool:
    """True when this sent SMS is already in the thread (the assistant/owner sent it from the
    app and the phone's SMS store now reports the same send). Same words to the same person
    within 5 minutes of the stored send count as the same SMS."""
    c = (await db.execute(select(WaContact).where(WaContact.phone == key).limit(1))).scalar_one_or_none()
    if not c:
        return False
    rows = (await db.execute(select(WaMessage).where(
        WaMessage.contact_id == c.id, WaMessage.direction == "out",
        WaMessage.status.in_(("sent", "sending", "queued"))).order_by(WaMessage.created_at.desc()).limit(30))).scalars().all()
    for m in rows:
        if (m.meta or {}).get("via") == "phone-record":
            continue  # another sync row is deduped by ext_id, not by words
        when = m.sent_at or m.created_at
        when = when if when.tzinfo else when.replace(tzinfo=timezone.utc)
        if abs((when - at).total_seconds()) <= 300 and (privacy.unseal(m.body) or "").strip() == body.strip():
            return True
    return False


def _clean(v: str | None) -> str | None:
    """Drop NUL and other control characters (keep newline and tab): Postgres refuses NUL, and one bad SMS must not sink the batch."""
    return None if v is None else _CTRL_RE.sub("", v)


async def _store_record(db: AsyncSession, dev: InboxDevice, it: IngestItem, *, key: str, sender: str,
                        name: str | None, text_in: str, app_: str | None, ext: str) -> bool | None:
    """Store one `record` item: the owner's outgoing SMS/call or an answered call.
    Stored only — no unread, no alert, no auto-reply (the caller never queues
    process_inbound for it). Returns True stored, False already known (dedup),
    None not a believable record (caller counts it skipped)."""
    kind = it.kind or ("call" if it.direction == "unknown" else "text")
    if it.direction == "in" and kind != "call":
        return None  # an incoming message belongs on the msg path, where it can alert
    if it.direction == "unknown" and kind != "call":
        return None
    at = _item_at(it.at) or _now()
    dur = it.duration_sec if it.duration_sec is not None else _talked_seconds(text_in)
    body = text_in.strip()
    if kind == "call" and not body:
        body = "[আপনি কল করেছেন]" if it.direction == "out" else "[কল হয়েছে]"
    if not body:
        return None
    wa_id = f"{it.channel}:{ext}"[:120]
    if (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == wa_id))).first():
        return False  # exact resend: same ext_id hash
    if kind == "call" and await _call_twin(db, key, at, dur, it.direction):
        return False  # same call already arrived via the receiver / another sync
    if kind == "text" and it.channel == "sms" and it.direction == "out" and await _outgoing_sms_twin(db, key, at, body):
        return False  # the app already stored this send; the SMS store is reporting it again
    contact = await flow.upsert_contact(db, key, name or sender)
    if (contact.channel or "whatsapp") != it.channel:
        contact.channel = it.channel
    safe_body, masked = privacy.mask_secrets(body[:4000])  # an outgoing code is still never stored plain
    stored = privacy.seal(safe_body) if privacy.is_private(contact) else safe_body
    call_kind = None
    if kind == "call":
        call_kind = ("outgoing_talked" if dur else "outgoing_unanswered") if it.direction == "out" else \
            ("answered" if dur else "missed_record") if it.direction == "in" else "talked_unknown_direction"
    meta: dict[str, Any] = {"via": "phone-record", "app": app_, "device": str(dev.id),
                            **({"group": True} if it.group else {}), **({"masked": True} if masked else {})}
    if kind == "call":
        meta.update({"call_record": True, "call_direction": it.direction, "call_kind": call_kind,
                     **({"duration_sec": dur} if dur is not None else {}),
                     **({"call_media": "video"} if "ভিডিও" in body else {})})
    # direction column is in|out only; an unknown-direction call is filed "in"
    # with the honest truth in meta.call_direction + its label, never as outgoing.
    direction = "out" if it.direction == "out" else "in"
    db.add(WaMessage(contact_id=contact.id, direction=direction, channel=it.channel, wa_id=wa_id, kind=kind,
                     body=stored, reason="owner" if direction == "out" else None,
                     status="sent" if direction == "out" else "received",
                     delivery="manual" if direction == "out" else None,
                     sent_at=at if direction == "out" else None, meta=meta, created_at=at))
    if contact.last_message_at is None or at >= (contact.last_message_at if contact.last_message_at.tzinfo
                                                 else contact.last_message_at.replace(tzinfo=timezone.utc)):
        contact.last_message_at = at
    if direction == "out":
        contact.last_outbound_at = at
    # The owner himself just wrote/called/answered: that person is handled, so a
    # held urgent alert for them stops — but only for a fresh record (a 48 h
    # backfill must not clear today's unread) and only when nothing newer came in.
    handled = direction == "out" and (kind == "text" or bool(dur)) or (kind == "call" and it.direction == "in" and bool(dur))
    last_in = contact.last_inbound_at
    last_in = last_in if last_in is None or last_in.tzinfo else last_in.replace(tzinfo=timezone.utc)
    if handled and _now() - at <= timedelta(minutes=30) and (last_in is None or last_in <= at + timedelta(seconds=60)):
        contact.unread = 0
        await alerts.clear_held_for_contact(db, contact)
    await db.flush()
    return True


@router.post("/device/ingest", dependencies=[Depends(rate_limit("dev-ingest", 300, 60))])
async def device_ingest(body: IngestIn, background: BackgroundTasks, dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    cfg = await wcfg.load_config(db)
    # Only the owner's "phone channel off" switch stops intake. "Assistant off" used to drop every message the phone caught,
    # so nothing reached the inbox; now they are kept and simply not acted on (process_inbound checks "enabled" itself).
    # F-28 (restoration 2026-12-15): while the owner pauses the phone channel, messages are still KEPT (he can read them
    # later) but not acted on — no reply, no alert. They used to be thrown away without a trace.
    paused = not (cfg.get("channels", {}).get("device") or {}).get("enabled", True)
    # F-24 (owner decision 4: Meta Coexistence is the main WhatsApp Business path, never duplicates): while Meta's webhook
    # is alive, the phone's WhatsApp Business notification of the same message is not stored again. Calls still come
    # from the phone (Meta does not deliver them).
    cloud_live = False
    try:
        last_ok = await flow._get_val(db, "wa_hook_last_ok_at")
        cloud_live = bool(last_ok) and _now() - datetime.fromisoformat(last_ok) < timedelta(hours=48)
    except (ValueError, TypeError):
        cloud_live = False
    ids: list[uuid.UUID] = []
    fwd: list[dict[str, str]] = []
    dropped = 0
    skipped = 0
    records = 0
    for it in body.items:
        sender, name, text_in, app_, ext = _clean(it.sender).strip(), _clean(it.name), _clean(it.body) or "", _clean(it.app), _clean(it.ext_id).strip()
        if not sender or not ext:
            skipped += 1
            continue
        try:
            async with db.begin_nested():  # one bad item rolls back only itself
                key = f"sms:{sender}" if it.channel == "sms" else f"notif:{(app_ or 'app')[:30]}:{sender}"
                if it.type == "guard":  # someone is switching off the app's protection / access on the phone: tell the owner on Telegram at once
                    await _guard_alert(db, dev, text_in)
                    continue
                if ONLY_PHONE_APP and it.type not in ("call", "guard") and not (it.channel == "notif" and (app_ or "") == ONLY_PHONE_APP):
                    # Owner 2026-12-17: only WhatsApp Business (and phone calls) — every other app/SMS is dropped, never stored.
                    skipped += 1
                    continue
                if it.type == "record":  # owner's outgoing SMS/call, answered call: stored only, never alerts/auto-replies
                    stored_record = await _store_record(db, dev, it, key=key, sender=sender, name=name,
                                                        text_in=text_in, app_=app_, ext=ext)
                    if stored_record is None:
                        skipped += 1
                    elif stored_record:
                        records += 1
                    continue
                if it.direction != "in":  # msg/call are incoming by definition; a mislabeled item is refused, never filed backwards
                    skipped += 1
                    continue
                if it.type == "seen":  # only a signal on the person's latest message; it never creates a message or an alert
                    await flow.mark_dismissed(db, key, datetime.fromtimestamp(it.at / 1000, tz=timezone.utc) if it.at and it.at > 10**11 else None)
                    continue
                if it.type == "self_replied":
                    # The owner opened the chat app on his phone and answered himself: mark handled, clear unread & urgent alerts.
                    c = (await db.execute(select(WaContact).where(WaContact.phone == key).limit(1))).scalar_one_or_none()
                    if c:
                        now = _now()
                        for d in (await db.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out", WaMessage.status.in_(("draft", "failed"))))).scalars().all():
                            d.status = "discarded"
                        if text_in:
                            flow.learn_owner_address(c, text_in)  # phase 3: speak to them the way the owner does
                            self_wa_id = f"self:{ext}"[:120]
                            exists = (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == self_wa_id))).first()
                            if not exists:
                                stored_self = privacy.seal(text_in) if privacy.is_private(c) else text_in
                                db.add(WaMessage(contact_id=c.id, direction="out", kind="text", body=stored_self, reason="owner",
                                                 status="sent", delivery="manual", sent_at=now, wa_id=self_wa_id, meta={"via": "phone-self"}))
                        c.unread = 0
                        coexist.start_owner_quiet(c, cfg, now)  # #77: short, renewed per owner reply
                        c.last_message_at = c.last_outbound_at = now
                        await alerts.clear_held_for_contact(db, c)
                        # The owner answered them on his phone: their open tasks MIGHT be done.
                        # Never auto-close them — one reply can be about something else entirely —
                        # surface a "মনে হচ্ছে শেষ হয়েছে — নিশ্চিত করবেন?" suggestion instead.
                        await flow.suggest_tasks_maybe_done(db, c)
                    continue
                if cloud_live and it.channel == "notif" and it.type != "call" and (app_ or "").strip() == "com.whatsapp.w4b":
                    skipped += 1  # the same message already arrives through Meta's webhook (one person, one chat)
                    continue
                if email_filter.is_email_source(it.channel, app_):  # mail: only what matters (promotions never reach the database)
                    known = (await db.execute(select(WaContact.id).where(WaContact.phone == key, (WaContact.is_vip == True) | (WaContact.is_family == True) | (WaContact.tags.isnot(None))).limit(1))).first() is not None  # noqa: E712
                    keep, _why = email_filter.decide(cfg, sender, text_in.splitlines()[0] if text_in else "", text_in, known)
                    if not keep:
                        dropped += 1
                        continue
                is_talked = it.type == "call" and "কথা:" in text_in
                text = (text_in or "[মিসড কল]") if it.type == "call" else text_in
                at = _item_at(it.at)
                if it.type == "call":
                    # The same call can arrive twice (receiver + call-log sync):
                    # keep one row, one alert. The receiver stamps hang-up time,
                    # the sync stamps call start — _call_twin compares intervals.
                    call_dur = it.duration_sec if it.duration_sec is not None else _talked_seconds(text)
                    if await _call_twin(db, key, at or _now(), call_dur, "in"):
                        continue
                    mid = await ingest(db, channel=it.channel, key=key, name=(name or sender), body=text, ext_id=ext, kind="call",
                                       meta={"app": app_, "call": not is_talked, "talked": is_talked, "device": str(dev.id),
                                             "call_direction": "in", "call_kind": "answered" if is_talked else "missed",
                                             **({"duration_sec": call_dur} if call_dur is not None else {}),
                                             **({"call_media": "video"} if "ভিডিও" in text else {}),
                                             **({"group": True} if it.group else {})}, at=at)
                    if mid:
                        ids.append(mid)
                    if mid and is_talked:
                        # Owner audit 2026-12-22: an answered call (they talked) was counted as an unread message, so the
                        # person sat in "উত্তর বাকি" for hours. Talking IS the answer: nothing is waiting from them now.
                        talked_c = (await db.execute(select(WaContact).where(WaContact.phone == key).limit(1))).scalar_one_or_none()
                        if talked_c:
                            talked_c.unread = 0
                    continue
                voice_secs = _voice_note_seconds(text) if it.channel == "notif" else None
                media = _media_notif(text) if it.channel == "notif" and voice_secs is None else None
                kind = "text"
                extra_meta: dict[str, Any] = {}
                if voice_secs is not None:
                    # Notification-path voice note: keep its length in meta and
                    # show it in Bangla in the thread (the phone supplies the
                    # duration inside the notification text; nothing is guessed).
                    text = _voice_note_label(text, voice_secs)
                    kind = "audio"
                    extra_meta = {"media_kind": "voice", "voice_duration_sec": voice_secs, "voice_note": True, "duration_sec": voice_secs}
                elif media is not None:
                    kind, text, media_dur = media
                    extra_meta = {"media_kind": kind, **({"duration_sec": media_dur} if media_dur is not None else {}),
                                  **({"voice_note": True} if kind == "audio" else {})}
                elif it.kind and it.kind != "call":
                    # the phone saw the real kind (e.g. a picture notification with no text);
                    # stored kinds follow the existing flow vocabulary (image/audio/doc)
                    kind = {"photo": "image", "voice": "audio", "document": "doc"}.get(it.kind, it.kind)
                    extra_meta = {"media_kind": it.kind}
                voice_audio: bytes | None = None
                raw_b64 = it.audio_b64 if kind == "audio" else it.media_b64 if kind in ("image", "video", "doc") else None
                if raw_b64:
                    try:
                        voice_audio = base64.b64decode(raw_b64, validate=True)
                    except (ValueError, binascii.Error):
                        voice_audio = None
                    if voice_audio:
                        extra_meta = {**extra_meta, "voice_file" if kind == "audio" else "phone_file": True}
                mid = await ingest(db, channel=it.channel, key=key, name=(name or sender), body=text, ext_id=ext, kind=kind,
                                   meta={"app": app_, "call": False, "talked": False, "device": str(dev.id),
                                         **({"group": True} if it.group else {}), **extra_meta}, at=at)
                if mid:
                    ids.append(mid)
                    if it.channel == "sms" and it.direction != "out" and abo_link.should_forward(sender, text_in):
                        # owner spec 2026-12-16 ch. 5: a money SMS goes to ABO word for word (never a code/PIN SMS)
                        fwd.append({"sender": sender, "text": text_in, "device_id": str(dev.id),
                                    "received_at": (at or _now()).isoformat()})
                    if voice_audio:
                        mime = (it.audio_mime or "audio/ogg") if kind == "audio" else (it.media_mime or "image/jpeg")
                        flow.stash_media(mid, mime[:80], voice_audio, _clean(it.media_name) or "")
        except IntegrityError:  # the same ext_id arrived twice at once: already stored, nothing to do
            continue
        except Exception as exc:  # noqa: BLE001 - keep the other items
            skipped += 1
            logger.warning("device ingest: item skipped (%s)", type(exc).__name__)
    if dropped:
        await email_filter.count_dropped(db, dropped)
    if paused and ids:
        for m in (await db.execute(select(WaMessage).where(WaMessage.id.in_(ids)))).scalars().all():
            m.meta = {**(m.meta or {}), "paused": True}  # kept, never processed (wa_flow.HANDLED)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return {"stored": 0, "records": 0, "filtered": dropped, "skipped": skipped}
    wake.notify()
    if fwd:
        background.add_task(abo_link.forward_many, fwd)
    if paused:
        return {"stored": len(ids), "records": records, "filtered": dropped, "skipped": skipped, "paused": True}
    for mid in ids:
        background.add_task(flow.process_inbound, mid)
    return {"stored": len(ids), "records": records, "filtered": dropped, "skipped": skipped}


GUARD_TEXT = {
    "admin_disable": "ফোনে সুমন সহকারীর \"ডিভাইস অ্যাডমিন\" সুরক্ষা বন্ধ করার চেষ্টা হচ্ছে (অ্যাপ মোছার আগের ধাপ)।",
    "admin_off": "ফোনে সুমন সহকারীর ডিভাইস অ্যাডমিন সুরক্ষা বন্ধ হয়ে গেছে।",
    "listener_off": "ফোনে সুমন সহকারীর জানানোর বার্তা পড়ার অনুমতি বন্ধ হয়ে গেছে: চ্যাটের বার্তা আর আসবে না।",
}


async def _guard_alert(db: AsyncSession, dev: InboxDevice, what: str) -> None:
    from app.assistant.channels import telegram

    text = GUARD_TEXT.get(what, "ফোনে সুমন সহকারীর সুরক্ষা-সেটিং বদলানো হয়েছে।")
    _log = f"{text} (ফোন: {dev.name or 'ফোন'})"
    try:
        await telegram.ensure_loaded(db)
        if telegram.configured() and telegram.owner_id():
            await telegram.send_text(telegram.owner_id(), "🛡 " + _log)
    except Exception:  # noqa: BLE001 - the alert must never break the upload
        logger.warning("guard alert failed", exc_info=True)


@router.get("/device/poll", dependencies=[Depends(rate_limit("dev-poll", 240, 60))])
async def device_poll(wait: int = Query(default=0, ge=0, le=25), dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    """What should this phone do? With `wait`, the server holds the call (up to 25 s, no database connection held) and answers the
    instant something arrives: that is what makes the app feel real-time instead of checking every few seconds."""
    async def pending():
        return (await db.execute(select(InboxCommand).where(
            InboxCommand.status == "pending", (InboxCommand.device_id == dev.id) | (InboxCommand.device_id.is_(None)),
            # F-26: an urgent alarm (p1/p2) waits up to a day for a phone that was offline; everything else 1 hour
            (InboxCommand.created_at >= _now() - ALERT_TTL)
            | ((InboxCommand.kind == "alert") & InboxCommand.target.in_(URGENT_TARGETS) & (InboxCommand.created_at >= _now() - URGENT_ALERT_TTL)),
            # a command whose message already failed/was cancelled must never reach the phone (alerts have no msg_id and stay)
            (InboxCommand.kind == "alert") | InboxCommand.msg_id.is_(None) | InboxCommand.msg_id.in_(select(WaMessage.id).where(WaMessage.status.in_(("sending", "queued"))))).order_by(InboxCommand.created_at).limit(30))).scalars().all()

    cfg = await wcfg.load_config(db)
    rows = await pending()
    changed = bool(rows)
    if not rows and wait:
        await db.commit()  # hand the connection back before waiting
        changed = await wake.wait(wait)
        rows = await pending()
    # Kill recheck at hand-off time: a queued SMS/reply command must not reach
    # the phone after the owner killed auto replies (master/emergency off,
    # drafts-only mode, or the device channel disabled). Withheld commands
    # stay pending — they go out if he turns it back on. The owner's own
    # sends and drafts he explicitly approved are not the assistant's to stop;
    # alerts always pass.
    killed = (not wcfg.is_active(cfg)) or cfg.get("mode") != "auto" or \
        ((cfg.get("channels") or {}).get("device") or {}).get("enabled") is False
    if killed and any(c.kind in ("sms", "reply") for c in rows):
        msg_ids = [c.msg_id for c in rows if c.kind in ("sms", "reply") and c.msg_id]
        msgs = {m.id: m for m in (await db.execute(select(WaMessage).where(WaMessage.id.in_(msg_ids)))).scalars().all()} if msg_ids else {}
        kept = []
        for c in rows:
            if c.kind in ("sms", "reply"):
                m = msgs.get(c.msg_id) if c.msg_id else None
                owner_side = bool(m and ((m.meta or {}).get("owner_approved") or (m.reason or "") in ("owner", "manual")))
                if not owner_side:
                    # F-06 (restoration 2026-12-15): withheld by the stop switch → a visible draft for the owner (it used
                    # to sit "pending" and then fail by timer, never sent and never shown)
                    c.status, c.done_at, c.error = "cancelled", _now(), "নিজে উত্তর বন্ধ — খসড়া করা হলো"
                    if m is not None and m.status in ("sending", "queued"):
                        why = "নিজে উত্তর বন্ধ থাকায় পাঠানো হয়নি — খসড়া হিসেবে রাখা হলো, চাইলে নিজে পাঠান"
                        m.status, m.error, m.send_after = "draft", why, None
                        m.meta = {**(m.meta or {}), "held_reason": why}
                    continue
            kept.append(c)
        rows = kept
        await db.commit()
    for c in rows:
        if c.kind in ("sms", "reply", "owner_wa"):  # at most once: never risk double-sending on overlapping polls
            c.status = "fetched"
    if any(c.status == "fetched" for c in rows):
        await db.commit()
    # Every alert carries where a tap lands ("open"): the producer's stamped
    # destination when present, else inferred (chat alerts name their contact
    # in msg_id; digest/held/AI/ABO/task notices go to their own page). The
    # marker is stripped here, so it never shows on the phone.
    def _cmd(c):
        if c.kind != "alert":
            return {"id": str(c.id), "kind": c.kind, "target": c.target, "body": c.body}
        dest, clean = alerts.split_open_marker(c.body)
        return {"id": str(c.id), "kind": c.kind, "target": c.target, "body": clean,
                "open": dest or alerts.infer_open_path(clean, c.msg_id)}

    return {"commands": [_cmd(c) for c in rows],
            "state": {"enabled": bool(cfg.get("enabled")), "active": wcfg.is_active(cfg),
                      "emergency_stop": bool((cfg.get("master_plan") or {}).get("emergency_stop")),
                      "auto": cfg.get("mode") == "auto", "limits": cfg.get("limits")},
            "changed": changed}


class AckIn(BaseModel):
    done: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    delivered: list[uuid.UUID] = Field(default_factory=list, max_length=100)  # SMS delivery reports from the phone
    failed: list[dict[str, Any]] = Field(default_factory=list, max_length=100)


@router.post("/device/ack", dependencies=[Depends(rate_limit("dev-ack", 240, 60))])
async def device_ack(body: AckIn, dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    now = _now()
    for cid in body.done:
        c = await db.get(InboxCommand, cid)
        late = bool(c and c.status in ("failed", "cancelled") and c.kind in ("sms", "reply", "owner_wa"))
        if c and (c.status in ("pending", "fetched") or late) and c.device_id in (None, dev.id):
            c.status, c.done_at = "done", now
            # F-05: the phone's "done" is the truth — a message the timer had already called failed/cancelled is sent
            if c.kind != "alert" and c.msg_id and (m := await db.get(WaMessage, c.msg_id)) and m.status in ("sending", "queued", "failed"):
                m.status, m.sent_at, m.delivery, m.error = "sent", now, "sent", None  # the phone really handed it to the network
                if late:
                    m.meta = {**(m.meta or {}), "late_ack": True}
    for cid in body.delivered:
        c = await db.get(InboxCommand, cid)
        if c and c.kind != "alert" and c.msg_id and c.device_id in (None, dev.id) and (m := await db.get(WaMessage, c.msg_id)):
            m.status, m.delivery = "sent", "delivered"  # the other phone received it
    for f in body.failed:
        try:
            c = await db.get(InboxCommand, uuid.UUID(str(f.get("id"))))
        except ValueError:
            continue
        if c and c.status in ("pending", "fetched") and c.device_id in (None, dev.id):
            c.status, c.done_at, c.error = "failed", now, str(f.get("error") or "")[:290]
            if c.kind != "alert" and c.msg_id and (m := await db.get(WaMessage, c.msg_id)):
                if (m.meta or {}).get("phone_fallback"):
                    # F-07: the 24-hour WhatsApp fallback through the phone found no reply box — keep it as a visible draft
                    why = "২৪ ঘণ্টা পেরিয়ে গেছে, ফোনেও এই চ্যাটের নোটিফিকেশন নেই — WhatsApp-এ নিজে উত্তর দিন বা মানুষটি আবার লিখলে পাঠান"
                    m.status, m.error, m.send_after = "draft", why, None
                    m.meta = {**(m.meta or {}), "held_reason": why}
                else:
                    m.status, m.error = "failed", f"ফোন পাঠাতে পারেনি: {c.error}"[:290]
    await db.commit()
    return {"ok": True}


# ── Sign in with an e-mail code (the app's front door) ───────────────────────

OTP_MINUTES, OTP_MAX_TRIES, OTP_BLOCK_SECONDS, OTP_RESEND_SECONDS = 10, 5, 15 * 60, 60
_otp_fail: dict[str, tuple[int, float]] = {}  # admin id -> (wrong tries, first wrong at); in memory is enough on one free instance


def _otp_hash(admin_id: str, code: str) -> str:
    return _sha(f"otp:{admin_id}:{code.strip()}")


def _otp_blocked(admin_id: str) -> bool:
    tries, first = _otp_fail.get(admin_id, (0, 0.0))
    if tries and time.time() - first >= OTP_BLOCK_SECONDS:
        _otp_fail.pop(admin_id, None)
        return False
    return tries >= OTP_MAX_TRIES


def _otp_wrong(admin_id: str) -> None:
    tries, first = _otp_fail.get(admin_id, (0, 0.0))
    _otp_fail[admin_id] = (tries + 1, first or time.time())


async def _owner_by_email(db: AsyncSession, email: str) -> AdminUser | None:
    user = (await db.execute(select(AdminUser).where(func.lower(AdminUser.email) == email.strip().lower(), AdminUser.is_active == True))).scalar_one_or_none()  # noqa: E712
    return user if user and has_permission(user.role, OWNER) else None


_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
PHONE_KEY, PHONE_ADMIN_KEY = "owner_login_phone", "owner_login_phone_admin"


def normalize_bd_phone(raw: str | None) -> str | None:
    """Any common way of writing a Bangladesh mobile number -> 8801XXXXXXXXX, or None when it is not one."""
    d = "".join(c for c in str(raw or "").translate(_BN_DIGITS) if c.isdigit())
    if d.startswith("00880"):
        d = d[2:]
    if d.startswith("01") and len(d) == 11:
        d = "88" + d
    elif d.startswith("1") and len(d) == 10:
        d = "880" + d
    if len(d) == 13 and d.startswith("8801") and d[4] in "3456789":
        return d
    return None


def looks_like_phone(value: str | None) -> bool:
    v = str(value or "")
    return "@" not in v and sum(c.isdigit() for c in v.translate(_BN_DIGITS)) >= 10


def mask_phone(p: str | None) -> str:
    """8801711223344 -> 01711****44 (never the full number)."""
    n = normalize_bd_phone(p)
    if not n:
        return ""
    local = n[2:]
    return local[:5] + "****" + local[-2:]


async def _owner_by_login(db: AsyncSession, value: str) -> AdminUser | None:
    """E-mail, or the owner's phone number saved in settings. Unknown / malformed values just give None (same as a wrong e-mail)."""
    if not looks_like_phone(value):
        return await _owner_by_email(db, value)
    num = normalize_bd_phone(value)
    if not num or num != await flow._get_val(db, PHONE_KEY):
        return None
    aid = await flow._get_val(db, PHONE_ADMIN_KEY)
    try:
        uid = uuid.UUID(aid)
    except (ValueError, TypeError):
        return None
    user = (await db.execute(select(AdminUser).where(AdminUser.id == uid, AdminUser.is_active == True))).scalar_one_or_none()  # noqa: E712
    return user if user and has_permission(user.role, OWNER) else None


class LoginPhoneIn(BaseModel):
    phone: str = Field(min_length=5, max_length=40)


@router.get("/admin/inbox/login-phone", response_model=ApiResponse)
async def get_login_phone(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    cur = await flow._get_val(db, PHONE_KEY)
    return ApiResponse(data={"set": bool(cur), "masked": mask_phone(cur)})


@router.put("/admin/inbox/login-phone", response_model=ApiResponse)
async def set_login_phone(body: LoginPhoneIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    num = normalize_bd_phone(body.phone)
    if not num:
        raise HTTPException(status_code=400, detail="সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন 01711223344)")
    await flow._set_val(db, PHONE_KEY, num)
    await flow._set_val(db, PHONE_ADMIN_KEY, str(admin_id))
    _audit(db, admin_id, "inbox_login_phone", values={"masked": mask_phone(num)})
    await db.commit()
    return ApiResponse(data={"set": True, "masked": mask_phone(num)}, message="এখন থেকে এই নম্বর দিয়েও সাইন-ইন করা যাবে")


async def _issue_device(db: AsyncSession, user: AdminUser, name: str | None, app_version: str | None, now: datetime) -> dict:
    """Register this phone for the owner and hand back its own token (shown only once). Commits."""
    token = new_token()
    dev = InboxDevice(name=(name or "").strip() or "আমার ফোন", admin_id=user.id, token_hash=_sha(token), app_version=app_version, last_seen_at=now)
    db.add(dev)
    await db.commit()
    return {"device_id": str(dev.id), "token": token, "name": user.name}


class OtpRequestIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)


@router.post("/device/otp/request", dependencies=[Depends(rate_limit("dev-otp-req", 5, 600))])
async def otp_request(body: OtpRequestIn, request: Request, db: AsyncSession = Depends(get_db)):
    """Mail a 6-digit code to the owner. The answer is always the same, so nobody can learn which e-mails are admins."""
    if _is_locked(_client_ip(request)):
        raise HTTPException(status_code=429, detail="অনেকবার ভুল হয়েছে — কিছুক্ষণ পরে চেষ্টা করুন")
    by_phone = looks_like_phone(body.email)
    user = await _owner_by_login(db, body.email)  # e-mail, or the saved login phone number
    if user:
        recent = (await db.execute(select(InboxPairCode.code_hash).where(
            InboxPairCode.admin_id == user.id, InboxPairCode.created_at >= _now() - timedelta(seconds=OTP_RESEND_SECONDS)).limit(1))).first()
        if not recent:
            code = f"{secrets.randbelow(10**6):06d}"
            db.add(InboxPairCode(code_hash=_otp_hash(str(user.id), code), admin_id=user.id, expires_at=_now() + timedelta(minutes=OTP_MINUTES)))
            await db.commit()
            try:
                await send_email(user.email, "সুমনের ভার্চুয়াল সহকারী — আপনার লগইন কোড",
                                 f"<p>আপনার লগইন কোড: <b style='font-size:22px;letter-spacing:4px'>{code}</b></p>"
                                 f"<p>কোডটি {OTP_MINUTES} মিনিট চলবে। আপনি না চাইলে এই ইমেইল উপেক্ষা করুন — কেউ আপনার অ্যাকাউন্টে ঢুকতে পারবে না।</p>")
            except Exception:  # noqa: BLE001 - the owner can ask again; a mail hiccup must not reveal anything
                logger.warning("otp e-mail failed", exc_info=True)
            await telegram.ensure_loaded(db)
            if by_phone and telegram.configured() and telegram.owner_id():  # phone sign-in: also drop the code in the owner's Telegram chat
                try:
                    await telegram.send_text(telegram.owner_id(), f"আপনার সাইন-ইন কোড: {code} ({OTP_MINUTES} মিনিট চলবে)")
                except Exception:  # noqa: BLE001 - e-mail already went out; never fail the request
                    logger.warning("otp telegram failed", exc_info=True)
    return {"ok": True, "minutes": OTP_MINUTES}


class OtpVerifyIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    code: str = Field(min_length=6, max_length=8)
    totp_code: str | None = Field(default=None, max_length=12)
    name: str = Field(default="আমার ফোন", max_length=80)
    app_version: str | None = Field(default=None, max_length=20)


@router.post("/device/otp/verify", dependencies=[Depends(rate_limit("dev-otp-ver", 10, 600))])
async def otp_verify(body: OtpVerifyIn, request: Request, db: AsyncSession = Depends(get_db)):
    ip = _client_ip(request)
    if _is_locked(ip):
        raise HTTPException(status_code=429, detail="অনেকবার ভুল হয়েছে — কিছুক্ষণ পরে চেষ্টা করুন")
    bad = HTTPException(status_code=400, detail="কোডটি ভুল বা মেয়াদ শেষ — আবার কোড চান")
    user = await _owner_by_login(db, body.email)  # e-mail or the saved login phone number
    if not user:
        _record_failure(ip)
        raise bad
    uid = str(user.id)
    if _otp_blocked(uid):
        raise HTTPException(status_code=429, detail="অনেকবার ভুল কোড — ১৫ মিনিট পরে আবার চেষ্টা করুন")
    now = _now()
    row = await db.get(InboxPairCode, _otp_hash(uid, body.code))
    if not row or row.used_at or row.expires_at < now or row.admin_id != user.id:
        _record_failure(ip)
        _otp_wrong(uid)
        raise bad
    if user.totp_enabled and user.totp_secret:  # the admin's authenticator app stays a second lock, exactly as on the web
        if not body.totp_code:
            raise HTTPException(status_code=401, detail="totp_required")  # the e-mail code is not spent yet
        step = verify_totp_once(decrypt_totp_secret(user.totp_secret), body.totp_code.strip(), user.totp_last_step)
        if step is None:
            _record_failure(ip)
            _otp_wrong(uid)
            raise HTTPException(status_code=401, detail="authenticator কোড ভুল")
        user.totp_last_step = step
    row.used_at = now
    out = await _issue_device(db, user, body.name, body.app_version, now)
    _otp_fail.pop(uid, None)
    _clear_failures(ip)
    return out  # the only time the token is ever shown


# ── The app's own passkey (fingerprint / face) ──────────────────────────────
# Bound to DEVICE_PASSKEY_RP_ID (the API host) and the app's Android signing-key origins; stored in the same `passkeys`
# table as owner_type "admin_app". A verified passkey with user verification is already two factors, so no TOTP is asked.

APP_PASSKEY_TYPE, APP_PASSKEY_MAX = "admin_app", 5


class PasskeyVerifyIn(BaseModel):
    token: str = Field(max_length=2000)
    credential: dict
    name: str = Field(default="আমার ফোন", max_length=80)
    app_version: str | None = Field(default=None, max_length=20)


@router.post("/device/passkey/options", dependencies=[Depends(rate_limit("dev-pk-opts", 30, 600))])
async def device_passkey_options():
    from app.api.v1.routes import passkeys as pkmod

    return pkmod._login_options(settings.DEVICE_PASSKEY_RP_ID, "device-login")


@router.post("/device/passkey/verify", dependencies=[Depends(rate_limit("dev-pk-ver", 10, 600))])
async def device_passkey_verify(body: PasskeyVerifyIn, request: Request, db: AsyncSession = Depends(get_db)):
    from app.api.v1.routes import passkeys as pkmod

    ip = _client_ip(request)
    if _is_locked(ip):
        raise HTTPException(status_code=429, detail="অনেকবার ভুল হয়েছে — কিছুক্ষণ পরে চেষ্টা করুন")
    try:
        pk = await pkmod._login_verify(db, body.token, body.credential, "device-login", APP_PASSKEY_TYPE,
                                       settings.DEVICE_PASSKEY_RP_ID, settings.device_passkey_origins)
    except HTTPException as exc:
        _record_failure(ip)
        if exc.status_code == 400:  # expired / wrong token: the same plain answer as a failed check
            raise HTTPException(status_code=401, detail="আঙুলের ছাপ যাচাই হয়নি — আবার চেষ্টা করুন।")
        raise
    try:
        uid = uuid.UUID(pk.owner_ref)
    except (ValueError, TypeError):
        raise HTTPException(status_code=401, detail="এই অ্যাকাউন্ট সক্রিয় নেই।")
    user = (await db.execute(select(AdminUser).where(AdminUser.id == uid, AdminUser.is_active == True))).scalar_one_or_none()  # noqa: E712
    now = _now()
    if not user or not has_permission(user.role, OWNER):
        _record_failure(ip)
        raise HTTPException(status_code=401, detail="এই অ্যাকাউন্ট সক্রিয় নেই।")
    if account_locked(user.locked_until, now):
        raise HTTPException(status_code=429, detail=f"অ্যাকাউন্ট সাময়িক বন্ধ (বারবার ভুলের কারণে) — {LOCK_MINUTES} মিনিট পরে চেষ্টা করুন")
    user.last_login = now
    out = await _issue_device(db, user, body.name, body.app_version, now)  # commits the passkey counter too
    _clear_failures(ip)
    return out


async def _device_admin(db: AsyncSession, dev: InboxDevice) -> AdminUser:
    user = (await db.execute(select(AdminUser).where(AdminUser.id == dev.admin_id, AdminUser.is_active == True))).scalar_one_or_none()  # noqa: E712
    if not user or not has_permission(user.role, OWNER):
        raise HTTPException(status_code=401, detail="device not recognised")
    return user


_PK_FULL = f"সর্বোচ্চ {APP_PASSKEY_MAX}টি আঙুলের ছাপ/মুখ চিনে লগইন রাখা যায় — আগে একটি মুছুন।"


@router.post("/device/passkey/register/options", response_model=ApiResponse, dependencies=[Depends(rate_limit("dev-pk-ropts", 20, 600))])
async def device_passkey_register_options(dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    from app.api.v1.routes import passkeys as pkmod

    user = await _device_admin(db, dev)
    if len(await pkmod._owner_passkeys(db, APP_PASSKEY_TYPE, str(user.id))) >= APP_PASSKEY_MAX:
        raise HTTPException(status_code=400, detail=_PK_FULL)
    return ApiResponse(data=await pkmod._register_options(None, db, APP_PASSKEY_TYPE, str(user.id), user.email, user.name or user.email,
                                                          rp_id=settings.DEVICE_PASSKEY_RP_ID, purpose="device-register"))


@router.post("/device/passkey/register/verify", response_model=ApiResponse, dependencies=[Depends(rate_limit("dev-pk-rver", 20, 600))])
async def device_passkey_register_verify(body: PasskeyVerifyIn, dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    from app.api.v1.routes import passkeys as pkmod

    user = await _device_admin(db, dev)
    if len(await pkmod._owner_passkeys(db, APP_PASSKEY_TYPE, str(user.id))) >= APP_PASSKEY_MAX:
        raise HTTPException(status_code=400, detail=_PK_FULL)
    payload = pkmod.RegisterVerifyIn(token=body.token, credential=body.credential, name=body.name)
    return ApiResponse(data=await pkmod._register_verify(None, db, APP_PASSKEY_TYPE, str(user.id), payload, rp_id=settings.DEVICE_PASSKEY_RP_ID,
                                                         origins=settings.device_passkey_origins, purpose="device-register"), message="Passkey added")


@router.get("/device/passkey/list", response_model=ApiResponse, dependencies=[Depends(rate_limit("dev-pk-list", 60, 60))])
async def device_passkey_list(dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    from app.api.v1.routes import passkeys as pkmod

    user = await _device_admin(db, dev)
    return ApiResponse(data=[pkmod._public(p) for p in await pkmod._owner_passkeys(db, APP_PASSKEY_TYPE, str(user.id))])


@router.delete("/device/passkey/{passkey_id}", response_model=ApiResponse, dependencies=[Depends(rate_limit("dev-pk-del", 30, 600))])
async def device_passkey_delete(passkey_id: uuid.UUID, dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    from app.models.models import Passkey

    user = await _device_admin(db, dev)
    p = (await db.execute(select(Passkey).where(Passkey.id == passkey_id, Passkey.owner_type == APP_PASSKEY_TYPE,
                                                Passkey.owner_ref == str(user.id), Passkey.is_deleted == False))).scalar_one_or_none()  # noqa: E712
    if not p:
        raise HTTPException(status_code=404, detail="পাওয়া যায়নি")
    p.is_deleted = True
    await db.commit()
    return ApiResponse(message="Passkey removed")


@router.post("/device/logout", dependencies=[Depends(rate_limit("dev-logout", 20, 600))])
async def device_logout(dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    """Sign this phone out: its token stops working at once (the owner can also do this from the admin)."""
    dev.revoked_at = _now()
    await db.commit()
    return {"ok": True}


@router.get("/admin/inbox/business", response_model=ApiResponse)
async def business_snapshot(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """The ABO shop side in four numbers (read from ABO's small read-only integration API; zeros when it is not switched on)."""
    from app.core import abo_client

    return ApiResponse(data=await abo_client.summary())


class PasswordLoginIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=1, max_length=200)
    totp_code: str | None = Field(default=None, max_length=12)
    name: str = Field(default="আমার ফোন", max_length=80)
    app_version: str | None = Field(default=None, max_length=20)


@router.post("/device/login", dependencies=[Depends(rate_limit("dev-login", 20, 600))])
async def device_login(body: PasswordLoginIn, request: Request, db: AsyncSession = Depends(get_db)):
    """Sign this phone in with the admin e-mail and password (and the authenticator code when the admin uses one).

    Same protections as the website login: per-address and per-account lockouts, the same wrong-password answer for every
    failure, owner-only. On success the phone gets its OWN token and is remembered: it never needs the password again until
    the owner signs it out or revokes it in the admin.
    """
    ip = _client_ip(request)
    if _is_locked(ip):
        raise HTTPException(status_code=429, detail="অনেকবার ভুল হয়েছে — কিছুক্ষণ পরে চেষ্টা করুন")
    user = await _owner_by_login(db, body.email)  # e-mail or the saved phone number
    now = _now()
    if user and account_locked(user.locked_until, now):
        raise HTTPException(status_code=429, detail=f"অ্যাকাউন্ট সাময়িক বন্ধ (বারবার ভুলের কারণে) — {LOCK_MINUTES} মিনিট পরে চেষ্টা করুন")
    if not user or not verify_password(body.password, user.password_hash):
        _record_failure(ip)
        if user:
            await _register_account_failure(db, user)
        raise HTTPException(status_code=400, detail="ইমেইল বা পাসওয়ার্ড ভুল")
    if user.totp_enabled and user.totp_secret:
        if not body.totp_code:
            raise HTTPException(status_code=401, detail="totp_required")  # password was right; ask for the authenticator code
        step = verify_totp_once(decrypt_totp_secret(user.totp_secret), body.totp_code.strip(), user.totp_last_step)
        if step is None:
            _record_failure(ip)
            await _register_account_failure(db, user)
            raise HTTPException(status_code=401, detail="authenticator কোড ভুল")
        user.totp_last_step = step
    token = new_token()
    dev = InboxDevice(name=body.name.strip() or "আমার ফোন", admin_id=user.id, token_hash=_sha(token), app_version=body.app_version, last_seen_at=now)
    user.failed_login_count, user.locked_until, user.last_login = 0, None, now
    db.add(dev)
    await db.commit()
    _clear_failures(ip)
    return {"device_id": str(dev.id), "token": token, "name": user.name}  # the only time the token is ever shown


# ── Sign in by approving in the owner's own Telegram bot (no password) ──────────────

class TelegramLoginIn(BaseModel):
    name: str = Field(default="আমার ফোন", max_length=80)
    app_version: str | None = Field(default=None, max_length=20)


async def _the_owner(db: AsyncSession) -> AdminUser | None:
    """The one owner account a phone signs in to: an active admin who may run the assistant (super admin)."""
    users = (await db.execute(select(AdminUser).where(AdminUser.is_active == True)  # noqa: E712
                              .order_by(AdminUser.last_login.desc().nullslast()))).scalars().all()
    return next((u for u in users if has_permission(u.role, OWNER)), None)


@router.post("/device/login-telegram/request", dependencies=[Depends(rate_limit("dev-tg-login", 6, 600))])
async def device_login_telegram(body: TelegramLoginIn, request: Request, db: AsyncSession = Depends(get_db)):
    """Step 1: the phone asks to be let in. The owner gets a Telegram message with the same 4-digit code and two buttons."""
    await telegram.ensure_loaded(db)
    if not (telegram.configured() and telegram.owner_id()):
        raise HTTPException(status_code=503, detail="Telegram বট ঠিক করা নেই — অন্য পথে ঢুকুন")
    req = phone_login.create(body.name, _client_ip(request))
    if req is None:
        raise HTTPException(status_code=429, detail="অনেকগুলো অনুরোধ হয়ে গেছে — কিছুক্ষণ পরে চেষ্টা করুন")
    text = chr(10).join([
        f'📲 "{req.name}" ফোন সুমনের ভার্চুয়াল সহকারীতে ঢুকতে চাইছে।',
        f"ফোনের পর্দায় এই কোড দেখাচ্ছে: {req.code}",
        f"অনুরোধ এসেছে এই ইন্টারনেট ঠিকানা থেকে: {_client_ip(request)}",  # F-27: the owner sees where the request came from
        "কোড মিললে এবং আপনি নিজে চেষ্টা করলে ✅ চাপুন। না হলে ❌ চাপুন।",
        "২ মিনিট পর এটি আপনা-আপনি বাতিল হবে।",
    ])
    markup = {"inline_keyboard": [[{"text": "✅ হ্যাঁ, ঢুকতে দিন", "callback_data": f"l:y:{req.short}"},
                                   {"text": "❌ না", "callback_data": f"l:n:{req.short}"}]]}
    try:
        await telegram.send_text(telegram.owner_id(), text, reply_markup=markup)
    except SendError:
        phone_login._requests.pop(req.request_id, None)
        raise HTTPException(status_code=502, detail="Telegram-এ বার্তা পাঠানো যায়নি — অন্য পথে ঢুকুন")
    return {"request_id": req.request_id, "code": req.code, "expires_in": phone_login.TTL_SECONDS}


@router.get("/device/login-telegram/status", dependencies=[Depends(rate_limit("dev-tg-poll", 90, 60))])
async def device_login_telegram_status(request_id: str = Query(min_length=20, max_length=80), app_version: str | None = Query(default=None, max_length=20),
                                       db: AsyncSession = Depends(get_db)):
    """Step 2: the phone asks every couple of seconds. On approval it receives its own token, exactly once."""
    req = phone_login.get(request_id)
    if req is None:
        return {"status": "expired"}
    if req.state == "denied":
        return {"status": "denied"}
    if req.state != "approved":
        return {"status": "used" if req.state == "used" else "pending"}
    user = await _the_owner(db)
    if user is None or not phone_login.consume(req):
        return {"status": "expired"}
    token = new_token()
    now = _now()
    dev = InboxDevice(name=req.name, admin_id=user.id, token_hash=_sha(token), app_version=app_version, last_seen_at=now)
    user.last_login = now
    db.add(dev)
    _audit(db, str(user.id), "inbox_phone_login_telegram")
    await db.commit()
    return {"status": "approved", "device_id": str(dev.id), "token": token, "name": user.name}  # the only time the token is ever shown


class PresenceIn(BaseModel):
    screen_on: bool
    interacted_ago_s: int = Field(ge=0, le=10**7)       # seconds since the owner last unlocked/touched the phone
    moved_ago_s: int | None = Field(default=None, ge=0, le=10**7)  # seconds since the phone last felt significant motion
    lat: float | None = Field(default=None, ge=-90, le=90)           # coarse (rounded) position, only if the owner allowed location
    lng: float | None = Field(default=None, ge=-180, le=180)


@router.post("/device/presence", dependencies=[Depends(rate_limit("dev-presence", 120, 60))])
async def device_presence(body: PresenceIn, dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    """Is the owner using the phone right now? Used for smarter status ("sleeping", "on the road") and alert loudness."""
    from app.assistant import presence

    await presence.record(db, body.model_dump())
    return {"ok": True}


class FcmTokenIn(BaseModel):
    token: str = Field(default="", max_length=512)


@router.post("/device/fcm-token", dependencies=[Depends(rate_limit("dev-fcm", 30, 600))])
async def device_fcm_token(body: FcmTokenIn, dev: InboxDevice = Depends(current_device), db: AsyncSession = Depends(get_db)):
    """Store or clear this phone's Firebase Cloud Messaging token so high-priority alerts can wake Vivo/Doze."""
    tok = body.token.strip()
    meta = dict(dev.meta or {})
    if tok:
        meta["fcm_token"] = tok
    else:
        meta.pop("fcm_token", None)
    dev.meta = meta
    await db.commit()
    return {"ok": True, "has_token": bool(tok)}


@router.post("/admin/inbox/contacts/{cid}/clear", response_model=ApiResponse)
async def clear_chat(cid: uuid.UUID, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Empty one person's saved messages (keeps the person, their tags and notes). The person itself can only be erased from the admin."""
    from sqlalchemy import delete as sql_delete

    from app.models.wa import WaContact

    c = await db.get(WaContact, cid)
    if not c:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    n = (await db.execute(sql_delete(WaMessage).where(WaMessage.contact_id == cid))).rowcount or 0
    c.unread, c.summary, c.need = 0, None, None
    _audit(db, admin_id, "inbox_clear_chat", cid, {"messages": n})
    await db.commit()
    return ApiResponse(data={"removed": n}, message="চ্যাট খালি করা হয়েছে")


@router.get("/admin/inbox/email-filter", response_model=ApiResponse)
async def email_filter_state(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    cfg = await wcfg.load_config(db)
    return ApiResponse(data={**email_filter.settings_of(cfg), "dropped_today": await email_filter.dropped_today(db)})


@router.post("/email/inbound")
async def email_inbound(request: Request, background: BackgroundTasks, x_inbound_secret: str = Header(default="", max_length=128), db: AsyncSession = Depends(get_db)):
    """Cloudflare Email Routing -> Email Worker -> here. Any address on the owner's domain(s) can be sent here; no polling, no mailbox password.
    The raw message is the request body (capped at 300 KB). Only mail that matters is stored (email_filter); replies are drafts."""
    wcfg.use_scope("app")  # e-mail belongs to the phone app's inbox and settings
    import hmac as _hmac

    secret = settings.EMAIL_INBOUND_SECRET or ""
    if not secret:
        raise HTTPException(status_code=503, detail="e-mail intake is not set up")
    if not _hmac.compare_digest(secret, x_inbound_secret):
        raise HTTPException(status_code=403, detail="bad secret")
    raw = await request.body()
    if not raw or len(raw) > 300_000:
        return {"ok": False, "reason": "empty or too large"}
    cfg = await wcfg.load_config(db)
    if not (cfg.get("enabled") and (cfg.get("channels", {}).get("email") or {}).get("enabled")):
        return {"ok": True, "paused": True}
    mid, dropped = await imap_mail.accept(db, cfg, imap_mail.parse_raw(raw))
    if dropped:
        await email_filter.count_dropped(db, 1)
    await db.commit()
    if mid:
        wake.notify()
        background.add_task(flow.process_inbound, mid)
    return {"ok": True, "kept": bool(mid), "dropped": dropped}


@router.get("/email/cron", dependencies=[Depends(rate_limit("email-cron", 30, 60))])
async def email_cron(background: BackgroundTasks, token: str = Query(default="", max_length=64), db: AsyncSession = Depends(get_db)):
    """Called by cron-job.org every few minutes (secret token in the URL): reads new mail, keeps what matters."""
    wcfg.use_scope("app")  # e-mail belongs to the phone app's inbox and settings
    import hmac as _hmac

    from app.api.v1.routes.wa_assistant import cron_token

    if not _hmac.compare_digest(token, cron_token()):
        raise HTTPException(status_code=403, detail="bad token")
    if not imap_mail.configured():
        return {"ok": False, "reason": "not configured"}
    cfg = await wcfg.load_config(db)
    if not (cfg.get("enabled") and (cfg.get("channels", {}).get("email") or {}).get("enabled")):
        return {"ok": True, "paused": True}
    try:
        res = await imap_mail.run(db)
    except Exception as exc:  # noqa: BLE001 - a wrong password or a network blip must not crash the cron
        logger.warning("e-mail poll failed: %s", type(exc).__name__)
        return {"ok": False, "reason": type(exc).__name__}
    wake.notify()
    for mid in res.pop("ids"):  # type: ignore[arg-type]
        background.add_task(flow.process_inbound, mid)
    return {"ok": True, **res}


# ── Owner control (private) ──────────────────────────────────────────────────

@router.post("/admin/inbox/pair-code", response_model=ApiResponse)
async def new_pair_code(db: AsyncSession = Depends(get_db), admin_id: str = Depends(require_role(OWNER))):
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
    db.add(InboxPairCode(code_hash=_sha(code), admin_id=uuid.UUID(admin_id), expires_at=_now() + timedelta(minutes=10)))
    _audit(db, admin_id, "inbox_pair_code")
    await db.commit()
    return ApiResponse(data={"code": code, "minutes": 10}, message="কোডটি ১০ মিনিট চলবে, একবারই ব্যবহার হবে")


@router.post("/device/pair-code", response_model=ApiResponse, dependencies=[Depends(rate_limit("dev-pair-code", 5, 600))])
async def device_pair_code(db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """M021: a phone that is already paired can make a code for a NEW phone, so
    the code has a real in-app source (the Pair screen's old instructions
    pointed at a website button that does not exist). Owner-only, 5 per 10 min."""
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
    db.add(InboxPairCode(code_hash=_sha(code), admin_id=uuid.UUID(admin_id), expires_at=_now() + timedelta(minutes=10)))
    _audit(db, admin_id, "inbox_pair_code")
    await db.commit()
    return ApiResponse(data={"code": code, "minutes": 10}, message="কোডটি ১০ মিনিট চলবে, একবারই ব্যবহার হবে")


@router.get("/admin/inbox/channels", response_model=ApiResponse)
async def channels(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    # Note (audit S8, 2026-12-06): the response below includes the full e-mail cron URL with its
    # real token (email.cron_path) so the owner can paste it into cron-job.org. That token is
    # DERIVED FROM SECRET_KEY (wa_assistant.cron_token) — rotating SECRET_KEY on Render silently
    # invalidates every cron URL already pasted anywhere; after any SECRET_KEY change, re-copy
    # the URL from here (or from the app's channels screen) into the cron service.
    cfg = await wcfg.load_config(db)
    devices = (await db.execute(select(InboxDevice).order_by(InboxDevice.paired_at.desc()))).scalars().all()
    counts = dict((await db.execute(select(WaMessage.channel, func.count()).where(WaMessage.direction == "in").group_by(WaMessage.channel))).all())
    await telegram.ensure_loaded(db)
    tg: dict[str, Any] = {"configured": telegram.configured(), "owner_set": bool(telegram.owner_id()), "secret_set": bool(telegram.webhook_secret())}
    if tg["configured"]:
        try:
            tg.update(await telegram.info())
        except SendError as exc:
            tg["error"] = str(exc)
    # One honest Bangla line saying exactly what is missing and the next step (never any secret value).
    if not tg["configured"]:
        tg["hint_bn"] = "বট এখনো যুক্ত হয়নি। Telegram-এ @BotFather থেকে বটের গোপন চাবি নিয়ে নিচের ঘরে বসিয়ে “সংযোগ করুন” চাপুন।"
    elif tg.get("error"):
        tg["hint_bn"] = "বটের চাবি দিয়ে Telegram-এ ঢোকা যাচ্ছে না — চাবি ভুল বা বাতিল হয়ে থাকতে পারে। @BotFather থেকে নতুন চাবি নিয়ে আবার বসান।"
    elif not tg.get("url"):
        tg["hint_bn"] = "বট পাওয়া গেছে, কিন্তু বার্তা আসার পথ চালু হয়নি। “সংযোগ করুন” বোতামে চাপুন।"
    elif tg.get("url") != telegram.expected_webhook_url():
        # restoration 2026-12-15: the hook points somewhere else (e.g. the old website) — buttons spin, commands vanish
        tg["hint_bn"] = "বটের বার্তা ভুল ঠিকানায় যাচ্ছে, তাই বোতাম ও নির্দেশ কাজ করছে না। “সংযোগ করুন” চাপুন — সহকারী নিজেও ১০ মিনিটের মধ্যে ঠিক করে নেবে।"
        tg["wrong_url"] = True
    elif not tg["owner_set"]:
        tg["hint_bn"] = "বট চালু আছে। এখন বটকে /start, তারপর /id লিখুন; যে সংখ্যাটা আসবে সেটা নিচের ঘরে বসিয়ে আবার “সংযোগ করুন” চাপুন — না হলে নির্দেশ ও জরুরি খবর আপনার কাছে যাবে না।"
    elif tg.get("last_error"):
        tg["hint_bn"] = "Telegram বার্তা পাঠাতে গিয়ে আটকেছে। “সংযোগ করুন” আবার চাপুন; তাতেও না হলে একটু পরে চেষ্টা করুন।"
    else:
        tg["hint_bn"] = "বট চালু আছে, বার্তা আসার পথও ঠিক আছে।"
    chs = cfg.get("channels") or {}
    return ApiResponse(data={
        "kill_switch_on": cfg.get("mode") != "auto", "limits": cfg.get("limits"),
        "channels": [{"key": k, "label": v[0], "can_auto": v[1], "icon": v[2], "messages": counts.get(k, 0)} for k, v in ch.CHANNELS.items()],
        "settings": chs, "telegram": tg, "email": {"configured": imap_mail.configured(), "inbound_configured": bool(settings.EMAIL_INBOUND_SECRET), "cron_path": f"/api/v1/email/cron?token={__import__('app.api.v1.routes.wa_assistant', fromlist=['cron_token']).cron_token()}"},
        "devices": [{"id": str(d.id), "name": d.name, "paired_at": d.paired_at.isoformat(), "last_seen_at": d.last_seen_at.isoformat() if d.last_seen_at else None,
                     "revoked": d.revoked_at is not None, "app_version": d.app_version} for d in devices],
    })


@router.delete("/admin/inbox/devices/{did}", response_model=ApiResponse)
async def revoke_device(did: uuid.UUID, db: AsyncSession = Depends(get_db), admin_id: str = Depends(require_role(OWNER))):
    dev = await db.get(InboxDevice, did)
    if not dev:
        raise HTTPException(status_code=404, detail="not found")
    dev.revoked_at = _now()
    _audit(db, admin_id, "inbox_revoke_device", did)
    await db.commit()
    return ApiResponse(data={"ok": True}, message="ফোনের অনুমতি বাতিল — এখন থেকে সে আর কিছু পাঠাতে বা নিতে পারবে না")


class KillIn(BaseModel):
    on: bool  # True = stop all automatic replies (drafts only)


@router.post("/admin/inbox/kill-switch", response_model=ApiResponse)
async def kill_switch(body: KillIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    # F-11: the same meaning as Telegram /stop /resume, F0 and the emergency stop (wa_config.set_automation).
    now_state = wcfg.automation_state(await wcfg.load_config(db, force=True, scope="app"))
    await wcfg.set_automation(db, ("stopped" if now_state == "stopped" else "drafts") if body.on else "running")
    _audit(db, admin_id, "inbox_kill_switch", values={"on": body.on})
    await db.commit()
    return ApiResponse(data={"kill_switch_on": body.on}, message="সব নিজে উত্তর বন্ধ — শুধু খসড়া" if body.on else "নিজে উত্তর চালু")


class TelegramConnectIn(BaseModel):
    # No length caps here on purpose: a validation error would echo the pasted secret back.
    # Length/format are checked by hand below and refused with a plain Bangla line.
    bot_token: str | None = None
    owner_id: str | None = None


@router.post("/admin/inbox/telegram/connect", response_model=ApiResponse,
             dependencies=[Depends(rate_limit("tg-connect", 10, 600))])
async def telegram_connect(body: TelegramConnectIn | None = None, db: AsyncSession = Depends(get_db),
                           admin_id: str = Depends(owner_or_device(OWNER))):
    """Connect the bot from the app: paste token (+ owner id), we validate with getMe, store the
    values Fernet-encrypted (never returned/logged), auto-make the webhook secret if missing, and
    register the webhook. Empty fields keep what is already saved (or the Render env fallback), so
    the owner can first connect with only the token, ask the bot /id, then save just the id."""
    await telegram.load_secrets(db, force=True)
    new_token = (body.bot_token or "").strip() if body else ""
    raw_owner = (body.owner_id or "").strip() if body else ""
    new_owner = telegram.normalize_owner_id(raw_owner) if raw_owner else ""
    if raw_owner and not new_owner:
        raise HTTPException(status_code=400, detail="আপনার Telegram আইডি শুধু সংখ্যা হবে। বটকে /id লিখলে যে সংখ্যাটা আসে, ঠিক সেটাই বসান।")
    if new_token and (len(new_token) > 200 or not telegram.TOKEN_RE.match(new_token)):
        raise HTTPException(status_code=400, detail="বটের গোপন চাবিটা ঠিক মনে হচ্ছে না। @BotFather-এ /mybots → আপনার বট → API Token থেকে পুরো চাবিটা কপি করে বসান (মাঝখানে কোলন : থাকবে)।")
    token = new_token or telegram.bot_token()
    if not token:
        raise HTTPException(status_code=400, detail="আগে বটের গোপন চাবি বসান: Telegram-এ @BotFather খুলুন → /newbot (বা /mybots → আপনার বট → API Token) → চাবিটা কপি করে উপরের ঘরে বসিয়ে “সংযোগ করুন” চাপুন।")
    try:
        me = await telegram.get_me(token)
    except SendError as exc:
        msg = str(exc)
        if "unauthorized" in msg.lower() or "not found" in msg.lower():
            raise HTTPException(status_code=400, detail="এই গোপন চাবি দিয়ে বট পাওয়া যাচ্ছে না — চাবি ভুল, অসম্পূর্ণ বা বাতিল হয়ে থাকতে পারে। @BotFather-এ /mybots → আপনার বট → API Token থেকে নতুন করে পুরো চাবিটা কপি করে বসান।") from exc
        raise HTTPException(status_code=502, detail="Telegram-এর সঙ্গে এখন যোগাযোগ হচ্ছে না, তাই চাবিটা যাচাই করা গেল না। একটু পরে আবার “সংযোগ করুন” চাপুন।") from exc
    bot_name = str(me.get("username") or "")
    patch: dict[str, str] = {}
    if new_token:
        patch["bot_token"] = new_token
    if new_owner:
        patch["owner_id"] = new_owner
    if patch:
        await telegram.save_secrets(db, patch)  # encrypted; cache refreshed inside
    await telegram.ensure_webhook_secret(db)  # auto-generated when neither app nor env has one
    url = telegram.expected_webhook_url()  # this server's own address — never FRONTEND_URL (the old website address)
    try:
        await telegram.set_webhook(url)
    except SendError as exc:
        raise HTTPException(status_code=502, detail=f"বট পাওয়া গেছে (@{bot_name}) আর তথ্য সংরক্ষণ হয়েছে, কিন্তু বার্তা আসার পথ চালু করা যায়নি ({str(exc)[:120]})। একটু পরে আবার “সংযোগ করুন” চাপুন।") from exc
    owner_set = bool(telegram.owner_id())
    _audit(db, admin_id, "inbox_telegram_connect", values={"bot": bot_name, "owner_set": owner_set})
    await db.commit()
    if owner_set:
        message = f"✓ Telegram বট যুক্ত হয়েছে: @{bot_name}। এখন বটকে /start লিখে দেখুন।"
    else:
        message = (f"✓ বট যুক্ত হয়েছে: @{bot_name}। এবার বটকে /start, তারপর /id লিখুন; যে সংখ্যাটা আসবে সেটা "
                   "“আপনার Telegram আইডি” ঘরে বসিয়ে আবার “সংযোগ করুন” চাপুন — না হলে নির্দেশ ও জরুরি খবর আপনার কাছে যাবে না।")
    return ApiResponse(data={"ok": True, "bot": bot_name, "url": url, "owner_set": owner_set,
                             "configured": True, "secret_set": bool(telegram.webhook_secret())},
                       message=message)
