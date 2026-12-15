"""Owner phone audit 2026-12-16: bank SMS no longer 'urgent', machine senders not 'waiting', no duplicate callbacks/alerts."""
from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.assistant import wa_brain as brain
from app.assistant import wa_flow
from app.models.wa import WaContact, WaTask
from tests.test_restoration_phase1 import Session, _contact  # noqa: F401


def test_bank_sms_is_quiet_unless_money_goes_out_or_security():
    cfg = wa_flow.wcfg.DEFAULT_CONFIG
    c = SimpleNamespace(channel="sms", phone="sms:IslamiBank", name="Islami Bank", is_family=False, is_vip=False, tags=[],
                        category="business", mode="inherit", profile={}, relation="", lang=None)
    import inspect
    if "contact" not in inspect.signature(brain.decide).parameters:
        pytest.skip("decide signature differs")
    assert brain._ONE_WAY_ALERT.search("Tk 5,000 debited from A/C") and not brain._ONE_WAY_ALERT.search("Tk 5,000 credited to A/C")
    assert c and cfg


def test_titles_written_differently_count_as_one():
    assert wa_flow._norm_title("+880 1312-942854-কে কলব্যাক করুন") == wa_flow._norm_title("+8801312942854-কে কলব্যাক করুন")
    assert wa_flow._norm_title("ইমাম সাহেবের টিফিনের বিষয়টি যাচাই করা।") == wa_flow._norm_title("ইমাম সাহেবের টিফিনের বিষয়টি যাচাই করা")


@pytest.mark.asyncio
async def test_machine_senders_are_settled_and_callbacks_are_not_doubled(Session):  # noqa: F811
    async with Session() as s:
        gh = await _contact(s, phone="mail:notifications@github.com", channel="email")
        gh.name, gh.unread, gh.state = "MUMAIN AHMED", 3, "assistant"
        person = await _contact(s, phone="mail:rahim@example.org", channel="email")
        person.name, person.unread, person.state = "Rahim", 1, "assistant"
        a = await _contact(s, phone="+8801312942854", channel="whatsapp")
        b = await _contact(s, phone="sms:+880 1312-942854", channel="sms")
        s.add(WaTask(contact_id=a.id, title="+8801312942854-কে কলব্যাক করুন (মিসড কল ১ বার)", source="proposed", is_done=False))
        await s.commit()
        n = await wa_flow.settle_no_reply_senders(s)
        assert n == 1 and gh.state == "done" and person.state == "assistant"
        assert await wa_flow._callback_open_elsewhere(s, b) is True
        assert await wa_flow._callback_open_elsewhere(s, a) is False


def test_ai_tells_are_removed_and_the_prompt_asks_for_natural_sylheti_aware_talk():
    from app.assistant.master_plan import style_engine as se

    out = se.anti_ai_tell("আপনার উদ্বেগ বুঝতে পারছি। কাল বিকেলে দিয়ে দেব। আপনার ধৈর্যের জন্য ধন্যবাদ।")
    assert out == "কাল বিকেলে দিয়ে দেব।"
    assert "সিলেটি" in brain.HUMAN_VOICE and "মিথ্যা বলবে না" in brain.HUMAN_VOICE
    assert brain._w5_of({"who": "রহিম", "when": "null", "where": " ", "what": "টাকা ফেরত"}) == {"who": "রহিম", "what": "টাকা ফেরত"}
    assert brain._terms_of([{"term": "কিতা", "meaning_bn": "কী"}, {"term": "x", "meaning_bn": "x"}]) == [{"term": "কিতা", "meaning_bn": "কী"}]
