"""Regression tests for Sylheti voice STT prompting, Sylheti/Bangla/Courier/bKash SMS gist,
and Sylheti F0 owner command parsing."""
from __future__ import annotations

from app.assistant import f0, sms_gist
from app.assistant.master_plan import stt


def test_whisper_prompt_includes_sylheti_and_owner_terms():
    p = stt.build_whisper_prompt("মাত, হুনছনি")
    assert "কিতা" in p
    assert "খইছইন" in p
    assert "টেখা" in p
    assert "মাত, হুনছনি" in p


def test_sms_gist_covers_bkash_trx_courier_utility_sylheti_and_personal_bangla():
    bkash = sms_gist.gist("bKash", "You have received Tk 2,500.00 from 01711000000. Balance Tk 10,000.00. TrxID AB12CD34EF")
    assert "২,৫০০ টাকা জমা হয়েছে" in bkash
    assert "ব্যালেন্স ১০,০০০ টাকা" in bkash
    assert "TrxID AB12CD34EF" in bkash

    courier = sms_gist.gist("Steadfast", "Your Steadfast parcel #4412 is out for delivery today.")
    assert "ডেলিভারি/কুরিয়ার খবর" in courier

    utility = sms_gist.gist("DESCO", "DESCO prepaid meter recharge Tk 500 successful.")
    assert "৫০০ টাকা" in utility

    syl = sms_gist.gist("sms:01711", "ভাই কিতা অইছে? কাইল সকালে আইমু।")
    assert "সিলেটি বার্তা" in syl

    syl_money = sms_gist.gist("sms:01711", "ভাই ৫০০ টেখা দিছি")
    assert "৫০০ টাকা কাটা/পাঠানো হয়েছে" in syl_money

    urgent = sms_gist.gist("sms:01711", "জরুরি খল দাও এখনই")
    assert "জরুরি বার্তা" in urgent

    bn = sms_gist.gist("sms:01711", "আমি বাসায় পৌঁছে গেছি")
    assert "বাংলা বার্তা" in bn

    otp = sms_gist.gist("bKash", "Your verification code is 491820. Do not share.")
    assert "লুকানো" in otp
    assert "491820" not in otp


def test_f0_understands_sylheti_commands_and_owner_states():
    assert f0.owner_state_from_words("আমি অখন নামাজো যাইরাম") == "prayer"
    assert f0.owner_state_from_words("আমি অখন ব্যস্ত আছি") == "busy"
    assert f0.owner_state_from_words("আমি অখন গাড়িত আছি") == "driving"
    assert f0.owner_state_from_words("আমি অখন ঘুমাইরাম") == "sleeping"

    r_reply = f0.parse("রহিমরে কও কাইল জানাইমু")
    assert r_reply["intent"] == "reply"
    assert r_reply["name"] == "রহিম"

    r_call = f0.parse("খাইল কে খল দিছে?")
    assert r_call["intent"] == "missed_calls"

    r_tasks = f0.parse("কিতা খাজ বাকি আছে?")
    assert r_tasks["intent"] == "tasks"

    r_search = f0.parse("রহিম কাইল কিতা কইছে?")
    assert r_search["intent"] == "search"
    assert r_search["name"] == "রহিম"


def test_ai_hub_chat_budget_and_active_candidates_upgraded():
    import inspect
    from app.assistant import ai_hub

    src = inspect.getsource(ai_hub.run)
    assert "28.0 if task == \"chat\"" in src
    assert "active_pairs[:12]" in src

