"""Egress-saving read cache for the `settings` table (free-tier rule, 2026-12-22).

Supabase's free plan allows 5 GB of egress a month; the server used 11.9 GB while the whole
database is ~44 MB, because the same large settings values (AI caches 45-91 KB, configs ~18 KB)
were downloaded again on almost every request (~1 million reads).

Each read now asks Postgres only for md5(value) — 32 characters — and downloads the value
only when that fingerprint differs from the copy held in memory. The fingerprint is computed by
the database itself, so the cache can never serve a stale value: any change (this server, another
process, or a manual SQL edit) changes the md5 and forces a fresh download.
"""
from __future__ import annotations

import hashlib
from types import SimpleNamespace
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Setting

_MAX_KEYS = 200
_cache: dict[str, tuple[str, str]] = {}  # key -> (md5 hex, value)


def fingerprint(value: str) -> str:
    """The same md5 hex Postgres returns for md5(text) on a UTF-8 database."""
    return hashlib.md5((value or "").encode("utf-8")).hexdigest()


def remember(key: str, value: str) -> None:
    """Keep a just-written value. If the write is later rolled back, the md5 will not match and it is re-read."""
    if len(_cache) >= _MAX_KEYS and key not in _cache:
        _cache.pop(next(iter(_cache)))
    _cache[key] = (fingerprint(value), value)


def forget(key: str | None = None) -> None:
    if key is None:
        _cache.clear()
    else:
        _cache.pop(key, None)


async def read_values(db: AsyncSession, keys: list[str]) -> dict[str, str]:
    """{key: value} for the live (not deleted) keys among `keys`; absent keys are simply missing."""
    if not keys:
        return {}
    try:
        dialect = db.get_bind().dialect.name
    except Exception:  # noqa: BLE001 — unknown bind: plain read
        dialect = ""
    if dialect != "postgresql":  # md5() is Postgres-only (tests run on SQLite): plain read, no cache
        rows = (await db.execute(select(Setting.key, Setting.value)
                                 .where(Setting.key.in_(keys), Setting.is_deleted == False))).all()
        return {k: v or "" for k, v in rows}
    fps = (await db.execute(select(Setting.key, func.md5(Setting.value))
                            .where(Setting.key.in_(keys), Setting.is_deleted == False))).all()
    out: dict[str, str] = {}
    need: list[str] = []
    for key, fp in fps:
        hit = _cache.get(key)
        if hit and hit[0] == fp:
            out[key] = hit[1]
        else:
            need.append(key)
    if need:
        for key, value in (await db.execute(select(Setting.key, Setting.value).where(Setting.key.in_(need)))).all():
            value = value or ""
            remember(key, value)
            out[key] = value
    for key in keys:
        if key not in out:
            _cache.pop(key, None)
    return out


async def read_value(db: AsyncSession, key: str) -> str | None:
    return (await read_values(db, [key])).get(key)


async def read_row(db: AsyncSession, key: str) -> Any:
    """A read-only stand-in for a Setting row (only `.key` and `.value`), or None."""
    val = await read_value(db, key)
    return None if val is None else SimpleNamespace(key=key, value=val)


async def row_for_write(db: AsyncSession, key: str, *, include_deleted: bool = True) -> Setting | None:
    """The ORM row to change, WITHOUT downloading its (possibly large) value first."""
    from sqlalchemy.orm import load_only

    q = select(Setting).options(load_only(Setting.id, Setting.key, Setting.is_deleted, Setting.is_secret)).where(Setting.key == key)
    if not include_deleted:
        q = q.where(Setting.is_deleted == False)
    return (await db.execute(q)).scalar_one_or_none()
