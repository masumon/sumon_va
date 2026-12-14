"""Owner audit 2026-12-14: gaps found on the real phone, each pinned by a test."""
from __future__ import annotations

from types import SimpleNamespace

from app.assistant import wa_ai
from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg
from app.assistant import wa_voice_tts


def test_colloquial_vote_ask_is_political_and_held():
    for t in ("আগামী নির্বাচনে আমাদের দলকে ভোট দিবেন", "নৌকা মার্কায় ভোট দিয়েন", "দলকে ভোট দিও ভাই"):
        assert brain.is_political(t), t
        g = brain.confidence_gate(brain.Decision(reply="ঠিক আছে", confidence=0.95, priority=5), t,
                                  {**wcfg.DEFAULT_CONFIG, "enabled": True})
        assert g.get("action") != "auto_send", t
    assert not brain.is_political("নির্বাচনের ব্যানার প্রিন্ট করতে চাই")  # shop work stays business


def test_thanks_and_religious_greetings_regexes():
    assert brain._THANKS_ONLY.search("ধন্যবাদ ভাই")
    assert brain._THANKS_ONLY.search("Thank you")
    assert not brain._THANKS_ONLY.search("ধন্যবাদ, কাল কখন আসবেন")
    assert brain._RELIGIOUS_GREET.search("জুম্মা মোবারক ভাই")
    assert brain._RELIGIOUS_GREET.search("Eid Mubarak")


def test_clean_draft_drops_context_tags_and_refusals():
    assert wa_ai._clean_draft("[TEACH · সিলেটি অর্থ] mat=কথা") == ""
    assert wa_ai._clean_draft("I am sorry, but I cannot provide verification codes or assist with account access.") == ""
    assert wa_ai._clean_draft("খসড়া: ঠিক আছে, কাল জানাবো।") == "ঠিক আছে, কাল জানাবো।"
    assert wa_ai.has_context_tag("[OWNER TEACH · rule] x: y")
    assert not wa_ai.has_context_tag("ঠিক আছে [হাসি]")


def test_voice_only_answers_voice_with_voice_and_text_with_text():
    cfg = {"voice": {"mode": "VOICE_ONLY", "on_text_inbound": False}}
    assert wa_voice_tts.resolve_voice_policy(cfg, inbound_is_audio=True)["should_send_voice"]
    assert not wa_voice_tts.resolve_voice_policy(cfg, inbound_is_audio=False)["should_send_voice"]
    cfg["voice"]["on_text_inbound"] = True
    assert wa_voice_tts.resolve_voice_policy(cfg, inbound_is_audio=False)["should_send_voice"]
    assert not wa_voice_tts.resolve_voice_policy({}, inbound_is_audio=True)["should_send_voice"]  # default TEXT_ONLY


def test_no_reply_senders():
    c = lambda **kw: SimpleNamespace(**{"name": "", "phone": "", "channel": "whatsapp", **kw})  # noqa: E731
    assert brain.is_no_reply_sender(c(phone="sms:BRAC BANK", channel="sms"))
    assert brain.is_no_reply_sender(c(name="Sentry", phone="mail:alerts@sentry.io", channel="email"))
    assert brain.is_no_reply_sender(c(name="cron-job.org", phone="app:gmail:cron", channel="app"))
    assert not brain.is_no_reply_sender(c(name="Google Bhai", phone="8801711000000", channel="whatsapp"))
    assert not brain.is_no_reply_sender(c(name="রহিম", phone="sms:+8801711000000", channel="sms"))


import pytest  # noqa: E402
from datetime import datetime, timezone  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402

from app.core.database import Base  # noqa: E402
from app.models.models import AdminUser, Notification, Setting  # noqa: E402
from app.models.wa import WaContact, WaMessage, WaNote, WaTask  # noqa: E402


async def _session() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    tabs = [x.__table__ for x in (AdminUser, Setting, Notification, WaContact, WaMessage, WaNote, WaTask)]
    async with eng.begin() as conn:
        await conn.run_sync(lambda sc: Base.metadata.create_all(sc, tables=tabs))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


@pytest.mark.asyncio
async def test_context_facts_are_never_sent_verbatim_as_an_owner_note():
    db = await _session()
    try:
        cfg = {**wcfg.DEFAULT_CONFIG, "enabled": True}
        c = WaContact(phone="8801711999000", name="গ্রাহক", category="business", unread=1,
                      last_inbound_at=datetime.now(timezone.utc))
        db.add(c)
        await db.flush()
        for fact in ("[TEACH · সিলেটি অর্থ] mat=কথা", "ক্যাটালগ: গ্যাজেট কম্বো প্যাক (কম্বো অফার): ৳434"):
            d = await brain.decide(db, cfg, c, "ঠিক আছে ভাই, দেখি", "text", None, [], [fact])
            assert d.reason != "note", fact
            assert "TEACH" not in (d.reply or "") and "৳434" not in (d.reply or ""), d.reply
    finally:
        await db.close()


def test_missed_call_from_a_short_code_gets_no_reply():
    from types import SimpleNamespace

    from app.assistant import call_context as cc
    from app.assistant import wa_brain as brain
    from app.assistant import wa_config as wcfg

    import copy

    cfg = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    short = SimpleNamespace(phone="+284666", channel="phone", name="284666", is_vip=True, is_family=False, mode="auto", lang="bn")
    person = SimpleNamespace(phone="+8801711000000", channel="phone", name="Rahim", is_vip=True, is_family=False, mode="auto", lang="bn")
    now = __import__("datetime").datetime.now(brain.DHAKA)
    for c, want in ((short, False), (person, True)):
        ins = cc.analyze(cfg, c, [], [], now, 3)
        d = brain.Decision(priority=3, kind="call", lang="bn", summary="", need="")
        cc.apply(d, ins, cfg, contact=c, status=brain.current_status(cfg))
        assert bool(d.reply) is want, (c.phone, d.reply)


def test_missed_audio_call_text_is_a_call():
    from app.assistant import call_context as cc

    assert cc.is_call({"body": "Missed Audio Call", "meta": {}})
    assert cc.is_call({"body": "Missed voice call", "meta": {}})
    assert not cc.is_call({"body": "audio পাঠালাম", "meta": {}})


@pytest.mark.asyncio
async def test_how_are_you_and_family_with_ai_off():
    import copy
    from types import SimpleNamespace

    from app.assistant import wa_brain as brain
    from app.assistant import wa_config as wc

    c = copy.deepcopy(wc.DEFAULT_CONFIG)
    c.update(enabled=True, mode="auto")
    c["ai"] = {**c["ai"], "enabled": False, "family_ai": True}
    base = dict(phone="8801711000000", channel="whatsapp", category="business", lang=None, is_blocked=False, state="assistant",
                hold_until=None, mode="inherit", is_family=False, is_vip=False, profile=None, tags=[])
    stranger = SimpleNamespace(name="করিম", **base)
    for txt in ("কেমন আছেন ভাই?", "কিতা খবর ভাই?", "আসসালামু আলাইকুম, কেমন আছেন?"):
        d = await brain.decide(None, c, stranger, txt, "text", None, [], [])
        assert d.reply and "ভালো" in d.reply and d.reason == "salam", (txt, d.reply)
    mother = SimpleNamespace(name="আম্মা", **{**base, "is_family": True, "category": "personal"})
    d = await brain.decide(None, c, mother, "বাবা কখন আসবি?", "text", None, [], [])
    assert d.handoff and d.notify and d.source == "minimal_ack" and "আসবি" not in d.reply
    assert "নিশ্চিত নই" not in d.reply  # never the robotic "I am not sure" to Mother
    # a second message inside 3 hours: no second acknowledgement, the owner is still alerted
    from datetime import datetime, timezone
    recent = [{"direction": "out", "reason": "family", "status": "sent", "created_at": datetime.now(timezone.utc)}]
    d2 = await brain.decide(None, c, mother, "কিছু বললি না যে", "text", None, recent, [])
    assert d2.reply is None and d2.notify
