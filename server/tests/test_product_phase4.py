"""Product roadmap phase 4 (2026-12-16): weekly backup to the owner's Telegram + daily health alerts."""
from __future__ import annotations

import gzip
import io
import json
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import wa_assistant as wa_routes
from app.assistant import backup, watchdog
from app.assistant import wa_flow as flow
from app.assistant.channels import telegram as tg
from app.models.models import ActivityLog, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaNote, WaTask


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, Notification, WaContact, WaMessage, WaNote, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
        await conn.execute(text("ALTER TABLE wa_contacts ADD COLUMN person_id CHAR(32)"))
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


async def _seed(db, n_msgs=3):
    c = WaContact(phone="8801711000000", channel="whatsapp", name="করিম", category="business", priority=5, mode="inherit",
                  state="assistant", is_vip=False, is_family=False, is_blocked=False, unread=0)
    db.add(c)
    await db.flush()
    for i in range(n_msgs):
        db.add(WaMessage(contact_id=c.id, direction="in", kind="text", body=f"বার্তা {i}", status="received"))
    db.add(WaTask(contact_id=c.id, title="টাকা পাঠানো", source="manual", is_done=False))
    db.add(WaNote(contact_id=c.id, text="ভালো ক্রেতা"))
    db.add(Setting(key="telegram_bot_token", value="SECRET-TOKEN", data_type="string", is_secret=True, is_editable=False, description="x"))
    await db.commit()
    return c


@pytest.mark.asyncio
async def test_backup_has_people_messages_tasks_notes_and_never_settings(db):
    await _seed(db)
    blob, counts = await backup.build(db)
    assert counts == {"wa_contacts": 1, "wa_messages": 3, "wa_tasks": 1, "wa_notes": 1}
    assert backup.verify(blob, counts)
    raw = gzip.decompress(blob).decode("utf-8")
    assert "SECRET-TOKEN" not in raw and "telegram_bot_token" not in raw
    lines = [json.loads(x) for x in raw.splitlines()]
    assert lines[0]["format"] == backup.FORMAT and any(x.get("r", {}).get("body") == "বার্তা 2" for x in lines[1:])


@pytest.mark.asyncio
async def test_a_damaged_or_short_file_fails_the_check(db):
    await _seed(db)
    blob, counts = await backup.build(db)
    assert not backup.verify(blob[: len(blob) // 2], counts)
    assert not backup.verify(blob, {**counts, "wa_messages": 4})
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb") as gz:
        gz.write(b'{"format": 99}\n')
    assert not backup.verify(buf.getvalue(), {})


@pytest.mark.asyncio
async def test_backup_is_not_called_done_without_telegram_and_is_sent_when_connected(db, monkeypatch):
    await _seed(db)

    async def noop(_db):
        return None
    monkeypatch.setattr(tg, "ensure_loaded", noop)
    monkeypatch.setattr(tg, "configured", lambda: False)
    assert (await backup.run(db)) == {"ok": False, "why": "telegram-not-connected"}
    sent: list = []

    async def fake_doc(chat, name, data, caption=""):
        sent.append((chat, name, len(data), caption))
        return True
    monkeypatch.setattr(tg, "configured", lambda: True)
    monkeypatch.setattr(tg, "owner_id", lambda: "42")
    monkeypatch.setattr(tg, "send_document", fake_doc)
    res = await backup.run(db)
    assert res["ok"] and res["counts"]["wa_messages"] == 3
    assert sent[0][0] == "42" and sent[0][1].endswith(".jsonl.gz") and "যাচাই ✓" in sent[0][3]


@pytest.mark.asyncio
async def test_weekly_backup_stays_off_until_switched_on_then_runs_once_a_week(db, monkeypatch):
    await _seed(db)
    calls: list[int] = []

    async def fake_run(_db):
        calls.append(1)
        return {"ok": True, "counts": {}}
    monkeypatch.setattr(backup, "run", fake_run)

    async def no_alerts(_db):
        return 0
    monkeypatch.setattr(watchdog, "run", no_alerts)
    await flow.run_cron(db)
    assert calls == []  # OFF by default
    await wa_routes.backup_switch(wa_routes.BackupSwitchIn(on=True), db, "owner")
    await flow.run_cron(db)
    hour = flow.brain.now_dhaka().hour
    if hour >= 2:
        assert calls == [1]
        await flow._set_val(db, "va_backup_try", "")  # even with a new try allowed, a week has not passed
        await db.commit()
        await flow.run_cron(db)
        assert calls == [1]


@pytest.mark.asyncio
async def test_health_alerts_tell_business_app_unopened_and_stay_quiet_when_fine(db, monkeypatch):
    c = await _seed(db)
    from app.assistant import ai_hub, wa_send
    from app.assistant import wa_config as wcfg

    async def ai_ok(_db):
        return {"total": 3, "usable": 2}

    async def creds(_db):
        return {"token": "x", "phone_number_id": "1"}
    monkeypatch.setattr(ai_hub, "usable_summary", ai_ok)
    monkeypatch.setattr(wcfg, "get_secrets", creds)
    monkeypatch.setattr(wa_send, "ready", lambda c: True)
    now = datetime.now(timezone.utc)
    db.add(WaMessage(contact_id=c.id, direction="out", kind="text", body="ok", status="sent", reason="owner", wa_id="wamid.1",
                     created_at=now - timedelta(days=2)))
    await db.commit()
    assert await watchdog.problems(db, now) == []  # sqlite: size unknown → never an alarm
    assert any("১২ দিন" in p for p in await watchdog.problems(db, now + timedelta(days=10)))

    async def ai_dead(_db):
        return {"total": 3, "usable": 0}
    monkeypatch.setattr(ai_hub, "usable_summary", ai_dead)
    assert any("এআই" in p for p in await watchdog.problems(db, now))
