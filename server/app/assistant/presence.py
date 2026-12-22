"""Is the owner using the phone? The phone tells us (screen on/off, last touch, motion, an optional coarse position).

Used for two things only: a smarter automatic status while the owner has set none ("sleeping" when the phone has been
still and dark at night, "on the road" when the position moves), and a plain "active / idle" line on the dashboard.
Positions are rounded to ~1 km and only the last two are kept; nothing is shared with anybody.
"""
from __future__ import annotations

import copy
import json
import math
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

KEY = "owner_presence"
HOLDING_S = 90          # screen on + touched within 90 seconds = owner is holding & using the phone right now
ACTIVE_S = 300          # touched within 5 minutes = actively using the phone
STILL_S = 45 * 60       # no touch and no motion for 45 minutes = still
MOVE_KM, MOVE_WITHIN = 0.8, timedelta(minutes=25)
DHAKA = timezone(timedelta(hours=6))


def _km(a: tuple[float, float], b: tuple[float, float]) -> float:
    (la1, lo1), (la2, lo2) = a, b
    p = math.pi / 180
    h = math.sin((la2 - la1) * p / 2) ** 2 + math.cos(la1 * p) * math.cos(la2 * p) * math.sin((lo2 - lo1) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


async def record(db: AsyncSession, data: dict[str, Any]) -> None:
    from app.assistant import wa_flow

    now = datetime.now(timezone.utc)
    prev = await load(db)
    fixes = list(prev.get("fixes") or [])
    if data.get("lat") is not None and data.get("lng") is not None:
        fixes.append({"lat": round(float(data["lat"]), 2), "lng": round(float(data["lng"]), 2), "at": now.isoformat()})
    fixes = fixes[-2:]
    pos = prev.get("pos")  # ~100 m precision, used ONLY to match the owner's own saved places; never shown or shared
    if data.get("lat") is not None and data.get("lng") is not None:
        pos = {"lat": round(float(data["lat"]), 3), "lng": round(float(data["lng"]), 3), "at": now.isoformat()}
    out = {"at": now.isoformat(), "screen_on": bool(data.get("screen_on")), "touched_at": (now - timedelta(seconds=int(data.get("interacted_ago_s", 0)))).isoformat(),
           "moved_at": (now - timedelta(seconds=int(data["moved_ago_s"]))).isoformat() if data.get("moved_ago_s") is not None else prev.get("moved_at"), "fixes": fixes, "pos": pos}
    await wa_flow._set_val(db, KEY, json.dumps(out))
    await db.commit()


async def load(db: AsyncSession) -> dict[str, Any]:
    from app.assistant import wa_flow

    try:
        return json.loads(await wa_flow._get_val(db, KEY) or "{}")
    except ValueError:
        return {}


def _t(v: Any) -> datetime | None:
    try:
        return datetime.fromisoformat(v) if v else None
    except ValueError:
        return None


def state(p: dict[str, Any], now: datetime | None = None) -> str:
    """active | idle | still | moving | unknown. `still` = dark and motionless for a long time (probably resting)."""
    now = now or datetime.now(timezone.utc)
    seen, touched, moved = _t(p.get("at")), _t(p.get("touched_at")), _t(p.get("moved_at"))
    if not seen or now - seen > timedelta(minutes=30):
        return "unknown"  # the phone has not reported: never guess
    fx = p.get("fixes") or []
    if len(fx) == 2:
        a, b, ta, tb = (fx[0]["lat"], fx[0]["lng"]), (fx[1]["lat"], fx[1]["lng"]), _t(fx[0]["at"]), _t(fx[1]["at"])
        if ta and tb and tb - ta <= MOVE_WITHIN and now - tb <= MOVE_WITHIN and _km(a, b) >= MOVE_KM:
            return "moving"
    if p.get("screen_on") or (touched and (now - touched).total_seconds() <= ACTIVE_S):
        return "active"
    if (not touched or (now - touched).total_seconds() >= STILL_S) and (not moved or (now - moved).total_seconds() >= STILL_S):
        return "still"
    return "idle"


async def summary(db: AsyncSession) -> dict[str, Any]:
    p = await load(db)
    return {"state": state(p), "seen_at": p.get("at")}


async def apply(db: AsyncSession, cfg: dict[str, Any]) -> dict[str, Any]:
    """Give the status logic what the phone knows (a matched saved place, moving, resting at night) under cfg["_presence"].

    The owner's manual status and weekly schedule still win; wa_brain.current_status decides the order. Nothing is saved.
    """
    if not cfg.get("auto_presence", True) and not cfg.get("presence_draft_when_active", True):
        return cfg
    p = await load(db)
    out = copy.deepcopy(cfg)
    out["_presence"] = hint(p, cfg)
    return out


def is_owner_holding_phone(p: dict[str, Any], now: datetime | None = None, window_s: int = HOLDING_S) -> bool:
    """True when the phone reported recently, the screen is ON, and the owner touched it within `window_s` seconds."""
    now = now or datetime.now(timezone.utc)
    seen, touched = _t(p.get("at")), _t(p.get("touched_at"))
    if not seen or now - seen > timedelta(minutes=5):
        return False
    if not bool(p.get("screen_on")):
        return False
    return bool(touched and 0 <= (now - touched).total_seconds() <= window_s)


# Bangladesh (Dhaka/Sylhet) approximate daily prayer windows in local minutes from midnight.
# Only used when the owner is NOT holding the phone (idle/still) and has set no manual/schedule status.
_PRAYER_WINDOWS = (
    (4 * 60 + 50, 5 * 60 + 30),    # Fajr
    (13 * 60, 13 * 60 + 30),       # Dhuhr
    (16 * 60 + 15, 16 * 60 + 45),  # Asr
    (17 * 60 + 30, 18 * 60),       # Maghrib
    (19 * 60 + 45, 20 * 60 + 15),  # Isha
)


def _gps_for_prayer(p: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """Coarse GPS valid up to 24h for accurate local prayer times even while stationary indoors."""
    pos = p.get("pos") or ((p.get("fixes") or [])[-1] if p.get("fixes") else None)
    if not isinstance(pos, dict) or pos.get("lat") is None or pos.get("lng") is None:
        return None
    at = _t(pos.get("at"))
    if at and (now - at) > timedelta(hours=24):
        return None
    try:
        return {"lat": float(pos["lat"]), "lng": float(pos["lng"]), "at": pos.get("at")}
    except (TypeError, ValueError):
        return None


def _is_bd_prayer_time(local_dt: datetime, cfg: dict[str, Any] | None = None, gps: dict[str, Any] | None = None) -> bool:
    minute = local_dt.hour * 60 + local_dt.minute
    if local_dt.weekday() == 4 and (12 * 60 + 45) <= minute <= (14 * 60):
        return True  # Friday Jumma
    try:
        from app.assistant.master_plan import prayer
        city = str(((cfg or {}).get("master_plan") or {}).get("prayer_city") or "sylhet")
        lat = float(gps["lat"]) if gps and gps.get("lat") is not None else None
        lng = float(gps["lng"]) if gps and gps.get("lng") is not None else None
        return bool(prayer.current_period(local_dt, city=city, lat=lat, lng=lng).get("in_prayer"))
    except Exception:  # noqa: BLE001
        return any(a <= minute <= z for a, z in _PRAYER_WINDOWS)


def prayer_until(local_dt: datetime, cfg: dict[str, Any] | None = None, gps: dict[str, Any] | None = None) -> datetime | None:
    """Owner 2026-12-22: prayer lasts from the adhan until 30 minutes after it, by the live location's own times.
    The end of the current window (Asia/Dhaka, aware) — so "নামাজে আছেন, আনুমানিক ৪:০৩-এর পর ফ্রি" can be said."""
    minute = local_dt.hour * 60 + local_dt.minute
    if local_dt.weekday() == 4 and (12 * 60 + 45) <= minute <= (14 * 60):
        return local_dt.replace(hour=14, minute=0, second=0, microsecond=0)  # Friday Jumma (khutba + prayer)
    try:
        from app.assistant.master_plan import prayer
        city = str(((cfg or {}).get("master_plan") or {}).get("prayer_city") or "sylhet")
        lat = float(gps["lat"]) if gps and gps.get("lat") is not None else None
        lng = float(gps["lng"]) if gps and gps.get("lng") is not None else None
        info = prayer.current_period(local_dt, city=city, lat=lat, lng=lng)
        name = info.get("in_prayer")
        if not name:
            return None
        hh, mm = (int(x) for x in str(info["times"][name]).split(":"))
        return local_dt.replace(hour=hh, minute=mm, second=0, microsecond=0) + timedelta(minutes=30)
    except Exception:  # noqa: BLE001
        return None


def hint(p: dict[str, Any], cfg: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    from app.assistant import timectx

    now = now or datetime.now(timezone.utc)
    st = state(p, now)
    local_dt = now.astimezone(DHAKA)
    hour = local_dt.hour
    gps = _gps_for_prayer(p, now)
    if st == "moving":
        key = "driving"
    elif cfg.get("auto_prayer", True) and st in ("idle", "still", "unknown") and _is_bd_prayer_time(local_dt, cfg, gps):
        # Owner 2026-12-22: at the local prayer time the assistant says he is at prayer — also when the phone has not reported
        # lately ("unknown"). Only an owner actively using his phone, or one on the move, is not taken to be at prayer.
        key = "prayer"
    elif st == "still" and (hour >= 22 or hour < 6):
        key = "sleeping"
    elif st == "still" and 10 <= hour < 20:
        key = "busy"
    else:
        key = None
    end = prayer_until(local_dt, cfg, gps) if key == "prayer" else None
    return {
        "key": key,
        "until": end.isoformat() if end else "",
        "place": timectx.detect_place(cfg.get("places"), p.get("pos"), now),
        "holding_phone": is_owner_holding_phone(p, now),
        "gps": gps,
    }
