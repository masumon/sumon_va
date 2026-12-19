"""PC link: the owner's own computer ("💻 আমার পিসি") talks to SUMONIX.

How it works (no new tables):
* The PC pairs once with an 8-letter code the owner makes in the app. It gets a `pcl_` token; only its SHA-256 is
  stored, in `inbox_devices` with meta {"kind": "pc"}. A `pcl_` token is NOT a phone token: it can never call the
  phone's APIs (owner_or_device / current_device only accept `dvc_`), it can only open the PC link below.
* The PC dials OUT to `WS /pc/link` and keeps the socket open. One server worker (render.yaml --workers 1), so a
  plain in-memory map of who is online is enough.
* Commands for the PC go into `inbox_commands` (kind "pc", device_id = the PC). If the PC is off they wait and are
  sent the moment it comes back. Phones never see them: their poll only takes their own or broadcast commands.
* Live screen, files and the work log go DIRECT from the app to the PC's own panel (its tunnel URL). For that the app
  asks here for a 60-second single-use ticket; the server sends only the ticket's SHA-256 to the PC over the link,
  so no shared secret exists anywhere and a database leak cannot open the PC.
"""
from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.routes.wa_assistant import OWNER, _audit
from app.core.database import AsyncSessionLocal, get_db
from app.core.device_auth import hash_token, is_pc, owner_or_device
from app.core.rate_limit import rate_limit
from app.models.wa import InboxCommand, InboxDevice, InboxPairCode
from app.schemas.schemas import ApiResponse

log = logging.getLogger(__name__)
router = APIRouter(tags=["pc-link"])

PC_PREFIX = "pcl_"
PC_KIND = "pc"
CMD_KIND = "pc"
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
TICKET_TTL = 60
CMD_TTL = timedelta(days=2)  # a queued command older than this is dropped, not run late
# Only these may be queued for the PC. Anything that moves the mouse or types goes through the live screen instead.
ACTIONS = {"lock", "worklog_add", "worklog_update", "notify"}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(t: datetime) -> datetime:
    return t.replace(tzinfo=timezone.utc) if t.tzinfo is None else t


def _pair_hash(code: str) -> str:
    # A different hashing rule from the phone's codes, so a PC code can never pair a phone (and the other way round).
    return hash_token("PC:" + code.strip().upper())


is_pc_device = is_pc


# ── Who is online ──────────────────────────────────────────────────────────

class _Link:
    def __init__(self, ws: WebSocket, device_id: uuid.UUID):
        self.ws = ws
        self.device_id = device_id
        self.status: dict[str, Any] = {}
        self.since = time.time()
        self.seen = time.time()
        self.waiters: dict[str, asyncio.Future] = {}
        self.lock = asyncio.Lock()

    async def send(self, msg: dict[str, Any]) -> None:
        async with self.lock:
            await self.ws.send_json(msg)

    async def ask(self, msg: dict[str, Any], timeout: float = 6.0) -> dict[str, Any] | None:
        rid = msg.setdefault("id", secrets.token_hex(8))
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        self.waiters[rid] = fut
        try:
            await self.send(msg)
            return await asyncio.wait_for(fut, timeout)
        except (asyncio.TimeoutError, RuntimeError, WebSocketDisconnect):
            return None
        finally:
            self.waiters.pop(rid, None)


LINKS: dict[uuid.UUID, _Link] = {}


async def ask_pc_ai(system: str, user: str, timeout: float = 40.0) -> str:
    """Backup brain: when every SUMONIX AI fails, an online PC answers with its own AI keys.
    Words only (the PC runs no tool for it); '' when no PC is online or it cannot answer."""
    for link in list(LINKS.values()):
        r = await link.ask({"type": "ai", "system": system[:6000], "user": user[:8000]}, timeout=timeout)
        if r and r.get("ok") and isinstance(r.get("text"), str) and r["text"].strip():
            return r["text"].strip()
    return ""


async def _answer_pc_ai(link: _Link, msg: dict[str, Any]) -> None:
    """The PC's own AIs are all resting: SUMONIX answers (never sent back to the PC: allow_pc=False)."""
    from app.assistant import ai_hub
    text, ok = "", False
    try:
        async with AsyncSessionLocal() as db:
            text = await ai_hub.run(db, "chat", str(msg.get("system") or "")[:6000], str(msg.get("user") or "")[:8000],
                                    max_tokens=1024, allow_pc=False, allow_cache=False)
            ok = bool(text)
    except Exception as exc:  # noqa: BLE001 — a failed backup only means the PC tells the owner plainly
        log.info("pc ai backup failed: %s", exc)
    try:
        await link.send({"type": "reply", "id": msg.get("id"), "ok": ok, "text": text})
    except Exception:  # noqa: BLE001
        pass


async def _pc_from_token(db: AsyncSession, token: str) -> InboxDevice | None:
    if not token.startswith(PC_PREFIX):
        return None
    dev = (await db.execute(select(InboxDevice).where(InboxDevice.token_hash == hash_token(token),
                                                       InboxDevice.revoked_at.is_(None)))).scalar_one_or_none()
    return dev if is_pc_device(dev) else None


async def _pcs(db: AsyncSession) -> list[InboxDevice]:
    rows = (await db.execute(select(InboxDevice).where(InboxDevice.revoked_at.is_(None)).order_by(InboxDevice.paired_at))).scalars().all()
    return [d for d in rows if is_pc_device(d)]


async def _pick_pc(db: AsyncSession, device_id: str | None) -> InboxDevice:
    pcs = await _pcs(db)
    if device_id:
        pcs = [d for d in pcs if str(d.id) == device_id]
    if not pcs:
        raise HTTPException(status_code=404, detail="কোনো পিসি যুক্ত নেই")
    online = [d for d in pcs if d.id in LINKS]
    return (online or pcs)[0]


# ── Pairing ────────────────────────────────────────────────────────────────

@router.post("/admin/pc/pair-code", response_model=ApiResponse, dependencies=[Depends(rate_limit("pc-pair-code", 5, 600))])
async def pc_pair_code(db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Make a one-time 10-minute code that the PC types in to join."""
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
    db.add(InboxPairCode(code_hash=_pair_hash(code), admin_id=uuid.UUID(admin_id), expires_at=_now() + timedelta(minutes=10)))
    _audit(db, admin_id, "pc_pair_code")
    await db.commit()
    return ApiResponse(data={"code": code, "minutes": 10}, message="কোডটি পিসিতে লিখুন — ১০ মিনিট চলবে, একবারই")


class PcPairIn(BaseModel):
    code: str = Field(min_length=6, max_length=12)
    name: str = Field(default="আমার পিসি", max_length=80)
    app_version: str | None = Field(default=None, max_length=20)


@router.post("/pc/pair", dependencies=[Depends(rate_limit("pc-pair", 10, 600))])
async def pc_pair(body: PcPairIn, db: AsyncSession = Depends(get_db)):
    row = await db.get(InboxPairCode, _pair_hash(body.code))
    if not row or row.used_at or row.expires_at < _now():
        raise HTTPException(status_code=400, detail="code wrong or expired")
    token = PC_PREFIX + secrets.token_urlsafe(32)
    dev = InboxDevice(name=body.name.strip() or "আমার পিসি", admin_id=row.admin_id, token_hash=hash_token(token),
                      app_version=body.app_version, last_seen_at=_now(), meta={"kind": PC_KIND})
    row.used_at = _now()
    db.add(dev)
    await db.commit()
    return {"device_id": str(dev.id), "token": token}  # the only time the token is ever shown


# ── Queued commands ────────────────────────────────────────────────────────

def _cmd_msg(c: InboxCommand) -> dict[str, Any]:
    try:
        args = json.loads(c.body or "{}")
    except ValueError:
        args = {}
    return {"type": "cmd", "id": str(c.id), "action": c.target, "args": args}


async def _flush_pending(db: AsyncSession, link: _Link) -> int:
    rows = (await db.execute(select(InboxCommand).where(
        InboxCommand.kind == CMD_KIND, InboxCommand.device_id == link.device_id, InboxCommand.status == "pending",
    ).order_by(InboxCommand.created_at).limit(50))).scalars().all()
    sent = 0
    for c in rows:
        if c.created_at and _aware(_now()) - _aware(c.created_at) > CMD_TTL:
            c.status, c.error, c.done_at = "failed", "expired", _now()
            continue
        await link.send(_cmd_msg(c))
        sent += 1
    await db.commit()
    return sent


async def _ack(db: AsyncSession, link: _Link, msg: dict[str, Any]) -> None:
    try:
        cid = uuid.UUID(str(msg.get("id")))
    except ValueError:
        return
    c = await db.get(InboxCommand, cid)
    if not c or c.kind != CMD_KIND or c.device_id != link.device_id:
        return
    c.status = "done" if msg.get("ok") else "failed"
    c.error = (str(msg.get("error") or "")[:300]) or None
    c.done_at = _now()
    await db.commit()


async def _notify_owner(db: AsyncSession, text: str, open_path: str | None = None) -> None:
    """The PC speaks to the owner through the ONE SUMONIX Telegram bot (it never touches that bot itself).
    With `open_path` (e.g. "pc-approvals" for a new approval card) the phone also gets a notification
    through the existing alert queue; tapping it opens that page."""
    from app.assistant.channels import telegram, wake
    from app.assistant.channels.alerts import valid_open_path, with_open_marker

    await telegram.ensure_loaded(db)
    if telegram.configured() and telegram.owner_id():
        await telegram.send_text(telegram.owner_id(), ("💻 " + text.strip())[:3500])
    page = valid_open_path(open_path)
    if page:
        db.add(InboxCommand(device_id=None, kind="alert", target="p2", body=with_open_marker(("💻 " + text.strip())[:380], page)))
        await db.commit()
        wake.notify()


class PcCommandIn(BaseModel):
    action: str = Field(max_length=40)
    args: dict[str, Any] = Field(default_factory=dict)
    device_id: str | None = None


@router.post("/admin/pc/command", response_model=ApiResponse, dependencies=[Depends(rate_limit("pc-cmd", 60, 60))])
async def pc_command(body: PcCommandIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """Queue a command for the PC; it runs now if the PC is online, otherwise as soon as it comes back."""
    if body.action not in ACTIONS:
        raise HTTPException(status_code=400, detail="unknown action")
    raw = json.dumps(body.args, ensure_ascii=False)
    if len(raw) > 4000:
        raise HTTPException(status_code=400, detail="too large")
    pc = await _pick_pc(db, body.device_id)
    c = InboxCommand(device_id=pc.id, kind=CMD_KIND, target=body.action, body=raw, status="pending")
    db.add(c)
    _audit(db, admin_id, f"pc_command:{body.action}")
    await db.commit()
    link = LINKS.get(pc.id)
    if link:
        try:
            await link.send(_cmd_msg(c))
        except Exception:  # noqa: BLE001 — stays pending, goes on the next connect
            pass
    msg = "পিসিতে পাঠানো হয়েছে" if link else "পিসি এখন বন্ধ — চালু হলেই কাজটি হবে"
    return ApiResponse(data={"id": str(c.id), "queued": not link}, message=msg)


@router.get("/admin/pc/commands", response_model=ApiResponse)
async def pc_commands(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    rows = (await db.execute(select(InboxCommand).where(InboxCommand.kind == CMD_KIND)
                             .order_by(InboxCommand.created_at.desc()).limit(30))).scalars().all()
    return ApiResponse(data=[{"id": str(c.id), "action": c.target, "status": c.status, "error": c.error,
                              "created_at": c.created_at.isoformat() if c.created_at else None,
                              "done_at": c.done_at.isoformat() if c.done_at else None} for c in rows])


# ── Status + ticket for the direct live screen ─────────────────────────────

def _status_row(d: InboxDevice) -> dict[str, Any]:
    link = LINKS.get(d.id)
    st = dict(link.status) if link else {}
    return {"id": str(d.id), "name": d.name, "online": bool(link),
            "last_seen_at": d.last_seen_at.isoformat() if d.last_seen_at else None,
            "locked": st.get("locked"), "panel": bool(st.get("panel_url")), "info": {k: st.get(k) for k in ("cpu", "ram", "battery", "uptime", "user", "version") if k in st}}


@router.get("/admin/pc/status", response_model=ApiResponse)
async def pc_status(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    pcs = await _pcs(db)
    pending = {}
    if pcs:
        rows = (await db.execute(select(InboxCommand.device_id).where(InboxCommand.kind == CMD_KIND, InboxCommand.status == "pending"))).scalars().all()
        for did in rows:
            pending[did] = pending.get(did, 0) + 1
    return ApiResponse(data=[{**_status_row(d), "pending": pending.get(d.id, 0)} for d in pcs])


class TicketIn(BaseModel):
    device_id: str | None = None
    scope: str = Field(default="panel", pattern="^(panel|unlock)$")


@router.post("/admin/pc/ticket", response_model=ApiResponse, dependencies=[Depends(rate_limit("pc-ticket", 30, 60))])
async def pc_ticket(body: TicketIn, db: AsyncSession = Depends(get_db), admin_id: str = Depends(owner_or_device(OWNER))):
    """A 60-second single-use ticket the app trades at the PC's own panel for a short session."""
    pc = await _pick_pc(db, body.device_id)
    link = LINKS.get(pc.id)
    url = (link.status.get("panel_url") if link else "") or ""
    if not link or not url.startswith("https://"):
        raise HTTPException(status_code=409, detail="পিসি এখন অনলাইনে নেই")
    ticket = "pct_" + secrets.token_urlsafe(32)
    reply = await link.ask({"type": "ticket", "hash": hash_token(ticket), "ttl": TICKET_TTL, "scope": body.scope})
    if not reply or not reply.get("ok"):
        raise HTTPException(status_code=504, detail="পিসি সাড়া দিচ্ছে না")
    _audit(db, admin_id, f"pc_ticket:{body.scope}")
    await db.commit()
    return ApiResponse(data={"ticket": ticket, "url": url, "expires_in": TICKET_TTL})


# ── Telegram: /pc, /pc_screen, /pc_lock, /pc_tasks (owner's own bot only) ──

async def telegram_command(db: AsyncSession, cmd: str) -> str:
    pcs = await _pcs(db)
    if not pcs:
        return "কোনো পিসি যুক্ত নেই। অ্যাপের “আমার পিসি” থেকে কোড নিয়ে পিসিতে লিখুন।"
    pc = next((d for d in pcs if d.id in LINKS), pcs[0])
    link = LINKS.get(pc.id)
    if cmd == "/pc_lock":
        db.add(InboxCommand(device_id=pc.id, kind=CMD_KIND, target="lock", body="{}", status="pending"))
        await db.commit()
        if link:
            async with AsyncSessionLocal() as s2:
                await _flush_pending(s2, link)
            return "🔒 পিসি লক করা হচ্ছে।"
        return "পিসি এখন বন্ধ — চালু হলেই লক হবে।"
    if not link:
        seen = pc.last_seen_at.strftime("%d/%m %H:%M") if pc.last_seen_at else "কখনো না"
        return f"💻 পিসি বন্ধ বা অফলাইন। শেষ দেখা: {seen} (UTC)"
    if cmd == "/pc":
        st = link.status
        parts = ["💻 পিসি চালু আছে" + (" — তালা দেওয়া 🔒" if st.get("locked") else "")]
        for key, label in (("cpu", "CPU"), ("ram", "মেমরি"), ("battery", "ব্যাটারি")):
            if st.get(key) is not None:
                parts.append(f"{label}: {st[key]}%")
        return "\n".join(parts)
    if cmd == "/pc_tasks":
        r = await link.ask({"type": "tasks"}, timeout=10)
        tasks = (r or {}).get("tasks") if isinstance((r or {}).get("tasks"), list) else None
        if tasks is None:
            return "পিসি সাড়া দিল না — একটু পরে আবার চাপুন।"
        if not tasks:
            return "🗂 পিসিতে কোনো বাকি কাজ নেই।"
        return "🗂 পিসির বাকি কাজ:\n" + "\n".join(f"• {str(t.get('title', ''))[:90]}" for t in tasks[:15] if isinstance(t, dict))
    if cmd == "/pc_screen":
        r = await link.ask({"type": "screenshot"}, timeout=15)
        raw = (r or {}).get("jpg_b64")
        if not isinstance(raw, str) or len(raw) > 4_000_000:
            return "পর্দার ছবি আনা গেল না।"
        import base64

        from app.assistant.channels import telegram

        await telegram.ensure_loaded(db)
        ok = await telegram.send_document(telegram.owner_id(), "pc-screen.jpg", base64.b64decode(raw), caption="💻 পিসির পর্দা এখন")
        return "ছবি পাঠানো হলো।" if ok else "ছবি পাঠানো গেল না।"
    return "অজানা নির্দেশ"


# ── The PC's socket ────────────────────────────────────────────────────────

_STATUS_KEYS = {"locked", "panel_url", "cpu", "ram", "battery", "uptime", "user", "version"}


@router.websocket("/pc/link")
async def pc_link_ws(ws: WebSocket):
    auth = (ws.headers.get("authorization") or "").strip()
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    async with AsyncSessionLocal() as db:
        dev = await _pc_from_token(db, token)
        if not dev:
            await ws.close(code=4401)
            return
        dev.last_seen_at = _now()
        await db.commit()
        device_id = dev.id
    await ws.accept()
    old = LINKS.get(device_id)
    link = _Link(ws, device_id)
    LINKS[device_id] = link
    if old:
        try:
            await old.ws.close(code=4409)  # the newer connection wins
        except Exception:  # noqa: BLE001
            pass
    try:
        async with AsyncSessionLocal() as db:
            await _flush_pending(db, link)
        notes, window = 0, time.time()
        asks, ask_window = 0, time.time()
        while True:
            msg = await ws.receive_json()
            if not isinstance(msg, dict):
                continue
            link.seen = time.time()
            kind = msg.get("type")
            if kind == "ping":
                await link.send({"type": "pong"})
            elif kind in ("hello", "status"):
                st = msg.get("status") if isinstance(msg.get("status"), dict) else {}
                link.status.update({k: v for k, v in st.items() if k in _STATUS_KEYS and isinstance(v, (str, int, float, bool, type(None)))})
            elif kind == "reply":
                fut = link.waiters.get(str(msg.get("id")))
                if fut and not fut.done():
                    fut.set_result(msg)
            elif kind == "ai_ask" and msg.get("id"):
                if time.time() - ask_window > 3600:
                    asks, ask_window = 0, time.time()
                asks += 1
                if asks <= 60:  # backup only: a runaway PC cannot use up SUMONIX's AI
                    asyncio.create_task(_answer_pc_ai(link, msg))
                else:
                    await link.send({"type": "reply", "id": msg.get("id"), "ok": False, "text": ""})
            elif kind == "ack":
                async with AsyncSessionLocal() as db:
                    await _ack(db, link, msg)
            elif kind == "notify" and isinstance(msg.get("text"), str):
                if time.time() - window > 3600:
                    notes, window = 0, time.time()
                notes += 1
                if notes <= 30:  # a runaway PC cannot flood the owner's Telegram
                    async with AsyncSessionLocal() as db:
                        await _notify_owner(db, msg["text"], msg.get("open") if isinstance(msg.get("open"), str) else None)
    except (WebSocketDisconnect, RuntimeError, ValueError):
        pass
    except Exception:  # noqa: BLE001
        log.exception("pc link error")
    finally:
        if LINKS.get(device_id) is link:
            LINKS.pop(device_id, None)
            try:
                async with AsyncSessionLocal() as db:
                    d = await db.get(InboxDevice, device_id)
                    if d:
                        d.last_seen_at = _now()
                        await db.commit()
            except Exception:  # noqa: BLE001
                pass
