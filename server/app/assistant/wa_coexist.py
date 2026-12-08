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

from sqlalchemy import select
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


def media_storage_enabled(cfg: dict[str, Any] | None) -> bool:
    """Local-default switch (read via the existing settings accessor; wa_config.py untouched):
    True only when the owner explicitly turned media storage on in cfg["coex"]["media_storage"]."""
    coex_cfg = (cfg or {}).get("coex") or {}
    return bool(coex_cfg.get("media_storage", MEDIA_STORAGE_ENABLED_DEFAULT))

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
    try:
        return datetime.fromtimestamp(int(ts), tz=timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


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


async def account_update(db: AsyncSession, val: dict[str, Any]) -> bool:
    ev = str(val.get("event") or "")
    if ev == "PARTNER_REMOVED":
        info = val.get("disconnection_info") or {}
        why = LOST_REASONS.get(str(info.get("reason")), "কারণ জানানো হয়নি")
        by = "আপনার দিক থেকে" if info.get("initiated_by") == "USER" else "WhatsApp-এর সিস্টেম থেকে"
        await flow._set_val(db, LOST_KEY, why)
        await alert(db, "lost", "WhatsApp Coexistence সংযোগ কেটে গেছে",
                    f"{why} ({by})। অ্যাপের মাধ্যম পাতায় গিয়ে আবার সংযোগ দিন।", hours=1)
        return True
    if ev == "ACCOUNT_OFFBOARDED":
        await flow._set_val(db, LOST_KEY, "নম্বরটি অন্য ফোনে বা নতুন করে নিবন্ধিত হয়েছে")
        await alert(db, "lost", "WhatsApp অ্যাকাউন্ট বিচ্ছিন্ন", "নম্বরটি নতুন ডিভাইসে নিবন্ধিত হওয়ায় সংযোগ কেটেছে।", hours=1)
        return True
    if ev == "ACCOUNT_RECONNECTED":
        await flow._set_val(db, LOST_KEY, "")
        await alert(db, "back", "WhatsApp সংযোগ ফিরে এসেছে", "সহকারী আবার ক্লাউড থেকে বার্তা পাচ্ছে।", hours=1, severity="info")
        return True
    return False


async def edit_or_revoke(db: AsyncSession, m: dict[str, Any], text_of: TextOf) -> bool:
    t = m.get("type")
    if t not in ("edit", "revoke"):
        return False
    body = m.get(t) or {}
    orig = body.get("original_message_id")
    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == orig, WaMessage.direction == "in"))).scalar_one_or_none() if orig else None
    if row:
        if t == "revoke":
            row.body, row.transcript = DELETED_TEXT, None
            row.meta = {**(row.meta or {}), "revoked": True}
        else:
            _, text, _ = text_of(body.get("message") or {})
            if text:
                c = await db.get(WaContact, row.contact_id)
                plain_edit, _ = privacy.mask_secrets(text[:4000])  # Phase 9: an edited-in OTP must never be stored plain
                row.body = privacy.seal(plain_edit) if c and privacy.is_private(c) else plain_edit
                row.meta = {**(row.meta or {}), "edited": True}
    return True


async def unsupported(db: AsyncSession, m: dict[str, Any]) -> bool:
    if m.get("type") != "unsupported":
        return False
    who = str(m.get("from") or "")[-4:]
    await alert(db, f"unsup-{who}", "একটি বার্তা এখানে আসেনি — ফোনের WhatsApp-এ দেখুন",
                f"কেউ (…{who}) বিশেষ ধরনের বার্তা পাঠিয়েছে যা ক্লাউডে পড়া যায়নি।", hours=0.17, severity="info")
    return True


async def history(db: AsyncSession, cfg: dict[str, Any], val: dict[str, Any], text_of: TextOf) -> int:
    biz = brain.normalize_phone((val.get("metadata") or {}).get("display_phone_number", ""))
    keep_from = _now() - timedelta(days=max(180, int(cfg.get("retention_days", 180))))
    profile_names = {
        brain.normalize_phone(str(c.get("wa_id") or "")): str((c.get("profile") or {}).get("name") or "").strip()
        for c in (val.get("contacts") or [])
        if c.get("wa_id")
    }
    added, progress, declined = 0, None, False

    async def _import_thread(phone: str, msgs: list[dict[str, Any]], phase: Any = None, force_out: bool | None = None) -> None:
        nonlocal added
        if not phone or not msgs:
            return
        have = set((await db.execute(select(WaMessage.wa_id).where(WaMessage.wa_id.in_([x["id"] for x in msgs])))).scalars().all())
        contact: WaContact | None = None
        latest_in_body = ""
        latest_in_ts: datetime | None = None
        for x in msgs:
            ts = _dt(x.get("timestamp"))
            if x["id"] in have or not ts or ts < keep_from or added >= MAX_IMPORT:
                continue
            if x.get("type") == "media_placeholder":
                kind, body = "other", "[ছবি/ভিডিও/ফাইল — পুরনো চ্যাট থেকে]"
            else:
                kind, body, _ = text_of(x)
            out = force_out if force_out is not None else (bool(x.get("to")) or (bool(biz) and brain.normalize_phone(str(x.get("from") or "")) == biz))
            contact = contact or await flow.upsert_contact(db, phone, profile_names.get(phone) or None)
            safe_body, _ = privacy.mask_secrets(body[:4000])  # Phase 9 (OTP gap): imported history is masked like live ingest
            stored_body = privacy.seal(safe_body) if privacy.is_private(contact) else safe_body
            db.add(WaMessage(contact_id=contact.id, direction="out" if out else "in", wa_id=x["id"], kind=kind, body=stored_body,
                             status=IMPORTED, reason="owner" if out else None, created_at=ts, meta={"imported": True, "phase": phase}))
            if contact.last_message_at is None or ts > contact.last_message_at:
                contact.last_message_at = ts
            if not out and body and not body.startswith("[") and (latest_in_ts is None or ts >= latest_in_ts):
                latest_in_ts, latest_in_body = ts, body
            added += 1
        if contact and latest_in_body and (not getattr(contact, "need", None) or getattr(contact, "need", None) == "ফোনের কন্টাক্ট তালিকা থেকে যুক্ত"):
            k_in = brain.classify_kind(latest_in_body, cfg)
            cat_in = brain.category_for(latest_in_body, cfg, contact, k_in, "whatsapp")
            p_in, _ = brain.rule_priority(latest_in_body, cfg, contact, k_in, False)
            contact.priority = p_in
            if not getattr(contact, "category", None):
                contact.category = cat_in
            contact.need = _describe_intent_fallback(latest_in_body, k_in, cat_in)[:200]
            if privacy.is_private(contact, cat_in):
                contact.summary = "ব্যক্তিগত বার্তা (লেখা সুরক্ষিত)"
            else:
                contact.summary = privacy.mask_secrets(latest_in_body)[0][:200]

    for h in val.get("history") or []:
        if h.get("errors"):
            declined = declined or any(str(e.get("code")) == "2593109" for e in h["errors"])
            continue
        md = h.get("metadata") or {}
        progress = md.get("progress", progress)
        for th in h.get("threads") or []:
            phone = brain.normalize_phone(str(th.get("id") or ""))
            msgs = [x for x in th.get("messages") or [] if x.get("id")]
            await _import_thread(phone, msgs, phase=md.get("phase"))

    flat_in: dict[str, list[dict[str, Any]]] = {}
    for x in val.get("messages") or []:
        if x.get("id"):
            ph = brain.normalize_phone(str(x.get("from") or ""))
            if ph:
                flat_in.setdefault(ph, []).append(x)
    for ph, msgs in flat_in.items():
        await _import_thread(ph, msgs, phase="flat_in", force_out=False)

    flat_out: dict[str, list[dict[str, Any]]] = {}
    for x in val.get("message_echoes") or []:
        if x.get("id"):
            ph = brain.normalize_phone(str(x.get("to") or ""))
            if ph:
                flat_out.setdefault(ph, []).append(x)
    for ph, msgs in flat_out.items():
        await _import_thread(ph, msgs, phase="flat_out", force_out=True)

    try:
        old = json.loads(await flow._get_val(db, STATE_KEY) or "{}")
    except ValueError:
        old = {}
    old = old if isinstance(old, dict) else {}
    await flow._set_val(db, STATE_KEY, json.dumps({
        "at": _now().isoformat(timespec="seconds"), "progress": progress if progress is not None else old.get("progress"),
        "count": int(old.get("count", 0)) + added, "declined": declined or bool(old.get("declined") and not added)}))
    return added


async def contacts_sync(db: AsyncSession, val: dict[str, Any]) -> int:
    names: dict[str, str] = {}
    for s in (val.get("state_sync") or [])[:5000]:
        c = s.get("contact") or {}
        phone = brain.normalize_phone(str(c.get("phone_number") or ""))
        name = str(c.get("full_name") or c.get("first_name") or "").strip()
        if s.get("type") == "contact" and s.get("action") == "add" and phone and name:
            names[phone] = name[:120]
    if not names:
        return 0
    try:
        old_pb = json.loads(await flow._get_val(db, "wa_phonebook_names") or "{}")
        if not isinstance(old_pb, dict):
            old_pb = {}
        old_pb.update(names)
        trimmed_pb = dict(list(old_pb.items())[-3000:])
        await flow._set_val(db, "wa_phonebook_names", json.dumps(trimmed_pb, ensure_ascii=False))
    except Exception:
        pass
    rows = (await db.execute(select(WaContact).where(WaContact.phone.in_(list(names))))).scalars().all()
    known_phones = set()
    n = 0
    for c in rows:
        known_phones.add(c.phone)
        if not c.name:
            c.name, n = names[c.phone][:120], n + 1
    if isinstance(db, AsyncSession):
        cfg_pb = await flow.wcfg.load_config(db)
        for ph, nm in names.items():
            if ph not in known_phones:
                inferred_cat = brain.category_for(nm, cfg_pb, None, "other", "personal")
                safe_cat = inferred_cat if inferred_cat not in ("personal", "business") else None
                db.add(WaContact(phone=ph, name=nm[:120], category=safe_cat, state="done", unread=0, need="ফোনের কন্টাক্ট তালিকা থেকে যুক্ত"))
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
    cards = m.get("contacts") or []
    if not isinstance(cards, list):
        cards = []
    shown: list[str] = []
    parsed: list[dict[str, Any]] = []
    for c in cards[:3]:
        if not isinstance(c, dict):
            continue
        nm = c.get("name") or {}
        name = str(nm.get("formatted_name") or " ".join(p for p in (nm.get("first_name"), nm.get("last_name")) if p) or "").strip()
        phones = [str(p.get("phone") or "").strip() for p in (c.get("phones") or []) if isinstance(p, dict) and p.get("phone")]
        company = str((c.get("org") or {}).get("company") or "").strip()
        shown.append(" — ".join(p for p in (name, phones[0] if phones else "", company) if p) or "কন্ট্যাক্ট")
        parsed.append({"name": name, "phones": phones[:5], "company": company})
    if not parsed:
        return "[কন্ট্যাক্ট]", {"contact_card": {"name": "", "phones": []}}
    body = "[কন্ট্যাক্ট: " + "; ".join(shown) + "]"
    first = parsed[0]
    return body, {"contact_card": first, "contact_cards": parsed}


def _poll_question(poll: dict[str, Any]) -> str:
    q = poll.get("question")
    if isinstance(q, dict):
        return str(q.get("text") or "").strip()
    return str(q or "").strip()


def _poll_options(poll: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for o in poll.get("options") or []:
        if isinstance(o, dict):
            text = str(o.get("text") or o.get("title") or "").strip()
            votes = o.get("votes")
            out.append({"text": text, "votes": int(votes) if isinstance(votes, int) else None})
        elif isinstance(o, str):
            out.append({"text": o.strip(), "votes": None})
    return out


def parse_poll(m: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Parse a poll (or a poll vote update) instead of dropping it to "[poll]".

    Meta shapes vary: {"poll": {"question": {"text": ...} | "...", "options": [...]}} for a
    new poll, and {"poll_update": {"poll_id": ..., "poll": {...}, "vote": {...}}} for votes.
    Returns (body, meta); meta["poll"] always carries question/options/votes.
    """
    upd = m.get("poll_update") or {}
    poll = (upd.get("poll") if isinstance(upd, dict) else None) or m.get("poll") or {}
    if not isinstance(poll, dict):
        poll = {}
    question = _poll_question(poll)
    options = _poll_options(poll)
    poll_id = str(upd.get("poll_id") or poll.get("id") or "")[:80]
    is_update = bool(upd)
    if not question and not options:
        return "[পোল]", {"poll": {"question": "", "options": [], "poll_id": poll_id, "is_update": is_update}}
    opt_txt = ", ".join(
        f"{o['text']} ({o['votes']} ভোট)" if o.get("votes") is not None else o["text"] for o in options
    )
    body = "[পোল" + (" (ভোট)" if is_update else "") + f": {question}" + (f" — {opt_txt}" if opt_txt else "") + "]"
    return body, {"poll": {
        "question": question, "options": options, "poll_id": poll_id, "is_update": is_update,
        "allow_multiple": bool(poll.get("allow_multiple_answers")),
    }}


def is_group_message(m: dict[str, Any], val: dict[str, Any] | None = None) -> bool:
    """Webhook group detection. Meta's Cloud API does not document a group flag, so every
    candidate signal is checked defensively; a hit tags meta.group=True so wa_flow's group
    gate refuses any auto-reply (the listener path already tags it the same way)."""
    if m.get("group_id") or m.get("is_group") is True:
        return True
    ctx = m.get("context") or {}
    if isinstance(ctx, dict) and ctx.get("group_id"):
        return True
    if (val or {}).get("group_id"):
        return True
    return False


def is_muted_signal(m: dict[str, Any]) -> bool:
    """Mute state, where the webhook provides it. Meta currently sends no mute field,
    so this is normally False — it exists so a future mute signal is recorded instead
    of silently dropped (the digest surfaces the listener-only loss risk instead)."""
    return m.get("muted") is True or (isinstance(m.get("context"), dict) and m["context"].get("muted") is True)


async def reply_context_meta(db: AsyncSession, m: dict[str, Any]) -> dict[str, Any]:
    """Parse context/reply-to: every reply records meta.reply_to. A reply whose quoted id
    is NOT a stored message is (almost always) a status reply — status messages are never
    stored as rows — so it is also marked meta.status_reply=True."""
    ctx = m.get("context") or {}
    reply_to = str(ctx.get("id") or "")[:120] if isinstance(ctx, dict) else ""
    if not reply_to:
        return {}
    known = (await db.execute(select(WaMessage.id).where(WaMessage.wa_id == reply_to))).first()
    return {"reply_to": reply_to, "is_reply": True, "status_reply": not bool(known)}


async def link_reaction(db: AsyncSession, m: dict[str, Any], phone: str, ts: datetime) -> bool:
    """Link an inbound reaction to its original message. Returns True when the message
    WAS a reaction (handled — the caller must not store it as a standalone line).
    The emoji lands in the original row's meta.reactions; an empty emoji removes it.
    When the original is unknown there is nothing to link to, so nothing is stored."""
    if m.get("type") != "reaction":
        return False
    r = m.get("reaction") or {}
    target = str(r.get("message_id") or "")[:120]
    emoji = str(r.get("emoji") or "")[:12]
    if not target:
        return True
    row = (await db.execute(select(WaMessage).where(WaMessage.wa_id == target))).scalar_one_or_none()
    if not row:
        return True
    meta = dict(row.meta or {})
    reactions = [x for x in (meta.get("reactions") or []) if isinstance(x, dict)]
    if emoji:
        reactions.append({"emoji": emoji, "by": phone, "at": ts.isoformat(timespec="seconds")})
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
        meta = row.meta or {}
        if not meta.get("voice_note") or meta.get("merged_into"):
            continue
        secs = meta.get("voice_duration_sec")
        if secs is None or row.id == msg.id:
            continue
        msg.meta = {**(msg.meta or {}), "voice_duration_sec": int(secs), "voice_merged": True}
        row.status = "discarded"
        row.meta = {**meta, "merged_into": msg.wa_id or str(msg.id), "voice_merged": True}
        twin_contact = await db.get(WaContact, row.contact_id)
        if twin_contact and twin_contact.id != msg.contact_id and (twin_contact.unread or 0) > 0:
            twin_contact.unread = max(0, int(twin_contact.unread) - 1)
        return {"duration_sec": int(secs), "listener_row_id": str(row.id)}
    return None


async def merge_listener_voice(db: AsyncSession, sender_key: str, ts: datetime, duration_s: int | None) -> WaMessage | None:
    """Listener-side voice merge: the notification row carries the duration. If the webhook
    audio row for the same voice note already exists, attach the duration to it and return
    it — the caller must then NOT create a second row. Returns None when there is no
    webhook twin yet (caller stores the listener row as usual)."""
    digits = _digits_tail(sender_key)
    if not digits or duration_s is None:
        return None
    for row in await _recent_voice_candidates(db, digits, ts, kind="audio"):
        meta = row.meta or {}
        if meta.get("voice_duration_sec") is not None or meta.get("voice_merged"):
            continue
        row.meta = {**meta, "voice_duration_sec": int(duration_s), "voice_merged": True}
        return row
    return None


def media_arrival_meta(meta: dict[str, Any] | None, media_id: str, kind: str, now: datetime) -> dict[str, Any]:
    """Persist media metadata + expiry on arrival (meta JSON — no schema change).
    Inbound media IDs expire 7 days after arrival, so the expiry is recorded now."""
    out = dict(meta or {})
    out["media_id"] = media_id
    out["media_kind"] = kind
    out["media_expires_at"] = (now + timedelta(days=MEDIA_TTL_DAYS)).isoformat(timespec="seconds")
    return out


async def refresh_poll_original(db: AsyncSession, contact_id: Any, poll_meta: dict[str, Any]) -> None:
    """A poll vote update also refreshes the original poll row's stored options/votes,
    so the thread always shows the latest count next to the question."""
    poll = poll_meta.get("poll") or {}
    poll_id = str(poll.get("poll_id") or "")
    if not poll_id:
        return
    rows = (await db.execute(
        select(WaMessage).where(WaMessage.contact_id == contact_id, WaMessage.direction == "in")
        .order_by(WaMessage.created_at.desc()).limit(50))).scalars().all()
    for row in rows:
        old = (row.meta or {}).get("poll") or {}
        if old.get("poll_id") == poll_id and not old.get("is_update"):
            row.meta = {**(row.meta or {}), "poll": {**old, "options": poll.get("options") or old.get("options")}}
            return


async def download_and_record_media(media_id: str, message_id: Any, creds: dict[str, str],
                                    *, allow_storage: bool = False) -> dict[str, Any]:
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
                    row.meta = {**(row.meta or {}), "media_download_failed": result["reason"]}
                await db.commit()
        except Exception:  # noqa: BLE001
            pass
        return result
    storage = "off"
    if allow_storage:
        # No bucket is configured in this deployment — fail closed, do not invent one.
        import os

        bucket = os.environ.get("VA_COEX_MEDIA_BUCKET", "").strip()
        storage = "not_configured" if not bucket else "bucket_set_but_upload_not_wired"
    try:
        async with AsyncSessionLocal() as db:
            row = await db.get(WaMessage, message_id)
            if row:
                row.meta = {**(row.meta or {}),
                            "media_downloaded": True,
                            "media_size": len(raw),
                            "media_mime": mime,
                            "media_sha256": hashlib.sha256(raw).hexdigest(),
                            "media_downloaded_at": _now().isoformat(timespec="seconds"),
                            "media_storage": storage}
            await db.commit()
    except Exception as exc:  # noqa: BLE001
        result["reason"] = f"db: {type(exc).__name__}"
        return result
    result.update({"ok": True, "size": len(raw), "mime": mime, "storage": storage})
    return result
