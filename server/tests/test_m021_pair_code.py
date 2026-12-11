"""M021 — a paired phone can make a pair-code for a new phone (POST /device/pair-code),
and that code actually pairs the new phone. In-memory SQLite only; the handler is
called directly (auth dependency bypassed — the route itself is owner_or_device(OWNER))."""
from __future__ import annotations

from datetime import datetime

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import inbox as ib
from app.core.security import hash_password
from app.models.models import ActivityLog, AdminUser, Setting
from app.models.wa import InboxDevice, InboxPairCode


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, AdminUser, InboxDevice, InboxPairCode):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture(autouse=True)
def _naive_now(monkeypatch):
    monkeypatch.setattr(ib, "_now", lambda: datetime.utcnow())  # SQLite returns naive datetimes


@pytest.mark.asyncio
async def test_device_pair_code_roundtrip(Session):
    async with Session() as s:
        owner = AdminUser(email="owner@example.com", password_hash=hash_password("x"),
                          name="সুমন", role="super_admin", is_active=True)
        s.add(owner)
        await s.flush()
        resp = await ib.device_pair_code(db=s, admin_id=str(owner.id))
        code = resp.data["code"]
        assert len(code) == 8 and all(c in ib.CODE_ALPHABET for c in code)
        assert resp.data["minutes"] == 10
        # the generated code pairs a new phone, once
        paired = await ib.device_pair(ib.PairIn(code=code, name="নতুন ফোন"), db=s)
        assert paired["device_id"] and paired["token"]
        with pytest.raises(Exception):
            await ib.device_pair(ib.PairIn(code=code, name="আবার"), db=s)
