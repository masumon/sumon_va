"""Zero-hammer ABO Enterprise API sync & local cached catalog store.

Which ABO module is which (audit S7, 2026-12-06): THIS one syncs the public catalog snapshot.
Business-summary counters are `app/core/abo_client.py`; the HMAC pairing API for ABO's admin
tab is `app/api/v1/routes/integration.py`; the inbound alert/lead webhook from ABO is
`app/api/v1/routes/integrations_abo.py`.

Fetches public catalog, store info, combos, and delivery zones from ABO Enterprise
via HTTP API on a coarse schedule (or manual owner sync) and persists a compact
snapshot in the existing `settings` table (`abo_store_cache`) + in-memory cache.
Customer WhatsApp knocks NEVER hit ABO Enterprise's database per message.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_config as wcfg
from app.models.models import Setting

logger = logging.getLogger(__name__)

CACHE_SETTING_KEY = "abo_store_cache"
DEFAULT_API_BASE = "https://api.aboenterprise.com/api/v1"
_MEM_TTL_SEC = 300.0
_ERROR_COOLDOWN_SEC = 120.0
_MISSING_SYNC_COOLDOWN_SEC = 300.0
_ORDER_CACHE_TTL_SEC = 600.0
ASK_FRESH_MINUTES = 10  # spec 2026-12-16: catalog fetched when a customer asks, cached 10 minutes
_MAX_ORDER_CACHE = 200

_MEM_CACHE: dict[str, Any] = {"expires": 0.0, "data": None}
_SYNC_LOCK = asyncio.Lock()
_COOLDOWN_UNTIL: float = 0.0
_MISSING_SYNC_UNTIL: float = 0.0
_ORDER_CACHE: dict[str, tuple[float, dict[str, Any] | None]] = {}

ORDER_STATUS_BN = {
    "pending": "অপেক্ষমাণ",
    "confirmed": "নিশ্চিত হয়েছে",
    "processing": "প্রস্তুত হচ্ছে",
    "shipped": "কুরিয়ারে পাঠানো হয়েছে",
    "delivered": "ডেলিভারি সম্পন্ন",
    "cancelled": "বাতিল হয়েছে",
    "paid": "পরিশোধিত",
    "unpaid": "বাকি আছে",
}


def normalize_api_base(raw: str | None) -> str:
    """Normalize and validate an ABO Enterprise API base URL to HTTPS public host ending with `/api/v1`."""
    from app.core.url_safety import validate_external_url

    base = str(raw or "").strip().rstrip("/")
    if not base:
        return DEFAULT_API_BASE
    if not base.startswith(("http://", "https://")):
        base = "https://" + base
    base = validate_external_url(base)
    if base.endswith("/api/v1"):
        return base
    if base.endswith("/api"):
        return base + "/v1"
    return base + "/api/v1"


def invalidate_memory_cache() -> None:
    """Clear the process-local store cache (used on sync or tests)."""
    _MEM_CACHE["expires"] = 0.0
    _MEM_CACHE["data"] = None


def _empty_snapshot(source_url: str = DEFAULT_API_BASE) -> dict[str, Any]:
    return {
        "synced_at": None,
        "source_url": source_url,
        "duration_ms": 0,
        "last_error": None,
        "stats": {},
        "store": {},
        "categories": [],
        "products": [],
        "services": [],
        "combos": [],
        "delivery_zones": [],
        "counts": {"products": 0, "services": 0, "categories": 0, "combos": 0, "delivery_zones": 0},
    }


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _older_than(cache: dict[str, Any], minutes: int) -> bool:
    dt = _parse_iso(cache.get("synced_at"))
    return dt is None or (datetime.now(timezone.utc) - dt).total_seconds() > minutes * 60


def is_cache_stale(cache: dict[str, Any] | None, interval_minutes: int = 360) -> bool:
    """Return True when cache is missing or older than `interval_minutes`."""
    if not cache or not cache.get("synced_at"):
        return True
    dt = _parse_iso(cache.get("synced_at"))
    if dt is None:
        return True
    mins = max(15, min(int(interval_minutes or 360), 1440))
    age_sec = (datetime.now(timezone.utc) - dt).total_seconds()
    return age_sec >= mins * 60


async def get_cached_store(db: AsyncSession, *, force_db: bool = False) -> dict[str, Any]:
    """Read the locally cached ABO store snapshot (memory -> `settings` table)."""
    now_m = time.monotonic()
    if not force_db and _MEM_CACHE["data"] is not None and now_m < float(_MEM_CACHE["expires"]):
        return _MEM_CACHE["data"]

    row = (
        await db.execute(
            select(Setting).where(Setting.key == CACHE_SETTING_KEY, Setting.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()
    data: dict[str, Any] | None = None
    if row and row.value:
        try:
            parsed = json.loads(row.value)
            if isinstance(parsed, dict):
                data = {**_empty_snapshot(), **parsed}
        except ValueError:
            data = None
    if data is None:
        data = _empty_snapshot()
    _MEM_CACHE["data"] = data
    _MEM_CACHE["expires"] = now_m + _MEM_TTL_SEC
    return data


async def _save_cached_store(db: AsyncSession, snapshot: dict[str, Any]) -> None:
    payload = json.dumps(snapshot, ensure_ascii=False)
    row = (
        await db.execute(
            select(Setting).where(Setting.key == CACHE_SETTING_KEY, Setting.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()
    if row:
        row.value = payload
        row.data_type = "json"
        row.is_secret = False
    else:
        db.add(
            Setting(
                key=CACHE_SETTING_KEY,
                value=payload,
                data_type="json",
                is_secret=False,
                is_editable=False,
                description="ABO Enterprise থেকে মিলিয়ে এখানে জমানো পণ্যের তালিকা",
            )
        )
    await db.commit()
    _MEM_CACHE["data"] = snapshot
    _MEM_CACHE["expires"] = time.monotonic() + _MEM_TTL_SEC


async def _fetch_json(client: httpx.AsyncClient, url: str, params: dict[str, Any] | None = None) -> Any:
    resp = await client.get(url, params=params)
    resp.raise_for_status()
    return resp.json()


async def _fetch_paginated(
    client: httpx.AsyncClient,
    base: str,
    path: str,
    *,
    max_pages: int = 5,
    per_page: int = 100,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for page in range(1, max_pages + 1):
        body = await _fetch_json(client, f"{base}{path}", {"page": page, "per_page": per_page})
        chunk = body.get("data") if isinstance(body, dict) else None
        if isinstance(chunk, list):
            items.extend(x for x in chunk if isinstance(x, dict))
        meta = body.get("meta") if isinstance(body, dict) else None
        total_pages = int((meta or {}).get("total_pages") or 1)
        if page >= total_pages or not chunk:
            break
    return items


SITE = "https://www.aboenterprise.com"  # owner spec 2026-12-16: every answer carries the direct page link


def _is_coming_soon(p: dict[str, Any]) -> bool:
    """"শীঘ্রই আসিতেছে" items: never said to be in stock; pre-booking is open, no advance needed (owner spec 2026-12-16)."""
    status = str(p.get("status") or p.get("availability") or p.get("stock_status") or "").lower().replace("-", "_").replace(" ", "_")
    return bool(p.get("is_coming_soon") or p.get("coming_soon") or p.get("is_pre_booking") or p.get("pre_booking")
                or status in ("coming_soon", "upcoming", "pre_booking", "prebooking", "preorder", "pre_order"))


def product_link(p: dict[str, Any]) -> str:
    slug = str(p.get("slug") or "").strip()
    return f"{SITE}/products/{slug}" if slug else ""


def service_link(s: dict[str, Any]) -> str:
    slug = str(s.get("slug") or "").strip()
    return f"{SITE}/services/{slug}" if slug else ""


def _compact_product(p: dict[str, Any]) -> dict[str, Any]:
    price = p.get("price")
    flash = p.get("flash_sale_price") if p.get("is_flash_sale") else None
    stock = int(p.get("stock_quantity") or 0)
    return {
        "id": str(p.get("id") or ""),
        "slug": str(p.get("slug") or ""),
        "name_en": str(p.get("name_en") or "").strip()[:160],
        "name_bn": str(p.get("name_bn") or "").strip()[:160],
        "category": str(p.get("category") or "").strip()[:80],
        "sub_category": str(p.get("sub_category") or "").strip()[:80],
        "brand": str(p.get("brand") or "").strip()[:80],
        "sku": str(p.get("sku") or "").strip()[:60],
        "price": float(price) if price is not None else None,
        "flash_sale_price": float(flash) if flash is not None else None,
        "stock_quantity": stock,
        "in_stock": stock > 0,
        "coming_soon": _is_coming_soon(p),
        "short_desc": str(p.get("short_description_bn") or p.get("description_bn") or p.get("description_en") or "").strip()[:180],
    }


def _compact_service(s: dict[str, Any]) -> dict[str, Any]:
    def _num(v: Any) -> float | None:
        return float(v) if v is not None else None

    return {
        "id": str(s.get("id") or ""),
        "slug": str(s.get("slug") or ""),
        "name_en": str(s.get("name_en") or "").strip()[:160],
        "name_bn": str(s.get("name_bn") or "").strip()[:160],
        "category": str(s.get("category") or "").strip()[:80],
        "pricing_type": str(s.get("pricing_type") or "").strip()[:40],
        "base_price": _num(s.get("base_price")),
        "min_price": _num(s.get("min_price")),
        "max_price": _num(s.get("max_price")),
        "hourly_rate": _num(s.get("hourly_rate")),
        "short_desc": str(s.get("short_description_bn") or s.get("description_bn") or s.get("description_en") or "").strip()[:180],
    }


def _compact_category(c: dict[str, Any], out: list[dict[str, Any]]) -> None:
    out.append({
        "name_en": str(c.get("name_en") or "").strip()[:100],
        "name_bn": str(c.get("name_bn") or "").strip()[:100],
        "slug": str(c.get("slug") or "").strip()[:100],
    })
    for ch in c.get("children") or []:
        if isinstance(ch, dict):
            _compact_category(ch, out)


def _compact_combo(c: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(c.get("id") or ""),
        "title_en": str(c.get("title_en") or "").strip()[:160],
        "title_bn": str(c.get("title_bn") or "").strip()[:160],
        "combo_price": float(c["combo_price"]) if c.get("combo_price") is not None else None,
        "compare_at_price": float(c["compare_at_price"]) if c.get("compare_at_price") is not None else None,
        "badge_bn": str(c.get("badge_bn") or c.get("badge_en") or "").strip()[:60],
    }


def _compact_zone(z: dict[str, Any]) -> dict[str, Any]:
    return {
        "name_en": str(z.get("name_en") or "").strip()[:100],
        "name_bn": str(z.get("name_bn") or "").strip()[:100],
        "districts": [str(d).strip() for d in (z.get("districts") or []) if d][:30],
        "charge": float(z.get("charge") or 0),
        "free_threshold": float(z["free_threshold"]) if z.get("free_threshold") is not None else None,
    }


def _extract_store_settings(body: Any) -> dict[str, str]:
    raw_list = body.get("data") if isinstance(body, dict) else body
    kv: dict[str, str] = {}
    if isinstance(raw_list, list):
        for item in raw_list:
            if isinstance(item, dict) and item.get("key"):
                kv[str(item["key"])] = str(item.get("value") or "")
    elif isinstance(raw_list, dict):
        kv = {str(k): str(v or "") for k, v in raw_list.items()}
    return {
        "site": kv.get("site_name") or kv.get("site_title") or "ABO Enterprise",
        "phone": kv.get("contact_phone") or "",
        "whatsapp": kv.get("whatsapp_number") or kv.get("contact_whatsapp") or "",
        "email": kv.get("contact_email") or kv.get("business_email") or "",
        "address": kv.get("contact_address") or kv.get("shop_address") or "",
        "hours": kv.get("business_hours") or "",
        "free_min": kv.get("free_delivery_min") or "",
        "charge_sylhet": kv.get("delivery_charge_sylhet") or "",
        "charge_dhaka": kv.get("delivery_charge_dhaka") or "",
        "charge_outside": kv.get("delivery_charge_outside") or "",
        "faq_json": kv.get("assistant_faq_knowledge") or "",
    }


async def sync_abo_store(
    db: AsyncSession,
    *,
    api_base_url: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    """Pull a fresh copy of public ABO Enterprise catalog/store data via HTTP API and cache it locally."""
    global _COOLDOWN_UNTIL
    async with _SYNC_LOCK:
        t0 = time.monotonic()
        cfg = await wcfg.load_config(db)
        abo_cfg = cfg.get("abo") or {}
        base = normalize_api_base(api_base_url or abo_cfg.get("api_base_url"))
        prev = await get_cached_store(db, force_db=True)
        next_snap = dict(prev)
        next_snap["source_url"] = base

        errors: list[str] = []
        ok_count = 0

        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False, transport=transport) as client:
            try:
                raw_prods = await _fetch_paginated(client, base, "/products", max_pages=5, per_page=100)
                next_snap["products"] = [_compact_product(p) for p in raw_prods]
                ok_count += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"products: {type(exc).__name__}")

            try:
                raw_svcs = await _fetch_paginated(client, base, "/services", max_pages=3, per_page=100)
                next_snap["services"] = [_compact_service(s) for s in raw_svcs]
                ok_count += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"services: {type(exc).__name__}")

            try:
                cat_body = await _fetch_json(client, f"{base}/categories")
                cats: list[dict[str, Any]] = []
                for c in (cat_body.get("data") if isinstance(cat_body, dict) else []) or []:
                    if isinstance(c, dict):
                        _compact_category(c, cats)
                next_snap["categories"] = cats
                ok_count += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"categories: {type(exc).__name__}")

            try:
                combo_body = await _fetch_json(client, f"{base}/combos")
                raw_combos = (combo_body.get("data") if isinstance(combo_body, dict) else []) or []
                next_snap["combos"] = [_compact_combo(c) for c in raw_combos if isinstance(c, dict)]
                ok_count += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"combos: {type(exc).__name__}")

            try:
                zone_body = await _fetch_json(client, f"{base}/delivery-zones")
                raw_zones = (zone_body.get("data") if isinstance(zone_body, dict) else []) or []
                next_snap["delivery_zones"] = [_compact_zone(z) for z in raw_zones if isinstance(z, dict)]
                ok_count += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"delivery-zones: {type(exc).__name__}")

            try:
                set_body = await _fetch_json(client, f"{base}/settings")
                store_kv = _extract_store_settings(set_body)
                if any(store_kv.values()):
                    next_snap["store"] = {k: v for k, v in store_kv.items() if v}
                ok_count += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"settings: {type(exc).__name__}")

            try:
                stat_body = await _fetch_json(client, f"{base}/public/stats")
                if isinstance(stat_body, dict) and isinstance(stat_body.get("data"), dict):
                    next_snap["stats"] = stat_body["data"]
                ok_count += 1
            except Exception:  # noqa: BLE001 — optional stats
                pass

        duration_ms = int((time.monotonic() - t0) * 1000)
        next_snap["duration_ms"] = duration_ms
        next_snap["counts"] = {
            "products": len(next_snap.get("products") or []),
            "services": len(next_snap.get("services") or []),
            "categories": len(next_snap.get("categories") or []),
            "combos": len(next_snap.get("combos") or []),
            "delivery_zones": len(next_snap.get("delivery_zones") or []),
        }
        if ok_count > 0:
            next_snap["synced_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            next_snap["last_error"] = "; ".join(errors) if errors else None
            _COOLDOWN_UNTIL = 0.0
        else:
            next_snap["last_error"] = "; ".join(errors) or "মিলিয়ে নেওয়া ব্যর্থ হয়েছে"
            _COOLDOWN_UNTIL = time.monotonic() + _ERROR_COOLDOWN_SEC

        await _save_cached_store(db, next_snap)
        return {
            "ok": ok_count > 0,
            "partial": ok_count > 0 and bool(errors),
            **next_snap,
        }


async def sync_if_stale(db: AsyncSession, cfg: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Cron-safe sync: runs at most once per configured interval and respects error cooldowns."""
    if time.monotonic() < _COOLDOWN_UNTIL:
        return None
    conf = cfg or await wcfg.load_config(db)
    abo = conf.get("abo") or {}
    if not (abo.get("enabled") and abo.get("auto_sync", True)):
        return None
    cache = await get_cached_store(db)
    interval = int(abo.get("sync_interval_minutes") or 360)
    if not is_cache_stale(cache, interval):
        return None
    try:
        return await sync_abo_store(db, api_base_url=abo.get("api_base_url"))
    except Exception as exc:  # noqa: BLE001
        logger.warning("abo_store_sync cron skipped: %s", type(exc).__name__)
        return None


def _service_price(s: dict[str, Any]) -> float | None:
    for key in ("base_price", "min_price", "hourly_rate"):
        val = s.get(key)
        if val is not None:
            return float(val)
    return None


def _product_effective_price(p: dict[str, Any]) -> float | None:
    flash = p.get("flash_sale_price")
    price = p.get("price")
    if flash is not None and (price is None or float(flash) < float(price)):
        return float(flash)
    return float(price) if price is not None else None


async def sync_on_missing_if_allowed(
    db: AsyncSession,
    cfg: dict[str, Any] | None = None,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any] | None:
    """Self-healing sync when a product query misses local cache, strictly rate-limited (5 min cooldown)."""
    global _MISSING_SYNC_UNTIL
    now_m = time.monotonic()
    if now_m < _COOLDOWN_UNTIL or now_m < _MISSING_SYNC_UNTIL:
        return None
    conf = cfg or await wcfg.load_config(db)
    abo = conf.get("abo") or {}
    if not (abo.get("enabled") and abo.get("auto_sync", True)):
        return None
    _MISSING_SYNC_UNTIL = now_m + _MISSING_SYNC_COOLDOWN_SEC
    try:
        return await sync_abo_store(db, api_base_url=abo.get("api_base_url"), transport=transport)
    except Exception as exc:  # noqa: BLE001
        logger.warning("abo_store_sync on-missing skipped: %s", type(exc).__name__)
        return None


async def search_catalog_facts(
    db: AsyncSession,
    body: str,
    *,
    include_prices: bool = False,
    limit: int = 4,
    allow_auto_refresh: bool = False,
    cfg: dict[str, Any] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> list[str]:
    """Search the local cached ABO store snapshot; optionally auto-refresh once on cache miss with 5m cooldown."""
    q = (body or "").lower().strip()
    if not q:
        return []
    cache = await get_cached_store(db)
    # Owner spec 2026-12-16: never poll ABO on a timer — fetch at the moment a customer asks, kept 10 minutes.
    if allow_auto_refresh and (not cache.get("synced_at") or _older_than(cache, ASK_FRESH_MINUTES)):
        await sync_on_missing_if_allowed(db, cfg, transport=transport)
        cache = await get_cached_store(db)
    products = cache.get("products") or []
    services = cache.get("services") or []
    combos = cache.get("combos") or []
    zones = cache.get("delivery_zones") or []

    hits: list[str] = []
    # Check delivery zone questions cleanly without polluting product keyword matching
    if any(w in q for w in ("ডেলিভারি", "চার্জ", "কুরিয়ার", "delivery", "shipping", "courier")):
        for z in zones:
            name_bn = str(z.get("name_bn") or z.get("name_en") or "")
            districts = [str(d).lower() for d in (z.get("districts") or [])]
            if (name_bn and name_bn.lower() in q) or any(d in q for d in districts if len(d) >= 3):
                charge = int(float(z.get("charge") or 0))
                free_t = z.get("free_threshold")
                free_txt = f" (৳{int(float(free_t)):,}+ অর্ডারে ফ্রি)" if free_t is not None else ""
                hits.append(f"ডেলিভারি জোন ({name_bn}): চার্জ ৳{charge:,}{free_txt}।")
                if len(hits) >= limit:
                    return hits

    q_clean = q
    for phrase in ("ডেলিভারি চার্জ", "delivery charge", "delivery fee", "shipping charge"):
        q_clean = q_clean.replace(phrase, " ")
    q_toks = {t.strip("?!.,।") for t in q_clean.split() if len(t.strip("?!.,।")) >= 2}
    generic = {"চার্জ", "charge", "plus", "mini", "max", "pro", "new", "set", "box", "for", "and", "with", "the", "দাম", "কত", "price", "অর্ডার"}

    def _matches(text_parts: list[str]) -> bool:
        hay_words = [
            w for part in text_parts for w in str(part or "").lower().split()
            if len(w) >= 3 and w not in generic
        ]
        # Owner audit 2026-12-14: one shared short word ("from", "pack", "bank") made a bKash SMS
        # "match" a gadget combo. A hit now needs one distinctive word (6+ letters) or two words.
        hit = {w for w in hay_words if (w in q_toks if len(w) <= 5 else w in q_clean)}
        return any(len(w) >= 6 for w in hit) or len(hit) >= 2

    for p in products:
        if _matches([p.get("name_en", ""), p.get("name_bn", ""), p.get("category", ""), p.get("brand", ""), p.get("sku", "")]):
            label = p.get("name_bn") or p.get("name_en") or "পণ্য"
            link = product_link(p)
            link_txt = f" লিংক: {link}" if link else ""
            if p.get("coming_soon"):
                stock_note = "শীঘ্রই আসছে — প্রি-বুকিং চলছে, অগ্রিম টাকা লাগবে না"
            else:
                stock_note = "স্টকে আছে" if p.get("in_stock") else "এই মুহূর্তে স্টক শেষ"
            price = _product_effective_price(p)
            if price is not None and include_prices:
                hits.append(f"{label} (পণ্য · {stock_note}): ৳{int(price):,}{link_txt}")
            else:
                hits.append(f"{label} (পণ্য · {stock_note}) আমাদের কাছে পাওয়া যায়।{link_txt}")
            if len(hits) >= limit:
                return hits

    for s in services:
        if _matches([s.get("name_en", ""), s.get("name_bn", ""), s.get("category", "")]):
            label = s.get("name_bn") or s.get("name_en") or "সেবা"
            link = service_link(s)
            link_txt = f" বুকিং লিংক: {link}" if link else ""
            price = _service_price(s)
            if price is not None and include_prices:
                hits.append(f"{label} (সেবা · চালু আছে): ৳{int(price):,} থেকে{link_txt}")
            else:
                hits.append(f"{label} (সেবা · চালু আছে) আমাদের কাছে পাওয়া যায়।{link_txt}")
            if len(hits) >= limit:
                return hits

    for c in combos:
        if _matches([c.get("title_en", ""), c.get("title_bn", "")]):
            label = c.get("title_bn") or c.get("title_en") or "কম্বো অফার"
            price = c.get("combo_price")
            if price is not None and include_prices:
                hits.append(f"{label} (কম্বো অফার): ৳{int(float(price)):,}")
            else:
                hits.append(f"{label} (কম্বো অফার) এখন চালু আছে।")
            if len(hits) >= limit:
                return hits

    return hits


async def quick_catalog_items(db: AsyncSession, q: str = "", limit: int = 12) -> dict[str, Any]:
    """Return cached products, services, and combos for one-tap WhatsApp reply sharing."""
    lim = max(1, min(int(limit or 12), 30))
    needle = (q or "").strip().lower()
    cache = await get_cached_store(db)
    items: list[dict[str, Any]] = []

    for p in cache.get("products") or []:
        title = p.get("name_bn") or p.get("name_en") or "পণ্য"
        hay = f"{p.get('name_en', '')} {p.get('name_bn', '')} {p.get('category', '')} {p.get('brand', '')} {p.get('sku', '')}".lower()
        if needle and needle not in hay:
            continue
        price = _product_effective_price(p)
        p_int = int(price) if price is not None else None
        stk = int(p.get("stock_quantity") or 0)
        stk_txt = "স্টকে আছে ✅" if p.get("in_stock") else "স্টক শেষ"
        share_text = f"📦 {title}\n💰 দাম: ৳{p_int:,}\n📊 অবস্থা: {stk_txt}" if p_int is not None else f"📦 {title} ({stk_txt})"
        items.append({
            "id": str(p.get("id") or title),
            "kind": "product",
            "title": title,
            "price": p_int,
            "stock": stk,
            "in_stock": bool(p.get("in_stock")),
            "share_text": share_text,
        })

    for s in cache.get("services") or []:
        title = s.get("name_bn") or s.get("name_en") or "সেবা"
        hay = f"{s.get('name_en', '')} {s.get('name_bn', '')} {s.get('category', '')}".lower()
        if needle and needle not in hay:
            continue
        price = _service_price(s)
        p_int = int(price) if price is not None else None
        share_text = f"🛠️ {title}\n💰 শুরু: ৳{p_int:,} থেকে" if p_int is not None else f"🛠️ {title} (সেবা চালু আছে)"
        items.append({
            "id": str(s.get("id") or title),
            "kind": "service",
            "title": title,
            "price": p_int,
            "stock": 1,
            "in_stock": True,
            "share_text": share_text,
        })

    for c in cache.get("combos") or []:
        title = c.get("title_bn") or c.get("title_en") or "কম্বো অফার"
        hay = f"{c.get('title_en', '')} {c.get('title_bn', '')}".lower()
        if needle and needle not in hay:
            continue
        price = c.get("combo_price")
        p_int = int(float(price)) if price is not None else None
        share_text = f"🎁 {title}\n💰 কম্বো দাম: ৳{p_int:,}" if p_int is not None else f"🎁 {title} (কম্বো অফার)"
        items.append({
            "id": str(c.get("id") or title),
            "kind": "combo",
            "title": title,
            "price": p_int,
            "stock": 1,
            "in_stock": True,
            "share_text": share_text,
        })

    return {
        "items": items[:lim],
        "total": len(items),
        "synced_at": cache.get("synced_at"),
        "from_cache": True,
    }


async def top_catalog_names_with_price(db: AsyncSession, limit: int = 15) -> list[tuple[str, float | None]]:
    """Return top cached product names + prices for image-vision catalog matching."""
    cache = await get_cached_store(db)
    out: list[tuple[str, float | None]] = []
    for p in (cache.get("products") or [])[:limit]:
        title = p.get("name_bn") or p.get("name_en")
        if title:
            out.append((str(title), _product_effective_price(p)))
    return out


async def lookup_order_status_cached(
    api_base_url: str | None,
    order_number: str,
    phone: str = "",
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> str | None:
    """Look up an explicit #ABO-XXXX order via public `/orders/track` with a 10-min in-memory cache."""
    num = (order_number or "").strip().upper()
    if not num:
        return None
    tail = "".join(ch for ch in (phone or "") if ch.isdigit())[-10:]
    ck = f"{num}:{tail[-4:]}"
    now_m = time.monotonic()
    hit = _ORDER_CACHE.get(ck)
    data: dict[str, Any] | None = None
    if hit and now_m < hit[0]:
        data = hit[1]
    else:
        base = normalize_api_base(api_base_url)
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True, transport=transport) as client:
                body = await _fetch_json(client, f"{base}/orders/track", {"number": num, "phone": tail})
            data = body.get("data") if isinstance(body, dict) and isinstance(body.get("data"), dict) else None
        except Exception:  # noqa: BLE001
            data = None
        if len(_ORDER_CACHE) >= _MAX_ORDER_CACHE:
            _ORDER_CACHE.clear()
        _ORDER_CACHE[ck] = (now_m + _ORDER_CACHE_TTL_SEC, data)

    if not data:
        return None
    status_raw = str(data.get("order_status") or "").lower()
    status_bn = ORDER_STATUS_BN.get(status_raw, status_raw or "অজানা")
    courier = data.get("courier_provider")
    tracking = data.get("courier_tracking_id")
    extra = f" (কুরিয়ার: {courier}" + (f" · ট্র্যাকিং: {tracking}" if tracking else "") + ")" if courier else ""
    return f"আপনার অর্ডার {data.get('order_number', num)}-এর অবস্থা: {status_bn}{extra}।"
