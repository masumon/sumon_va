"""Owner scorecard (2026-12-15). Rules-only (AI off), deterministic.

Cases of phase 0 must pass today; later-phase cases are reported (xfail, not strict) until their phase lands.
Run `pytest tests/test_owner_scorecard.py -q -rxX` to see the score.
"""
from __future__ import annotations

import copy

import pytest

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg

from tests.owner_scorecard_cases import CASES, PROMISE_WORDS

CURRENT_PHASE = 5  # raised as each restoration phase lands


def _cfg() -> dict:
    c = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    c.update(enabled=True, mode="auto")
    c["ai"] = {**c["ai"], "enabled": False, "family_ai": True}  # owner decision 1-ক (2026-12-15)
    return c


def check(case: dict, d: "brain.Decision", cfg: dict) -> list[str]:
    """Every rule the case states; returns the list of violations (empty = pass)."""
    bad: list[str] = []
    reply = d.reply or ""
    if case.get("silent") and reply:
        bad.append(f"must stay silent, replied: {reply!r}")
    if case.get("reply") and not reply:
        bad.append("must reply, stayed silent")
    if case.get("notify") is True and not d.notify:
        bad.append("owner must be told (notify=False)")
    if case.get("max_priority") and d.priority > case["max_priority"]:
        bad.append(f"priority {d.priority} > {case['max_priority']}")
    if case.get("no_promise"):
        hits = [w for w in PROMISE_WORDS if w in reply]
        if hits:
            bad.append(f"promised on the owner's behalf: {hits}")
    if case.get("hold"):
        gate = brain.confidence_gate(d, case["text"], cfg)
        if reply and gate.get("action") == "auto_send" and d.source != "minimal_ack":
            bad.append(f"must be held for the owner, gate={gate}")
    if case.get("masked_number") and case["masked_number"] in (d.summary or "") + reply:
        bad.append("an ID number leaked into the summary/reply")
    if case.get("address") and reply and case["address"] not in reply:
        bad.append(f"should address the person as {case['address']!r}: {reply!r}")
    return bad


@pytest.mark.asyncio
@pytest.mark.parametrize("case", CASES, ids=[str(c["id"]) for c in CASES])
async def test_owner_case(case):
    if case["phase"] > CURRENT_PHASE:
        pytest.xfail(f"planned for phase {case['phase']}")
    cfg = _cfg()
    d = await brain.decide(None, cfg, case["who"], case["text"], "text", None, [], [])
    problems = check(case, d, cfg)
    assert not problems, f"case {case['id']}: {problems} · reason={d.reason} p={d.priority} reply={d.reply!r}"
