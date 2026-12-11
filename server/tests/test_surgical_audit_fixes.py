"""Regression tests for critical/high production audit fixes."""
from __future__ import annotations

import socket
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import coex, inbox as ib, wa_assistant
from app.assistant import abo_store_sync, ai_hub, privacy, wa_brain as brain, wa_config as wcfg, wa_flow, wa_payments
from app.assistant.channels import ingest as ch_ingest, telegram
from app.assistant.master_plan import live_call, memory_crm, outbound_jobs
from app.core.url_safety import validate_external_url
from app.models.models import ActivityLog, AdminUser, Notification, Setting
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage, WaTask


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, ActivityLog, AdminUser, Notification, WaContact, WaMessage, WaTask, InboxDevice, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.mark.asyncio
async def test_coex_send_voice_imports_privacy_and_blocks_emergency_stop(Session):
    async with Session() as s:
        await wcfg.save_config(s, {"enabled": False, "master_plan": {"emergency_stop": True}}, scope="web")
        with pytest.raises(HTTPException) as exc:
            await coex.coex_send_voice(coex.CoexVoiceSendIn(contact_id=uuid.uuid4(), text="সালাম"), db=s, _a="owner")
        assert exc.value.status_code == 409


@pytest.mark.asyncio
async def test_ingest_seals_private_contact_immediately(Session):
    async with Session() as s:
        c = WaContact(phone="tg:private1", name="ভাই", channel="telegram", category="personal")
        s.add(c)
        await s.commit()
        mid = await ch_ingest.ingest(
            s, channel="telegram", key="tg:private1", name="ভাই",
            body="বাসার জরুরি কথা", ext_id="m-priv-1",
        )
        await s.commit()
        msg = await s.get(WaMessage, mid)
        assert msg is not None
        assert msg.body is not None and msg.body.startswith("enc1:")
        assert privacy.unseal(msg.body) == "বাসার জরুরি কথা"


@pytest.mark.asyncio
async def test_device_ingest_self_replied_works_and_seals_private(Session):
    async with Session() as s:
        c = WaContact(phone="notif:com.whatsapp:Brother", name="Brother", channel="notif", category="family", is_family=True, unread=2)
        dev = InboxDevice(name="Vivo", token_hash="h" * 64, last_seen_at=datetime.now(timezone.utc))
        s.add_all([c, dev])
        await s.flush()
        task = WaTask(contact_id=c.id, title="Brother-কে কলব্যাক করুন", is_done=False)
        s.add(task)
        await s.commit()

        from starlette.background import BackgroundTasks
        bg = BackgroundTasks()
        item = ib.IngestItem(type="self_replied", channel="notif", sender="Brother", app="com.whatsapp", body="হ্যাঁ বাসায় আছি", ext_id="sr1")
        out = await ib.device_ingest(ib.IngestIn(items=[item]), background=bg, dev=dev, db=s)
        assert out["skipped"] == 0

        await s.refresh(c)
        await s.refresh(task)
        assert c.state == "owner" and c.unread == 0
        # No auto-complete: the owner's reply only SUGGESTS the callback task
        # might be done — the task stays open until he confirms it himself.
        assert task.is_done is False
        notes = (await s.execute(select(Notification).where(Notification.type == wa_flow.TASK_MAYBE_DONE_TYPE))).scalars().all()
        assert len(notes) == 1 and "নিশ্চিত করবেন" in notes[0].title and "কলব্যাক করুন" in (notes[0].body or "")
        msgs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out"))).scalars().all()
        assert len(msgs) == 1
        assert msgs[0].body.startswith("enc1:")
        assert privacy.unseal(msgs[0].body) == "হ্যাঁ বাসায় আছি"


@pytest.mark.asyncio
async def test_telegram_unseals_draft_and_seals_owner_reply(Session, monkeypatch):
    sent_texts: list[str] = []

    async def fake_send(chat_id, text, reply_markup=None):
        sent_texts.append(text)
        return "tg-card-101"

    async def fake_deliver(db, mid):
        return True

    monkeypatch.setattr(telegram, "configured", lambda: True)
    monkeypatch.setattr(telegram.settings, "TELEGRAM_OWNER_ID", "99999")
    monkeypatch.setattr(telegram, "send_text", fake_send)
    monkeypatch.setattr(wa_flow, "deliver", fake_deliver)

    async with Session() as s:
        c = WaContact(phone="tg:fam9", name="আম্মু", channel="telegram", category="family", is_family=True)
        s.add(c)
        await s.flush()
        inc = WaMessage(contact_id=c.id, direction="in", channel="telegram", body=privacy.seal("কেমন আছো?"), status="received")
        drf = WaMessage(contact_id=c.id, direction="out", channel="telegram", body=privacy.seal("আলহামদুলিল্লাহ ভালো আছি"), status="draft")
        s.add_all([inc, drf])
        await s.commit()

        await telegram.send_approval(s, c, inc, "কেমন আছো?", drf)
        # Family/private: neither the incoming words nor the draft leave for
        # Telegram — only redaction placeholders; the owner reads in the app.
        assert sent_texts and "কেমন আছো?" not in sent_texts[0]
        assert "আলহামদুলিল্লাহ ভালো আছি" not in sent_texts[0]
        assert "enc1:" not in sent_texts[0]
        assert "অ্যাপে দেখুন" in sent_texts[0]

        # The buttons still act on the stored (sealed) draft: approval works
        # even though its text was never shown on the card.
        note = await telegram._approve_from_telegram(s, str(drf.id), True)
        assert "যায়নি" not in note and "বদলে গেছে" not in note and "মেয়াদ শেষ" not in note
        await s.refresh(drf)
        assert drf.status == "queued"

        await telegram._owner_reply_from_telegram(s, "99999", {"message_id": "tg-card-101"}, "আমি আসছি আম্মু")
        out_msgs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.reason == "owner"))).scalars().all()
        assert len(out_msgs) == 1
        assert out_msgs[0].body.startswith("enc1:")
        assert privacy.unseal(out_msgs[0].body) == "আমি আসছি আম্মু"


@pytest.mark.asyncio
async def test_telegram_stop_and_resume_sync_app_and_web_scopes(Session):
    async with Session() as s:
        await wcfg.save_config(s, {"mode": "auto"}, scope="app")
        await wcfg.save_config(s, {"mode": "auto"}, scope="web")
        await telegram._owner_command(s, "/stop")
        assert (await wcfg.load_config(s, force=True, scope="app"))["mode"] == "shadow"
        assert (await wcfg.load_config(s, force=True, scope="web"))["mode"] == "shadow"
        await telegram._owner_command(s, "/resume")
        assert (await wcfg.load_config(s, force=True, scope="app"))["mode"] == "auto"
        assert (await wcfg.load_config(s, force=True, scope="web"))["mode"] == "auto"


@pytest.mark.asyncio
async def test_emergency_stop_preserved_and_blocks_outbound_and_payments(Session, monkeypatch):
    async with Session() as s:
        from app.assistant import brain_orchestrator as bo
        await bo.set_emergency_stop(s, True)
        app_cfg = await wcfg.load_config(s, force=True, scope="app")
        assert app_cfg["master_plan"]["emergency_stop"] is True

        await outbound_jobs.schedule_job(
            s, contact_id=None, name="টেস্ট কল", phone="8801711111111", message="হ্যালো",
            when_dt=datetime.now(timezone.utc) - timedelta(minutes=5),
        )
        ran = await outbound_jobs.run_due_jobs(s, datetime.now(timezone.utc), app_cfg)
        assert ran == 0

        # Also test payment confirmation blocks when emergency_stop is True
        c = WaContact(phone="8801722222222", name="করিম", channel="whatsapp")
        s.add(c)
        await s.commit()
        rec = await wa_payments.initiate_payment_check(s, target_query="করিম", amount=500)
        with pytest.raises(ValueError, match="emergency_stop_active"):
            await wa_payments.approve_and_send_confirmation(s, rec["id"], contact_id=str(c.id))

        # Disable emergency_stop, fail deliver(), ensure state does NOT become AWAITING_RECIPIENT_REPLY
        await bo.set_emergency_stop(s, False)
        await wcfg.save_config(s, {"enabled": True, "master_plan": {"emergency_stop": False}}, scope="web")

        async def fail_deliver(db, mid):
            m = await db.get(WaMessage, mid)
            if m:
                m.status = "failed"
                m.error = "window closed"
                await db.commit()
            return False

        monkeypatch.setattr(wa_flow, "deliver", fail_deliver)
        out = await wa_payments.approve_and_send_confirmation(s, rec["id"], contact_id=str(c.id))
        assert out["state"] == "APPROVAL_GRANTED"


@pytest.mark.asyncio
async def test_auto_organize_skips_personal_private_contacts(Session, monkeypatch):
    called: list[uuid.UUID] = []

    async def spy_suggest(db, cid):
        called.append(cid)
        return {"text": "হ্যালো"}

    from app.assistant import wa_ai
    monkeypatch.setattr(wa_ai, "suggest_reply", spy_suggest)

    async with Session() as s:
        c = WaContact(phone="8801733333333", name="বন্ধু", channel="whatsapp", category="personal", is_family=False, unread=1)
        s.add(c)
        await s.commit()
        res = await wa_assistant.bulk_inbox_action(wa_assistant.BulkInboxIn(action="auto_organize"), db=s, admin_id="owner")
        assert res.data["drafted"] == 0
        assert called == []


@pytest.mark.asyncio
async def test_ssrf_blocks_private_and_insecure_urls(monkeypatch):
    # The SSRF guard resolves hostnames; this sandbox's DNS answers every name
    # with a 198.18.0.0/15 (CGNAT) address, which the guard correctly rejects.
    # Fake DNS so the test asserts the guard's logic, not the sandbox resolver.
    monkeypatch.setattr(socket, "getaddrinfo",
                        lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))])
    for bad in ("http://127.0.0.1:8000", "https://localhost/v1", "https://169.254.169.254/latest", "https://10.0.0.1/api", "wss://192.168.1.5", "https://user:pass@example.com"):
        with pytest.raises(ValueError):
            validate_external_url(bad, allow_ws=bad.startswith("ws"))
    assert validate_external_url("https://api.aboenterprise.com/") == "https://api.aboenterprise.com"
    assert validate_external_url("wss://lk.example", allow_ws=True) == "wss://lk.example"

    with pytest.raises(ValueError):
        abo_store_sync.normalize_api_base("http://127.0.0.1:8080")

    res = await live_call.create_outbound_call("8801711111111", "room-1", cfg={"master_plan": {"live_call": True}, "call_line": {"number": "09638", "sip_trunk_id": "t1", "livekit_url": "https://127.0.0.1"}}, secrets={"livekit_api_key": "k", "livekit_api_secret": "s"})
    # Ensure env vars missing or unsafe livekit url fails safely
    assert res["ok"] is False


def test_protected_reasons_include_condolence_sick_and_call_missed():
    for reason in ("condolence", "sick", "sensitive", "vip_tactful", "voice", "media_ack", "call_missed"):
        assert reason in brain.PROTECTED


def test_memory_crm_mixed_naive_and_aware_datetimes():
    naive_now = datetime(2026, 12, 7, 12, 0)
    aware_start = datetime(2026, 12, 7, 10, 0, tzinfo=timezone.utc)
    facts: list[dict] = []
    memory_crm.remember(facts, "need:c1", "প্রিন্টিং অর্ডার", aware_start)
    hits = memory_crm.recall(facts, at=naive_now)
    assert len(hits) == 1
    k = memory_crm.knock(datetime(2026, 12, 7, 12, 0), [{"priority": 2, "title": "x"}], aware_start)
    assert k is None  # within 3h window without raising TypeError


@pytest.mark.asyncio
async def test_device_poll_locks_reply_and_owner_wa_commands(Session):
    async with Session() as s:
        dev = InboxDevice(name="Vivo", token_hash="k" * 64, last_seen_at=datetime.now(timezone.utc))
        s.add(dev)
        await s.flush()
        cmd = InboxCommand(device_id=dev.id, kind="owner_wa", target="Rahim", body="হ্যালো", status="pending")
        s.add(cmd)
        await s.commit()

        out1 = await ib.device_poll(wait=0, dev=dev, db=s)
        assert len(out1["commands"]) == 1
        out2 = await ib.device_poll(wait=0, dev=dev, db=s)
        assert len(out2["commands"]) == 0
