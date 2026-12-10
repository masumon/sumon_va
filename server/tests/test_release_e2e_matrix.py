"""Release-readiness end-to-end matrix: tests real FastAPI routes, DB persistence,
assistant f0 commands, brain safety hard stops, and SQL migration presence."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant import f0
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.core.database import Base, get_db
from app.core.device_auth import hash_token, new_token
from app.main import app
from app.models.models import AdminUser, Notification, Setting  # noqa: F401
from app.models.wa import (  # noqa: F401
    InboxCommand,
    InboxDevice,
    WaContact,
    WaMessage,
    WaNote,
    WaTask,
)

_TABLES = [
    AdminUser.__table__,
    Setting.__table__,
    Notification.__table__,
    WaContact.__table__,
    WaMessage.__table__,
    WaNote.__table__,
    WaTask.__table__,
    InboxDevice.__table__,
    InboxCommand.__table__,
]


async def _make_session() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda sc: Base.metadata.create_all(sc, tables=_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


@pytest.mark.asyncio
async def test_unauthenticated_admin_route_is_401():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        r = await client.get("/api/v1/admin/wa/overview")
        assert r.status_code == 401


@pytest.mark.asyncio
async def test_e2e_f0_db_persistence_and_safety():
    db = await _make_session()
    try:
        now = datetime.now(timezone.utc)
        c = WaContact(
            name="রহিম",
            phone="8801711000111",
            channel="whatsapp",
            category="customer",
            unread=1,
            last_inbound_at=now,
        )
        db.add(c)
        await db.flush()
        db.add(
            WaMessage(
                contact_id=c.id,
                direction="in",
                channel="whatsapp",
                kind="text",
                body="ভাই পণ্যটি কখন পাব?",
                status="received",
                created_at=now,
            )
        )
        await db.commit()

        # 1. Task add -> list roundtrip
        t_add = await f0.run(db, "কাজ যোগ করো কাল রহিমকে ফোন দিতে হবে", now=now)
        assert t_add["intent"] == "add_task"
        t_list = await f0.run(db, "আমার কাজ", now=now)
        assert t_list["intent"] == "tasks"
        assert any("রহিম" in it["title"] for it in t_list["items"])

        # 2. Memory remember -> recall roundtrip
        mem_add = await f0.run(db, "রহিম সম্পর্কে মনে রাখো সে সিলেটে থাকে", now=now)
        assert mem_add["intent"] == "remember"
        mem_get = await f0.run(db, "রহিম সম্পর্কে কী জানো", now=now)
        assert mem_get["intent"] == "memory"
        assert any("সিলেট" in it["title"] or "সিলেট" in it.get("subtitle", "") for it in mem_get["items"])

        # 3. Reply creates DRAFT only (never auto-sends)
        rep = await f0.run(db, "রহিমকে বলো কাল আসব", now=now)
        assert rep["intent"] == "reply"
        assert rep.get("draft") is not None
        drafts = (await db.execute(select(WaMessage).where(WaMessage.status == "draft"))).scalars().all()
        assert len(drafts) == 1

        # 4. Partial sentence asks follow-up and creates NO extra draft
        part = await f0.run(db, "রহিমকে বলো", now=now)
        assert part["intent"] == "partial_reply"
        assert "রহিম" in part["answer"]
        drafts_after = (await db.execute(select(WaMessage).where(WaMessage.status == "draft"))).scalars().all()
        assert len(drafts_after) == 1

        # 5. Pending detects real unread contact
        pend = await f0.run(db, "কে অপেক্ষা করছে?", now=now)
        assert pend["intent"] == "pending"
        assert any("রহিম" in it["title"] for it in pend["items"])
    finally:
        await db.close()


@pytest.mark.asyncio
async def test_e2e_authenticated_admin_routes_contract():
    db = await _make_session()
    tok = new_token()
    revoked_tok = new_token()
    now = datetime.now(timezone.utc)
    admin = AdminUser(
        name="Owner",
        email="owner@example.com",
        password_hash="x",
        role="super_admin",
        is_active=True,
        is_deleted=False,
    )
    db.add(admin)
    await db.flush()
    db.add(InboxDevice(name="Vivo Test", admin_id=admin.id, token_hash=hash_token(tok)))
    db.add(InboxDevice(name="Revoked Phone", admin_id=admin.id, token_hash=hash_token(revoked_tok), revoked_at=now))
    await db.commit()

    async def _override_db():
        yield db

    app.dependency_overrides[get_db] = _override_db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Revoked token must be rejected
            r_rev = await client.get("/api/v1/admin/wa/overview", headers={"Authorization": f"Bearer {revoked_tok}"})
            assert r_rev.status_code == 401

            # Active paired device token must succeed on all core routes
            hdr = {"Authorization": f"Bearer {tok}"}
            for path in (
                "/api/v1/admin/wa/overview",
                "/api/v1/admin/wa/digest/latest",
                "/api/v1/admin/wa/privacy/ai-audit?days=7",
                "/api/v1/admin/inbox/channels",
                "/api/v1/admin/wa/config",
                "/api/v1/admin/wa/coex/status",
            ):
                resp = await client.get(path, headers=hdr)
                assert resp.status_code == 200, f"{path} failed: {resp.status_code} {resp.text}"
                body = resp.json()
                assert body.get("success") is True
    finally:
        app.dependency_overrides.clear()
        await db.close()


def test_brain_hard_stops_and_sql_files_present():
    for risky in ("দাম ৫০০০ টাকা পাঠিয়ে দাও", "আমার OTP 123456", "https://bit.ly/phish123"):
        d_risk = brain.confidence_gate(
            brain.Decision(reply="ঠিক আছে", confidence=0.95, priority=3),
            risky,
            {**wcfg.DEFAULT_CONFIG, "enabled": True},
        )
        assert d_risk.get("action") != "auto_send"

    sql_dir = Path(__file__).resolve().parent.parent / "manual_sql"
    assert (sql_dir / "0005_unified_safety.sql").is_file()
    assert (sql_dir / "0005_unified_safety_ROLLBACK.sql").is_file()
