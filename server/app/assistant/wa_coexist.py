"""Coexistence extras — the WhatsApp Business app and Sumon VA on one number.

Meta sends extra webhook kinds in that setup: `history` (old chats), `smb_app_state_sync` (phone contacts),
`account_update` (connection lost/back), and `edit` / `revoke` / `unsupported` messages. Everything here only
*stores or warns*: an imported old chat never makes the assistant answer anybody.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import privacy
from app.assistant import wa_brain as brain
from app.assistant import wa_flow as flow
from app.core.notifications import create_notification
from app.models.wa import WaContact, WaMessage

IMPORTED = "imported"
STATE_KEY = "wa_history_state"
LOST_KEY = "wa_connection_lost"
MAX_IMPORT = 20000
DELETED_TEXT = "[এই বার্তাটি মুছে ফেলা হয়েছে]"
SETUP_LINK = "/channels"

# ── Phase 9 (Coexistence completeness) ────────────────────────────────────────
VOICE_MERGE_WINDOW_S = 180  # webhook audio row + listener voice row are the same note when this close
MEDIA_TTL_DAYS = 7  # inbound Meta media IDs die after 7 days (uploaded IDs: 30 days)
OWNER_TAKEOVER_HOLD_HOURS = 12.0  # ONE "owner took over" semantic — webhook echo path AND notification path
MEDIA_STORAGE_ENABLED_DEFAULT = False  # Supabase Storage upload stays OFF until the owner sets up a bucket


CUSTOMER_HOLD_HOURS = 24.0 * 3650  # "until the owner taps 'give back to the assistant'" (owner spec 2026-12-16, ch. 6)


OWNER_QUIET_MIN = 3  # owner 2026-12-22: "এত সময় নিবে না" — after his own reply the assistant waits only a few minutes (renewed per reply)


def owner_quiet_minutes(cfg: dict[str, Any] | None) -> int:
    """Minutes the assistant stays quiet after the owner answered a chat himself (cfg owner_quiet_min, 1–240)."""
    try:
        val = int((cfg or {}).get("owner_quiet_min") or OWNER_QUIET_MIN)
    except (TypeError, ValueError):
        val = OWNER_QUIET_MIN
    return max(1, min(240, val))


def takeover_hours(contact: Any, cfg: dict[str, Any] | None, default_hours: float = 0) -> float:
    """How long the assistant stays quiet after the owner answered a chat himself.

    Owner 2026-12-22 (#77): the chat always stays in the assistant's hands — when the owner answers, the assistant is quiet
    only a short while (owner_quiet_min, 3 min), renewed with each of his replies; then it carries on by itself. The older
    customer rule (quiet until "give back") stays only as an opt-in switch: cfg["coex"]["customer_hold_until_resume"]
    (default now off). `default_hours` is kept for old callers and no longer used."""
    on = bool(((cfg or {}).get("coex") or {}).get("customer_hold_until_resume", False))
    customer = (getattr(contact, "category", None) or "") in ("business", "customer") and not getattr(contact, "is_family", False)
    if on and customer:
        return CUSTOMER_HOLD_HOURS
    return owner_quiet_minutes(cfg) / 60.0


OWNER_WATCH_FRESH_S = 150  # the app pings about once a minute while the chat is open / the owner types
OWNER_CHANCE_MIN = 2  # owner has the chat open: he gets this long to answer before the assistant takes it back (2026-12-22: shorter)


def owner_is_watching(contact: Any, now: datetime) -> bool:
    """#77: the owner has this chat open in the app (or is typing) right now."""
    raw = (getattr(contact, "profile", None) or {}).get("owner_watching")
    try:
        seen = datetime.fromisoformat(str(raw)) if raw else None
    except ValueError:
        return False
    if seen is None:
        return False
    if seen.tzinfo is None:
        seen = seen.replace(tzinfo=timezone.utc)
    return timedelta(0) <= now - seen <= timedelta(seconds=OWNER_WATCH_FRESH_S)


def owner_chance_minutes(cfg: dict[str, Any] | None) -> int:
    """Minutes the owner gets to answer when a message arrives while he has the chat open (cfg owner_chance_min, 1–30)."""
    try:
        val = int((cfg or {}).get("owner_chance_min") or OWNER_CHANCE_MIN)
    except (TypeError, ValueError):
        val = OWNER_CHANCE_MIN
    return max(1, min(30, val))

def start_owner_quiet(contact: Any, cfg: dict[str, Any] | None, now: datetime) -> None:
    """The owner answered this chat himself: the assistant steps back for a short, renewable window (#77). Marked
    `quiet_window` in the profile, so a new message inside the window asks him "finish it yourself, or shall I go on?"
    instead of silently waiting for hours."""
    hours = takeover_hours(contact, cfg)
    contact.state = "owner"
    contact.hold_until = now + timedelta(hours=hours)
    prof = {k: v for k, v in dict(getattr(contact, "profile", None) or {}).items() if k != "quiet_asked"}
    prof["quiet_window"] = hours < CUSTOMER_HOLD_HOURS
    contact.profile = prof


def media_storage_enabled(cfg: dict[str, Any] | None) -> bool:
    """Local-default switch (read via the existing settings accessor; wa_config.py untouched):
    True only when the owner explicitly turned media storage on in cfg["coex"]["media_storage"]."""
    coex_cfg = (cfg or {}).get("coex") or {}
    return bool(coex_cfg.get("media_storage", MEDIA_STORAGE_ENABLED_DEFAULT))


def media_keep_copy(cfg: dict[str, Any] | None) -> bool:
    """Cloudinary copy of every voice/photo/video/file (owner decision 2026-12-14). On unless cfg["coex"]["keep_copy"] is
    False; does nothing while the Cloudinary keys are not set on the server."""
    coex_cfg = (cfg or {}).get("coex") if isinstance(cfg, dict) else None
    return bool((coex_cfg if isinstance(coex_cfg, dict) else {}).get("keep_copy", True))

TextOf = Callable[[dict[str, Any]], tuple[str, str, str]]

LOST_REASONS = {
    "PRIMARY_INACTIVITY": "ফোনের WhatsApp Business অ্যাপ প্রায় ১৪ দিন খোলা হয়নি",
    "COMPANION_INACTIVITY": "সংযুক্ত অন্য ডিভাইস প্রায় ৩০ দিন ব্যবহার হয়নি",
    "USER_RE_REGISTERED": "নম্বরটি নতুন ফোনে চালু করা হয়েছে",
    "CHANGE_NUMBER": "ফোনের নম্বর বদলানো হয়েছে",
    "BUSINESS_DOWNGRADE": "নম্বরটি সাধারণ WhatsApp অ্যাপে নেওয়া হয়েছে",
    "ACCOUNT_DISCONNECTED": "WhatsApp অ্যাকাউন্টটি বিচ্ছিন্ন হয়েছে (আপনি মুছে ফেলেছেন বা WhatsApp ব্যবস্থা নিয়েছে)",
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _dt(ts: Any) -> datetime | None:
    return parse_timestamp(ts)


def as_dict(value: Any) -> dict[str, Any]:
    """Webhook JSON is untrusted shape-wise: anything that is not an object reads as empty."""
    return value if isinstance(value, dict) else {}


def as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def scalar_str(value: Any, max_len: int = 200) -> str:
    """A bounded string for scalar JSON values only (objects/arrays/bools are poison here)."""
    if isinstance(value, str):
        return value.strip()[:max_len]
    if isinstance(value, bool):
        return ""
    if isinstance(value, int):
        return str(value)[:max_len]
    if isinstance(value, float) and value.is_integer():
        return str(int(value))[:max_len]
    return ""


def parse_timestamp(value: Any, *, now: datetime | None = None, default_now: bool = False) -> datetime | None:
    """Parse a Meta epoch timestamp defensively.

    Accepts seconds (and milliseconds, which some payload variants emit), as a
    number or numeric string. Booleans, objects, non-numeric strings, pre-2000
    values and absurd values are invalid. A timestamp slightly in the future is
    clamped to ``now`` (clock skew must not poison last-message ordering or the
    24h automation window); one far in the future is invalid. With
    ``default_now`` an invalid value falls back to ``now`` so one bad timestamp
    does not lose an otherwise valid message.
    """
    current = now or _now()
    fallback = current if default_now else None
    if isinstance(value, bool) or value is None:
        return fallback
    try:
        raw = float(str(value).strip()) if isinstance(value, str) else float(value)
    except (TypeError, ValueError):
        return fallback
    if raw != raw or raw in (float("inf"), float("-inf")):  # NaN / infinity
        return fallback
    if raw >= 100_000_000_000:  # milliseconds since epoch
        raw /= 1000.0
    # 2000-01-01 .. now+1day; beyond that the value is not a real message time.
    if raw < 946_684_800 or raw > current.timestamp() + 86_400:
        return fallback
    try:
        parsed = datetime.fromtimestamp(raw, tz=timezone.utc)
    except (OverflowError, OSError, ValueError):
        return fallback
    return min(parsed, current)


def webhook_timestamp(value: Any, *, now: datetime | None = None) -> tuple[datetime, bool]:
    """(timestamp, was_valid) for live webhook items; invalid values use arrival time."""
    current = now or _now()
    parsed = parse_timestamp(value, now=current)
    return (parsed, True) if parsed is not None else (current, False)


# ── Identity: phone numbers and BSUIDs (business-scoped user IDs) ────────────
# Interim BSUID handling (no schema change): a sender with no phone number is
# keyed by the FULL id as "bsuid:<id>" in the existing phone column (80 chars),
# never truncated — a truncated key would merge different people. The id and
# any username/profile name are also kept in contact.profile / message meta so
# a later phone↔BSUID linking step has the data it needs.
BSUID_PREFIX = "bsuid:"
_MAX_CONTACT_KEY = 80  # WaContact.phone column width
_PHONE_CHARS = re.compile(r"^\+?[\d\s().-]+$")


def bsuid_value(value: Any) -> str:
    """The full BSUID from a from_user_id/to_user_id/user_id field, or "" if unusable."""
    raw = scalar_str(value, 200)
    if raw.lower().startswith(BSUID_PREFIX):
        raw = raw[len(BSUID_PREFIX):].strip()
    if not raw or len(BSUID_PREFIX) + len(raw) > _MAX_CONTACT_KEY:
        return ""
    if any(ch.isspace() or ord(ch) < 32 or ch == "@" for ch in raw):
        return ""
    return raw


def bsuid_key(value: Any) -> str:
    uid = bsuid_value(value)
    return f"{BSUID_PREFIX}{uid}" if uid else ""


def phone_key(value: Any) -> str:
    """Normalized phone key, or "" when the value is not plausibly a phone number.

    Unlike normalize_phone alone, this refuses values containing letters, so a
    BSUID accidentally placed in a phone field never becomes a fake number made
    of its digits."""
    raw = scalar_str(value, 40)
    if not raw or not _PHONE_CHARS.match(raw):
        return ""
    digits = re.sub(r"\D", "", raw)
    if not 7 <= len(digits) <= 15:
        return ""
    return brain.normalize_phone(raw)


def identity_key(phone_raw: Any, user_id_raw: Any = None) -> tuple[str, str]:
    """(contact_key, bsuid): phone wins when present, else the full bsuid: key."""
    uid = bsuid_value(user_id_raw)
    phone = phone_key(phone_raw)
    if phone:
        return phone, uid
    return (f"{BSUID_PREFIX}{uid}" if uid else ""), uid


def contact_profiles(val: Any) -> dict[str, dict[str, Any]]:
    """Profile lookup from a webhook value's contacts[], keyed every useful way:
    normalized phone, raw wa_id, raw user_id and the bsuid: contact key — so an
    inbound from_user_id and an echo to_user_id both find their display name."""
    out: dict[str, dict[str, Any]] = {}
    for entry in as_list(as_dict(val).get("contacts")):
        c = as_dict(entry)
        if not c:
            continue
        profile = as_dict(c.get("profile"))
        name = scalar_str(profile.get("name") or c.get("name"), 120)
        username = scalar_str(profile.get("username") or c.get("username"), 80)
        uid = bsuid_value(c.get("user_id") or profile.get("user_id"))
        info: dict[str, Any] = {"name": name, "username": username, "bsuid": uid,
                                "wa_id": scalar_str(c.get("wa_id"), 40)}
        keys = {phone_key(c.get("wa_id")), scalar_str(c.get("wa_id"), 40),
                uid, f"{BSUID_PREFIX}{uid}" if uid else ""}
        for key in keys:
            if key:
                out.setdefault(key, info)
    return out


def profile_for(profiles: dict[str, dict[str, Any]], phone_raw: Any, user_id_raw: Any = None) -> dict[str, Any]:
    uid = bsuid_value(user_id_raw)
    for key in (phone_key(phone_raw), scalar_str(phone_raw, 40), uid,
                f"{BSUID_PREFIX}{uid}" if uid else ""):
        if key and key in profiles:
            return profiles[key]
    return {}


def apply_profile_meta(contact: WaContact, profile: dict[str, Any] | None, bsuid: str = "") -> None:
    """Merge BSUID/username/profile-name into contact.profile (never clobbering other keys)."""
    info = as_dict(profile)
    uid = bsuid_value(bsuid) or bsuid_value(info.get("bsuid"))
    patch: dict[str, Any] = {}
    if uid:
        patch["bsuid"] = uid
        patch["identity_type"] = "bsuid" if str(contact.phone or "").startswith(BSUID_PREFIX) else "phone+bsuid"
    if scalar_str(info.get("username"), 80):
        patch["username"] = scalar_str(info.get("username"), 80)
    if scalar_str(info.get("name"), 120):
        patch["profile_name"] = scalar_str(info.get("name"), 120)
    if not patch:
        return
    existing = contact.profile if isinstance(contact.profile, dict) else {}
    contact.profile = {**existing, **patch}
    if not contact.name and patch.get("profile_name"):
        contact.name = str(patch["profile_name"])[:120]


def identity_meta(key: str, bsuid: str, profile: dict[str, Any] | None = None) -> dict[str, Any]:
    """Message-meta identity fields for a BSUID-bearing item (empty for plain phone)."""
    uid = bsuid_value(bsuid)
    if not uid:
        return {}
    meta: dict[str, Any] = {
        "bsuid": uid,
        "identity_type": "bsuid" if key.startswith(BSUID_PREFIX) else "phone+bsuid",
    }
    username = scalar_str(as_dict(profile).get("username"), 80)
    if username:
        meta["username"] = username
    return meta


def _describe_intent_fallback(text: str, kind: str, category: str) -> str:
    fn = getattr(brain, "describe_intent", None)
    if callable(fn):
        return str(fn(text, kind, category))
    if category == "business":
        return "ব্যবসায়িক বা কাজের বার্তা"
    if category == "personal":
        return "ব্যক্তিগত খবরাখবর"
    return (text or "")[:120]


async def alert(db: AsyncSession, key: str, title: str, body: str, hours: float = 6, severity: str = "warning") -> None:
    """One notification per `key` per `hours`."""
    last = brain._parse_dt(await flow._get_val(db, f"wa_alert_{key}"))
    if last and _now() - last < timedelta(hours=hours):
        return
    await flow._set_val(db, f"wa_alert_{key}", _now().isoformat(timespec="seconds"))
    await create_notification(db, type="wa_connection", severity=severity, title=title, body=body, link=SETUP_LINK)
    from app.assistant.channels import alerts as _alerts  # local: alerts imports flow, which imports this module

    await _alerts.owner_notice(db, f"🔌 {title}\n{body}"[:1200], target="p2" if severity == "warning" else "p3", open_path="channels")  # F-08


def account_update_identifiers_ok(val: Any, expected: dict[str, Any] | None = None) -> bool:
    """Validate account_update identifiers *when present*.

    Meta may carry phone_number_id / waba_id (top-level or under metadata), and
    the webhook entry id is the WABA id. An identifier that is present but does
    not match the configured one means the event is for another account and
    must not flip this connection's lost/back state. Absent identifiers, or a
    configured value we do not know yet, do not block the event (preserving the
    old behaviour for payloads without identifiers)."""
    value = as_dict(val)
    if not value:
        return False
    want = as_dict(expected)
    metadata = as_dict(value.get("metadata"))
    def _first(*values: Any) -> Any:
        return next((v for v in values if v is not None and not (isinstance(v, str) and not v.strip())), None)

    checks = (
        (_first(value.get("phone_number_id"), metadata.get("phone_number_id")), want.get("phone_number_id")),
        (_first(value.get("waba_id"), value.get("business_account_id"),
                value.get("whatsapp_business_account_id"), metadata.get("waba_id")),
         want.get("waba_id")),
        (value.get("_entry_id"), want.get("waba_id")),
    )
    for present, configured in checks:
        if present is None or (isinstance(present, str) and not present.strip()):
            continue
        got = scalar_str(present, 80)
        if not got:  # present but not a scalar identifier — poison, do not trust it
            return False
        known = scalar_str(configured, 80)
        if known and got != known:
            return False
    return True


async def account_update(db: AsyncSession, val: dict[str, Any],
                         expected: dict[str, Any] | None = None) -> bool:
    value = as_dict(val)
    if not account_update_identifiers_ok(value, expected):
        return False
    ev = scalar_str(value.get("event"), 60)
    if ev == "PARTNER_REMOVED":
        info = as_dict(value.get("disconnection_info"))
        why = LOST_REASONS.get(scalar_str(info.get("reason"), 60), "কারণ জানানো হয়নি")
        by = "আপনার দিক থেকে" if info.get("initiated_by") == "USER" else "WhatsApp-এর সিস্টেম থেকে"
        await flow._set_val(db, LOST_KEY, why)
        await alert(db, "lost", "WhatsApp Business সংযোগ কেটে গেছে",
                    f"{why} ({by})। অ্যাপের মাধ্যম পাতায় গিয়ে আবার সংযোগ দিন।", hours=1)
        return True
    if ev == "ACCOUNT_OFFBOARDED":
        await flow._set_val(db, LOST_KEY, "নম্বরটি অন্য ফোনে বা নতুন করে নিবন্ধিত হয়েছে")
        await alert(db, "lost", "WhatsApp অ্যাকাউন্ট বিচ্ছিন্ন", "নম্বরটি নতুন ডিভাইসে নিবন্ধিত হওয়ায় সংযোগ কেটেছে।", hours=1)
        return True
    if ev == "ACCOUNT_RECONNECTED":
        await flow._set_val(db, LOST_KEY, "")
        await alert(db, "back", "WhatsApp সংযোগ ফিরে এসেছে", "সহকারী আবার ইন্টারনেট থেকে বার্তা পাচ্ছে।", hours=1, severity="info")
        return True
    return False


async def edit_or_revoke(db: AsyncSession, m: dict[str, Any], text_of: TextOf,
                         direction: str = "in") -> bool:
    """Apply an edit/revoke to the original row. ``direction`` is whose message
    was edited: "in" for a contact's edit (messages webhook), "out" for the
    owner's own edit arriving as a smb_message_echoes echo. Matching the
    direction means an owner edit can never rewrite a contact's inbound row
    (or vice versa) even if an id were somehow reused. Returns True when the
    item WAS an edit/revoke (handled — never store it as its own bubble)."""
    msg = as_dict(m)
    t = scalar_str(msg.get("type"), 30)
    if t not in ("edit", "revoke"):
        return False
    body = as_dict(msg.get(t))
    orig = scalar_str(body.get("original_message_id"), 120)
    row = (await db.execute(select(WaMessage).where(
        WaMessage.wa_id == orig, WaMessage.direction == direction))).scalar_one_or_none() if orig else None
    if row:
        if t == "revoke":
            row.body, row.transcript = DELETED_TEXT, None
            row.meta = {**(row.meta if isinstance(row.meta, dict) else {}), "revoked": True}
            if direction == "in":
                await _drop_drafts_for_deleted(db, row)
        else:
            _, text, _ = text_of(as_dict(body.get("message")))
            if isinstance(text, str) and text:
                c = await db.get(WaContact, row.contact_id)
                plain_edit, _ = privacy.mask_secrets(text[:4000])  # Phase 9: an edited-in OTP must never be stored plain
                row.body = privacy.seal(plain_edit) if c and privacy.is_private(c) else plain_edit
                row.meta = {**(row.meta if isinstance(row.meta, dict) else {}), "edited": True}
    return True


async def _drop_drafts_for_deleted(db: AsyncSession, row: WaMessage) -> None:
    """Owner 2026-12-22 (Abid): the person deleted the message itself, so the draft written for it answers nothing.
    Only a waiting draft made within 10 minutes after it, with no other message of theirs in between, is set aside
    (status "discarded", kept in the thread — never deleted)."""
    t0 = aware_dt(row.created_at) if row.created_at else None
    if t0 is None:
        return
    drafts = (await db.execute(select(WaMessage).where(
        WaMessage.contact_id == row.contact_id, WaMessage.direction == "out", WaMessage.status == "draft",
        WaMessage.created_at >= t0, WaMessage.created_at <= t0 + timedelta(minutes=10)))).scalars().all()
    for d in drafts:
        between = (await db.execute(select(WaMessage.id).where(
            WaMessage.contact_id == row.contact_id, WaMessage.direction == "in", WaMessage.id != row.id,
            WaMessage.created_at > t0, WaMessage.created_at <= d.created_at).limit(1))).first()
        if between:
            continue
        d.status = "discarded"
        d.meta = {**(d.meta if isinstance(d.meta, dict) else {}), "discarded_why": "their_message_deleted"}
        d.error = "উনি বার্তাটি মুছে দিয়েছেন — এর খসড়া সরিয়ে রাখা হলো"


# ── Record-only inbound kinds: stored + deduplicated, never automated ───────
RECORD_ONLY_TYPES = ("unsupported", "system", "errors")
_RECORD_ONLY_BODY = {
    "unsupported": "[অসমর্থিত বার্তা — ফোনের WhatsApp-এ দেখুন]",
    "system": "[সিস্টেম বার্তা]",
    "errors": "[সিস্টেম ত্রুটি]",
}


def _record_only_detail(m: dict[str, Any], wa_type: str) -> dict[str, Any]:
    """Bounded, scalar-only detail for a record-only row's meta (no raw payload)."""
    detail: dict[str, Any] = {"record_only": True, "wa_type": wa_type}
    if wa_type == "unsupported":
        sub = as_dict(m.get("unsupported"))
        for src, dst in (("type", "unsupported_type"), ("details", "unsupported_details")):
            if scalar_str(sub.get(src), 160):
                detail[dst] = scalar_str(sub.get(src), 160)
    elif wa_type == "system":
        sub = as_dict(m.get("system"))
        if scalar_str(sub.get("type"), 80):
            detail["system_type"] = scalar_str(sub.get("type"), 80)
    elif wa_type == "errors":
        codes = [scalar_str(as_dict(e).get("code"), 40) for e in as_list(m.get("errors"))[:5]]
        detail["error_codes"] = [c for c in codes if c]
    return detail


async def record_only_message(
    db: AsyncSession,
    m: dict[str, Any],
    *,
    key: str = "",
    bsuid: str = "",
    profile: dict[str, Any] | None = None,
    ts: datetime | None = None,
) -> bool:
    """Store an unsupported/system/errors message exactly once, for the record.

    Returns True when the item was one of these kinds (handled — the caller must
    NOT queue automation for it), False for ordinary messages. Deduplication is
    by wa_id: a redelivered webhook neither stores a second row nor re-alerts.
    The row is status="skipped" (visible in the thread, never a reply trigger),
    unread/state are untouched, and only unsupported raises the owner alert."""
    msg = as_dict(m)
    wa_type = scalar_str(msg.get("type"), 30)
    if wa_type not in RECORD_ONLY_TYPES:
        return False
    wid = scalar_str(msg.get("id"), 120)
    if not key:
        key, bsuid = identity_key(msg.get("from"), msg.get("from_user_id"))
    if wid and (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == wid))).first():
        return True  # duplicate delivery: already recorded (and already alerted)
    if not wid or not key:
        # Nothing durable to dedup on / nobody to attach it to: still handled
        # (never automated), and unsupported still warns the owner once per window.
        if wa_type == "unsupported":
            who = (key or scalar_str(msg.get("from"), 40))[-4:]
            await _safe_alert(db, f"unsup-{who}", "একটি বার্তা এখানে আসেনি — ফোনের WhatsApp-এ দেখুন",
                              "কেউ বিশেষ ধরনের বার্তা পাঠিয়েছে যা সহকারীর সিস্টেমে পড়া যায়নি।", hours=0.17, severity="info")
        return True
    when = ts or webhook_timestamp(msg.get("timestamp"))[0]
    contact = await flow.upsert_contact(db, key, scalar_str(as_dict(profile).get("name"), 120) or None)
    apply_profile_meta(contact, profile, bsuid)
    body = _RECORD_ONLY_BODY[wa_type]
    if wa_type == "system":
        # A system body is Meta's own notice text; keep it (masked, bounded).
        notice = scalar_str(as_dict(msg.get("system")).get("body"), 500)
        if notice:
            body = privacy.mask_secrets(notice)[0]
    stored = privacy.seal(body) if privacy.is_private(contact) else body
    meta = {**_record_only_detail(msg, wa_type), **identity_meta(key, bsuid, profile)}
    db.add(WaMessage(contact_id=contact.id, direction="in", wa_id=wid, kind="other",
                     body=stored, status="skipped", meta=meta, created_at=when))
    if contact.last_message_at is None or when > aware_dt(contact.last_message_at):
        contact.last_message_at = when
    await db.flush()
    if wa_type == "unsupported":
        who = key[-4:]
        await _safe_alert(db, f"unsup-{who}", "একটি বার্তা এখানে আসেনি — ফোনের WhatsApp-এ দেখুন",
                          f"কেউ (…{who}) বিশেষ ধরনের বার্তা পাঠিয়েছে যা সহকারীর সিস্টেমে পড়া যায়নি।",
                          hours=0.17, severity="info")
    return True


async def _safe_alert(db: AsyncSession, *args: Any, **kwargs: Any) -> None:
    """An alert failure must never roll back the message record that caused it."""
    try:
        async with db.begin_nested():
            await alert(db, *args, **kwargs)
    except Exception:  # noqa: BLE001 — secondary signal; the record stands
        pass


async def unsupported(db: AsyncSession, m: dict[str, Any]) -> bool:
    """Back-compat wrapper: unsupported messages are now recorded + deduplicated."""
    if scalar_str(as_dict(m).get("type"), 30) != "unsupported":
        return False
    return await record_only_message(db, m)


def aware_dt(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


# ── Delivery statuses: monotonic, with pricing/conversation meta ─────────────
_DELIVERY_RANK = {"sent": 1, "delivered": 2, "read": 3, "played": 4, "deleted": 5}


def _status_error(s: dict[str, Any]) -> tuple[str, list[dict[str, Any]]]:
    errors: list[dict[str, Any]] = []
    for entry in as_list(s.get("errors"))[:3]:
        e = as_dict(entry)
        if not e:
            continue
        item: dict[str, Any] = {}
        for field in ("code", "title", "message", "details"):
            if scalar_str(e.get(field), 200):
                item[field] = scalar_str(e.get(field), 200)
        if item:
            errors.append(item)
    first = errors[0] if errors else {}
    return str(first.get("title") or first.get("message") or "")[:290], errors


def _pricing_meta(s: dict[str, Any]) -> dict[str, Any]:
    """Sanitized pricing/conversation/recipient meta from a status object.

    Only known scalar fields are kept, bounded — the raw status payload is
    never stored wholesale."""
    meta: dict[str, Any] = {}
    pricing = as_dict(s.get("pricing"))
    if pricing:
        kept: dict[str, Any] = {}
        if isinstance(pricing.get("billable"), bool):
            kept["billable"] = pricing["billable"]
        for field in ("pricing_model", "category", "type"):
            if scalar_str(pricing.get(field), 60):
                kept[field] = scalar_str(pricing.get(field), 60)
        if kept:
            meta["pricing"] = kept
    conversation = as_dict(s.get("conversation"))
    if conversation:
        kept = {}
        if scalar_str(conversation.get("id"), 80):
            kept["id"] = scalar_str(conversation.get("id"), 80)
        origin_type = scalar_str(as_dict(conversation.get("origin")).get("type"), 60)
        if origin_type:
            kept["origin_type"] = origin_type
        expiry = parse_timestamp(conversation.get("expiration_timestamp"))
        if expiry is not None:
            kept["expiration_timestamp"] = expiry.isoformat(timespec="seconds")
        if kept:
            meta["conversation"] = kept
    recipient_bsuid = bsuid_value(s.get("recipient_user_id"))
    if recipient_bsuid:
        meta["recipient_bsuid"] = recipient_bsuid
    return meta


def apply_delivery_status(row: WaMessage, s: Any) -> bool:
    """Apply one Meta status object to a stored outbound row, monotonically.

    sent < delivered < read < played < deleted; a late/out-of-order status
    never regresses delivery, and a failure arriving after delivery/read is
    ignored. A success arriving after a failure supersedes it (clears the
    error). Pricing/conversation meta is merged even when the status itself
    is a regression, since Meta may attach it to any copy. Unknown statuses
    are ignored entirely. Returns True when delivery/failure state advanced."""
    status_obj = as_dict(s)
    incoming = scalar_str(status_obj.get("status"), 12).lower()
    if incoming not in _DELIVERY_RANK and incoming != "failed":
        return False
    meta = dict(row.meta) if isinstance(row.meta, dict) else {}
    for meta_key, meta_value in _pricing_meta(status_obj).items():
        existing = meta.get(meta_key)
        if isinstance(existing, dict) and isinstance(meta_value, dict):
            meta[meta_key] = {**existing, **meta_value}  # partial pricing copies accumulate
        else:
            meta[meta_key] = meta_value
    current = scalar_str(row.delivery, 12).lower()
    current_rank = _DELIVERY_RANK.get(current, 1 if row.status == "sent" else 0)
    advanced = False
    if incoming == "failed":
        if current_rank < 2 and current != "failed":  # not yet delivered: failure is real
            error_text, errors = _status_error(status_obj)
            row.delivery = "failed"
            if row.status in ("queued", "sending", "sent", "failed"):
                row.status = "failed"
            row.error = error_text or row.error
            if errors:
                meta["delivery_errors"] = errors
            advanced = True
    elif _DELIVERY_RANK[incoming] > current_rank or current == "failed":
        row.delivery = incoming
        if row.status in ("queued", "sending", "sent", "failed"):
            row.status = "sent"
        if current == "failed" or row.error:
            row.error = None
            meta.pop("delivery_errors", None)
        advanced = True
    if advanced:
        when = parse_timestamp(status_obj.get("timestamp"))
        if when is not None:
            meta["delivery_status_at"] = when.isoformat(timespec="seconds")
    row.meta = meta
    return advanced


# ── Owner echo cancels queued assistant replies ──────────────────────────────
_OWNER_QUEUED_REASONS = ("owner", "manual", "owner_voice", "scheduled_job")


async def cancel_queued_assistant_replies(
    db: AsyncSession,
    contact_id: Any,
    *,
    echo_wa_id: str = "",
    cutoff: datetime | None = None,
) -> int:
    """Discard still-queued assistant replies for a contact the owner just answered.

    Owner/manual/scheduled queued rows are the owner's own words and survive.
    Each row is claimed with a status='queued' conditional update, so a reply
    the sender has already claimed ('sending') is never retro-cancelled.
    ``cutoff`` (for a delayed/old echo) limits cancellation to replies queued
    at or before it, so an old echo cannot kill a reply to a newer message."""
    # Owner 2026-12-22 (Abid): he answered from the WhatsApp Business app, yet the assistant's DRAFT for the same
    # chat stayed and the chat still said "খসড়া — পাঠান". A waiting draft is just as redundant as a queued reply.
    where = [WaMessage.contact_id == contact_id, WaMessage.direction == "out",
             WaMessage.status.in_(("queued", "draft")),
             or_(WaMessage.reason.is_(None), WaMessage.reason.notin_(_OWNER_QUEUED_REASONS))]
    if cutoff is not None:
        where.append(WaMessage.created_at <= cutoff)
    rows = (await db.execute(select(WaMessage).where(*where))).scalars().all()
    cancelled = 0
    for row in rows:
        was = row.status
        meta = {**(row.meta if isinstance(row.meta, dict) else {}),
                "cancelled_by_owner_echo": True, "discarded_why": "owner_replied",
                **({"owner_echo_wa_id": echo_wa_id[:120]} if echo_wa_id else {})}
        result = await db.execute(
            update(WaMessage)
            .where(WaMessage.id == row.id, WaMessage.status == was)
            .values(status="discarded", send_after=None, meta=meta,
                    error="আপনি নিজে উত্তর দিয়েছেন — সহকারীর অপেক্ষমাণ উত্তর বাতিল করা হয়েছে" if was == "queued"
                    else "আপনি নিজে উত্তর দিয়েছেন — সহকারীর খসড়া সরিয়ে রাখা হলো")
        )
        cancelled += int(result.rowcount or 0)
        db.expire(row)
    return cancelled


# ── Cross-path dedup: notification self_replied twin of an owner echo ────────
# The same owner reply sent from the WhatsApp Business app can be recorded
# twice: once by the phone's notification listener (inbox.py self_replied —
# contact key "notif:com.whatsapp.w4b:<sender name>", wa_id "self:<ext>",
# meta via=phone-self) and once by Meta's smb_message_echoes webhook (the
# real wa_id, on the person's phone-keyed contact). The echo is the richer
# record, so when it lands the recent notification twin is discarded
# (merged_into the echo) instead of showing the reply twice.
SELF_REPLY_TWIN_WINDOW_S = 300  # ±5 minutes around the echo timestamp
_SELF_REPLY_NOTIF_PREFIX = "notif:com.whatsapp.w4b:"


def _norm_body(text: Any) -> str:
    """Comparison form for twin matching: unsealed, secret-masked (the echo
    body is masked at ingest, the notification body is not), whitespace-
    collapsed and case-folded."""
    plain = privacy.unseal(text if isinstance(text, str) else "") or ""
    masked, _ = privacy.mask_secrets(plain[:4000])
    return " ".join(masked.split()).casefold()


def _norm_name(text: Any) -> str:
    return " ".join(scalar_str(text, 120).split()).casefold().lstrip("~").strip()


async def discard_notification_self_reply_twin(
    db: AsyncSession,
    *,
    contact: WaContact,
    body_plain: str,
    ts: datetime,
    echo_wa_id: str,
) -> int:
    """Discard the notification-path twin of an owner text echo. Returns 1
    when a twin was discarded, else 0.

    A twin must be a recent (±5 min) phone-self row with the same body.
    Same-person resolution, strongest first: the notification sender is the
    person's number (digits match), or their name matches the echo contact's
    name/profile name. A name mismatch (saved name vs profile name is common)
    only still merges when the body is distinctive (≥12 chars) and it is the
    ONLY candidate — a short generic "ok" to a differently-named person is
    kept rather than risk deleting a real reply to someone else."""
    want = _norm_body(body_plain)
    if not want:
        return 0
    lo = ts - timedelta(seconds=SELF_REPLY_TWIN_WINDOW_S)
    hi = ts + timedelta(seconds=SELF_REPLY_TWIN_WINDOW_S)
    rows = (await db.execute(
        select(WaMessage).where(
            WaMessage.direction == "out", WaMessage.status == "sent",
            WaMessage.reason == "owner", WaMessage.kind == "text",
            WaMessage.wa_id.like("self:%"),
            WaMessage.created_at >= lo, WaMessage.created_at <= hi,
        ).order_by(WaMessage.created_at.desc()).limit(20))).scalars().all()
    candidates: list[tuple[WaMessage, WaContact | None]] = []
    for row in rows:
        if (row.meta if isinstance(row.meta, dict) else {}).get("via") != "phone-self":
            continue
        if _norm_body(row.body) != want:
            continue
        twin_contact = await db.get(WaContact, row.contact_id)
        candidates.append((row, twin_contact))
    if not candidates:
        return 0

    echo_digits = _digits_tail(str(contact.phone or ""))
    echo_names = {_norm_name(contact.name),
                  _norm_name(as_dict(contact.profile).get("profile_name"))} - {""}

    def _same_person(twin_contact: WaContact | None) -> bool:
        key = str(getattr(twin_contact, "phone", "") or "")
        if not key.startswith(_SELF_REPLY_NOTIF_PREFIX):
            return False
        sender = key[len(_SELF_REPLY_NOTIF_PREFIX):]
        sender_digits = re.sub(r"\D", "", sender)
        if len(sender_digits) >= 7 and echo_digits:
            return echo_digits.endswith(sender_digits[-15:]) or sender_digits.endswith(echo_digits)
        return bool(_norm_name(sender) and _norm_name(sender) in echo_names)

    chosen = next((row for row, tc in candidates if _same_person(tc)), None)
    if chosen is None and len(candidates) == 1 and len(want) >= 12:
        # Unresolvable person (saved-vs-profile name) but a distinctive body
        # with exactly one twin in the window: it is the same reply.
        only_row, only_contact = candidates[0]
        if str(getattr(only_contact, "phone", "") or "").startswith(_SELF_REPLY_NOTIF_PREFIX):
            chosen = only_row
    if chosen is None:
        return 0
    chosen.status = "discarded"
    chosen.meta = {**(chosen.meta if isinstance(chosen.meta, dict) else {}),
                   "merged_into": echo_wa_id[:120], "deduped_by_echo": True}
    await db.flush()
    return 1


async def history(db: AsyncSession, cfg: dict[str, Any], val: dict[str, Any], text_of: TextOf) -> int:
    value = as_dict(val)
    config = as_dict(cfg)
    biz = phone_key(as_dict(value.get("metadata")).get("display_phone_number"))
    try:
        retention = int(config.get("retention_days", 180))
    except (TypeError, ValueError):
        retention = 180
    keep_from = _now() - timedelta(days=max(180, retention))
    profiles = contact_profiles(value)
    added, progress, declined = 0, None, False

    async def _import_thread(key: str, msgs: list[Any], phase: Any = None, force_out: bool | None = None) -> None:
        nonlocal added
        if not key or not msgs or added >= MAX_IMPORT:
            return
        # Prefilter poison/duplicate/expired items before touching the DB, so a
        # thread of nothing importable does not create a contact (old behaviour).
        candidates: list[tuple[dict[str, Any], str, datetime]] = []
        seen: set[str] = set()
        for raw in msgs:
            x = as_dict(raw)
            wid = scalar_str(x.get("id"), 120)
            ts = _dt(x.get("timestamp"))
            if not wid or wid in seen or not ts or ts < keep_from:
                continue
            seen.add(wid)
            candidates.append((x, wid, ts))
            if added + len(candidates) >= MAX_IMPORT:
                break
        if not candidates:
            return
        have = set((await db.execute(
            select(WaMessage.wa_id).where(WaMessage.wa_id.in_([wid for _, wid, _ in candidates]))
        )).scalars().all())
        candidates = [c for c in candidates if c[1] not in have]
        if not candidates:
            return
        profile = profiles.get(key) or {}
        contact = await flow.upsert_contact(db, key, scalar_str(profile.get("name"), 120) or None)
        key_bsuid = key[len(BSUID_PREFIX):] if key.startswith(BSUID_PREFIX) else scalar_str(profile.get("bsuid"), 80)
        apply_profile_meta(contact, profile, key_bsuid)
        contact_id, contact_private = contact.id, privacy.is_private(contact)
        safe_phase = phase if isinstance(phase, (int, float)) and not isinstance(phase, bool) else scalar_str(phase, 40) or None
        latest_in_body = ""
        latest_in_ts: datetime | None = None
        latest_ts: datetime | None = None
        for x, wid, ts in candidates:
            try:
                async with db.begin_nested():  # one poison history item loses only itself
                    if scalar_str(x.get("type"), 40) == "media_placeholder":
                        kind, body = "other", "[ছবি/ভিডিও/ফাইল — পুরনো চ্যাট থেকে]"
                    else:
                        kind, body, _ = text_of(x)
                    kind = scalar_str(kind, 12) or "other"
                    body = body if isinstance(body, str) else scalar_str(body, 4000)
                    out = force_out if force_out is not None else (
                        bool(scalar_str(x.get("to"), 40) or bsuid_value(x.get("to_user_id")))
                        or (bool(biz) and phone_key(x.get("from")) == biz))
                    safe_body, _ = privacy.mask_secrets(body[:4000])  # Phase 9 (OTP gap): imported history is masked like live ingest
                    stored_body = privacy.seal(safe_body) if contact_private else safe_body
                    item_bsuid = bsuid_value(x.get("to_user_id") if out else x.get("from_user_id")) or key_bsuid
                    db.add(WaMessage(contact_id=contact_id, direction="out" if out else "in", wa_id=wid, kind=kind,
                                     body=stored_body, status=IMPORTED, reason="owner" if out else None,
                                     created_at=ts,
                                     meta={"imported": True, "phase": safe_phase,
                                           **identity_meta(key, item_bsuid, profile)}))
                    await db.flush()
            except Exception:  # noqa: BLE001 — poison-item isolation
                continue
            added += 1
            if latest_ts is None or ts > latest_ts:
                latest_ts = ts
            if not out and body and not body.startswith("[") and (latest_in_ts is None or ts >= latest_in_ts):
                latest_in_ts, latest_in_body = ts, body
        if latest_ts is not None:
            try:
                await db.refresh(contact)
            except Exception:  # noqa: BLE001
                contact = await db.get(WaContact, contact_id)
            if contact is not None and (contact.last_message_at is None or latest_ts > aware_dt(contact.last_message_at)):
                contact.last_message_at = latest_ts
        if contact and latest_in_body:
            try:  # summary enrichment is secondary; never lose imported rows to it
                if not getattr(contact, "need", None) or getattr(contact, "need", None) == "ফোনের পরিচিতজন তালিকা থেকে যুক্ত":
                    k_in = brain.classify_kind(latest_in_body, config)
                    cat_in = brain.category_for(latest_in_body, config, contact, k_in, "whatsapp")
                    p_in, _ = brain.rule_priority(latest_in_body, config, contact, k_in, False)
                    contact.priority = p_in
                    if not getattr(contact, "category", None):
                        contact.category = cat_in
                    contact.need = _describe_intent_fallback(latest_in_body, k_in, cat_in)[:200]
                    if privacy.is_private(contact, cat_in):
                        contact.summary = "ব্যক্তিগত বার্তা (লেখা সুরক্ষিত)"
                    else:
                        contact.summary = privacy.mask_secrets(latest_in_body)[0][:200]
            except Exception:  # noqa: BLE001
                pass

    async def _safe_import_thread(key: str, msgs: list[Any], phase: Any = None,
                                  force_out: bool | None = None) -> None:
        nonlocal added
        before = added
        try:
            async with db.begin_nested():  # a poison thread loses only itself
                await _import_thread(key, msgs, phase=phase, force_out=force_out)
        except Exception:  # noqa: BLE001 — poison-thread isolation
            added = before

    for raw_h in as_list(value.get("history")):
        h = as_dict(raw_h)
        if not h:
            continue
        errors = as_list(h.get("errors"))
        if errors:
            declined = declined or any(scalar_str(as_dict(e).get("code"), 40) == "2593109" for e in errors)
            continue
        md = as_dict(h.get("metadata"))
        if isinstance(md.get("progress"), (int, float)) and not isinstance(md.get("progress"), bool):
            progress = md["progress"]
        for raw_th in as_list(h.get("threads")):
            th = as_dict(raw_th)
            if not th:
                continue
            # Thread id is a phone, or (BSUID interim) a bare user id.
            key, _ = identity_key(th.get("id"), th.get("user_id") or th.get("id"))
            await _safe_import_thread(key, as_list(th.get("messages")), phase=md.get("phase"))

    flat_in: dict[str, list[Any]] = {}
    for raw_x in as_list(value.get("messages")):
        x = as_dict(raw_x)
        if scalar_str(x.get("id"), 120):
            key, _ = identity_key(x.get("from"), x.get("from_user_id"))
            if key:
                flat_in.setdefault(key, []).append(x)
    for key, msgs in flat_in.items():
        await _safe_import_thread(key, msgs, phase="flat_in", force_out=False)

    flat_out: dict[str, list[Any]] = {}
    for raw_x in as_list(value.get("message_echoes")):
        x = as_dict(raw_x)
        if scalar_str(x.get("id"), 120):
            key, _ = identity_key(x.get("to"), x.get("to_user_id"))
            if key:
                flat_out.setdefault(key, []).append(x)
    for key, msgs in flat_out.items():
        await _safe_import_thread(key, msgs, phase="flat_out", force_out=True)

    try:
        old = json.loads(await flow._get_val(db, STATE_KEY) or "{}")
    except ValueError:
        old = {}
    old = old if isinstance(old, dict) else {}
    try:
        old_count = int(old.get("count", 0))
    except (TypeError, ValueError):
        old_count = 0
    await flow._set_val(db, STATE_KEY, json.dumps({
        "at": _now().isoformat(timespec="seconds"), "progress": progress if progress is not None else old.get("progress"),
        "count": old_count + added, "declined": declined or bool(old.get("declined") and not added)}))
    return added


async def contacts_sync(db: AsyncSession, val: dict[str, Any]) -> int:
    names: dict[str, str] = {}
    bsuids: dict[str, str] = {}
    for raw_s in as_list(as_dict(val).get("state_sync"))[:5000]:
        s = as_dict(raw_s)
        c = as_dict(s.get("contact"))
        if not s or not c:
            continue
        key, uid = identity_key(c.get("phone_number"), c.get("user_id"))
        name = scalar_str(c.get("full_name") or c.get("first_name"), 120)
        if s.get("type") == "contact" and s.get("action") == "add" and key and name:
            names[key] = name
            if uid:
                bsuids[key] = uid
    if not names:
        return 0
    try:
        async with db.begin_nested():
            old_pb = json.loads(await flow._get_val(db, "wa_phonebook_names") or "{}")
            if not isinstance(old_pb, dict):
                old_pb = {}
            old_pb.update(names)
            trimmed_pb = dict(list(old_pb.items())[-3000:])
            await flow._set_val(db, "wa_phonebook_names", json.dumps(trimmed_pb, ensure_ascii=False))
    except Exception:  # noqa: BLE001 — phonebook cache is secondary
        pass
    rows = (await db.execute(select(WaContact).where(WaContact.phone.in_(list(names))))).scalars().all()
    known_keys = set()
    n = 0
    for c in rows:
        known_keys.add(c.phone)
        apply_profile_meta(c, {"name": names[c.phone]}, bsuids.get(c.phone, ""))
        if not c.name:
            c.name, n = names[c.phone][:120], n + 1
    if isinstance(db, AsyncSession):
        cfg_pb = await flow.wcfg.load_config(db)
        for key, nm in names.items():
            if key not in known_keys:
                try:
                    inferred_cat = brain.category_for(nm, cfg_pb, None, "other", "personal")
                except Exception:  # noqa: BLE001
                    inferred_cat = None
                safe_cat = inferred_cat if inferred_cat not in ("personal", "business") else None
                contact = WaContact(phone=key, name=nm[:120], category=safe_cat, state="done", unread=0,
                                    need="ফোনের পরিচিতজন তালিকা থেকে যুক্ত")
                apply_profile_meta(contact, {"name": nm}, bsuids.get(key, ""))
                db.add(contact)
                n += 1
    return n


# ── Phase 9: Coexistence completeness — parsing, linking, voice merge, media ─
# All helpers are defensive: Meta's webhook shapes vary by app version, so every
# field is read with .get() chains and anything missing degrades to the old
# "[...]" label instead of raising. Nothing here sends anything (no templates,
# no charges) — it only stores what arrived, more completely.


def parse_contact_card(m: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Parse a WhatsApp contact-card (vCard) message instead of dropping it to "[contacts]".

    Meta shape: {"contacts": [{"name": {"formatted_name": ...}, "phones": [{"phone": ...,
    "type": "CELL"}], "emails": [...], "org": {"company": ...}}]}. Returns (body, meta).
    """
    cards = as_list(as_dict(m).get("contacts"))
    shown: list[str] = []
    parsed: list[dict[str, Any]] = []
    for c in cards[:3]:
        if not isinstance(c, dict):
            continue
        nm = as_dict(c.get("name"))
        name = scalar_str(nm.get("formatted_name"), 120) or " ".join(
            p for p in (scalar_str(nm.get("first_name"), 60), scalar_str(nm.get("last_name"), 60)) if p)
        phones = [scalar_str(p.get("phone"), 40) for p in as_list(c.get("phones"))
                  if isinstance(p, dict) and scalar_str(p.get("phone"), 40)]
        company = scalar_str(as_dict(c.get("org")).get("company"), 120)
        shown.append(" — ".join(p for p in (name, phones[0] if phones else "", company) if p) or "কন্ট্যাক্ট")
        parsed.append({"name": name, "phones": phones[:5], "company": company})
    if not parsed:
        return "[পরিচিতজন]", {"contact_card": {"name": "", "phones": []}}
    body = "[পরিচিতজন: " + "; ".join(shown) + "]"
    first = parsed[0]
    return body, {"contact_card": first, "contact_cards": parsed}


def _poll_question(poll: dict[str, Any]) -> str:
    q = as_dict(poll).get("question")
    if isinstance(q, dict):
        return scalar_str(q.get("text"), 500)
    return scalar_str(q, 500)


def _poll_options(poll: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for o in as_list(as_dict(poll).get("options"))[:20]:
        if isinstance(o, dict):
            text = scalar_str(o.get("text") or o.get("title"), 200)
            votes = o.get("votes")
            valid_votes = votes if isinstance(votes, int) and not isinstance(votes, bool) and 0 <= votes <= 1_000_000 else None
            out.append({"text": text, "votes": valid_votes})
        elif isinstance(o, str):
            out.append({"text": o.strip()[:200], "votes": None})
    return out


def parse_poll(m: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Parse a poll (or a poll vote update) instead of dropping it to "[poll]".

    Meta shapes vary: {"poll": {"question": {"text": ...} | "...", "options": [...]}} for a
    new poll, and {"poll_update": {"poll_id": ..., "poll": {...}, "vote": {...}}} for votes.
    Returns (body, meta); meta["poll"] always carries question/options/votes.
    """
    msg = as_dict(m)
    upd = as_dict(msg.get("poll_update"))
    poll = as_dict(upd.get("poll")) or as_dict(msg.get("poll"))
    question = _poll_question(poll)
    options = _poll_options(poll)
    poll_id = scalar_str(upd.get("poll_id") or poll.get("id"), 80)
    is_update = bool(upd)
    if not question and not options:
        return "[পোল]", {"poll": {"question": "", "options": [], "poll_id": poll_id, "is_update": is_update}}
    opt_txt = ", ".join(
        f"{o['text']} ({o['votes']} ভোট)" if o.get("votes") is not None else o["text"] for o in options
    )
    body = "[পোল" + (" (ভোট)" if is_update else "") + f": {question}" + (f" — {opt_txt}" if opt_txt else "") + "]"
    return body, {"poll": {
        "question": question, "options": options, "poll_id": poll_id, "is_update": is_update,
        "allow_multiple": poll.get("allow_multiple_answers") is True,
    }}


def is_group_message(m: dict[str, Any], val: dict[str, Any] | None = None) -> bool:
    """Webhook group detection. Meta's Cloud API does not document a group flag, so every
    candidate signal is checked defensively; a hit tags meta.group=True so wa_flow's group
    gate refuses any auto-reply (the listener path already tags it the same way)."""
    msg = as_dict(m)
    if scalar_str(msg.get("group_id"), 80) or msg.get("is_group") is True:
        return True
    if scalar_str(as_dict(msg.get("context")).get("group_id"), 80):
        return True
    return bool(scalar_str(as_dict(val).get("group_id"), 80))


def is_muted_signal(m: dict[str, Any]) -> bool:
    """Mute state, where the webhook provides it. Meta currently sends no mute field,
    so this is normally False — it exists so a future mute signal is recorded instead
    of silently dropped (the digest surfaces the listener-only loss risk instead)."""
    msg = as_dict(m)
    return msg.get("muted") is True or as_dict(msg.get("context")).get("muted") is True


async def reply_context_meta(db: AsyncSession, m: dict[str, Any]) -> dict[str, Any]:
    """Parse context/reply-to: every reply records meta.reply_to. A reply whose quoted id
    is NOT a stored message is (almost always) a status reply — status messages are never
    stored as rows — so it is also marked meta.status_reply=True."""
    reply_to = scalar_str(as_dict(as_dict(m).get("context")).get("id"), 120)
    if not reply_to:
        return {}
    known = (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == reply_to))).first()
    return {"reply_to": reply_to, "is_reply": True, "status_reply": not bool(known)}


async def link_reaction(db: AsyncSession, m: dict[str, Any], phone: str, ts: datetime) -> bool:
    """Link an inbound reaction to its original message. Returns True when the message
    WAS a reaction (handled — the caller must not store it as a standalone line).
    The emoji lands in the original row's meta.reactions; an empty emoji removes it.
    When the original is unknown there is nothing to link to, so nothing is stored."""
    msg = as_dict(m)
    if scalar_str(msg.get("type"), 30) != "reaction":
        return False
    r = as_dict(msg.get("reaction"))
    target = scalar_str(r.get("message_id"), 120)
    emoji = scalar_str(r.get("emoji"), 12)
    if not target:
        return True
    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == target))).scalar_one_or_none()
    if not row:
        return True
    meta = dict(row.meta) if isinstance(row.meta, dict) else {}
    reactions = [x for x in as_list(meta.get("reactions")) if isinstance(x, dict)]
    if emoji:
        # One reaction per person: redelivery/reaction-change replaces, never duplicates.
        reactions = [x for x in reactions if x.get("by") != phone]
        reactions.append({"emoji": emoji, "by": phone, "at": aware_dt(ts).isoformat(timespec="seconds")})
        meta["reaction"] = emoji
    else:
        reactions = [x for x in reactions if x.get("by") != phone]
        meta["reaction"] = reactions[-1]["emoji"] if reactions else ""
    meta["reactions"] = reactions[-20:]
    row.meta = meta
    return True


def _digits_tail(s: str) -> str:
    # Only the sender part: the notif key "notif:com.whatsapp.w4b:+880..." contains a
    # digit in the package name ("w4b") that must never leak into the phone match.
    tail = (s or "").rsplit(":", 1)[-1]
    return re.sub(r"\D", "", tail)[-15:]


async def _recent_voice_candidates(db: AsyncSession, digits: str, ts: datetime, kind: str | None) -> list[WaMessage]:
    """Recent inbound rows for contacts whose phone ends with `digits` (the listener
    contact key is "notif:<app>:<sender>", the webhook contact is the bare number —
    both end with the same digits), inside the merge window."""
    lo = ts - timedelta(seconds=VOICE_MERGE_WINDOW_S)
    hi = ts + timedelta(seconds=VOICE_MERGE_WINDOW_S)
    contacts = (await db.execute(select(WaContact).where(WaContact.phone.like(f"%{digits}")))).scalars().all()
    cids = [c.id for c in contacts]
    if not cids:
        return []
    where = [WaMessage.contact_id.in_(cids), WaMessage.direction == "in",
             WaMessage.created_at >= lo, WaMessage.created_at <= hi]
    if kind is not None:
        where.append(WaMessage.kind == kind)
    return (await db.execute(select(WaMessage).where(*where).order_by(WaMessage.created_at.desc()))).scalars().all()


async def merge_webhook_audio(db: AsyncSession, phone: str, msg: WaMessage, ts: datetime) -> dict[str, Any] | None:
    """Webhook-side voice merge: the webhook audio row has media_id but no duration; the
    notification-listener row has the duration but no audio. Find the listener row for the
    same voice note (same sender, close timestamp), copy its duration onto the webhook row,
    and discard the listener duplicate so one voice note never becomes two rows.
    Returns the merge info, or None when no listener twin exists (webhook row stands alone)."""
    digits = _digits_tail(phone)
    if not digits:
        return None
    for row in await _recent_voice_candidates(db, digits, ts, kind="text"):
        meta = row.meta if isinstance(row.meta, dict) else {}
        if not meta.get("voice_note") or meta.get("merged_into"):
            continue
        secs = meta.get("voice_duration_sec")
        if not isinstance(secs, int) or isinstance(secs, bool) or not 0 <= secs <= 86400 or row.id == msg.id:
            continue
        msg.meta = {**(msg.meta if isinstance(msg.meta, dict) else {}), "voice_duration_sec": secs, "voice_merged": True}
        row.status = "discarded"
        row.meta = {**meta, "merged_into": msg.wa_id or str(msg.id), "voice_merged": True}
        twin_contact = await db.get(WaContact, row.contact_id)
        if twin_contact and twin_contact.id != msg.contact_id and (twin_contact.unread or 0) > 0:
            twin_contact.unread = max(0, int(twin_contact.unread) - 1)
        return {"duration_sec": secs, "listener_row_id": str(row.id)}
    return None


async def merge_listener_voice(db: AsyncSession, sender_key: str, ts: datetime, duration_s: int | None) -> WaMessage | None:
    """Listener-side voice merge: the notification row carries the duration. If the webhook
    audio row for the same voice note already exists, attach the duration to it and return
    it — the caller must then NOT create a second row. Returns None when there is no
    webhook twin yet (caller stores the listener row as usual)."""
    digits = _digits_tail(sender_key)
    if not digits or duration_s is None:
        return None
    if not isinstance(duration_s, int) or isinstance(duration_s, bool) or not 0 <= duration_s <= 86400:
        return None
    for row in await _recent_voice_candidates(db, digits, ts, kind="audio"):
        meta = row.meta if isinstance(row.meta, dict) else {}
        if meta.get("voice_duration_sec") is not None or meta.get("voice_merged"):
            continue
        row.meta = {**meta, "voice_duration_sec": duration_s, "voice_merged": True}
        return row
    return None


def media_arrival_meta(meta: dict[str, Any] | None, media_id: str, kind: str, now: datetime) -> dict[str, Any]:
    """Persist media metadata + expiry on arrival (meta JSON — no schema change).
    Inbound media IDs expire 7 days after arrival, so the expiry is recorded now."""
    out = dict(meta) if isinstance(meta, dict) else {}
    out["media_id"] = scalar_str(media_id, 120)
    out["media_kind"] = scalar_str(kind, 12) or "other"
    out["media_expires_at"] = (now + timedelta(days=MEDIA_TTL_DAYS)).isoformat(timespec="seconds")
    return out


async def refresh_poll_original(db: AsyncSession, contact_id: Any, poll_meta: dict[str, Any]) -> None:
    """A poll vote update also refreshes the original poll row's stored options/votes,
    so the thread always shows the latest count next to the question."""
    poll = as_dict(as_dict(poll_meta).get("poll"))
    poll_id = scalar_str(poll.get("poll_id"), 80)
    if not poll_id:
        return
    rows = (await db.execute(
        select(WaMessage).where(WaMessage.contact_id == contact_id, WaMessage.direction == "in")
        .order_by(WaMessage.created_at.desc()).limit(50))).scalars().all()
    for row in rows:
        row_meta = row.meta if isinstance(row.meta, dict) else {}
        old = as_dict(row_meta.get("poll"))
        if old.get("poll_id") == poll_id and not old.get("is_update"):
            row.meta = {**row_meta, "poll": {**old, "options": as_list(poll.get("options")) or old.get("options")}}
            return


async def download_and_record_media(media_id: str, message_id: Any, creds: dict[str, str],
                                    *, allow_storage: bool = False, keep_copy: bool = False) -> dict[str, Any]:
    """Download media bytes promptly (the ID dies in 7 days) and persist metadata only:
    size, MIME, SHA-256 and download time in the message's meta JSON — no schema change,
    bytes are NOT stored in the database. Runs in its own session (it is a background task
    after the webhook's fast 200). Storage upload stays behind the OFF-by-default switch:
    with no bucket configured it records "not_configured" and never attempts an upload —
    the owner must create the bucket first (see docs/KEEP_ALIVE_BN.md). Never raises."""
    from app.assistant import wa_send
    from app.core.database import AsyncSessionLocal

    result: dict[str, Any] = {"ok": False, "media_id": media_id}
    try:
        mime, raw = await wa_send.fetch_media(creds, media_id)
    except Exception as exc:  # noqa: BLE001 — a failed download is recorded, never raised
        result["reason"] = str(exc)[:120]
        try:
            async with AsyncSessionLocal() as db:
                row = await db.get(WaMessage, message_id)
                if row:
                    row.meta = {**(row.meta if isinstance(row.meta, dict) else {}), "media_download_failed": result["reason"]}
                await db.commit()
        except Exception:  # noqa: BLE001
            pass
        return result
    archive: dict[str, Any] | None = None
    is_priv_contact = False
    try:
        async with AsyncSessionLocal() as db:
            row0 = await db.get(WaMessage, message_id)
            c0 = await db.get(WaContact, row0.contact_id) if row0 else None
            is_priv_contact = bool(c0 and privacy.is_private(c0))
    except Exception:  # noqa: BLE001
        is_priv_contact = False
    if keep_copy:  # owner decision 2026-12-14 & N9 §7ক-5: private/family media goes to isolated Family Cloudinary vault
        from app.assistant import media_store

        if is_priv_contact:
            try:
                archive = await media_store.upload(raw, mime, media_id, is_family=True)
            except TypeError:
                archive = await media_store.upload(raw, mime, media_id)
        else:
            archive = await media_store.upload(raw, mime, media_id)
    storage = ("cloudinary_family" if is_priv_contact else "cloudinary") if archive else "off"
    if allow_storage and not archive:
        # No bucket is configured in this deployment — fail closed, do not invent one.
        import os

        bucket = os.environ.get("VA_COEX_MEDIA_BUCKET", "").strip()
        storage = "not_configured" if not bucket else "bucket_set_but_upload_not_wired"
    try:
        async with AsyncSessionLocal() as db:
            row = await db.get(WaMessage, message_id)
            if row:
                row.meta = {**(row.meta if isinstance(row.meta, dict) else {}),
                            "media_downloaded": True,
                            "media_size": len(raw),
                            "media_mime": mime,
                            "media_sha256": hashlib.sha256(raw).hexdigest(),
                            "media_downloaded_at": _now().isoformat(timespec="seconds"),
                            "media_storage": storage,
                            **({"media_archive": archive} if archive else {})}
            await db.commit()
    except Exception as exc:  # noqa: BLE001
        result["reason"] = f"db: {type(exc).__name__}"
        return result
    result.update({"ok": True, "size": len(raw), "mime": mime, "storage": storage})
    return result


async def download_and_transcribe_owner_media(
    media_id: str, message_id: Any, creds: dict[str, str],
    *, allow_storage: bool = False, cfg: dict[str, Any] | None = None, keep_copy: bool = False,
) -> dict[str, Any]:
    """Owner-voice echo parity: download/record the media like inbound, then
    transcribe the owner's own voice note through the existing inbound
    transcribe path (wa_flow._transcribe — Whisper-first, media-id cache,
    ai/voice switches all respected there).

    Privacy gate first: a family/personal contact's chat never goes to an AI
    service unless the owner's family_ai switch lifts it (wa_flow._ai_may_read,
    the same gate inbound voice uses) — the owner's words to them are treated
    the same. A stored transcript is secret-masked and sealed for private
    contacts, exactly like the echo body. Never raises; runs in its own
    session as a background task after the webhook's fast 200."""
    result = await download_and_record_media(
        media_id, message_id, creds, allow_storage=allow_storage, keep_copy=keep_copy)
    if not result.get("ok"):
        return result
    from app.core.database import AsyncSessionLocal

    try:
        async with AsyncSessionLocal() as db:
            row = await db.get(WaMessage, message_id)
            if row is None or row.kind != "audio" or row.transcript:
                return result
            contact = await db.get(WaContact, row.contact_id)
            if contact is None or not flow._ai_may_hear(cfg or {}, contact):
                result["transcribed"] = False
                result["transcribe_skipped"] = "privacy_gate"
                return result
            _ai_cfg = (cfg or {}).get("ai") or {}
            _ctx_tok = privacy.set_call_context(
                is_family=bool(getattr(contact, "is_family", False)),
                is_private=privacy.is_private(contact),
                family_ai=bool(_ai_cfg.get("family_ai")),
                private_voice=bool(_ai_cfg.get("private_voice")),
                category=getattr(contact, "category", None),
                message_id=str(row.id),
            )
            try:
                text, why = await flow._transcribe(db, cfg or {}, media_id)
            finally:
                privacy.CALL_CONTEXT.reset(_ctx_tok)
            if text:
                masked = privacy.mask_sensitive(text[:4000])
                row.transcript = privacy.seal(masked) if privacy.is_private(contact) else masked
                row.meta = {**(row.meta if isinstance(row.meta, dict) else {}),
                            "owner_voice_transcribed": True}
                result["transcribed"] = True
            elif why:
                # Allowed but failed: the Bangla reason in meta only, like inbound (#64) — never as the spoken words.
                row.meta = {**(row.meta if isinstance(row.meta, dict) else {}),
                            "transcribe_error": why}
                result["transcribed"] = False
            await db.commit()
    except Exception as exc:  # noqa: BLE001 — transcription is secondary; the echo row stands
        result["transcribe_reason"] = type(exc).__name__
    return result
