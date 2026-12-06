"""Central AI Brain Orchestrator API routes (/admin/wa/brain/*).

Lives under /admin/wa/ so the Android VaBridgeModule allowlist permits it
without requiring any extra native allowlist edits. Protected by wa.manage (OWNER).
"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import brain_orchestrator as brain_orch
from app.assistant import wa_config as wcfg
from app.core.database import get_db
from app.core.device_auth import owner_or_device
from app.schemas.schemas import ApiResponse

router = APIRouter(tags=["Central Brain"])


class BrainPlanIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=1500)
    channel: str = Field(default="", max_length=40)
    source: str = Field(default="owner_app", max_length=40)
    is_family: bool = False


class EmergencyStopIn(BaseModel):
    stop: bool


@router.get("/admin/wa/brain/status", response_model=ApiResponse)
async def get_brain_status(_a: str = Depends(owner_or_device("wa.manage")),
                           db: AsyncSession = Depends(get_db)):
    return ApiResponse(data=await brain_orch.brain_status(db))


@router.post("/admin/wa/brain/plan", response_model=ApiResponse)
async def plan_brain_action(body: BrainPlanIn,
                            actor: str = Depends(owner_or_device("wa.manage")),
                            db: AsyncSession = Depends(get_db)):
    cfg = await wcfg.load_config(db, scope="app")
    plan = brain_orch.plan_execution(
        body.text,
        actor=actor or "owner",
        role="super_admin",
        source=body.source,
        channel=body.channel,
        is_family=body.is_family,
        cfg=cfg,
    )
    return ApiResponse(data=brain_orch.plan_to_dict(plan))


@router.post("/admin/wa/brain/emergency-stop", response_model=ApiResponse)
async def toggle_emergency_stop(body: EmergencyStopIn,
                                _a: str = Depends(owner_or_device("wa.manage")),
                                db: AsyncSession = Depends(get_db)):
    res = await brain_orch.set_emergency_stop(db, body.stop)
    return ApiResponse(data=res, message=res["note"])
