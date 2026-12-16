"""Memory + Tracking API — the owner's own view of what the assistant
remembers per person and what work is done / pending / stuck.

No schema change: decisions live in the existing ``WaContact.profile``
JSON (like facts), tasks are the existing ``wa_tasks`` rows. Private /
family content is sealed at rest exactly like facts (see _seal_*).
Nothing here sends a message to anyone; the cron hook only writes local
Notification rows for the owner.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import memory, memory_tracking as mt
from app.assistant import privacy
from app.core.database import get_db
from app.core.device_auth import owner_or_device
from app.models.wa import WaContact, WaTask
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["memory-tracking"])
OWNER = "wa.manage"


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _get_contact(db: AsyncSession, cid: uuid.UUID) -> WaContact:
    c = await db.get(WaContact, cid)
    if not c:
        raise HTTPException(status_code=404, detail="ব্যক্তি পাওয়া যায়নি")
    return c


def _seal_text(c: WaContact, text: str) -> str:
    return privacy.seal(text) if privacy.is_private(c) else text


def _plain_decisions(c: WaContact) -> list[dict[str, Any]]:
    return [{**d, "text": privacy.unseal(d.get("text", ""))} for d in mt.decisions_of(c.profile)]


def _save_decisions(c: WaContact, decisions: list[dict[str, Any]]) -> None:
    c.profile = {**(c.profile or {}),
                 "decisions": [{**d, "text": _seal_text(c, d.get("text", ""))} for d in decisions]}


class DecisionIn(BaseModel):
    text: str = Field(min_length=3, max_length=300)


@router.get("/admin/wa/memory/{cid}", response_model=ApiResponse)
async def get_memory(cid: uuid.UUID, db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """One person's whole memory: facts, profile, decisions, counts, and the privacy rule."""
    c = await _get_contact(db, cid)
    flags = [done for (done,) in (await db.execute(select(WaTask.is_done).where(WaTask.contact_id == cid))).all()]
    opens = sum(1 for done in flags if not done)
    dones = sum(1 for done in flags if done)
    return ApiResponse(data=mt.memory_summary(c, c.profile, open_tasks=opens, done_tasks=dones, unseal=privacy.unseal))


@router.post("/admin/wa/memory/{cid}/decisions", response_model=ApiResponse)
async def add_decision(cid: uuid.UUID, body: DecisionIn, db: AsyncSession = Depends(get_db),
                       _a: str = Depends(owner_or_device(OWNER))):
    """Record a decision/agreement for this person (owner's words only)."""
    c = await _get_contact(db, cid)
    prof, decision, why = mt.add_decision({**(c.profile or {}), "decisions": _plain_decisions(c)}, body.text)
    if not decision:
        return ApiResponse(data=None, message=why)
    _save_decisions(c, mt.decisions_of(prof))
    await db.commit()
    return ApiResponse(data={"id": decision["id"]}, message="সিদ্ধান্ত মনে রাখা হলো")


@router.post("/admin/wa/memory/{cid}/decisions/{did}/done", response_model=ApiResponse)
async def done_decision(cid: uuid.UUID, did: str, db: AsyncSession = Depends(get_db),
                        _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    prof, decision = mt.complete_decision({**(c.profile or {}), "decisions": _plain_decisions(c)}, did)
    if not decision:
        raise HTTPException(status_code=404, detail="সিদ্ধান্ত পাওয়া যায়নি")
    _save_decisions(c, mt.decisions_of(prof))
    await db.commit()
    return ApiResponse(data={"id": decision["id"]}, message="সিদ্ধান্ত শেষ হলো")


@router.delete("/admin/wa/memory/{cid}/decisions/{did}", response_model=ApiResponse)
async def delete_decision(cid: uuid.UUID, did: str, db: AsyncSession = Depends(get_db),
                          _a: str = Depends(owner_or_device(OWNER))):
    c = await _get_contact(db, cid)
    prof, removed = mt.remove_decision(c.profile, did)
    if not removed:
        raise HTTPException(status_code=404, detail="সিদ্ধান্ত পাওয়া যায়নি")
    c.profile = prof
    await db.commit()
    return ApiResponse(message="সিদ্ধান্ত মুছে ফেলা হলো")


@router.post("/admin/wa/memory/{cid}/consolidate", response_model=ApiResponse)
async def consolidate_memory(cid: uuid.UUID, db: AsyncSession = Depends(get_db),
                             _a: str = Depends(owner_or_device(OWNER))):
    """Dedupe + archive one person's facts/examples (memory.consolidate_profile).
    Rebuilt from the stored originals; private facts stay sealed."""
    c = await _get_contact(db, cid)
    prof, report = memory.consolidate_profile(c.profile)
    c.profile = prof
    await db.commit()
    return ApiResponse(data=report, message="স্মৃতি গুছিয়ে নেওয়া হলো")


@router.get("/admin/wa/tracking", response_model=ApiResponse)
async def get_tracking(db: AsyncSession = Depends(get_db), _a: str = Depends(owner_or_device(OWNER))):
    """One honest overview: counts and lists come from the same rows, so
    the numbers can never disagree with the list (done / abandoned /
    overdue / stuck / due soon / open / no due date, plus per-person totals)."""
    rows = (await db.execute(select(WaTask, WaContact.name, WaContact.phone)
                             .outerjoin(WaContact, WaContact.id == WaTask.contact_id)
                             .order_by(WaTask.is_done, WaTask.due_at.asc().nullslast()).limit(5000))).all()  # audit 2026-12-16: 200 cut the counts short
    return ApiResponse(data=mt.tracking_overview(
        [(t, (n or p)) for t, n, p in rows], _now()))
