"""Automated tests for SUMONIX AI Phase 4 (PR-05 Business Lifecycle & PR-06 Owner Approval)."""
from __future__ import annotations

import pytest

from app.assistant import abo_link, business_workflow as bw


class _FakeDB:
    async def commit(self):
        return None


@pytest.fixture
def memory_store(monkeypatch):
    store: dict[str, str] = {}

    async def fake_get(db, key):
        return store.get(key, "")

    async def fake_set(db, key, val):
        store[key] = val

    from app.assistant import wa_flow as flow
    monkeypatch.setattr(flow, "_get_val", fake_get)
    monkeypatch.setattr(flow, "_set_val", fake_set)
    return store


def test_pr05_state_transitions_enforce_safety():
    assert bw.can_transition("pending_owner_approval", "approved")
    assert bw.can_transition("pending_owner_approval", "rejected")
    assert bw.can_transition("approved", "executing")
    assert bw.can_transition("executing", "completed")
    assert bw.can_transition("executing", "failed")
    # Terminal states cannot be re-executed
    assert not bw.can_transition("completed", "approved")
    assert not bw.can_transition("rejected", "approved")
    assert not bw.can_transition("cancelled", "executing")


@pytest.mark.asyncio
async def test_pr05_pr06_order_draft_idempotency_and_honest_abo_completion(memory_store, monkeypatch):
    db = _FakeDB()
    calls: list[tuple[str, dict]] = []

    async def fake_act(db_, action, data):
        calls.append((action, data))
        return {"result": "ok", "text": "হয়ে গেছে"}

    monkeypatch.setattr(abo_link, "act", fake_act)

    r1 = await bw.create_approval_request(
        db, kind="order_draft", customer_name="রহিম", contact_id="c1",
        summary="🛒 নতুন অর্ডার: ১টি টি-শার্ট", payload={"items": "১টি টি-শার্ট"},
        idempotency_key="order:c1:sig1",
    )
    # Duplicate creation with same idempotency_key returns existing record
    r2 = await bw.create_approval_request(
        db, kind="order_draft", customer_name="রহিম", contact_id="c1",
        summary="🛒 নতুন অর্ডার: ১টি টি-শার্ট", payload={"items": "১টি টি-শার্ট"},
        idempotency_key="order:c1:sig1",
    )
    assert r1["id"] == r2["id"]
    assert r1["state"] == "pending_owner_approval"

    res = await bw.decide_approval(db, r1["id"], decision="approve")
    assert res["ok"] is True
    assert res["item"]["state"] == "completed"
    assert len(calls) == 1
    assert calls[0][0] == "update_order_status"

    # Re-approving an already completed request is blocked
    dup = await bw.decide_approval(db, r1["id"], decision="approve")
    assert dup["ok"] is False
    assert dup["error"] == "already_decided"
    assert len(calls) == 1


@pytest.mark.asyncio
async def test_pr06_never_claims_completed_when_abo_not_confirmed(memory_store, monkeypatch):
    db = _FakeDB()

    async def fake_act_not_yet(db_, action, data):
        return {"result": "not_yet", "text": "ওয়েবসাইটে এই সুবিধা এখনো চালু হয়নি"}

    monkeypatch.setattr(abo_link, "act", fake_act_not_yet)

    rec = await bw.create_approval_request(
        db, kind="demo", customer_name="করিম", contact_id="c2",
        summary="↩️ ডেমো বুকিং: করিম — আগামীকাল ৩টা", payload={"slot": "tomorrow 3pm"},
    )
    res = await bw.decide_approval(db, rec["id"], decision="approve")
    assert res["ok"] is True
    assert res["item"]["state"] == "failed"  # NEVER fake completed!
    assert res["item"]["abo_result"] == "not_yet"


@pytest.mark.asyncio
async def test_pr06_refund_approval_never_auto_transfers_money(memory_store, monkeypatch):
    db = _FakeDB()
    called = False

    async def fake_act(db_, action, data):
        nonlocal called
        called = True
        return {"result": "ok", "text": "ok"}

    monkeypatch.setattr(abo_link, "act", fake_act)

    rec = await bw.create_approval_request(
        db, kind="refund", customer_name="সালমা", contact_id="c3",
        summary="↩️ টাকা ফেরত: সালমা — অর্ডার #৪৪", payload={"order_id": "44"},
    )
    res = await bw.decide_approval(db, rec["id"], decision="approve")
    assert res["ok"] is True
    assert res["item"]["state"] == "approved"
    assert called is False, "Refund must remain manual verification, never blind auto-transfer"
