"""N5 (owner plan 2026-12-17): one reply goes out once, whatever the path; the sent list says which path."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.api.v1.routes.master_plan import send_path
from app.assistant import wa_flow
from app.models.wa import WaMessage
from tests.test_deliver_safety import Session, cfg, patch_deliver, queued  # noqa: F401 — fixture reuse


@pytest.mark.asyncio
async def test_the_same_assistant_reply_is_not_sent_twice(Session, monkeypatch):  # noqa: F811
    sent = {"n": 0}

    async def ok(creds, to, body):
        sent["n"] += 1
        return f"wamid.{sent['n']}"

    patch_deliver(monkeypatch, cfg(), ok)
    async with Session() as s:
        c, m1 = await queued(s)
        assert await wa_flow.deliver(s, m1.id) is True
        m2 = WaMessage(contact_id=c.id, direction="out", kind="text", body="উত্তর", reason="answer",
                       status="queued", send_after=datetime.now(timezone.utc), meta={})
        s.add(m2)
        await s.commit()
        assert await wa_flow.deliver(s, m2.id) is False
        await s.refresh(m2)
        assert m2.status == "skipped" and m2.meta.get("dup_of_recent") is True
        assert sent["n"] == 1


@pytest.mark.asyncio
async def test_a_different_reply_or_the_owners_own_send_still_goes(Session, monkeypatch):  # noqa: F811
    sent = {"n": 0}

    async def ok(creds, to, body):
        sent["n"] += 1
        return f"wamid.{sent['n']}"

    patch_deliver(monkeypatch, cfg(), ok)
    async with Session() as s:
        c, m1 = await queued(s)
        assert await wa_flow.deliver(s, m1.id) is True
        other = WaMessage(contact_id=c.id, direction="out", kind="text", body="অন্য কথা", reason="answer",
                          status="queued", send_after=datetime.now(timezone.utc), meta={})
        mine = WaMessage(contact_id=c.id, direction="out", kind="text", body="উত্তর", reason="owner",
                         status="queued", send_after=datetime.now(timezone.utc), meta={})
        s.add_all([other, mine])
        await s.commit()
        assert await wa_flow.deliver(s, other.id) is True
        assert await wa_flow.deliver(s, mine.id) is True
        assert sent["n"] == 3


@pytest.mark.asyncio
async def test_an_old_identical_reply_does_not_block_a_new_one(Session, monkeypatch):  # noqa: F811
    n = {"i": 0}

    async def ok(creds, to, body):
        n["i"] += 1
        return f"wamid.old{n['i']}"

    patch_deliver(monkeypatch, cfg(), ok)
    async with Session() as s:
        c, m1 = await queued(s)
        assert await wa_flow.deliver(s, m1.id) is True
        await s.refresh(m1)
        m1.created_at = datetime.now(timezone.utc) - timedelta(minutes=30)
        m2 = WaMessage(contact_id=c.id, direction="out", kind="text", body="উত্তর", reason="answer",
                       status="queued", send_after=datetime.now(timezone.utc), meta={})
        s.add(m2)
        await s.commit()
        assert await wa_flow.deliver(s, m2.id) is True


def test_send_path_names_the_road():
    row = lambda **k: SimpleNamespace(**{"meta": {}, "status": "sent", "delivery": "sent", "channel": "whatsapp", **k})  # noqa: E731
    assert send_path(row()) == "business"
    assert send_path(row(meta={"phone_fallback": True}, status="sending", delivery="device")) == "phone"
    assert send_path(row(channel="sms")) == "phone"
    assert send_path(row(channel="telegram")) == "other"
    assert send_path(row(status="draft")) == "none"
    assert send_path(row(meta={"phone_fallback": True}, status="draft")) == "none"


@pytest.mark.asyncio
async def test_n10_the_800_warning_reaches_the_owner_once(Session, monkeypatch):  # noqa: F811
    notices: list[str] = []

    async def notice(db, text, *, target="p3", open_path="alerts"):
        notices.append(text)
        return True

    n = {"i": 0}

    async def ok(creds, to, body):
        n["i"] += 1
        return f"wamid.n10-{n['i']}"

    patch_deliver(monkeypatch, cfg(), ok)
    monkeypatch.setattr(wa_flow.alerts, "owner_notice", notice)
    async with Session() as s:
        import json
        await wa_flow._set_val(s, wa_flow.META_COST_KEY, json.dumps({"month": wa_flow._meta_month(), "count": 799, "notified_800": False}))
        await s.commit()
        _c, m1 = await queued(s, phone="8801711000301")
        assert await wa_flow.deliver(s, m1.id) is True
        _c2, m2 = await queued(s, phone="8801711000302")
        assert await wa_flow.deliver(s, m2.id) is True
        assert len(notices) == 1 and "৮০০" in notices[0]
        assert (await wa_flow.get_meta_cost(s))["notified_800"] is True
