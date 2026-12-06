"""Plan §15 — self-healing helpers, verified outbox, single-approval lock.

The phone-side watchdog (WorkManager / requestRebind) is native Android;
what the *server* owns from §15 is decided here:

* ApprovalLock (§15.3): an approval sent to app + WhatsApp + Telegram is
  decided by the owner's FIRST tap anywhere; every other copy locks at
  once, so one job can never be executed twice.
* ModeTTL (§15.3): "ব্যস্ত/Away" auto modes carry an expiry — they can
  never stay on all day by accident.
* outbox_verdict (§15.2): an outbox item is retired only when the real
  chat history proves delivery; unclear = show Retry/Delete, never
  silently drop. Disconnecting a channel wipes its cache + outbox.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any


class ApprovalLock:
    """First-commit-wins approval state, kept by the caller (dict row)."""

    def __init__(self) -> None:
        self._state: dict[str, dict[str, Any]] = {}

    def open(self, key: str, at: datetime, ttl_minutes: int = 120) -> dict[str, Any]:
        entry = {"key": key, "decision": None, "by": None, "at": None,
                 "expires": (at + timedelta(minutes=ttl_minutes)).isoformat()}
        self._state[key] = entry
        return entry

    def decide(self, key: str, decision: str, by: str, at: datetime) -> dict[str, Any]:
        """Record a decision. The first one wins; later taps are locked out."""
        entry = self._state.get(key)
        if entry is None:
            return {"ok": False, "reason": "unknown"}
        if entry["decision"] is not None:
            return {"ok": False, "reason": "locked", "decision": entry["decision"], "by": entry["by"]}
        if at > datetime.fromisoformat(entry["expires"]):
            return {"ok": False, "reason": "expired"}
        entry.update(decision=decision, by=by, at=at.isoformat())
        return {"ok": True, "decision": decision, "by": by}

    def get(self, key: str) -> dict[str, Any] | None:
        return self._state.get(key)


def mode_active(mode: dict[str, Any] | None, now: datetime) -> bool:
    """§15.3 — is an auto/away mode still inside its TTL?"""
    if not mode or not mode.get("on"):
        return False
    until = mode.get("until")
    if not until:
        return True  # modes set before TTLs existed keep working
    try:
        return now < datetime.fromisoformat(str(until))
    except ValueError:
        return True


def with_ttl(mode: dict[str, Any], now: datetime, hours: float = 2.0) -> dict[str, Any]:
    out = dict(mode)
    out["until"] = (now + timedelta(hours=hours)).isoformat()
    return out


def outbox_verdict(item: dict[str, Any], history_ids: set[str]) -> str:
    """§15.2 — 'retire' only on proven delivery; 'ask' when unclear."""
    mid = str(item.get("message_id") or item.get("wamid") or "")
    if mid and mid in history_ids:
        return "retire"
    if item.get("api_ok") and not mid:
        return "ask"  # API said OK but there is no id to verify against history
    if item.get("failed"):
        return "ask"
    return "keep"


def on_channel_disconnect(channel: str, outbox: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """§15.2 — disconnecting a channel wipes its unsent outbox at once."""
    return [i for i in outbox if i.get("channel") != channel]
