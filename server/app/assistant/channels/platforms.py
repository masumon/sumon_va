"""Per-platform settings: the owner can tune each messaging platform (WhatsApp, Messenger, LinkedIn, ...) on its own page in the app.

Stored in the assistant config under cfg["platforms"][<key>]. Every value is read through `settings_for`, which repairs anything
odd to a safe default, so a bad edit can never lock the owner out or switch on automatic replies by accident.
Family and personal contacts are never auto-replied on ANY platform, whatever is set here (see wa_flow.effective_mode / privacy).
"""
from __future__ import annotations

import re
from typing import Any

# phone-app package prefix -> platform key (chats read from notifications look like "notif:<package>:<name>")
# The two WhatsApps are separate platforms with separate settings: the business app (and the business
# number's own channel, "whatsapp") keeps the long-standing "whatsapp" settings; the personal app is
# "whatsapp_personal". The business prefix must come first — it also starts with "com.whatsapp".
PACKAGES: list[tuple[str, str]] = [
    ("com.whatsapp.w4b", "whatsapp"), ("com.whatsapp", "whatsapp_personal"), ("com.facebook.orca", "messenger"), ("com.facebook.mlite", "messenger"), ("com.facebook.katana", "facebook"),
    ("com.facebook.lite", "facebook"), ("com.instagram", "instagram"), ("org.telegram", "telegram"), ("org.thunderdog", "telegram"),
    ("com.imo", "imo"), ("com.viber", "viber"), ("org.thoughtcrime", "signal"), ("jp.naver.line", "line"), ("com.tencent.mm", "wechat"),
    ("com.google.android.gm", "email"), ("com.linkedin", "linkedin"), ("com.zhiliaoapp", "tiktok"), ("com.ss.android.ugc", "tiktok"),
]
KEYS = ["whatsapp", "whatsapp_personal", "messenger", "instagram", "facebook", "telegram", "sms", "email", "imo", "viber", "line", "wechat", "signal", "linkedin", "tiktok"]
AUTO_FOR = ("all", "business", "known")      # who may be answered by the assistant itself on this platform
ALERTS = ("all", "urgent", "off")            # which of this platform's messages may alert the owner
# phone_auto: may the assistant answer by itself through the phone's own app (WhatsApp/Messenger/IMO read from notifications)?
# OFF by default: the owner switches it on per platform in the app; family and personal people are never answered either way.
DEFAULT: dict[str, Any] = {"enabled": True, "auto_for": "all", "alerts": "all", "hours_on": False, "hours_from": "09:00", "hours_to": "21:00", "phone_auto": False}


# Plan §8 (owner's final decision 2026-12-17): only WhatsApp Business (Meta coexistence) works by default.
# WhatsApp Personal, Telegram chats, SMS and every other app start paused: their chats still land in the
# inbox, the assistant stays quiet (no draft, no alert) until the owner switches the platform on himself.
# Not affected: the owner's own Telegram bot (login, alerts, commands) and payment-SMS forwarding to ABO —
# those run on their own paths. Nothing is deleted; a value the owner stored always wins.
ON_BY_DEFAULT = ("whatsapp",)


def _default_for(key: str) -> dict[str, Any]:
    return {**DEFAULT, "enabled": key in ON_BY_DEFAULT}


def default_block() -> dict[str, dict[str, Any]]:
    # phone_auto defaults OFF on every platform: answering through the phone's own
    # apps is opt-in per platform, never a factory default (safety slice 2026-12-10).
    # An explicit stored True from the owner is still honoured by settings_for.
    return {k: _default_for(k) for k in KEYS}


_KEY = re.compile(r"^[a-z0-9_]{2,40}$")
_PKG = re.compile(r"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+){1,8}$")
MAX_CUSTOM = 30


def normalize_custom(raw: Any) -> list[dict[str, Any]]:
    """The owner's own platforms (apps he added with the "add" button): [{"key","name","packages":[...]}], repaired to a safe shape.
    A key can never clash with a built-in platform, and every package name must look like a real Android package."""
    out: list[dict[str, Any]] = []
    seen: set[str] = set(KEYS)
    for item in (raw if isinstance(raw, list) else [])[:MAX_CUSTOM]:
        if not isinstance(item, dict):
            continue
        key, name = str(item.get("key") or "").strip().lower(), str(item.get("name") or "").strip()[:40]
        pkgs = [str(p).strip() for p in (item.get("packages") if isinstance(item.get("packages"), list) else [])[:8] if _PKG.match(str(p).strip())]
        if not (_KEY.match(key) and name and pkgs) or key in seen:
            continue
        seen.add(key)
        out.append({"key": key, "name": name, "packages": pkgs})
    return out


def platform_key(contact: Any, custom: Any = None) -> str:
    """Which platform a conversation belongs to. `custom` = the owner's own added platforms (they win over the built-in list)."""
    channel = getattr(contact, "channel", None) or "whatsapp"
    if channel == "notif":
        pkg = (getattr(contact, "phone", "") or "").split(":")[1] if ":" in (getattr(contact, "phone", "") or "") else ""
        for c in normalize_custom(custom):
            if pkg in c["packages"]:
                return c["key"]
        for prefix, key in PACKAGES:
            if pkg.startswith(prefix):
                return key
        return "other"
    return {"device": "sms"}.get(channel, channel)


def settings_for(cfg: dict[str, Any], key: str) -> dict[str, Any]:
    plats = cfg.get("platforms") or {}
    raw = (plats.get(key) or {})
    if key == "whatsapp_personal":
        # Before the split, one "whatsapp" block governed both numbers. Until the owner changes a
        # personal setting himself, each personal value starts from that shared block, so nothing
        # he had switched off (or quietened) quietly comes back on.
        shared = dict(plats.get("whatsapp") or {})
        if shared.get("enabled") is not False:
            shared.pop("enabled", None)  # Business being on does not switch Personal on; Business off still means off
        raw = {**shared, **raw}
    # the owner's own added apps: on, as he added them; an app nobody listed ("other"): off like the rest
    out = _default_for(key) if key in KEYS or key == "other" else dict(DEFAULT)
    if isinstance(raw.get("enabled"), bool):
        out["enabled"] = raw["enabled"]
    if raw.get("auto_for") in AUTO_FOR:
        out["auto_for"] = raw["auto_for"]
    if raw.get("alerts") in ALERTS:
        out["alerts"] = raw["alerts"]
    if isinstance(raw.get("hours_on"), bool):
        out["hours_on"] = raw["hours_on"]
    if isinstance(raw.get("phone_auto"), bool):
        out["phone_auto"] = raw["phone_auto"]
    for k in ("hours_from", "hours_to"):
        v = raw.get(k)
        if isinstance(v, str) and len(v) == 5 and v[2] == ":" and v[:2].isdigit() and v[3:].isdigit() and int(v[:2]) < 24 and int(v[3:]) < 60:
            out[k] = v
    return out


def _mins(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:])


def inside_hours(s: dict[str, Any], minute_of_day: int) -> bool:
    """True when the platform has no hours limit, or `minute_of_day` (Dhaka time) falls inside it."""
    if not s["hours_on"]:
        return True
    a, b = _mins(s["hours_from"]), _mins(s["hours_to"])
    return (a <= minute_of_day < b) if a <= b else (minute_of_day >= a or minute_of_day < b)


def auto_ok(s: dict[str, Any], category: str | None, known: bool, minute_of_day: int) -> bool:
    """May the assistant answer by itself on this platform for this person right now?"""
    if not s["enabled"] or not inside_hours(s, minute_of_day):
        return False
    if s["auto_for"] == "business":
        return category == "business"
    if s["auto_for"] == "known":
        return known
    return True


def may_alert(s: dict[str, Any], priority: int, is_family: bool) -> bool:
    """Family alerts always pass; otherwise follow the platform's choice."""
    if is_family:
        return True
    if s["alerts"] == "off":
        return False
    if s["alerts"] == "urgent":
        return priority <= 1
    return True


# ── Which chats the inbox shows (owner 2026-12-17) ─────────────────────────────────────────
# "অন্যান্য এগুলোর কোন বার্তা ইনবক্সে যাতে দেখা না যায় … শুধুমাত্র হোয়াটসঅ্যাপ বিজনেস": a paused
# platform's chats are kept (nothing deleted) but are not listed or counted; switching the platform
# on brings them back. Apps not in the built-in list ("other") follow the same off-by-default rule.
def _channels(key: str) -> tuple[str, ...]:
    return ("sms", "device") if key == "sms" else (key,)


def enabled_keys(cfg: dict[str, Any]) -> set[str]:
    keys = {k for k in [*KEYS, "other"] if settings_for(cfg, k)["enabled"]}
    keys |= {c["key"] for c in normalize_custom(cfg.get("custom_platforms")) if settings_for(cfg, c["key"])["enabled"]}
    return keys


def visible_condition(cfg: dict[str, Any], model: Any) -> Any:
    """SQL condition: the chat belongs to a switched-on platform. Same mapping as platform_key, written as SQL."""
    from sqlalchemy import and_, not_, or_

    on = enabled_keys(cfg)
    custom = normalize_custom(cfg.get("custom_platforms"))
    claimed = [model.phone.like(f"notif:{p}:%") for c in custom for p in c["packages"]]
    notif = model.channel == "notif"
    conds: list[Any] = [model.channel.in_(_channels(k)) for k in KEYS if k in on]
    conds += [and_(notif, model.phone.like(f"notif:{p}:%")) for c in custom if c["key"] in on for p in c["packages"]]
    for i, (prefix, key) in enumerate(PACKAGES):
        if key not in on:
            continue
        # first matching prefix wins in platform_key: exclude earlier (more specific) prefixes and the owner's own apps
        earlier = [model.phone.like(f"notif:{p}%") for p, _ in PACKAGES[:i] if p.startswith(prefix)]
        conds.append(and_(notif, model.phone.like(f"notif:{prefix}%"), *[not_(c) for c in earlier + claimed]))
    if "other" in on:
        known = [model.phone.like(f"notif:{p}%") for p, _ in PACKAGES] + claimed
        conds.append(and_(notif, not_(or_(*known))))
    # a channel that is no messaging platform here (web chat, calls…) keeps showing, as platform_key gives it DEFAULT (on)
    listed = [ch for k in KEYS for ch in _channels(k)] + ["notif"]
    conds.append(or_(model.channel.is_(None), not_(model.channel.in_(listed))) if "whatsapp" in on else not_(model.channel.in_(listed)))
    conds.append(model.phone.like("abo:%"))  # the ABO website's own notices to the owner (orders, payments) are not a platform
    return and_(or_(*conds), not_(w4b_twin_condition(model)))


def w4b_twin_condition(model: Any) -> Any:
    """Owner audit 2026-12-22 (#20/#55/#72): a WhatsApp Business chat arrives twice — through the coexistence link (real
    number) and as a phone notification (name only). The notification twin of a person who already has a real WhatsApp
    row is hidden from every list and count; nothing is deleted, and the coexistence link itself is untouched."""
    from sqlalchemy import and_, exists, false, select
    from sqlalchemy.orm import aliased

    try:
        model.name, model.id  # noqa: B018 — a table without names/ids (old reports) has no twins to hide
    except (AttributeError, KeyError):
        return false()
    # a mapped class (WaContact) or a plain table's columns (`table.c`, used by some reports and tests)
    real = aliased(model) if hasattr(model, "__mapper__") else model.phone.table.alias().c
    return and_(model.channel == "notif", model.phone.like("notif:com.whatsapp.w4b:%"), model.name.isnot(None),
                exists(select(real.id).where(real.channel == "whatsapp", real.name == model.name)))
