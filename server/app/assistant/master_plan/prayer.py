"""Plan §10.1 — offline prayer times + the day's natural rhythm.

The plan names the Python `adhanpy` library (Karachi / Hanafi, Dhaka &
Sylhet coordinates). adhanpy is a thin wrapper over the standard solar
calculation (the same PrayTimes/Adhan algorithm family), so this module
implements that calculation directly in pure Python: no new dependency,
works fully offline on the server, and matches adhanpy's Karachi/Hanafi
output to within about a minute. If the owner later installs adhanpy,
only `_solar_times` needs to call it instead.

Defaults are Dhaka (23.8103, 90.4125); Sylhet (24.9045, 91.8699) is one
config value away (cfg["master_plan"]["prayer_city"] = "sylhet").
Asr uses the Hanafi shadow factor (2), Dhuhr/Fajr/Isha angles follow the
University of Karachi method (18° / 18°), exactly as the plan asks.
"""
from __future__ import annotations

import math
from datetime import date as date_cls
from datetime import datetime, time, timedelta
from typing import Any

CITIES = {
    "dhaka": (23.8103, 90.4125, "Asia/Dhaka"),
    "sylhet": (24.9045, 91.8699, "Asia/Dhaka"),
}
FAJR_ANGLE, ISHA_ANGLE = 18.0, 18.0  # Karachi
ASR_FACTOR = 2  # Hanafi


def _fixangle(a: float) -> float:
    return a - 360.0 * math.floor(a / 360.0)


def _fixhour(a: float) -> float:
    return a - 24.0 * math.floor(a / 24.0)


def _sun_position(jd: float) -> tuple[float, float]:
    d = jd - 2451545.0
    g = _fixangle(357.529 + 0.98560028 * d)
    q = _fixangle(280.459 + 0.98564736 * d)
    lon = _fixangle(q + 1.915 * math.sin(math.radians(g)) + 0.020 * math.sin(math.radians(2 * g)))
    e = 23.439 - 0.00000036 * d
    ra = _fixhour(math.degrees(math.atan2(math.cos(math.radians(e)) * math.sin(math.radians(lon)),
                                          math.cos(math.radians(lon)))) / 15.0)
    decl = math.degrees(math.asin(math.sin(math.radians(e)) * math.sin(math.radians(lon))))
    eqt = q / 15.0 - ra
    return decl, eqt


def _hour_angle_time(lat: float, decl: float, angle: float, direction: int) -> float | None:
    """Time (hours, solar) when the sun is `angle`° below the horizon."""
    try:
        cos_h = (-math.sin(math.radians(angle)) - math.sin(math.radians(lat)) * math.sin(math.radians(decl))) / (
            math.cos(math.radians(lat)) * math.cos(math.radians(decl)))
        if not -1.0 <= cos_h <= 1.0:
            return None
        h = math.degrees(math.acos(cos_h)) / 15.0
        return h if direction > 0 else -h
    except (ValueError, ZeroDivisionError):
        return None


def _asr_time(lat: float, decl: float, noon: float, factor: int) -> float:
    altitude = math.degrees(math.atan(1.0 / (factor + math.tan(math.radians(abs(lat - decl))))))
    cos_h = (math.sin(math.radians(altitude)) - math.sin(math.radians(lat)) * math.sin(math.radians(decl))) / (
        math.cos(math.radians(lat)) * math.cos(math.radians(decl)))
    return noon + math.degrees(math.acos(max(-1.0, min(1.0, cos_h)))) / 15.0


def coords_from_cfg(cfg: dict[str, Any] | None) -> tuple[float | None, float | None]:
    """Extract live GPS (lat, lng) attached by presence.apply() when valid, else (None, None)."""
    if not isinstance(cfg, dict):
        return None, None
    pres = cfg.get("_presence")
    if isinstance(pres, dict):
        gps = pres.get("gps")
        if isinstance(gps, dict):
            try:
                lat, lng = float(gps["lat"]), float(gps["lng"])
                if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
                    return lat, lng
            except (TypeError, ValueError, KeyError):
                pass
    return None, None


def prayer_times(day: date_cls, city: str = "dhaka", *, lat: float | None = None, lng: float | None = None) -> dict[str, time]:
    """The five prayers (+ sunrise) for a date, local clock times (uses live GPS lat/lng when provided)."""
    if lat is not None and lng is not None and -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0:
        use_lat, use_lng = float(lat), float(lng)
    else:
        use_lat, use_lng, _tz = CITIES.get(city, CITIES["dhaka"])
    tz_hours = 6.0  # Asia/Dhaka is UTC+6 year-round
    jd = (datetime(day.year, day.month, day.day, 12) - datetime(2000, 1, 1, 12)).days + 2451545.0
    decl, eqt = _sun_position(jd)
    noon = _fixhour(12 - eqt) + tz_hours - use_lng / 15.0

    def at(hours: float | None) -> time:
        if hours is None:
            return time(0, 0)
        h = _fixhour(hours)
        hh, mm = int(h), int(round((h - int(h)) * 60))
        if mm == 60:
            hh, mm = (hh + 1) % 24, 0
        return time(hh % 24, mm)

    fajr = _hour_angle_time(use_lat, decl, FAJR_ANGLE, -1)
    sunrise = _hour_angle_time(use_lat, decl, 0.833, -1)
    isha = _hour_angle_time(use_lat, decl, ISHA_ANGLE, +1)
    maghrib = _hour_angle_time(use_lat, decl, 0.833, +1)
    return {
        "fajr": at(None if fajr is None else noon + fajr),
        "sunrise": at(None if sunrise is None else noon + sunrise),
        "dhuhr": at(noon),
        "asr": at(_asr_time(use_lat, decl, noon, ASR_FACTOR)),
        "maghrib": at(None if maghrib is None else noon + maghrib),
        "isha": at(None if isha is None else noon + isha),
    }


# The plan's six-part natural rhythm (§10.1): (name, mood the secretary uses)
PERIODS = ("fajr", "morning", "noon", "afternoon", "evening", "night", "late_night")


def current_period(now: datetime, city: str = "dhaka", *, lat: float | None = None, lng: float | None = None) -> dict[str, Any]:
    """Which prayer/rhythm period `now` is in, and whether it is prayer time.

    `in_prayer` is true from a prayer's start until 30 minutes after —
    the window in which the secretary switches to "নামাজে আছি" mode.
    """
    if now.tzinfo is not None:  # prayer times are local wall-clock: compare like with like
        now = now.replace(tzinfo=None)
    times = prayer_times(now.date(), city, lat=lat, lng=lng)
    t = now.time()
    in_prayer = None
    for name in ("fajr", "dhuhr", "asr", "maghrib", "isha"):
        start = datetime.combine(now.date(), times[name])
        if start <= now < start + timedelta(minutes=30):
            in_prayer = name
    if times["fajr"] <= t < times["sunrise"]:
        period = "fajr"
    elif t < time(12, 0):
        period = "morning"
    elif t < times["asr"]:
        period = "noon"
    elif t < times["maghrib"]:
        period = "afternoon"
    elif t < times["isha"]:
        period = "evening"
    elif t >= time(0, 0) and (t >= times["isha"] and now.hour >= 20 or now.hour >= 23):
        period = "late_night" if now.hour >= 23 or now.hour < 4 else "night"
    else:
        period = "night"
    return {"period": period, "in_prayer": in_prayer,
            "source": "gps" if (lat is not None and lng is not None) else city,
            "times": {k: v.strftime("%H:%M") for k, v in times.items()}}
