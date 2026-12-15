"""Weekly backup (product roadmap phase 4, 2026-12-16) — free: a compressed file sent to the owner's own Telegram bot chat.

What is in it: people (wa_contacts), messages (wa_messages — private chats stay sealed exactly as stored), tasks, notes.
What is NEVER in it: settings (keys/tokens live there), devices, passkeys, admin users.
Before sending, the file is opened again and every table's row count is compared ("যাচাই") — a backup that cannot be read
back is reported as failed, never as done. OFF by default: the owner chooses the place and switches it on.
"""
from __future__ import annotations

import gzip
import io
import json
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.wa import WaContact, WaMessage, WaNote, WaTask

TABLES = (("wa_contacts", WaContact), ("wa_messages", WaMessage), ("wa_tasks", WaTask), ("wa_notes", WaNote))
LAST_KEY = "va_backup_last"
FORMAT = 1


def _plain(v: Any) -> Any:
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, uuid.UUID):
        return str(v)
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (bytes, bytearray)):
        return v.hex()
    return v


async def build(db: AsyncSession) -> tuple[bytes, dict[str, int]]:
    """(gzip bytes, row counts). One JSON line per row, written straight into the compressor page by page, so the
    server (512 MB on the free plan) never holds all messages at once. Core selects — no ORM objects pile up."""
    buf = io.BytesIO()
    counts: dict[str, int] = {}
    with gzip.GzipFile(fileobj=buf, mode="wb", compresslevel=9) as gz:
        head = {"format": FORMAT, "made_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "tables": [n for n, _ in TABLES]}
        gz.write((json.dumps(head) + "\n").encode("utf-8"))
        for name, model in TABLES:
            table = model.__table__
            n = offset = 0
            while True:
                page = (await db.execute(select(table).order_by(table.c.id).offset(offset).limit(1000))).mappings().all()
                if not page:
                    break
                for r in page:
                    line = {"t": name, "r": {k: _plain(v) for k, v in r.items()}}
                    gz.write((json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"))
                n += len(page)
                offset += len(page)
            counts[name] = n
    return buf.getvalue(), counts


def verify(blob: bytes, counts: dict[str, int]) -> bool:
    """Open the file again, line by line, and compare every table's row count with what was read from the database."""
    try:
        seen: dict[str, int] = {}
        with gzip.GzipFile(fileobj=io.BytesIO(blob), mode="rb") as gz:
            head = json.loads(gz.readline().decode("utf-8"))
            if head.get("format") != FORMAT:
                return False
            for raw in gz:
                t = json.loads(raw.decode("utf-8"))["t"]
                seen[t] = seen.get(t, 0) + 1
        return all(seen.get(k, 0) == n for k, n in counts.items()) and set(seen) <= set(counts)
    except (OSError, ValueError, KeyError, TypeError, EOFError):
        return False


async def db_counts(db: AsyncSession) -> dict[str, int]:
    return {name: int((await db.execute(select(func.count()).select_from(model))).scalar_one()) for name, model in TABLES}


async def run(db: AsyncSession) -> dict[str, Any]:
    """Build → verify → send to the owner's Telegram. Returns what happened, in numbers (never "done" when it was not)."""
    from app.assistant.channels import telegram as tg

    await tg.ensure_loaded(db)
    if not tg.configured() or not tg.owner_id():
        return {"ok": False, "why": "telegram-not-connected"}
    blob, counts = await build(db)
    if not verify(blob, counts):
        return {"ok": False, "why": "verify-failed", "counts": counts}
    n = lambda x: str(x).translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))  # noqa: E731
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    caption = (f"🗄 সাপ্তাহিক ব্যাকআপ ({stamp}) — যাচাই ✓\n"
               f"মানুষ {n(counts['wa_contacts'])} · বার্তা {n(counts['wa_messages'])} · কাজ {n(counts['wa_tasks'])} · নোট {n(counts['wa_notes'])}\n"
               "এই ফাইলটা রেখে দিন; দরকারে এখান থেকে সব ফেরানো যাবে। কোনো চাবি/পাসওয়ার্ড এতে নেই।")
    sent = await tg.send_document(tg.owner_id(), f"sumon-va-backup-{stamp}.jsonl.gz", blob, caption)
    return {"ok": bool(sent), "why": "" if sent else "send-failed", "counts": counts, "bytes": len(blob)}
