"""Owner WhatsApp report channel: WhatsApp first, SMS only as honest fallback.

Bug: the report to the owner's other WhatsApp arrived by SMS, never on
WhatsApp. Causes pinned here on the server side: the queued target kept the
raw number format ("017…") so the phone's WhatsApp reply-box/chat matching
missed, and the API/UI claimed "sent on WhatsApp" when it was only queued.
The phone side (PollService owner_wa) now tries WhatsApp Business first,
confirms the Send tap, and reports an SMS fallback honestly in the ack.
"""
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.assistant.channels import alerts
from app.models.models import ActivityLog, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def test_normalize_owner_number_all_formats_one_target():
    for raw in ("01711223344", "+8801711223344", "8801711223344",
                "008801711223344", "1711223344", "01711-223344", " 01711 223344 "):
        assert alerts.normalize_owner_number(raw) == "8801711223344", raw
    assert alerts.normalize_owner_number("") == ""
    assert alerts.normalize_owner_number("Rahim") == "Rahim"  # saved name passes through


@pytest.mark.asyncio
async def test_send_owner_report_queues_canonical_whatsapp_first(Session):
    async with Session() as s:
        res = await alerts.send_owner_report(s, {"owner_whatsapp": "01711223344"})
        assert res["whatsapp_queued"] is True
        assert res["channel"] == "whatsapp_first_sms_fallback"
        assert "SMS" in res["note_bn"]  # honest: queued is not delivered
        cmds = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "owner_wa"))).scalars().all()
        assert len(cmds) == 1
        assert cmds[0].target == "8801711223344"
        assert "রিপোর্ট" in (cmds[0].body or "")


@pytest.mark.asyncio
async def test_send_owner_report_without_number_is_honest(Session):
    async with Session() as s:
        res = await alerts.send_owner_report(s, {"owner_whatsapp": ""})
        assert res["whatsapp_queued"] is False
        assert res["channel"] in ("telegram_only", "none")
        assert "সেট করা নেই" in res["note_bn"]
        cmds = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "owner_wa"))).scalars().all()
        assert cmds == []


@pytest.mark.asyncio
async def test_alert_to_number_off_sends_nothing(Session):
    """“নম্বরে alert পাঠান” OFF: no command is queued, so neither WhatsApp
    nor the phone's SMS fallback can reach the number."""
    async with Session() as s:
        cfg = {"owner_whatsapp": "01711223344", "owner_alert_to_number": False}
        res = await alerts.send_owner_report(s, cfg)
        assert res["whatsapp_queued"] is False
        assert "বন্ধ আছে" in res["note_bn"]
        assert await alerts.relay_to_owner_whatsapp(s, cfg, "জরুরি জানান") is False
        cmds = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "owner_wa"))).scalars().all()
        assert cmds == []


@pytest.mark.asyncio
async def test_same_alert_not_repeated(Session):
    """The same alert text to the number is queued once, not again and again."""
    async with Session() as s:
        cfg = {"owner_whatsapp": "01711223344", "owner_alert_to_number": True}
        assert await alerts.relay_to_owner_whatsapp(s, cfg, "জরুরি জানান: একই কথা") is True
        assert await alerts.relay_to_owner_whatsapp(s, cfg, "জরুরি জানান: একই কথা") is False
        assert await alerts.relay_to_owner_whatsapp(s, cfg, "জরুরি জানান: অন্য কথা") is True
        cmds = (await s.execute(select(InboxCommand).where(InboxCommand.kind == "owner_wa"))).scalars().all()
        assert len(cmds) == 2


def test_alert_to_number_default_is_on_and_honest():
    assert alerts.owner_alert_to_number_on({}) is True
    assert alerts.owner_alert_to_number_on(None) is True
    assert alerts.owner_alert_to_number_on({"owner_alert_to_number": False}) is False
