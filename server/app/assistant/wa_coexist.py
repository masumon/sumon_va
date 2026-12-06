"""Coexistence extras — the WhatsApp Business app and Sumon VA on one number.

Meta sends extra webhook kinds in that setup: `history` (old chats), `smb_app_state_sync` (phone contacts),
`account_update` (connection lost/back), and `edit` / `revoke` / `unsupported` messages. Everything here only
*stores or warns*: an imported old chat never makes the assistant answer anybody.
"""
from __future__ import annotations

import json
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
                plain_edit = text[:4000]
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
            stored_body = privacy.seal(body[:4000]) if privacy.is_private(contact) else body[:4000]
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
            contact.summary = latest_in_body[:200]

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
