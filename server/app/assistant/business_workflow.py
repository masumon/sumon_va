"""Business Lifecycle State Machine & Owner Approval Engine (PR-05 & PR-06).

Bridges `shop_chat.py` (order drafts) and `support_case.py` (return, exchange, refund, warranty, demo, complaint)
with transparent owner approval and verified `abo_link.act(...)` execution.

Hard rules:
- Explicit validated state transitions (no silent skips, no double execution).
- Idempotent creation and decision (duplicate taps or repeated messages never execute twice).
- Never claim `completed` for an ABO action unless `abo_link.act(...)` explicitly confirms `result == "ok"`.
- Zero DB schema changes: persists durably in the existing `settings` table (`business_approvals_v1`).
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import abo_link

STORE_KEY = "business_approvals_v1"
MAX_KEEP = 120

STATES = (
    "new",
    "collecting_information",
    "draft",
    "pending_owner_approval",
    "approved",
    "rejected",
    "executing",
    "completed",
    "failed",
    "cancelled",
)

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "new": {"collecting_information", "draft", "pending_owner_approval", "cancelled"},
    "collecting_information": {"draft", "pending_owner_approval", "cancelled"},
    "draft": {"pending_owner_approval", "cancelled"},
    "pending_owner_approval": {"approved", "rejected", "cancelled"},
    "approved": {"executing", "completed", "cancelled"},
    "executing": {"completed", "failed"},
    "failed": {"executing", "cancelled"},
    "rejected": set(),
    "completed": set(),
    "cancelled": set(),
}

KIND_LABELS_BN: dict[str, str] = {
    "order_draft": "নতুন অর্ডার খসড়া",
    "refund": "রিফান্ড অনুরোধ",
    "return": "পণ্য ফেরত অনুরোধ",
    "exchange": "পণ্য বদল অনুরোধ",
    "warranty": "ওয়ারেন্টি দাবি",
    "demo": "ডেমো বুকিং",
    "complaint": "গ্রাহক অভিযোগ",
}

STATE_LABELS_BN: dict[str, str] = {
    "new": "নতুন",
    "collecting_information": "তথ্য নেওয়া হচ্ছে",
    "draft": "খসড়া",
    "pending_owner_approval": "আপনার অনুমোদনের অপেক্ষায়",
    "approved": "অনুমোদিত",
    "rejected": "বাতিল করা হয়েছে",
    "executing": "ABO-তে পাঠানো হচ্ছে",
    "completed": "সম্পন্ন (যাচাইকৃত)",
    "failed": "ABO-তে যায়নি (যাচাই দরকার)",
    "cancelled": "বাতিল",
}

KIND_TO_ABO_ACTION: dict[str, str | None] = {
    "order_draft": "update_order_status",
    "demo": "update_pre_booking_status",
    "refund": None,      # financial refund requires manual payment verification, never blind auto-transfer
    "return": "update_order_status",
    "exchange": "update_order_status",
    "warranty": None,
    "complaint": None,
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def can_transition(current: str, target: str) -> bool:
    return target in ALLOWED_TRANSITIONS.get(current, set())


async def _load_items(db: AsyncSession) -> list[dict[str, Any]]:
    from app.assistant import wa_flow as flow

    raw = await flow._get_val(db, STORE_KEY)
    try:
        data = json.loads(raw or "[]")
    except ValueError:
        return []
    return data if isinstance(data, list) else []


async def _save_items(db: AsyncSession, items: list[dict[str, Any]]) -> None:
    from app.assistant import wa_flow as flow

    await flow._set_val(db, STORE_KEY, json.dumps(items[-MAX_KEEP:], ensure_ascii=False, default=str))


async def create_approval_request(
    db: AsyncSession,
    *,
    kind: str,
    customer_name: str,
    contact_id: str | None = None,
    summary: str,
    payload: dict[str, Any] | None = None,
    abo_action: str | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """Create (or deduplicate) a business workflow item awaiting owner approval."""
    items = await _load_items(db)
    idem = (idempotency_key or "").strip()
    if idem:
        for existing in items:
            if existing.get("idempotency_key") == idem and existing.get("state") in {
                "pending_owner_approval", "approved", "executing", "completed"
            }:
                return existing

    clean_kind = kind if kind in KIND_LABELS_BN else "complaint"
    resolved_action = abo_action if abo_action is not None else KIND_TO_ABO_ACTION.get(clean_kind)
    now = _now_iso()
    record: dict[str, Any] = {
        "id": str(uuid.uuid4())[:12],
        "kind": clean_kind,
        "kind_label": KIND_LABELS_BN[clean_kind],
        "state": "pending_owner_approval",
        "state_label": STATE_LABELS_BN["pending_owner_approval"],
        "customer_name": (customer_name or "গ্রাহক")[:120],
        "contact_id": str(contact_id or "")[:64],
        "summary": (summary or "")[:400],
        "payload": dict(payload or {}),
        "abo_action": resolved_action,
        "abo_result": None,
        "abo_text": "",
        "idempotency_key": idem or str(uuid.uuid4()),
        "created_at": now,
        "updated_at": now,
        "audit": [{"at": now, "from": "draft", "to": "pending_owner_approval", "note": "মালিকের অনুমোদনের জন্য তৈরি"}],
    }
    items.append(record)
    await _save_items(db, items)
    return record


async def list_approvals(db: AsyncSession, *, status: str | None = None, limit: int = 40) -> list[dict[str, Any]]:
    items = await _load_items(db)
    if status:
        items = [it for it in items if it.get("state") == status]
    return list(reversed(items))[:max(1, min(limit, 100))]


async def decide_approval(
    db: AsyncSession,
    approval_id: str,
    *,
    decision: str,
    note: str = "",
    execute_abo: bool = True,
) -> dict[str, Any]:
    """Approve or reject a pending business request with strict state validation and honest ABO verification."""
    items = await _load_items(db)
    target = next((it for it in items if it.get("id") == approval_id), None)
    if not target:
        return {"ok": False, "error": "not_found", "message": "অনুরোধটি পাওয়া যায়নি।"}

    cur = str(target.get("state") or "")
    dec = (decision or "").strip().lower()
    if dec not in ("approve", "reject"):
        return {"ok": False, "error": "invalid_decision", "message": "সিদ্ধান্ত সঠিক নয়।"}

    now = _now_iso()
    if dec == "reject":
        if not can_transition(cur, "rejected"):
            return {"ok": False, "error": "already_decided", "message": f"এই অনুরোধে আগেই সিদ্ধান্ত হয়েছে ({STATE_LABELS_BN.get(cur, cur)})।", "item": target}
        target["state"] = "rejected"
        target["state_label"] = STATE_LABELS_BN["rejected"]
        target["updated_at"] = now
        target.setdefault("audit", []).append({"at": now, "from": cur, "to": "rejected", "note": (note or "মালিক বাতিল করেছেন")[:200]})
        await _save_items(db, items)
        await db.commit()
        return {"ok": True, "item": target, "message": "অনুরোধটি বাতিল করা হয়েছে।"}

    # Approve path
    if not can_transition(cur, "approved"):
        return {"ok": False, "error": "already_decided", "message": f"এই অনুরোধে আগেই সিদ্ধান্ত হয়েছে ({STATE_LABELS_BN.get(cur, cur)})।", "item": target}

    target["state"] = "approved"
    target["state_label"] = STATE_LABELS_BN["approved"]
    target["updated_at"] = now
    target.setdefault("audit", []).append({"at": now, "from": cur, "to": "approved", "note": (note or "মালিক অনুমোদন দিয়েছেন")[:200]})

    abo_action = target.get("abo_action")
    if execute_abo and abo_action:
        target["state"] = "executing"
        target["state_label"] = STATE_LABELS_BN["executing"]
        target.setdefault("audit", []).append({"at": _now_iso(), "from": "approved", "to": "executing", "note": f"abo_link.act({abo_action})"})
        res = await abo_link.act(db, str(abo_action), dict(target.get("payload") or {}))
        res_code = str(res.get("result") or "failed")
        res_text = str(res.get("text") or "")
        target["abo_result"] = res_code
        target["abo_text"] = res_text
        if res_code == "ok":
            target["state"] = "completed"
            target["state_label"] = STATE_LABELS_BN["completed"]
            target.setdefault("audit", []).append({"at": _now_iso(), "from": "executing", "to": "completed", "note": "ABO নিশ্চিত করেছে"})
            msg = "অনুমোদন ও ABO-তে কাজ সম্পন্ন হয়েছে ✓"
        else:
            # Rule 5: NEVER claim completed when ABO did not confirm ok
            target["state"] = "failed"
            target["state_label"] = STATE_LABELS_BN["failed"]
            target.setdefault("audit", []).append({"at": _now_iso(), "from": "executing", "to": "failed", "note": f"ABO: {res_code} ({res_text})"})
            msg = f"অনুমোদিত হয়েছে, তবে ABO-তে পাঠানো যায়নি: {res_text or res_code}"
    else:
        msg = "অনুমোদন সংরক্ষিত হয়েছে (ম্যানুয়াল ভেরিফিকেশন/রিফান্ডের জন্য প্রস্তুত)।"

    target["updated_at"] = _now_iso()
    await _save_items(db, items)
    await db.commit()
    return {"ok": True, "item": target, "message": msg}
