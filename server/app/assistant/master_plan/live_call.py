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


def ready(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """Is live calling actually activatable right now? (switch + env/saved settings)."""
    c = effective_config(cfg, secrets)
    missing = [k for k in ("livekit_url", "livekit_api_key", "livekit_api_secret") if not c[k]]
    if not c["sip_trunk_id"] and not (c["sip_server"] and c["sip_username"] and c["sip_password"]):
        missing.append("sip_trunk_id")
    if not c["from_number"]:
        missing.append("from_number")
    master_ok = not bool(((cfg or {}).get("master_plan") or {}).get("emergency_stop"))
    sw = master_ok and switches.is_on("live_call", cfg)
    return {"switch_on": sw, "env_ready": not missing,
            "missing_env": missing, "model": c["live_model"]}


# ── Round 2: the owner's Brilliant line as a pure SERVER-SIDE SIP trunk ──────
# Design promise (owner's requirement): the LiveKit SIP service on the server registers with
# Brilliant/Intercloud's SIP server using the credentials the owner saved in the call settings.
# The line therefore lives on the server 24/7 — the Brilliant app may stay closed and the phone
# may be off; calls to the 09638 number still reach the server and the secretary answers them.

def effective_config(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, str]:
    """Env values (Round 1) merged with the owner's saved call settings (Round 2): cfg["call_line"]
    for the plain fields, the encrypted call secrets for the passwords. Saved settings win."""
    c = config()
    line = (cfg or {}).get("call_line") or {}
    sec = secrets or {}
    if line.get("livekit_url"):
        c["livekit_url"] = str(line["livekit_url"])
    if line.get("livekit_api_key"):
        c["livekit_api_key"] = str(line["livekit_api_key"])
    if sec.get("livekit_api_secret"):
        c["livekit_api_secret"] = str(sec["livekit_api_secret"])
    if line.get("sip_trunk_id"):
        c["sip_trunk_id"] = str(line["sip_trunk_id"])
    if line.get("number"):
        c["from_number"] = str(line["number"])
    c["sip_server"] = str(line.get("sip_server") or "")
    c["sip_username"] = str(line.get("sip_username") or "")
    c["sip_password"] = str(sec.get("sip_password") or "")
    c["number"] = str(line.get("number") or c["from_number"])
    return c


def call_line_status(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """Readiness of the owner's Brilliant call line, for the status endpoint and the app screen."""
    c = effective_config(cfg, secrets)
    missing = []
    if not c["number"]:
        missing.append("number")
    if not c["sip_server"]:
        missing.append("sip_server")
    if not c["sip_username"]:
        missing.append("sip_username")
    if not c["sip_password"]:
        missing.append("sip_password")
    if not c["livekit_url"]:
        missing.append("livekit_url")
    if not c["livekit_api_key"]:
        missing.append("livekit_api_key")
    if not c["livekit_api_secret"]:
        missing.append("livekit_api_secret")
    return {
        "number": c["number"],
        "number_set": bool(c["number"]),
        "sip_set": bool(c["sip_server"] and c["sip_username"] and c["sip_password"]),
        "livekit_set": bool(c["livekit_url"] and c["livekit_api_key"] and c["livekit_api_secret"]),
        "trunk_id": c["sip_trunk_id"],
        "trunk_connected": bool(c["sip_trunk_id"]),
        "switch_on": switches.is_on("live_call", cfg),
        "ready": not missing and switches.is_on("live_call", cfg),
        "missing": missing,
        "app_independent": True,
        "note_bn": "এই লাইনটি সহকারীর সিস্টেমে থাকে — Brilliant অ্যাপ বন্ধ থাকলেও, ফোন বন্ধ থাকলেও কল আসবে ও সহকারী ধরবে।",
    }


def _http_base_url(raw: str) -> str:
    """LiveKit URLs are often configured as wss:// or ws://; Twirp HTTP API requires https:// or http://."""
    u = (raw or "").strip().rstrip("/")
    if u.startswith("wss://"):
        return "https://" + u[6:]
    if u.startswith("ws://"):
        return "http://" + u[5:]
    return u


def outbound_trunk_payload(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """CreateSIPOutboundTrunk body. With auth credentials present, the LiveKit SIP service registers
    this trunk with Brilliant's SIP server and HOLDS that registration on the server — this is what
    makes the line app-independent (no Brilliant app, no phone in the loop)."""
    import json as _json
    c = effective_config(cfg, secrets)
    return {"trunk": {
        "name": f"brilliant-{c['number'] or 'line'}",
        "address": c["sip_server"],
        "numbers": [c["number"]] if c["number"] else [],
        "authUsername": c["sip_username"],
        "authPassword": c["sip_password"],
        "transport": "SIP_TRANSPORT_UDP",
        "metadata": _json.dumps({"provider": "brilliant-intercloud", "app_independent": "true"}),
    }}


def inbound_trunk_payload(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """CreateSIPInboundTrunk body for the same number, with the provider credentials the SIP
    service uses to authenticate/accept the provider's calls on the server side."""
    import json as _json
    c = effective_config(cfg, secrets)
    return {"trunk": {
        "name": f"brilliant-in-{c['number'] or 'line'}",
        "numbers": [c["number"]] if c["number"] else [],
        "allowedAddresses": [],
        "allowedNumbers": [],
        "authUsername": c["sip_username"],
        "authPassword": c["sip_password"],
        "metadata": _json.dumps({"provider": "brilliant-intercloud", "app_independent": "true"}),
    }}


def _livekit_sip_token(c: dict[str, str]) -> str:
    """Access token with SIP admin/call grants, for the SIP Twirp API."""
    import base64
    import json

    def b64(x: bytes) -> str:
        return base64.urlsafe_b64encode(x).rstrip(b"=").decode()

    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    body = {"iss": c["livekit_api_key"], "sub": "sumon-va-server", "nbf": now, "exp": now + 3600,
            "name": "sumon-va-server", "sip": {"call": True, "admin": True}}
    signing = f"{b64(json.dumps(header).encode())}.{b64(json.dumps(body).encode())}"
    sig = hmac.new(c["livekit_api_secret"].encode(), signing.encode(), hashlib.sha256).digest()
    return f"{signing}.{b64(sig)}"


async def _sip_api(c: dict[str, str], method: str, payload: dict[str, Any]) -> dict[str, Any]:
    import httpx
    import json as _json

    url = _http_base_url(c["livekit_url"]) + f"/twirp/livekit.SIP/{method}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=8.0)) as client:
            r = await client.post(url, headers={"Authorization": f"Bearer {_livekit_sip_token(c)}",
                                                "Content-Type": "application/json"},
                                  content=_json.dumps(payload))
    except httpx.HTTPError as exc:
        return {"ok": False, "reason": "livekit_network_error", "detail": str(exc)[:200]}
    if r.status_code != 200:
        return {"ok": False, "reason": f"livekit_{r.status_code}", "detail": r.text[:200]}
    return {"ok": True, "data": r.json()}


async def connect_trunk(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """Create the server-side trunks (outbound = holds the registration with Brilliant, inbound =
    receives the calls) and a dispatch rule that sends each inbound call to its own room, where the
    secretary agent answers. Refuses politely while the switch is off or details are missing.
    Returns the trunk ids so the caller can save them into cfg["call_line"]["sip_trunk_id"]."""
    state = call_line_status(cfg, secrets)
    if not state["switch_on"]:
        return {"ok": False, "reason": "switch_off", "note": "live_call সুইচ বন্ধ — মালিক চালু না করলে লাইন যুক্ত হবে না"}
    if state["missing"]:
        return {"ok": False, "reason": "details_missing", "missing": state["missing"]}
    c = effective_config(cfg, secrets)
    out = await _sip_api(c, "CreateSIPOutboundTrunk", outbound_trunk_payload(cfg, secrets))
    if not out["ok"]:
        return out
    trunk_id = str((out["data"] or {}).get("sipTrunkId") or "")
    inn = await _sip_api(c, "CreateSIPInboundTrunk", inbound_trunk_payload(cfg, secrets))
    if not inn["ok"]:
        return inn
    in_id = str((inn["data"] or {}).get("sipTrunkId") or "")
    rule = await _sip_api(c, "CreateSIPDispatchRule", {"dispatchRule": {
        "rule": {"dispatchRuleIndividual": {"roomPrefix": "call-"}},
        "name": "brilliant-inbound", "trunkIds": [in_id] if in_id else [],
        "roomConfig": {"agents": [{"agentName": "sumon-va-secretary"}]},
    }})
    if not rule["ok"]:
        return rule
    return {"ok": True, "sip_trunk_id": trunk_id, "inbound_trunk_id": in_id,
            "note": "লাইন সহকারীর সিস্টেমে যুক্ত — Brilliant অ্যাপ বন্ধ থাকলেও কল আসবে"}


def identity_prompt(secretary_name: str = "সহকারী", owner_name: str = "সুমন") -> str:
    """§16.2 — natural Dhaka Bangla, honest identity, bn-BD pinned."""
    owner_name = (owner_name or "সুমন").strip()
    if owner_name.endswith("ভাই") and len(owner_name) > 3:  # "সুমন ভাই" + "ভাইয়ের" must not become "সুমন ভাই ভাইয়ের"
        owner_name = owner_name[:-3].strip()
    return (
        f"You are {secretary_name}, the personal secretary of {owner_name}. Speak only natural "
        "Bangla of Bangladesh (bn-BD) unless the caller switches to English. Start by politely "
        f"introducing yourself: 'আসসালামু আলাইকুম, আমি {secretary_name} — {owner_name} ভাইয়ের "
        "পার্সোনাল সেক্রেটারি বলছি।' Never claim to be the owner himself. Keep sentences short, "
        "listen when interrupted (barge-in), and take a clear message if you cannot answer."
    )


def sip_participant_payload(to_number: str, room: str, *, secretary_name: str = "সহকারী",
                            owner_name: str = "সুমন", cfg: dict[str, Any] | None = None,
                            secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """The CreateSIPParticipant body for one outbound call (§21.3)."""
    c = effective_config(cfg, secrets)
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


async def create_outbound_call(to_number: str, room: str, cfg: dict[str, Any] | None = None,
                               secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """Dial via LiveKit SIP. Refuses (dict, no exception) while OFF/unready."""
    import httpx
    import json as _json

    state = ready(cfg, secrets)
    if not state["switch_on"]:
        return {"ok": False, "reason": "switch_off", "note": "live_call সুইচ বন্ধ — মালিক চালু না করলে কল হবে না"}
    if not state["env_ready"]:
        return {"ok": False, "reason": "env_missing", "missing_env": state["missing_env"]}
    if not switches.is_on("scheduled_outbound", cfg) and room.startswith("scheduled-"):
        return {"ok": False, "reason": "outbound_switch_off"}
    c = effective_config(cfg, secrets)
    # LiveKit server API is Twirp over HTTP/JSON with a signed JWT bearer (requires sip.call grant).
    token = _livekit_token(c, room)
    base_http = _http_base_url(c["livekit_url"])
    # Dispatch the AI secretary agent into the room before dialling so the callee never hears silence.
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0)) as client:
            await client.post(
                base_http + "/twirp/livekit.AgentDispatchService/CreateDispatch",
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                content=_json.dumps({"room": room, "agentName": "sumon-va-secretary",
                                     "metadata": _json.dumps({"to": to_number, "direction": "outbound"})}),
            )
    except httpx.HTTPError:
        pass
    url = base_http + "/twirp/livekit.SIP/CreateSIPParticipant"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=8.0)) as client:
            r = await client.post(url, headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                                  content=_json.dumps(sip_participant_payload(to_number, room, cfg=cfg, secrets=secrets)))
    except httpx.HTTPError as exc:
        return {"ok": False, "reason": "livekit_network_error", "detail": str(exc)[:200]}
    if r.status_code != 200:
        return {"ok": False, "reason": f"livekit_{r.status_code}", "detail": r.text[:200]}
    return {"ok": True, "participant": r.json()}


def _livekit_token(c: dict[str, str], room: str) -> str:
    """A minimal LiveKit access token (HS256 JWT) for the SIP API (includes both video and sip grants)."""
    import base64
    import json

    def b64(x: bytes) -> str:
        return base64.urlsafe_b64encode(x).rstrip(b"=").decode()

    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    body = {"iss": c["livekit_api_key"], "sub": "sumon-va-server", "nbf": now, "exp": now + 3600,
            "name": "sumon-va-server",
            "sip": {"call": True, "admin": True},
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
                "note": "ভয়েস বার্তা রেখে যাওয়ার ব্যবস্থা — একবার বার্তা, পরে তৈরি বার্তা"}
    if attempt < 2:
        return {"action": "retry", "after_minutes": 15, "note": "ব্যস্ত/ধরেনি — ১৫ মিনিট পর আবার"}
    return {"action": "template_or_sms", "note": "তবুও ধরেনি — WhatsApp তৈরি বার্তা বা SMS"}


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
