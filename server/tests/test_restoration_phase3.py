"""Restoration phase 3 (2026-12-15): family, relationships, Sylheti, the restored ABO critic.

Owner examples: ভাবির SMS, আম্মার ঔষধ, ছোট ভাইয়ের টেকা, চাচা, শাশুড়ি, বিরক্ত কাস্টমার, সিলেটি ভয়েস।
"""
from __future__ import annotations

import copy
from types import SimpleNamespace

import pytest

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow


def who(name, relation=None, **kw):
    base = dict(name=name, relation=relation, phone="sms:+8801711000001", channel="sms", category="family", lang=None,
                is_blocked=False, state="assistant", hold_until=None, mode="inherit", is_family=True, is_vip=False,
                profile=None, tags=[], calls_him=None)
    base.update(kw)
    return SimpleNamespace(**base)


@pytest.mark.parametrize("person, addr, owner_ref", [
    (who("রুমা", "স্ত্রী"), "ভাবি", None),
    (who("আম্মা", "গুরুজন"), "আম্মা", "সুমন"),
    (who("ছোট ভাই", "পরিবার"), "", "তোমার বড় ভাই"),
    (who("করিম চাচা", "গুরুজন"), "চাচা", "সুমন"),
    (who("শাশুড়ি", "গুরুজন"), "আম্মা", "সুমন"),
    (who("রাজু", "ভাতিজা"), "রাজু", "তোমার চাচা"),
])
def test_relation_addressing(person, addr, owner_ref):
    a = brain.relation_addressing(person, "", owner_name="সুমন ভাই")
    assert a["person_addr"] == addr
    if owner_ref:
        assert a["owner_short"] == owner_ref


def test_a_customer_is_still_addressed_formally():
    a = brain.relation_addressing(who("গ্রাহক", None, is_family=False, category="business"), "দাম কত?")
    assert a["pronoun"] == "আপনি" and a["seniority"] == "peer"


def test_minimal_ack_speaks_to_the_person_by_relation():
    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    assert brain.minimal_ack(cfg, who("রুমা", "স্ত্রী")).startswith("ভাবি, ")
    young = brain.minimal_ack(cfg, who("ছোট ভাই", "পরিবার"))
    assert "তোমার বড় ভাই" in young and "আপনার" not in young


def test_sylheti_money_and_words_are_understood():
    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    assert brain.classify_kind("পার্টি টেকা দিতো রাজি", cfg) == "money"
    assert brain.sylheti_std("আইজ কাইলকা") == "আজ কাল"


@pytest.mark.parametrize("txt, bad", [
    ("", True), ("Thank you for watching!", True), ("ধন্যবাদ ধন্যবাদ ধন্যবাদ ধন্যবাদ ধন্যবাদ", True),
    ("मैं ठीक हूँ भाई", True), ("ভাই আইজ বাজারর লাগি টেকা লাগবো", False), ("Bro, ami next month ashtesi", False),
])
def test_untrustworthy_transcripts_are_caught(txt, bad):
    assert wa_flow.transcript_suspect(txt) is bad


def test_critic_blocks_invented_status_shop_talk_to_family_and_holds_promises():
    assert brain.critic_verify_reply("সুমন ভাই এখন ঘুমাচ্ছেন", body="ভাই কই", facts="", category="business",
                                     active_status_key="free") == (None, False)
    assert brain.critic_verify_reply("আমাদের দোকান থেকে নিন", body="কেমন আছো", facts="", category="family",
                                     active_status_key="busy") == (None, False)
    text, hold = brain.critic_verify_reply("ঠিক আছে, আজকেই পাঠিয়ে দিচ্ছি", body="মাল কবে পাব", facts="", category="business",
                                           active_status_key="free")
    assert text and hold
    assert brain.critic_verify_reply("জি, জানিয়ে দিয়েছি", body="?", facts="", category="business", active_status_key="free") == ("জি, জানিয়ে দিয়েছি", False)


@pytest.mark.asyncio
async def test_an_upset_caller_gets_an_apology_and_the_owner_hears():
    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    cfg.update(enabled=True, mode="auto")
    cfg["ai"] = {**cfg["ai"], "enabled": False}
    d = await brain.decide(None, cfg, who("গ্রাহক", None, is_family=False, category="business"), "ফোন ধরেন না কেন? কয়বার কল দিলাম",
                           "text", None, [], [])
    assert d.notify and "দুঃখিত" in (d.reply or "") and "কল না দিয়ে" not in (d.reply or "")


def test_the_owner_s_own_reply_teaches_how_to_address_the_person():
    c = who("রাজু", None, is_family=False, category="friend")
    assert wa_flow.learn_owner_address(c, "কিরে তুই কই আছস?")
    assert c.profile["address_pronoun"] == "তুই" and c.profile["recent_owner_replies"]
    assert brain.relation_addressing(c, "")["pronoun"] == "তুমি"  # #61 (owner 2026-12-22): learned, but the assistant never says তুই
    mom = who("আম্মা", "গুরুজন")
    wa_flow.learn_owner_address(mom, "আম্মা আপনি ঔষধ খেয়েছেন?")
    assert "recent_owner_replies" not in mom.profile  # family words are never kept
