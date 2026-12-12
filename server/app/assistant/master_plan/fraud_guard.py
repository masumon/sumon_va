"""Plan §14 — fraud traps, the Coexistence window, and flood guards.

wa_payments.py already keeps the bKash/Nagad verification ledger. This
module is the checking layer in front of it:

* check_payment_claim(): a "I paid you" screenshot/claim is believed only
  when the *real* bank/MFS SMS ledger contains the same TrxID + amount,
  and that TrxID was never used before (duplicate = fraud signal). Vision
  reads the screenshot (ai_routing vision_ocr); this function does the
  part that must never be left to an AI: exact matching.
* window_state(): Coexistence trap #131047 (§14.2) — replying from the
  phone app does NOT extend Meta's 24h window; only the customer's last
  *inbound* message counts. Past 24h: template fallback or owner alert,
  never a free-text attempt that will fail.
* LoopGuard / stale_flood(): bot-to-bot ping-pong (#131056), duplicate
  wamid suppression, and the 20-minute stale-offline rule (§14.3): after
  a long outage, queued messages are shown to the owner, not auto-fired.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

_TRX = re.compile(r"(?i)\b(?:trx(?:id)?|txn|transaction)[\s#:-]*([A-Za-z0-9]{8,14})\b")
_AMOUNT = re.compile(r"(?:৳|tk\.?|bdt|টাকা)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:টাকা|tk|bdt)", re.I)


def extract_trxid(text: str | None) -> str | None:
    m = _TRX.search(text or "")
    return m.group(1).upper() if m else None


def extract_amount(text: str | None) -> float | None:
    m = _AMOUNT.search((text or "").replace(",", ""))
    if not m:
        return None
    try:
        return float(m.group(1) or m.group(2))
    except (TypeError, ValueError):
        return None


def check_payment_claim(claim_text: str, sms_ledger: list[dict[str, Any]],
                        used_trxids: set[str] | None = None) -> dict[str, Any]:
    """Verdict for a payment claim against the phone's real SMS ledger.

    sms_ledger entries: {"trxid": ..., "amount": ..., "kind": "credit"}.
    verdicts: verified / duplicate / amount_mismatch / not_found / unparsable.
    The secretary may only *say* "payment received" on `verified`.
    """
    trxid = extract_trxid(claim_text)
    amount = extract_amount(claim_text)
    if not trxid:
        return {"verdict": "unparsable", "trxid": None, "amount": amount,
                "note": "স্ক্রিনশট/দাবিতে কোনো TrxID পড়া যায়নি — আসল প্রমাণ চাইতে হবে"}
    if used_trxids and trxid in used_trxids:
        return {"verdict": "duplicate", "trxid": trxid, "amount": amount,
                "note": "এই TrxID আগেই ব্যবহৃত হয়েছে — ভুয়া/সন্দেহজনক"}
    for row in sms_ledger:
        if str(row.get("trxid") or "").upper() == trxid and row.get("kind", "credit") == "credit":
            real = row.get("amount")
            if amount is not None and real is not None and abs(float(real) - amount) > 0.5:
                return {"verdict": "amount_mismatch", "trxid": trxid, "amount": amount,
                        "note": f"TrxID মিললেও টাকার অঙ্ক মিলছে না (SMS-এ {real})"}
            return {"verdict": "verified", "trxid": trxid, "amount": amount if amount is not None else real,
                    "note": "আসল SMS লেজারের সঙ্গে মিলেছে"}
    return {"verdict": "not_found", "trxid": trxid, "amount": amount,
            "note": "এই TrxID-এর কোনো আসল ব্যাংক/MFS SMS ফোনে নেই — সন্দেহজনক"}


WINDOW = timedelta(hours=24)


def window_state(last_inbound_at: datetime | None, now: datetime) -> dict[str, Any]:
    """§14.2 (#131047) — the 24h customer-service window, from the
    customer's last inbound message only (owner's phone replies don't count)."""
    if last_inbound_at is None:
        return {"open": False, "action": "template_or_alert", "remaining_min": 0}
    remaining = (last_inbound_at + WINDOW) - now
    if remaining.total_seconds() <= 0:
        return {"open": False, "action": "template_or_alert", "remaining_min": 0}
    return {"open": True, "action": "free_text", "remaining_min": int(remaining.total_seconds() // 60)}


class LoopGuard:
    """§14.3 — stop bot-to-bot ping-pong and duplicate deliveries."""

    def __init__(self, max_auto_replies: int = 6, dedupe_seconds: float = 2.0) -> None:
        self.max_auto_replies = max_auto_replies
        self.dedupe_seconds = dedupe_seconds
        self._seen: dict[str, float] = {}
        self._streak: dict[str, int] = {}

    def is_duplicate(self, wamid: str | None, at_ts: float) -> bool:
        if not wamid:
            return False
        last = self._seen.get(wamid)
        self._seen[wamid] = at_ts
        return last is not None and (at_ts - last) <= self.dedupe_seconds

    def note_exchange(self, contact_key: str, *, similar: bool) -> bool:
        """Count near-identical back-and-forth; True = stop auto-replying."""
        self._streak[contact_key] = self._streak.get(contact_key, 0) + 1 if similar else 0
        return self._streak[contact_key] >= self.max_auto_replies


def stale_flood(queued: list[dict[str, Any]], down_since: datetime | None, now: datetime,
                threshold_minutes: int = 20) -> dict[str, Any]:
    """§14.3 — after >20 min down, don't storm out auto-replies on restart."""
    if down_since and (now - down_since) > timedelta(minutes=threshold_minutes) and queued:
        return {"hold_for_owner": True, "count": len(queued),
                "note": "অনেকক্ষণ বন্ধ ছিল — জমে থাকা বার্তা মালিককে সাজিয়ে দেখাতে হবে, একসাথে নিজে উত্তর নয়"}
    return {"hold_for_owner": False, "count": len(queued), "note": ""}
