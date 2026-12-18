"""API routes for optional GAP-06 Gemini 4 Live full-duplex voice relay."""
from __future__ import annotations

import secrets
import time

from fastapi import APIRouter, Depends, WebSocket
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import gemini_live
from app.core.database import AsyncSessionLocal, get_db
from app.core.device_auth import device_from_token, is_device_token, owner_or_device
from app.core.security import decode_token
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["gemini-live"])

# Short-lived, single-use WS tickets so the long-lived device token never enters JavaScript.
_TICKETS: dict[str, float] = {}
_TICKET_TTL_SEC = 60.0


def mint_ws_ticket() -> tuple[str, int]:
    now = time.monotonic()
    expired = [k for k, exp in _TICKETS.items() if exp <= now]
    for k in expired:
        _TICKETS.pop(k, None)
    ticket = "lvt_" + secrets.token_urlsafe(24)
    _TICKETS[ticket] = now + _TICKET_TTL_SEC
    return ticket, int(_TICKET_TTL_SEC)


def consume_ws_ticket(ticket: str) -> bool:
    exp = _TICKETS.pop(ticket, None)
    return exp is not None and exp > time.monotonic()


@router.get("/admin/wa/live-voice/status", response_model=ApiResponse)
async def live_voice_status(_a: str = Depends(owner_or_device("wa.manage")), db: AsyncSession = Depends(get_db)):
    """Check whether Gemini 4 Live real-time voice is ready (never exposes the API key)."""
    return ApiResponse(data=await gemini_live.status_info(db))


@router.post("/admin/wa/live-voice/ticket", response_model=ApiResponse)
async def live_voice_ticket(_a: str = Depends(owner_or_device("wa.manage"))):
    """Issue a 60-second single-use ticket for opening the Gemini Live WebSocket securely."""
    ticket, expires_in = mint_ws_ticket()
    return ApiResponse(data={"ticket": ticket, "expires_in": expires_in})


async def _verify_ws_token(db: AsyncSession, token: str) -> bool:
    """Accept a single-use WS ticket (`lvt_...`), paired-device token (`dvc_...`), or valid admin JWT."""
    if not token:
        return False
    if token.startswith("lvt_"):
        return consume_ws_ticket(token)
    if is_device_token(token):
        return (await device_from_token(db, token)) is not None
    try:
        payload = decode_token(token)
        return bool(payload and payload.get("sub"))
    except Exception:  # noqa: BLE001
        return False


@router.websocket("/admin/wa/live-voice/ws")
async def live_voice_ws(ws: WebSocket):
    """Full-duplex WebSocket relay for Gemini 4 Live voice (requires verified owner/device token)."""
    token = (ws.query_params.get("token") or "").strip()
    auth_hdr = (ws.headers.get("authorization") or "").strip()
    if auth_hdr.lower().startswith("bearer "):
        token = auth_hdr[7:].strip() or token

    async with AsyncSessionLocal() as db:
        if not await _verify_ws_token(db, token):
            await ws.close(code=4401)
            return
        await ws.accept()
        key = await gemini_live.get_gemini_key(db)
        if not key:
            await ws.send_json({"type": "error", "code": "no_key", "message": "Gemini API Key সেট করা নেই — সাধারণ ভয়েস ব্যবহার করুন।"})
            await ws.close(code=4404)
            return
        system_prompt = await gemini_live.build_owner_system_prompt(db)
        voice_name = (ws.query_params.get("voice") or "Aoede").strip()[:40]

    await gemini_live.relay_session(ws, api_key=key, system_prompt=system_prompt, voice_name=voice_name)
