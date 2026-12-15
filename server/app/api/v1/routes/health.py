import os
from fastapi import APIRouter
from sqlalchemy import text
from app.core.database import AsyncSessionLocal
from datetime import datetime, timezone

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_check():
    commit = (os.getenv("RENDER_GIT_COMMIT") or "")[:7] or None
    return {
        "status": "ok",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "service": "Sumon VA API",
        "version": "1.0.2",
        "commit": commit,
        # 2026-12-15: whether the minute scheduler is alive (no secrets, just a yes/no and how long ago it ticked)
        "scheduler": _scheduler_state(),
    }


def _scheduler_state() -> dict:
    from app.core import scheduler

    last = scheduler.LAST_TICK.get("at")
    ago = int(datetime.now(timezone.utc).timestamp() - last) if last else None
    return {"running": bool(last) and ago is not None and ago < 300, "last_tick_seconds_ago": ago}


@router.get("/health/db")
async def db_health():
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(text("SELECT 1"))
        return {"status": "ok", "database": "connected"}
    except Exception:
        import logging
        logging.getLogger(__name__).exception("DB health check failed")
        return {"status": "error", "database": "unavailable"}


@router.get("/health/ready")
async def readiness():
    """Kubernetes-style readiness probe."""
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(text("SELECT 1"))
        return {"ready": True}
    except Exception:
        from fastapi import status
        from fastapi.responses import JSONResponse
        return JSONResponse({"ready": False}, status_code=status.HTTP_503_SERVICE_UNAVAILABLE)
