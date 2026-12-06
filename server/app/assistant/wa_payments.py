"""9-State Payment Verification Workflow for Sumon VA Unified Brain.

Supports BOTH WhatsApp Cloud Coexistence and Phone/Telegram/SMS channels cleanly,
with zero DB schema changes (`wa_payments_store` inside `settings`).
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_config as wcfg, wa_send
from app.models.models import Setting
from app.models.wa import WaContact, WaMessage, WaTask

PAYMENTS_KEY = "wa_payments_store"
WINDOW = timedelta(hours=24)

PAYMENT_STATES = (
    "CLAIMED_BY_OWNER",
    "NEEDS_CLARIFICATION",
    "PENDING_APPROVAL",
    "APPROVAL_GRANTED",
    "CONFIRMATION_SENT",
    "AWAITING_RECIPIENT_REPLY",
    "RECIPIENT_CONFIRMED",
    "RECIPIENT_DISPUTED",
    "VERIFIED_BY_OWNER",
    "CANCELLED",
)

_CONFIRM_REPLY_RE = re.compile(
    r"(?:জি\s*পেয়েছি|পেয়েছি|পাইসি|(?:টাকা|পেমেন্ট|ব্যালেন্স|বিকাশ|নগদ|রকেট)\s*(?:আসছে|এসেছে|ঢুকেছে)|হ্যাঁ\s*(?:পেয়েছি|টাকা|পাইসি)|received|got\s+(?:it|the\s+money|the\s+payment)|paisi|taka\s+ashche|yes\s+received)",
    re.I,
)
_DENY_REPLY_RE = re.compile(
    r"(?:পাইনি|পাইনাই|আসেনি|আসেনাই|মিলেনি|ভুল\s*হয়েছে|কোথায়\s*পাঠালেন|not\s+received|didn't\s+get|haven't\s+received|painai|asheni)",
    re.I,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


async def _load_store(db: AsyncSession) -> list[dict[str, Any]]:
    row = (await db.execute(select(Setting).where(Setting.key == PAYMENTS_KEY, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712
    if not row or not row.value:
        return []
    try:
        data = json.loads(row.value)
        return data if isinstance(data, list) else []
    except ValueError:
        return []


async def _save_store(db: AsyncSession, items: list[dict[str, Any]]) -> None:
    row = (await db.execute(select(Setting).where(Setting.key == PAYMENTS_KEY))).scalar_one_or_none()
    payload = json.dumps(items[:200], ensure_ascii=False)
    if row:
        row.value, row.is_deleted = payload, False
    else:
        db.add(Setting(key=PAYMENTS_KEY, value=payload, data_type="json", is_secret=False, is_editable=False, description="পেমেন্ট যাচাই তালিকা"))
    await db.commit()


async def resolve_contact_candidates(db: AsyncSession, target_query: str) -> list[WaContact]:
    q = (target_query or "").strip()
    if not q:
        return []
    digits = re.sub(r"\D+", "", q)
    if len(digits) >= 8:
        rows = (await db.execute(select(WaContact).where(WaContact.phone.like(f"%{digits[-10:]}")).limit(5))).scalars().all()
        if rows:
            return list(rows)
    like = f"%{q}%"
    rows = (
        await db.execute(
            select(WaContact)
            .where(or_(WaContact.name.ilike(like), WaContact.relation.ilike(like), WaContact.phone.like(like)))
            .order_by(desc(WaContact.last_message_at).nullslast())
            .limit(8)
        )
    ).scalars().all()
    return list(rows)


async def initiate_payment_check(
    db: AsyncSession,
    *,
    target_query: str,
    amount: float,
    currency: str = "BDT",
    method: str = "বিকাশ/নগদ/ব্যাংক",
    note: str = "",
    contact_id: str | None = None,
) -> dict[str, Any]:
    amt = int(amount) if float(amount).is_integer() else round(float(amount), 2)
    cur_sym = "৳" if currency == "BDT" else "$"
    candidates: list[WaContact] = []
    chosen: WaContact | None = None

    if contact_id:
        try:
            chosen = await db.get(WaContact, uuid.UUID(str(contact_id)))
        except ValueError:
            chosen = None
    if chosen is None and target_query:
        candidates = await resolve_contact_candidates(db, target_query)
        exact = [c for c in candidates if (c.name or "").strip().lower() == target_query.strip().lower()]
        if len(exact) == 1:
            chosen = exact[0]
        elif len(candidates) == 1:
            chosen = candidates[0]

    who = (chosen.name or chosen.phone) if chosen else target_query
    draft_msg = (
        f"আসসালামু আলাইকুম{(' ' + who) if chosen else ''}, সুমন ভাই আপনার কাছে {cur_sym}{amt:,} ({method}) "
        f"পাঠিয়েছেন বলে জানিয়েছেন। অনুগ্রহ করে জানাবেন—টাকাটা কি সঠিকভাবে পেয়েছেন?"
    )

    state = "PENDING_APPROVAL" if chosen else "NEEDS_CLARIFICATION"
    now_iso = _now_iso()
    record: dict[str, Any] = {
        "id": str(uuid.uuid4())[:12],
        "state": state,
        "contact_id": str(chosen.id) if chosen else None,
        "contact_name": chosen.name if chosen else target_query,
        "contact_phone": chosen.phone if chosen else "",
        "amount": amt,
        "currency": currency,
        "method": method,
        "note": note.strip()[:200],
        "draft_message": draft_msg,
        "candidates": [
            {"id": str(c.id), "name": c.name or c.phone, "phone": c.phone, "relation": c.relation or ""}
            for c in candidates[:5]
        ] if state == "NEEDS_CLARIFICATION" else [],
        "history": [
            {"state": "CLAIMED_BY_OWNER", "at": now_iso, "note": f"{cur_sym}{amt:,} ({who})"},
            {"state": state, "at": now_iso, "note": "কন্টাক্ট অস্পষ্ট — নির্বাচন করুন" if state == "NEEDS_CLARIFICATION" else "মালিকের অনুমোদনের অপেক্ষায়"},
        ],
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    items = await _load_store(db)
    items.insert(0, record)
    await _save_store(db, items)
    return record


async def approve_and_send_confirmation(
    db: AsyncSession,
    payment_id: str,
    *,
    contact_id: str | None = None,
    custom_message: str | None = None,
) -> dict[str, Any]:
    items = await _load_store(db)
    rec = next((it for it in items if it.get("id") == payment_id), None)
    if not rec:
        raise LookupError("payment_not_found")
    if rec.get("state") in ("CANCELLED", "VERIFIED_BY_OWNER"):
        raise ValueError("payment_already_closed")

    c: WaContact | None = None
    if contact_id:
        c = await db.get(WaContact, uuid.UUID(str(contact_id)))
        if not c:
            raise LookupError("contact_not_found")
        rec["contact_id"] = str(c.id)
        rec["contact_name"] = c.name or c.phone
        rec["contact_phone"] = c.phone
        rec["candidates"] = []
    elif rec.get("contact_id"):
        c = await db.get(WaContact, uuid.UUID(str(rec["contact_id"])))
    else:
        raise ValueError("contact_required_for_send")

    if not c:
        raise LookupError("contact_not_found")
    msg_text = (custom_message or "").strip() or rec.get("draft_message") or ""
    if not msg_text:
        raise ValueError("empty_confirmation_message")

    now = datetime.now(timezone.utc)
    now_iso = _now_iso()

    from app.assistant import privacy, wa_config as wcfg, wa_flow as flow

    wcfg.use_scope(wcfg.scope_for_channel(c.channel))
    cfg = await wcfg.load_config(db)
    if bool((cfg.get("master_plan") or {}).get("emergency_stop")):
        raise ValueError("emergency_stop_active")

    rec["state"] = "APPROVAL_GRANTED"
    rec["history"].append({"state": "APPROVAL_GRANTED", "at": now_iso, "note": "মালিক অনুমোদন দিয়েছেন"})

    stored_body = privacy.seal(msg_text) if privacy.is_private(c) else msg_text
    out_msg = WaMessage(
        contact_id=c.id,
        direction="out",
        kind="text",
        body=stored_body,
        reason="manual",
        status="queued",
        send_after=now,
        meta={"payment_verification_id": rec["id"], "payment_amount": rec["amount"]},
    )
    db.add(out_msg)
    await db.commit()
    await db.refresh(out_msg)

    sent_ok = await flow.deliver(db, out_msg.id)
    await db.refresh(out_msg)

    try:  # Master Plan §15.2 (Round 2): the outbox item is retired only on proven delivery; when the
        # proof is unclear the verdict is "ask" and the owner is told to verify — never silently dropped.
        from app.assistant.master_plan import approvals as _appr

        _verdict = _appr.outbox_verdict(
            {"message_id": out_msg.wa_id or "", "api_ok": out_msg.status == "sent", "failed": out_msg.status == "failed"},
            {out_msg.wa_id} if out_msg.wa_id else set())
        if _verdict == "ask":
            rec["history"].append({"state": "APPROVAL_GRANTED", "at": now_iso, "note": "ডেলিভারি নিশ্চিত নয় — যাচাই করুন (outbox verdict: ask)"})
    except Exception:  # noqa: BLE001 — the verdict note must never break the payment flow
        pass

    if sent_ok or out_msg.status in ("sent", "sending", "queued"):
        rec["state"] = "AWAITING_RECIPIENT_REPLY"
        rec["history"].append({"state": "CONFIRMATION_SENT", "at": now_iso, "note": "জিজ্ঞাসা পাঠানো হয়েছে"})
        rec["history"].append({"state": "AWAITING_RECIPIENT_REPLY", "at": now_iso, "note": "প্রাপকের উত্তরের অপেক্ষায়"})
    else:
        rec["history"].append({"state": "APPROVAL_GRANTED", "at": now_iso, "note": f"পাঠানো যায়নি: {out_msg.error or 'অজানা ত্রুটি'}"})
    rec["draft_message"] = msg_text
    rec["updated_at"] = now_iso
    await _save_store(db, items)
    return rec


async def match_inbound_reply(db: AsyncSession, contact: Any, text: str) -> dict[str, Any] | None:
    if not contact or not getattr(contact, "id", None) or not (text or "").strip():
        return None
    cid = str(contact.id)
    items = await _load_store(db)
    target = next(
        (it for it in items if str(it.get("contact_id") or "") == cid and it.get("state") in ("CONFIRMATION_SENT", "AWAITING_RECIPIENT_REPLY")),
        None,
    )
    if not target:
        return None

    t = text.strip()
    now_iso = _now_iso()
    if _DENY_REPLY_RE.search(t):
        target["state"] = "RECIPIENT_DISPUTED"
        target["recipient_reply"] = t[:240]
        target["updated_at"] = now_iso
        target["history"].append({"state": "RECIPIENT_DISPUTED", "at": now_iso, "note": t[:120]})
        db.add(WaTask(
            contact_id=contact.id,
            title=f"[জরুরি পেমেন্ট বিরোধ] {contact.name or contact.phone}: {target['amount']:,} টাকা পাননি বলে জানিয়েছেন",
            due_at=None,
            source="pay_disput",
        ))
        await db.commit()
        await _save_store(db, items)
        return target

    if _CONFIRM_REPLY_RE.search(t):
        target["state"] = "RECIPIENT_CONFIRMED"
        target["recipient_reply"] = t[:240]
        target["updated_at"] = now_iso
        target["history"].append({"state": "RECIPIENT_CONFIRMED", "at": now_iso, "note": t[:120]})
        await _save_store(db, items)
        return target
    return None


async def fraud_check_inbound(db: AsyncSession, contact: Any, text: str, cfg: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Master Plan §14 (Round 2): an inbound payment claim (a TrxID in the words) is checked against the
    phone's real bank/MFS SMS ledger (the sms channel's stored messages) and the TrxIDs already used in
    this store. Bad verdicts (duplicate / not_found / amount_mismatch) are recorded as FRAUD_FLAGGED so
    the owner sees them in the payments list. Returns the verdict, or None when there is nothing to check."""
    from app.assistant import privacy
    from app.assistant.master_plan import fraud_guard, switches

    if not switches.is_on("fraud_guard", cfg):
        return None
    claim = (text or "").strip()
    if not claim or not fraud_guard.extract_trxid(claim):
        return None
    rows = (await db.execute(
        select(WaMessage.body).join(WaContact, WaContact.id == WaMessage.contact_id)
        .where(WaContact.channel == "sms", WaMessage.direction == "in")
        .order_by(WaMessage.created_at.desc()).limit(300)
    )).scalars().all()
    ledger = []
    for b in rows:
        plain = privacy.unseal(b) or ""
        tx, amt = fraud_guard.extract_trxid(plain), fraud_guard.extract_amount(plain)
        if tx:
            ledger.append({"trxid": tx, "amount": amt, "kind": "credit"})
    items = await _load_store(db)
    used = {str(it.get("trxid")).upper() for it in items if it.get("trxid")}
    verdict = fraud_guard.check_payment_claim(claim, ledger, used)
    if verdict["verdict"] in ("duplicate", "not_found", "amount_mismatch"):
        now_iso = _now_iso()
        items.insert(0, {
            "id": str(uuid.uuid4())[:12], "state": "FRAUD_FLAGGED",
            "contact_id": str(contact.id) if getattr(contact, "id", None) else None,
            "contact_name": getattr(contact, "name", None) or getattr(contact, "phone", ""),
            "contact_phone": getattr(contact, "phone", "") or "",
            "amount": verdict.get("amount") or 0, "currency": "BDT", "method": "দাবি যাচাই",
            "note": verdict["note"], "trxid": verdict.get("trxid"),
            "draft_message": "", "candidates": [],
            "history": [{"state": "FRAUD_FLAGGED", "at": now_iso, "note": verdict["note"]}],
            "created_at": now_iso, "updated_at": now_iso,
        })
        await _save_store(db, items)
    return verdict


async def verify_or_cancel(db: AsyncSession, payment_id: str, *, action: str, note: str = "") -> dict[str, Any]:
    items = await _load_store(db)
    rec = next((it for it in items if it.get("id") == payment_id), None)
    if not rec:
        raise LookupError("payment_not_found")
    now_iso = _now_iso()
    nxt = "VERIFIED_BY_OWNER" if action == "verify" else "CANCELLED"
    rec["state"] = nxt
    rec["updated_at"] = now_iso
    rec["history"].append({"state": nxt, "at": now_iso, "note": note.strip()[:160] or nxt})
    await _save_store(db, items)
    return rec


async def list_payments(db: AsyncSession, *, state: str = "") -> dict[str, Any]:
    items = await _load_store(db)
    if state and state != "ALL":
        filtered = [it for it in items if it.get("state") == state]
    else:
        filtered = items
    return {"items": filtered, "total": len(filtered)}
