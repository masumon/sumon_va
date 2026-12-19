"""Master Plan status — one read-only place where the app (and any future
AI agent) can see which plan pieces are on, off, or ready-but-waiting for
the owner's outside activation (096XX/LiveKit, Soniox/Sarvam, Mission
Control). Nothing here changes state; switches are set in the assistant
config (cfg["master_plan"]) or by env, per master_plan/switches.py.
"""
from __future__ import annotations

import os
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_config as wcfg
from app.assistant.master_plan import briefing, live_call, permission_matrix, prayer, switches
from app.core.database import get_db
from app.core.device_auth import owner_or_device
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["master-plan"])


# Path lives under /admin/wa/ on purpose: the phone bridge's path
# allow-list (VaBridgeModule.kt) already permits /admin/wa/*, so the app
# can read this status with no native change.
@router.get("/admin/wa/master-plan/status", response_model=ApiResponse)
async def master_plan_status(_a: str = Depends(owner_or_device("wa.manage")),
                             db: AsyncSession = Depends(get_db)):
    cfg = await wcfg.load_config(db, scope="app")
    from app.assistant import presence, wa_brain as brain
    try:
        cfg = await presence.apply(db, cfg)
    except Exception:  # noqa: BLE001
        pass

    now = brain.now_dhaka()
    call_secrets = await wcfg.get_call_secrets(db)
    # Soniox/Sarvam keys live only in the server env (audit §6.3): report their
    # *presence* (never the key) so a switch that is ON without a key honestly
    # reads as "not actually on" in the app, which renders these notes as-is.
    stt_keys = {"soniox": bool(os.environ.get("VA_SONIOX_API_KEY")), "sarvam": bool(os.environ.get("VA_SARVAM_API_KEY"))}
    switch_rows = switches.status(cfg)
    for s in switch_rows:
        if s["name"] == "soniox_stt" and s["on"] and not stt_keys["soniox"]:
            s["note"] += " — চাবি দেওয়া হয়নি, তাই এখনো চালু নয়"
        if s["name"] == "sarvam_stt" and s["on"] and not stt_keys["sarvam"]:
            s["note"] += " — চাবি দেওয়া হয়নি, তাই এখনো চালু নয়"
    return ApiResponse(data={
        "switches": switch_rows,
        "stt_keys": stt_keys,
        "permission_matrix": permission_matrix.MATRIX,
        "live_call": live_call.ready(cfg, call_secrets),
        # Round 2: the Brilliant call line is a pure server-side SIP trunk (LiveKit SIP registers with
        # Intercloud directly) — app_independent: the Brilliant app may stay closed, the phone may be off.
        "call_line": live_call.call_line_status(cfg, call_secrets),
        "prayer_today": prayer.current_period(
            now,
            str((cfg.get("master_plan") or {}).get("prayer_city") or "sylhet"),
            lat=prayer.coords_from_cfg(cfg)[0],
            lng=prayer.coords_from_cfg(cfg)[1],
        ),
        "identity": briefing.identity_line(cfg),
        "doc": "docs/MASTER_PLAN_IMPLEMENTATION.md",
    })


class CallLineIn(BaseModel):
    number: str = ""
    sip_server: str = ""
    sip_username: str = ""
    sip_password: str = ""       # stored ONLY in the encrypted call-secrets row, never in plain config
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""  # encrypted call-secrets row too


@router.put("/admin/wa/master-plan/call-line", response_model=ApiResponse)
async def save_call_line(body: CallLineIn, _a: str = Depends(owner_or_device("wa.manage")),
                         db: AsyncSession = Depends(get_db)):
    """Save the call settings from the app's কল সেটিং section. Plain fields go to cfg["call_line"]
    (both scopes, like the config route's mirror); the two passwords go to the encrypted secrets row."""
    plain = {"number": body.number.strip() or "+8809638652511", "sip_server": body.sip_server.strip(),
             "sip_username": body.sip_username.strip(), "livekit_url": body.livekit_url.strip(),
             "livekit_api_key": body.livekit_api_key.strip()}
    for scope in ("app", "web"):
        cur = await wcfg.load_config(db, force=True, scope=scope)
        merged_line = {**(cur.get("call_line") or {}), **{k: v for k, v in plain.items() if v or k in ("sip_server", "sip_username", "livekit_url", "livekit_api_key")}}
        await wcfg.save_config(db, {"call_line": merged_line}, scope=scope)
    await wcfg.save_call_secrets(db, {"sip_password": body.sip_password, "livekit_api_secret": body.livekit_api_secret})
    cfg = await wcfg.load_config(db, force=True, scope="app")
    return ApiResponse(data={"call_line": live_call.call_line_status(cfg, await wcfg.get_call_secrets(db))},
                       message="কল সেটিং সংরক্ষণ হয়েছে")


@router.post("/admin/wa/master-plan/call-line/connect", response_model=ApiResponse)
async def connect_call_line(_a: str = Depends(owner_or_device("wa.manage")),
                            db: AsyncSession = Depends(get_db)):
    """Create the server-side SIP trunks on LiveKit (the registration then lives on the server).
    Refuses politely — no exception — while the live_call switch is off or details are missing."""
    cfg = await wcfg.load_config(db, force=True, scope="app")
    res = await live_call.connect_trunk(cfg, await wcfg.get_call_secrets(db))
    if res.get("ok") and res.get("sip_trunk_id"):
        for scope in ("app", "web"):
            cur = await wcfg.load_config(db, force=True, scope=scope)
            await wcfg.save_config(db, {"call_line": {**(cur.get("call_line") or {}), "sip_trunk_id": res["sip_trunk_id"]}}, scope=scope)
    return ApiResponse(data=res, message="লাইন যুক্ত হয়েছে" if res.get("ok") else (res.get("note") or "লাইন যুক্ত হয়নি"))


class CallOutIn(BaseModel):
    to: str
    room: str = "manual-outbound"


@router.post("/admin/wa/master-plan/call-line/call", response_model=ApiResponse)
async def outbound_call(body: CallOutIn, _a: str = Depends(owner_or_device("wa.manage")),
                        db: AsyncSession = Depends(get_db)):
    """Trigger one outbound call through the saved Brilliant trunk. Inert while the switch is off
    or the SIP/LiveKit details are not configured — it refuses politely instead of dialling."""
    cfg = await wcfg.load_config(db, force=True, scope="app")
    res = await live_call.create_outbound_call(body.to.strip(), body.room.strip() or "manual-outbound",
                                               cfg, await wcfg.get_call_secrets(db))
    return ApiResponse(data=res, message="কল করা হয়েছে" if res.get("ok") else (res.get("note") or "কল হয়নি"))


@router.get("/admin/wa/master-plan/sent-audit", response_model=ApiResponse)
async def sent_audit(days: int = Query(default=7, ge=1, le=90),
                     _a: str = Depends(owner_or_device("wa.manage")),
                     db: AsyncSession = Depends(get_db)):
    """Plan §6.1 — "কী পাঠিয়েছে (৳০)": every outbound message the secretary
    sent, with its delivery status. All channels are free, so cost is ৳০;
    the field is returned explicitly so the screen can show it."""
    from app.assistant import privacy, wa_brain as brain
    from app.models.wa import WaContact, WaMessage

    from sqlalchemy import func, or_

    since = brain.now_dhaka() - timedelta(days=days)
    # Owner audit 2026-12-14: this list is "what the ASSISTANT sent". The owner's own messages
    # and calls (echoed from his phone, reason "owner"/"owner_voice") were mixed in, and "মোট"
    # was just the 200-row page size. Both fixed: owner rows are left out, total is a real count.
    mine = or_(WaMessage.reason.is_(None), WaMessage.reason.notin_(("owner", "owner_voice")))
    where = (WaMessage.direction == "out", WaMessage.created_at >= since, mine)
    rows = (await db.execute(
        select(WaMessage, WaContact)
        .join(WaContact, WaMessage.contact_id == WaContact.id)
        .where(*where)
        .order_by(WaMessage.created_at.desc()).limit(200))).all()
    real_total = int((await db.execute(select(func.count()).select_from(WaMessage).where(*where))).scalar() or 0)
    items, counts, by_path = [], {}, {}
    for m, c in rows:
        counts[m.status] = counts.get(m.status, 0) + 1
        path = send_path(m)
        by_path[path] = by_path.get(path, 0) + 1
        body_plain = privacy.unseal(m.body or "")
        items.append({"to": c.name or c.phone or "", "channel": m.channel, "status": m.status, "path": path,
                      "dup_skipped": bool((m.meta or {}).get("dup_of_recent")),
                      "at": m.created_at.isoformat() if m.created_at else "",
                      "preview": body_plain[:90], "cost_taka": 0})
    return ApiResponse(data={"days": days, "counts": counts, "by_path": by_path, "total": real_total, "shown": len(items), "items": items})


def send_path(m: object) -> str:
    """N5 single send ledger: which road one outgoing message took (or is taking).
    business = WhatsApp Business through the server · phone = the phone's own app (24-hour fallback,
    or a device channel like SMS) · other = Telegram / e-mail · none = not sent (draft, held, skipped)."""
    meta = getattr(m, "meta", None) or {}
    status = getattr(m, "status", "") or ""
    if meta.get("phone_fallback") or (getattr(m, "delivery", "") or "") == "device":
        return "phone" if status not in ("draft", "skipped", "cancelled") else "none"
    if status in ("draft", "skipped", "cancelled", "failed"):
        return "none"
    ch = (getattr(m, "channel", "") or "whatsapp").lower()
    if ch == "whatsapp":
        return "business"
    if ch in ("sms", "notif"):  # both go out through the phone itself
        return "phone"
    return "other"


@router.get("/admin/wa/master-plan/call-log", response_model=ApiResponse)
async def call_log(days: int = Query(default=30, ge=1, le=180),
                   _a: str = Depends(owner_or_device("wa.manage")),
                   db: AsyncSession = Depends(get_db)):
    """Plan §6.3 — missed-call verification + call-duration log: call events
    from the inbox (meta.call / missed-call bodies), with talk duration
    when the phone reported it (কথা: X মিনিট Y সেকেন্ড)."""
    from app.assistant import privacy, wa_brain as brain
    from app.models.wa import WaContact, WaMessage

    since = brain.now_dhaka() - timedelta(days=days)
    rows = (await db.execute(
        select(WaMessage, WaContact)
        .join(WaContact, WaMessage.contact_id == WaContact.id)
        .where(WaMessage.direction == "in", WaMessage.created_at >= since)
        .order_by(WaMessage.created_at.desc()).limit(500))).all()
    items = []
    for m, c in rows:
        meta = m.meta or {}
        body = privacy.unseal(m.body or "")
        is_call = bool(meta.get("call")) or "মিসড কল" in body or "missed call" in body.lower()
        if not is_call:
            continue
        dur = meta.get("duration_sec") or meta.get("duration") or 0
        try:
            dur = int(dur)
        except (TypeError, ValueError):
            dur = 0
        items.append({"name": c.name or c.phone or "", "channel": m.channel,
                      "at": m.created_at.isoformat() if m.created_at else "",
                      "missed": bool(meta.get("missed", "মিসড কল" in body or "missed" in body.lower())),
                      "duration_sec": dur,
                      "duration_text": f"কথা: {dur // 60} মিনিট {dur % 60} সেকেন্ড" if dur else ""})
        if len(items) >= 200:
            break
    return ApiResponse(data={"days": days, "total": len(items), "items": items})


@router.get("/admin/wa/master-plan/scheduled", response_model=ApiResponse)
async def list_scheduled(_a: str = Depends(owner_or_device("wa.manage")),
                         db: AsyncSession = Depends(get_db)):
    """Plan §21.4 — scheduled outbound calls & WhatsApp follow-ups pre-flight list."""
    from app.assistant.master_plan import outbound_jobs

    jobs = await outbound_jobs.list_jobs(db)
    return ApiResponse(data={"total": len(jobs), "items": jobs})


@router.delete("/admin/wa/master-plan/scheduled/{job_id}", response_model=ApiResponse)
async def cancel_scheduled(job_id: str, _a: str = Depends(owner_or_device("wa.manage")),
                           db: AsyncSession = Depends(get_db)):
    from app.assistant.master_plan import outbound_jobs

    ok = await outbound_jobs.cancel_job(db, job_id)
    return ApiResponse(data={"ok": ok}, message="বাতিল করা হয়েছে" if ok else "খুঁজে পাওয়া যায়নি")


@router.get("/admin/wa/master-plan/audit-chain", response_model=ApiResponse)
async def audit_chain_view(_a: str = Depends(owner_or_device("wa.manage")),
                           db: AsyncSession = Depends(get_db)):
    """Plan §19.4 — tamper-evident HMAC-SHA256 audit chain + verification."""
    from app.assistant.master_plan import outbound_jobs

    return ApiResponse(data=await outbound_jobs.read_audit(db))


@router.post("/admin/wa/master-plan/mission/session", response_model=ApiResponse)
async def mint_mission_session(_a: str = Depends(owner_or_device("wa.manage"))):
    """Plan §22.2 — phone-approved short-lived (15 min) Mission Control web session token (no standing password)."""
    from app.core.config import settings

    tok = live_call.mission_control_session(settings.SECRET_KEY)
    return ApiResponse(data={**tok, "control_modes": {m: live_call.control_participant(m) for m in ("listen", "whisper", "takeover")}},
                       message="১৫ মিনিটের নিরাপদ ওয়েব চাবি তৈরি হয়েছে")


@router.get("/admin/wa/master-plan/mission/overview", response_model=ApiResponse)
async def mission_overview(token: str = Query(default=""), db: AsyncSession = Depends(get_db)):
    """Plan §22 — authenticated ONLY by short-lived phone-approved `mc.` token for the separate web subdomain."""
    from fastapi import HTTPException
    from app.assistant.master_plan import outbound_jobs
    from app.core.config import settings

    if not token or not live_call.mission_control_valid(settings.SECRET_KEY, token):
        raise HTTPException(status_code=401, detail="চাবি সঠিক নয় বা মেয়াদ শেষ — ফোন থেকে নতুন চাবি নিন")
    cfg = await wcfg.load_config(db, scope="app")
    call_secrets = await wcfg.get_call_secrets(db)
    return ApiResponse(data={
        "identity": briefing.identity_line(cfg),
        "call_line": live_call.call_line_status(cfg, call_secrets),
        "scheduled": await outbound_jobs.list_jobs(db),
        "audit": await outbound_jobs.read_audit(db),
        "switches": switches.status(cfg),
    })
