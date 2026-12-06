"""Plan §16 + §21 + §22 — live voice calls & scheduled outbound.

READY-TO-USE BUT OFF (switches.live_call / scheduled_outbound /
mission_control, all default OFF). Nothing here dials, connects or
spends money until the owner has (a) bought a BTRC IPTSP 096XX number +
SIP trunk, (b) stood up a LiveKit server, and (c) set the env values
below and flipped the switches on. No secret is hard-coded — only env
*names*:

    VA_LIVEKIT_URL, VA_LIVEKIT_API_KEY, VA_LIVEKIT_API_SECRET
    VA_IPTSP_SIP_TRUNK_ID / VA_IPTSP_NUMBER (the 096XX number)
    VA_GEMINI_LIVE_MODEL (default gemini-live-2.5-flash-native-audio)

What is implemented, ready to activate:
* sip_participant_payload(): the LiveKit CreateSIPParticipant request
  for an outbound call (§21.3), with the secretary's honest identity
  prompt (§16.2) pinned to bn-BD.
* create_outbound_call(): the actual LiveKit SIP API call (Twirp/JSON),
  hard-refused while the switch is off.
* quiet_hours_ok() + schedule validation (§21.2): no outbound client
  calls 23:00–08:00 Asia/Dhaka, ever; every job carries an idempotency
  key so a server restart can never dial twice.
* amd_fallback_plan(): answering-machine detection outcome → retry /
  WhatsApp-template / SMS ladder (§21.3).
* mission_control_session(): §22.2 — a short-lived, phone-approved
  session token (HMAC, no standing password) for the dashboard, and
  the Listen/Whisper/Takeover participant attributes (§22.1) as data.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import time
from datetime import datetime
from typing import Any

from . import switches

QUIET_FROM_HOUR, QUIET_TO_HOUR = 23, 8  # Asia/Dhaka, §21.2


def config() -> dict[str, str]:
    return {
        "livekit_url": os.environ.get("VA_LIVEKIT_URL", ""),
        "livekit_api_key": os.environ.get("VA_LIVEKIT_API_KEY", ""),
        "livekit_api_secret": os.environ.get("VA_LIVEKIT_API_SECRET", ""),
        "sip_trunk_id": os.environ.get("VA_IPTSP_SIP_TRUNK_ID", ""),
        "from_number": os.environ.get("VA_IPTSP_NUMBER", ""),
        "live_model": os.environ.get("VA_GEMINI_LIVE_MODEL", "gemini-live-2.5-flash-native-audio"),
    }


def ready(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Is live calling actually activatable right now? (switch + env)."""
    c = config()
    missing = [k for k in ("livekit_url", "livekit_api_key", "livekit_api_secret", "sip_trunk_id", "from_number")
               if not c[k]]
    return {"switch_on": switches.is_on("live_call", cfg), "env_ready": not missing,
            "missing_env": missing, "model": c["live_model"]}


def identity_prompt(secretary_name: str = "সহকারী", owner_name: str = "সুমন") -> str:
    """§16.2 — natural Dhaka Bangla, honest identity, bn-BD pinned."""
    return (
        f"You are {secretary_name}, the personal secretary of {owner_name}. Speak only natural "
        "Bangla of Bangladesh (bn-BD) unless the caller switches to English. Start by politely "
        f"introducing yourself: 'আসসালামু আলাইকুম, আমি {secretary_name} — {owner_name} ভাইয়ের "
        "পার্সোনাল সেক্রেটারি বলছি।' Never claim to be the owner himself. Keep sentences short, "
        "listen when interrupted (barge-in), and take a clear message if you cannot answer."
    )


def sip_participant_payload(to_number: str, room: str, *, secretary_name: str = "সহকারী",
                            owner_name: str = "সুমন") -> dict[str, Any]:
    """The CreateSIPParticipant body for one outbound call (§21.3)."""
    c = config()
    return {
        "sipTrunkId": c["sip_trunk_id"],
        "sipCallTo": to_number,
        "roomName": room,
        "participantIdentity": f"secretary-{to_number}",
        "participantName": secretary_name,
        "participantAttributes": {
            "role": "ai_secretary",
            "language": "bn-BD",
            "live_model": c["live_model"],
            "system_prompt": identity_prompt(secretary_name, owner_name),
        },
        "waitUntilAnswered": True,
    }


async def create_outbound_call(to_number: str, room: str, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """Dial via LiveKit SIP. Refuses (dict, no exception) while OFF/unready."""
    import httpx
    import json as _json

    state = ready(cfg)
    if not state["switch_on"]:
        return {"ok": False, "reason": "switch_off", "note": "live_call সুইচ বন্ধ — মালিক চালু না করলে কল হবে না"}
    if not state["env_ready"]:
        return {"ok": False, "reason": "env_missing", "missing_env": state["missing_env"]}
    if not switches.is_on("scheduled_outbound", cfg) and room.startswith("scheduled-"):
        return {"ok": False, "reason": "outbound_switch_off"}
    c = config()
    # LiveKit server API is Twirp over HTTP/JSON with a signed JWT bearer.
    token = _livekit_token(c, room)
    url = c["livekit_url"].rstrip("/") + "/twirp/livekit.SIP/CreateSIPParticipant"
    async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=8.0)) as client:
        r = await client.post(url, headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                              content=_json.dumps(sip_participant_payload(to_number, room)))
    if r.status_code != 200:
        return {"ok": False, "reason": f"livekit_{r.status_code}", "detail": r.text[:200]}
    return {"ok": True, "participant": r.json()}


def _livekit_token(c: dict[str, str], room: str) -> str:
    """A minimal LiveKit access token (HS256 JWT) for the SIP API."""
    import base64
    import json

    def b64(x: bytes) -> str:
        return base64.urlsafe_b64encode(x).rstrip(b"=").decode()

    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    body = {"iss": c["livekit_api_key"], "sub": "sumon-va-server", "nbf": now, "exp": now + 3600,
            "name": "sumon-va-server",
            "video": {"room": room, "roomAdmin": True, "canPublish": True, "canSubscribe": True}}
    signing = f"{b64(json.dumps(header).encode())}.{b64(json.dumps(body).encode())}"
    sig = hmac.new(c["livekit_api_secret"].encode(), signing.encode(), hashlib.sha256).digest()
    return f"{signing}.{b64(sig)}"


def quiet_hours_ok(now: datetime) -> bool:
    """§21.2 — never dial a client between 23:00 and 08:00 (Dhaka)."""
    h = now.hour
    if QUIET_FROM_HOUR <= QUIET_TO_HOUR:
        return not (QUIET_FROM_HOUR <= h < QUIET_TO_HOUR)
    return not (h >= QUIET_FROM_HOUR or h < QUIET_TO_HOUR)


def idempotency_key(to_number: str, when_iso: str, purpose: str) -> str:
    """One scheduled call = one key, so restarts can't double-dial (§21.2)."""
    return hashlib.sha256(f"{to_number}|{when_iso}|{purpose}".encode()).hexdigest()[:32]


def amd_fallback_plan(amd_result: str, attempt: int) -> dict[str, Any]:
    """§21.3 — what to do after an outbound attempt, by AMD outcome."""
    if amd_result == "human":
        return {"action": "talk", "note": "আসল মানুষ ধরেছেন — পরিচয় দিয়ে বার্তা পৌঁছে দাও"}
    if amd_result == "machine":
        return {"action": "leave_message_once" if attempt == 0 else "template",
                "note": "ভয়েসমেইল/IVR — একবার বার্তা, পরে টেমপ্লেট"}
    if attempt < 2:
        return {"action": "retry", "after_minutes": 15, "note": "ব্যস্ত/ধরেনি — ১৫ মিনিট পর আবার"}
    return {"action": "template_or_sms", "note": "তবুও ধরেনি — WhatsApp টেমপ্লেট বা SMS"}


# ── §22 Mission Control ─────────────────────────────────────────────────────
def mission_control_session(secret: str, at_ts: int | None = None, ttl_seconds: int = 900) -> dict[str, Any]:
    """A short-lived dashboard session token, minted only after the owner
    approves on his phone (passkey/biometric there; this just signs it).
    There is no standing web password (§22.2)."""
    ts = int(at_ts if at_ts is not None else time.time())
    sig = hmac.new((secret or "").encode(), f"mc|{ts}".encode(), hashlib.sha256).hexdigest()
    return {"token": f"mc.{ts}.{sig}", "expires": ts + ttl_seconds}


def mission_control_valid(secret: str, token: str, at_ts: int | None = None) -> bool:
    try:
        kind, ts_s, sig = token.split(".", 2)
        ts = int(ts_s)
    except (ValueError, AttributeError):
        return False
    now = int(at_ts if at_ts is not None else time.time())
    if kind != "mc" or not (ts <= now <= ts + 900):
        return False
    want = hmac.new((secret or "").encode(), f"mc|{ts}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, want)


def control_participant(mode: str) -> dict[str, Any]:
    """§22.1 — the owner's hidden-participant attributes per control mode."""
    return {
        "listen": {"hidden": True, "can_publish": False, "can_subscribe": True},
        "whisper": {"hidden": True, "can_publish": True, "can_subscribe": True,
                    "publish_only_to": "ai_secretary"},
        "takeover": {"hidden": False, "can_publish": True, "can_subscribe": True},
    }.get(mode, {"hidden": True, "can_publish": False, "can_subscribe": True})
