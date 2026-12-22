"""Owner spec 2026-12-16 (ABO automation): every ABO event kind, customer codes, payment-SMS forwarding,
VA → ABO actions, kill switch, customer takeover. SQLite + httpx mocks only: no ABO, no Meta, no network.
"""
from __future__ import annotations

import json
from types import SimpleNamespace

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.routes import integrations_abo as abo
from app.assistant import abo_link, wa_coexist
from app.assistant import wa_config as wc
from app.models.models import Notification, Setting
from app.models.wa import InboxCommand, WaContact
from tests.test_abo_integration import TOKEN, URL, make_client


@pytest_asyncio.fixture
async def Session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        for model in (Setting, Notification, WaContact, InboxCommand):
            await conn.run_sync(model.__table__.create)
    yield async_sessionmaker(engine, expire_on_commit=False), engine
    await engine.dispose()


async def seed(Session):
    Sess, _ = Session
    async with Sess() as s:
        await wc.save_abo_secrets(s, {"webhook_token": TOKEN})


async def events(Session):
    Sess, _ = Session
    async with Sess() as s:
        return (await s.execute(select(Notification).where(Notification.type == abo.EVENT_TYPE))).scalars().all()


ORDER = {"type": "order", "order_no": "ABO-1001", "customer_name": "রহিম", "product_name": "ফ্যান", "total": 2500,
         "new_field_from_future": {"x": 1}}


@pytest.mark.asyncio
async def test_order_is_stored_green_in_bangla_and_told_once(Session, monkeypatch):
    await seed(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        assert (await client.post(URL, json=ORDER)).status_code == 200
        assert (await client.post(URL, json=ORDER)).status_code == 200  # ABO retried: same order_no
    got = await events(Session)
    assert len(got) == 1 and got[0].meta["color"] == "green" and got[0].meta["kind"] == "order"
    assert got[0].title.startswith("🛒 নতুন অর্ডার") and "রহিম" in got[0].title
    assert "অর্ডার নম্বর: ABO-1001" in got[0].body and "new_field_from_future" in got[0].body  # unknown field: no crash
    assert len(calls) == 1 and calls[0]["priority"] == 4


@pytest.mark.asyncio
async def test_payment_mismatch_is_red_and_urgent_and_booking_kinds_accepted(Session, monkeypatch):
    await seed(Session)
    calls: list = []
    async with make_client(Session, monkeypatch, calls) as client:
        for p in ({"type": "payment_match_needed", "trx_id": "T1", "amount": 500},
                  {"type": "pre_booking", "pre_booking_no": "PB-1"}, {"type": "booking", "booking_no": "B-1"},
                  {"type": "low_stock", "product_id": 7, "stock": 2}, {"type": "something_new", "x": 1}):
            assert (await client.post(URL, json=p)).status_code == 200
    got = {n.meta["kind"]: n for n in await events(Session)}
    assert got["payment_match_needed"].meta["color"] == "red"
    assert got["pre_booking"].meta["color"] == "green" and got["booking"].meta["color"] == "green"
    assert got["low_stock"].meta["color"] == "yellow" and "something_new" in got
    assert sorted(c["priority"] for c in calls)[0] == 1


@pytest.mark.asyncio
async def test_alert_warning_then_critical_is_one_row_and_told_again(Session, monkeypatch):
    await seed(Session)
    calls: list = []
    base = {"automation": "backup", "severity": "warning", "reason_bn": "x"}
    async with make_client(Session, monkeypatch, calls) as client:
        await client.post(URL, json=base)
        await client.post(URL, json=base)  # within 6 h: updated silently
        await client.post(URL, json={**base, "severity": "critical"})  # worse: told at once
    Sess, _ = Session
    async with Sess() as s:
        rows = (await s.execute(select(Notification).where(Notification.type == abo.ALERT_TYPE))).scalars().all()
    assert len(rows) == 1 and rows[0].severity == "critical" and rows[0].meta["color"] == "red"
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_customer_otp_is_sent_never_stored_and_one_per_minute(Session, monkeypatch, caplog):
    await seed(Session)
    sent: list = []

    async def fake_send(creds, to, code, minutes, template, lang):
        sent.append((to, code))

    async def creds(db):
        return {"token": "t", "phone_number_id": "1"}

    monkeypatch.setattr(abo_link, "_send_wa", fake_send)
    monkeypatch.setattr(wc, "get_secrets", creds)
    abo_link._OTP_SENT.clear()
    calls: list = []
    body = {"type": "customer_otp", "phone": "01712345678", "code": "482913", "expires_in": 300}
    async with make_client(Session, monkeypatch, calls) as client:
        r1 = await client.post(URL, json=body)
        r2 = await client.post(URL, json=body)
        bad = await client.post(URL, json={**body, "phone": "017", "code": "ab"})
    assert r1.status_code == 200 and r1.json()["ok"] is True
    assert r2.status_code == 429 and bad.status_code == 400
    assert sent == [("8801712345678", "482913")]
    Sess, _ = Session
    async with Sess() as s:
        dump = json.dumps([(r.key, r.value) for r in (await s.execute(select(Setting))).scalars().all()], ensure_ascii=False)
        assert not (await s.execute(select(Notification))).scalars().all()
    assert "482913" not in dump and "482913" not in caplog.text
    assert calls == []


@pytest.mark.asyncio
async def test_kill_switch_stops_codes(Session, monkeypatch):
    await seed(Session)
    Sess, _ = Session
    async with Sess() as s:
        await abo_link.set_stopped(s, True)
        abo_link._OTP_SENT.clear()
        out = await abo_link.deliver(s, {"phone": "01712345678", "code": "1234"})
        assert out["sent"] is False and out["status"] == 503
        await abo_link.set_stopped(s, False)
        assert await abo_link.is_stopped(s) is False


def test_payment_sms_whitelist_and_never_a_code():
    assert abo_link.should_forward("bKash", "You have received Tk 500.00 from 01712345678. TrxID ABC123")
    assert abo_link.provider_of("NAGAD") == "nagad" and abo_link.provider_of("16216") == "rocket"
    assert abo_link.provider_of("IslamiBank") == "islamibank" and abo_link.provider_of("CellFin") == "islamibank"
    assert not abo_link.should_forward("bKash", "Your bKash verification code is 123456")
    assert not abo_link.should_forward("NAGAD", "আপনার নগদ ওটিপি 4321")
    assert not abo_link.should_forward("bKash", "Your PIN was changed")
    assert not abo_link.should_forward("+8801712345678", "Received Tk 500")  # a person, not a money sender


@pytest.mark.asyncio
async def test_payment_sms_forward_exact_text_statuses_and_queue(Session, monkeypatch):
    Sess, _ = Session
    seen: list = []
    mode = {"v": "ok"}

    class FakeClient:
        def __init__(self, *a, **k): ...
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False

        async def post(self, url, json=None, headers=None):
            seen.append((url, json, headers))
            if mode["v"] == "down":
                raise httpx.ConnectError("x")
            return httpx.Response(200, json={"status": "matched"})

    monkeypatch.setattr(abo_link.httpx, "AsyncClient", FakeClient)
    text = "You have received Tk 10.00 from 01712345678. TrxID XYZ9"
    async with Sess() as s:
        assert await abo_link.forward_sms(s, "bKash", text, "2026-12-16T00:00:00+00:00", "dev1") == "no_token"
        await wc.save_abo_secrets(s, {"sms_token": "sms-test"})
        assert await abo_link.forward_sms(s, "bKash", text, "2026-12-16T00:00:00+00:00", "dev1") == "matched"
        url, body, headers = seen[-1]
        assert url.endswith("/payment-sms/forward") and headers["X-ABO-SMS-Token"] == "sms-test"
        assert body == {"sender": "bKash", "text": text, "provider": "bkash", "device_id": "dev1",
                        "received_at": "2026-12-16T00:00:00+00:00"}
        mode["v"] = "down"
        assert await abo_link.forward_sms(s, "NAGAD", text, "2026-12-16T00:00:00+00:00", "dev1") == "queued"
        assert len(await abo_link._queue(s)) == 1
        mode["v"] = "ok"
        assert await abo_link.retry_queue(s) == 1 and await abo_link._queue(s) == []
        st = await abo_link.state(s)
        assert st["last_sms_status"] == "matched" and st["sms_counts"]["no_token"] == 1


@pytest.mark.asyncio
async def test_action_retries_5xx_with_same_key_and_not_4xx(Session, monkeypatch):
    Sess, _ = Session
    seen: list = []
    codes = {"seq": [503, 502, 200]}

    class FakeClient:
        def __init__(self, *a, **k): ...
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False

        async def post(self, url, json=None, headers=None):
            seen.append(headers["Idempotency-Key"])
            return httpx.Response(codes["seq"].pop(0))

    async def no_sleep(_s):
        return None

    monkeypatch.setattr(abo_link.httpx, "AsyncClient", FakeClient)
    async with Sess() as s:
        await wc.save_abo_secrets(s, {"actions_token": "act-test"})
        out = await abo_link.act(s, "confirm_payment", {"order_no": "A1"}, sleep=no_sleep)
        assert out["result"] == "ok" and len(seen) == 3 and len(set(seen)) == 1
        seen.clear()
        codes["seq"] = [404]
        assert (await abo_link.act(s, "update_order_status", {}, sleep=no_sleep))["result"] == "not_yet"
        codes["seq"] = [422]
        assert (await abo_link.act(s, "reply_customer", {}, sleep=no_sleep))["result"] == "refused"
        assert len(seen) == 2
        assert (await abo_link.act(s, "delete_everything", {}, sleep=no_sleep))["result"] == "refused"


def test_owner_reply_gives_short_quiet_window_for_everyone():
    # #77 (owner 2026-12-22): the chat always stays in the assistant's hands — a short quiet window after his reply;
    # the old "customer stays with the owner until resumed" is an opt-in switch now.
    cust = SimpleNamespace(category="business", is_family=False)
    friend = SimpleNamespace(category="personal", is_family=False)
    assert wa_coexist.takeover_hours(cust, {}, 12) == 15 / 60
    assert wa_coexist.takeover_hours(friend, {"owner_quiet_min": 30}, 12) == 0.5
    assert wa_coexist.takeover_hours(cust, {"coex": {"customer_hold_until_resume": True}}, 12) == wa_coexist.CUSTOMER_HOLD_HOURS


def test_telegram_menu_buttons_map_to_commands():
    from app.assistant.channels import telegram as tg
    kb = tg.menu_keyboard()
    labels = [b["text"] for row in kb["keyboard"] for b in row]
    assert "⏸ সহকারী থামাও" in labels and tg.MENU_TEXT["▶️ সহকারী চালু করো"] == "/resume"
    assert all(not lbl.startswith("/") for lbl in labels)


@pytest.mark.asyncio
async def test_strangers_business_connection_is_refused(monkeypatch):
    from app.assistant.channels import telegram as tg

    async def fake_call(method, payload, token=None):
        return {"ok": True, "result": {"user": {"id": 12345}}}

    async def no_val(db, key):
        return ""

    monkeypatch.setattr(tg, "_call", fake_call)
    monkeypatch.setattr(tg.flow, "_get_val", no_val)
    monkeypatch.setattr(tg, "is_owner", lambda uid: str(uid) == "999")
    tg._BC_OK.clear()
    assert await tg.business_connection_is_owners(None, "bc-stranger") is False
    assert await tg.business_connection_is_owners(None, None) is False


def test_catalog_links_and_coming_soon():
    from app.assistant import abo_store_sync as st
    p = st._compact_product({"id": 1, "slug": "smart-fan", "name_bn": "স্মার্ট ফ্যান", "price": 2500, "stock_quantity": 0,
                             "status": "coming_soon"})
    assert p["coming_soon"] is True and st.product_link(p) == "https://www.aboenterprise.com/products/smart-fan"
    assert st.service_link({"slug": "ac-repair"}) == "https://www.aboenterprise.com/services/ac-repair"
    assert st._compact_product({"slug": "x", "stock_quantity": 3})["coming_soon"] is False


def test_shop_escalation_rules():
    from app.assistant import wa_brain as b
    assert "ছাড়" in b.shop_escalation("ভাই একটু ছাড় দেন")
    assert "পাইকারি" in b.shop_escalation("আমার ২০ পিস লাগবে")
    assert "পাইকারি" in b.shop_escalation("৫০০০ টাকার মাল নিব")
    assert "মানুষের" in b.shop_escalation("আমি মানুষের সাথে কথা বলতে চাই")
    assert b.shop_escalation("ফ্যানটার দাম কত?") == ""
    assert b.shop_escalation("২ টা লাগবে") == ""
