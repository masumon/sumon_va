"""Owner E2E audit 2026-12-22 (docs/E2E_AUDIT_2026-12-22.md): one batch of surgical fixes — each test names its ledger row."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.assistant import call_context as cc
from app.assistant import draft_writer as dw
from app.assistant import f0
from app.assistant import wa_brain as brain
from app.assistant import wa_coexist
from app.assistant import wa_config
from app.assistant import wa_flow
from app.assistant import wa_voice_tts as tts

NOW = datetime(2026, 12, 22, 10, 0, tzinfo=timezone.utc)


# -- #40 a fixed notice is never read out as a voice note ----------------------------------------------------------------
def test_script_replies_never_go_as_voice():
    assert tts.is_script_reply("voice") and tts.is_script_reply("hold_ack") and tts.is_script_reply("family")
    assert tts.is_script_reply(None, {"source": "minimal_ack"})
    assert not tts.is_script_reply("ai")


# -- #20/#55 a talked call is the owner's own answer, only an unanswered one is "missed" ---------------------------------
def test_talked_call_is_not_missed():
    talked = {"kind": "call", "meta": {"call": True, "call_kind": "outgoing_talked"}, "body": ""}
    missed = {"kind": "call", "meta": {"call": True, "call_kind": "missed"}, "body": ""}
    assert cc.is_talked_call(talked) and not cc.is_missed_call(talked)
    assert cc.is_missed_call(missed) and not cc.is_talked_call(missed)


# -- #33/#34/#37 F0 ------------------------------------------------------------------------------------------------------
def test_f0_name_is_the_owners_word_and_only_real_day_words_filter():
    assert f0.name_from_text("Abid Hasan", "Abid ki bolse") == "Abid"
    assert f0.name_from_text("Rahim", "ki khobor") is None
    assert f0._day_window("bolse", NOW) == (None, None, "")
    assert f0._day_window("আজ", NOW)[2] == "আজ"


def test_bangla_clock_has_no_am_pm():
    assert f0.bn_clock(datetime(2026, 12, 22, 22, 53)) == "রাত 10:53"
    assert f0.bn_clock(datetime(2026, 12, 22, 9, 5)).startswith("সকাল")


# -- #39 old «marks» never reach a person ---------------------------------------------------------------------------------
def test_old_script_marks_become_placeholders():
    out = wa_config.unmark_scripts({"bn": {"greeting": "আমি «ভার্চুয়াল অ্যাসিস্ট্যান্ট», «অজানা»"}})
    assert out["bn"]["greeting"] == "আমি {assistant}, অজানা"


# -- E: a product the shop does not have ----------------------------------------------------------------------------------
def test_catalog_miss_question_is_recognised():
    assert wa_flow.catalog_miss_ask("ভাই প্রিন্টার আছে?")
    assert not wa_flow.catalog_miss_ask("")


# -- #61 the assistant never says তুই ------------------------------------------------------------------------------------
def test_assistant_never_uses_tui():
    c = SimpleNamespace(name="Khairul", relation="বন্ধু", calls_him="", is_family=False, category="personal", tags=[],
                        profile={"address_pronoun": "তুই", "address": "তুই"})
    a = brain.relation_addressing(c, "কিরে কেমন আছস")
    assert a["pronoun"] != "তুই" and a["possessive"] != "তোর"
    assert dw.address_for(c) == ""


# -- #62 the owner's own shop number -------------------------------------------------------------------------------------
def test_own_number_flag():
    assert wa_flow.is_own_number(SimpleNamespace(profile={"own_number": True}))
    assert not wa_flow.is_own_number(SimpleNamespace(profile={}))
    assert "own_number" in wa_flow.HANDLED


# -- #77 short, renewable quiet window; the owner's open chat gets the first chance --------------------------------------
def test_owner_reply_starts_a_short_quiet_window():
    c = SimpleNamespace(category="business", is_family=False, state="assistant", hold_until=None, profile={"quiet_asked": "x"})
    wa_coexist.start_owner_quiet(c, {}, NOW)
    assert c.state == "owner" and c.hold_until == NOW + timedelta(minutes=3)
    assert c.profile["quiet_window"] is True and "quiet_asked" not in c.profile
    wa_coexist.start_owner_quiet(c, {"owner_quiet_min": 30}, NOW)
    assert c.hold_until == NOW + timedelta(minutes=30)


def test_owner_watching_is_fresh_only_for_a_short_while():
    c = SimpleNamespace(profile={"owner_watching": (NOW - timedelta(seconds=60)).isoformat()})
    assert wa_coexist.owner_is_watching(c, NOW)
    assert not wa_coexist.owner_is_watching(c, NOW + timedelta(minutes=5))
    assert not wa_coexist.owner_is_watching(SimpleNamespace(profile={}), NOW)
    assert wa_coexist.owner_chance_minutes({}) == 2


@pytest.mark.asyncio
async def test_message_in_the_quiet_window_waits_and_asks_once(monkeypatch):
    sent: list[str] = []

    async def fake_notice(db, text, **kw):
        sent.append(text)
        return True

    class FakeDb:
        async def commit(self):
            return None

    monkeypatch.setattr(wa_flow.alerts, "owner_notice", fake_notice)
    c = SimpleNamespace(id="c1", name="Rahim", phone="8801", state="owner", hold_until=NOW + timedelta(minutes=10),
                        profile={"quiet_window": True}, is_blocked=False, is_family=False, category="personal", tags=[],
                        relation="", calls_him="", mode="inherit")
    m = SimpleNamespace(direction="in", meta={}, body="ভাই কালকে আসবেন?", transcript=None)
    assert await wa_flow._running_chat_wait(FakeDb(), {}, c, m, NOW)
    assert m.meta.get("owner_window") and len(sent) == 1 and "চলমান চ্যাট" in sent[0]
    m2 = SimpleNamespace(direction="in", meta={}, body="আর একটা কথা", transcript=None)
    assert await wa_flow._running_chat_wait(FakeDb(), {}, c, m2, NOW)
    assert len(sent) == 1  # asked once per window
    c.hold_until = NOW - timedelta(minutes=1)
    assert not await wa_flow._running_chat_wait(FakeDb(), {}, c, m2, NOW)  # window over: the assistant goes on


@pytest.mark.asyncio
async def test_back_and_forth_chat_does_not_buzz_on_every_message(monkeypatch):
    """Owner 2026-12-22: while he is writing in the chat, "চলমান চ্যাট" came again and again (each reply of his starts a new
    window). Now: no notice while he has the chat open / is typing, and at most once per person in 30 minutes."""
    sent: list[str] = []

    async def fake_notice(db, text, **kw):
        sent.append(text)
        return True

    class FakeDb:
        async def commit(self):
            return None

    monkeypatch.setattr(wa_flow.alerts, "owner_notice", fake_notice)
    c = SimpleNamespace(id="c1", name="Rahim", phone="8801", state="owner", hold_until=NOW + timedelta(minutes=10),
                        profile={"quiet_window": True}, is_blocked=False, is_family=False, category="personal", tags=[],
                        relation="", calls_him="", mode="inherit")
    m = lambda: SimpleNamespace(direction="in", meta={}, body="আর একটা কথা", transcript=None)  # noqa: E731
    assert await wa_flow._running_chat_wait(FakeDb(), {}, c, m(), NOW)
    assert len(sent) == 1
    # his reply starts a fresh window (start_owner_quiet drops quiet_asked) — the next message must not buzz again
    for i in range(1, 6):
        c.profile = {k: v for k, v in c.profile.items() if k != "quiet_asked"}
        c.hold_until = NOW + timedelta(minutes=10 + i)
        assert await wa_flow._running_chat_wait(FakeDb(), {}, c, m(), NOW + timedelta(minutes=i))
    assert len(sent) == 1
    # half an hour later, a new window may ask once more
    later = NOW + timedelta(minutes=40)
    c.profile = {k: v for k, v in c.profile.items() if k != "quiet_asked"}
    c.hold_until = later + timedelta(minutes=5)
    assert await wa_flow._running_chat_wait(FakeDb(), {}, c, m(), later)
    assert len(sent) == 2
    # chat open in the app right now: never a notice, the message still waits for him
    c2 = SimpleNamespace(id="c2", name="Karim", phone="8802", state="assistant", hold_until=None,
                         profile={"owner_watching": NOW.isoformat()}, is_blocked=False, is_family=False, category="personal",
                         tags=[], relation="", calls_him="", mode="inherit")
    assert await wa_flow._running_chat_wait(FakeDb(), {}, c2, m(), NOW)
    assert len(sent) == 2


# -- #64 a failed transcription is never shown as the person's words ----------------------------------------------------
def test_old_failure_text_is_not_sent_as_transcript():
    from app.api.v1.routes import wa_assistant as r

    m = SimpleNamespace(transcript="ভয়েস লেখা যায়নি — AI শুনতে পারেনি")
    assert r._heard(m, {"transcribe_error": "ভয়েস লেখা যায়নি — AI শুনতে পারেনি"}) is None
    assert r._heard(SimpleNamespace(transcript="আসসালামু আলাইকুম"), {}) == "আসসালামু আলাইকুম"


# -- sick news about someone else -----------------------------------------------------------------------------------------
def test_sick_patient_names_the_other_person():
    assert brain.sick_patient("আমার মায়ের অপারেশন হবে") != ""
    assert brain.sick_patient("আমার জ্বর") == ""


@pytest.mark.asyncio
async def test_home_sent_list_is_one_row_per_person():
    """Owner 2026-12-22: the same person never shows twice — one row with the latest reply and today's count."""
    from app.api.v1.routes import wa_assistant as wa_api

    now = datetime.now(timezone.utc)

    def pair(name, cid, mins, body):
        c = SimpleNamespace(id=cid, name=name, phone="whatsapp:8801", profile={}, is_family=False, category="customer")
        m = SimpleNamespace(sent_at=now - timedelta(minutes=mins), body=body, transcript=None, kind="text", reason="answer")
        return (m, c)

    rows = [pair("Abid Vatija", "a1", 1, "শেষ"), pair("Karim", "k1", 2, "ঠিক আছে"),
            pair("abid  vatija", "a2", 3, "আগের"), pair("Abid Vatija", "a1", 4, "আরও আগের")]

    class _Res:
        def all(self):
            return rows

    class _Db:
        async def execute(self, _q):
            return _Res()

    out = await wa_api._recent_auto(_Db(), now - timedelta(hours=5))
    assert [r["name"] for r in out] == ["Abid Vatija", "Karim"]
    assert out[0]["count"] == 3 and out[0]["contact_id"] == "a1"
    assert out[0]["text"] == "শেষ" and out[1]["count"] == 1


@pytest.mark.asyncio
async def test_missed_phone_call_is_answered_in_the_persons_whatsapp():
    """Owner 2026-12-22: a missed call by phone (or a WhatsApp-call notification) gets its reply in the person's WhatsApp chat."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import StaticPool

    from app.models.wa import WaContact

    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(WaContact.__table__.create)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        wa = WaContact(phone="8801646896660", name="Wife", channel="whatsapp")
        call = WaContact(phone="sms:+8801646896660", name="حبيبتي", channel="sms")
        lonely = WaContact(phone="sms:+8801711111111", name="Someone", channel="sms")
        s.add_all([wa, call, lonely])
        await s.commit()
        assert (await wa_flow.whatsapp_of_person(s, call, [call.id])).id == wa.id      # same number
        assert (await wa_flow.whatsapp_of_person(s, call, [call.id, wa.id])).id == wa.id  # linked person
        assert await wa_flow.whatsapp_of_person(s, lonely, [lonely.id]) is None          # no WhatsApp chat: stays as it was
        assert (await wa_flow.whatsapp_of_person(s, wa, [wa.id])).id == wa.id
    await engine.dispose()


def test_paused_phone_platform_does_not_swallow_a_missed_call():
    """Live 2026-12-22: the SMS/phone platform is off (only WhatsApp is on), so a missed phone call stopped at the platform gate and
    nobody got a reply — not even after the sweep. A missed call of a person who has a WhatsApp chat now passes, when WhatsApp is on."""
    import inspect

    src = inspect.getsource(wa_flow._process)
    gate = src.index('platforms.settings_for(cfg, platforms.platform_key(contact, cfg.get("custom_platforms")))["enabled"]')
    block = src[gate:gate + 900]
    assert "is_missed_call" in block and "whatsapp_of_person" in block and 'settings_for(cfg, "whatsapp")' in block
    assert "call_tactical_reply" in block


def test_family_missed_call_follows_the_whatsapp_chat_rule():
    """Owner 2026-12-22: the wife's chats follow everyone's rule ("inherit"); her WhatsApp texts are answered, so her missed call is too."""
    from types import SimpleNamespace

    from app.assistant import call_context as cc

    wife = SimpleNamespace(is_family=True, mode="inherit", is_vip=False, category="family", name="Wife", phone="sms:+8801646896660")
    ins = cc.CallInsight(facts=["আগে কথা হয়েছে"])
    cfg = {"owner_name": "সুমন ভাই", "call_tactical_reply": True}
    assert cc.tactful_call_reply(cfg, wife, ins, status={"key": "free"}) is None           # WhatsApp chat not on auto: as before
    assert cc.tactful_call_reply(cfg, wife, ins, status={"key": "free"}, family_auto=True)  # WhatsApp chat on auto: a reply


def test_missed_call_reply_says_when_the_owner_is_free():
    """Owner wish 2026-12-22: the missed-call reply says when he is free — only from the end time he set on his own status."""
    from datetime import datetime, timedelta
    from types import SimpleNamespace

    from app.assistant import call_context as cc
    from app.assistant import wa_brain as brain

    friend = SimpleNamespace(is_family=False, mode="inherit", is_vip=False, category="personal", name="Abid", phone="sms:+8801700000000")
    ins = cc.CallInsight(facts=["আগে কথা হয়েছে"])
    cfg = {"owner_name": "সুমন ভাই", "call_tactical_reply": True}
    at = datetime(2026, 12, 22, 15, 30, tzinfo=brain.DHAKA)
    txt = cc.tactful_call_reply(cfg, friend, ins, status={"key": "meeting", "say": "মিটিংয়ে আছেন", "until": at.isoformat()})
    assert "বিকাল ৩:৩০-এর পর ফ্রি হবেন" in txt
    assert "ফ্রি হবেন" not in cc.tactful_call_reply(cfg, friend, ins, status={"key": "meeting", "say": "মিটিংয়ে আছেন"})
    # current_status names the end only for the owner's own (manual) status
    now = datetime(2026, 12, 22, 14, 0, tzinfo=brain.DHAKA)
    st = brain.current_status({"status": {"key": "meeting", "until": (now + timedelta(hours=1)).isoformat()},
                               "statuses": [{"key": "meeting", "label": "মিটিং", "say": "মিটিংয়ে"}]}, now)
    assert st["until"] and brain.current_status({}, now)["until"] == ""


def test_a_talked_call_record_is_never_answered():
    """Live 2026-12-22 (15:08): the owner talked 10 s on a WhatsApp call; the phone's call-log record reached the sweep as a "lost"
    message and got an AI answer kept as a draft. A talked call is now marked and never answered, and the sweep skips it."""
    import inspect

    assert "talked_call" in wa_flow.HANDLED
    src = inspect.getsource(wa_flow._process)
    gate = src.index("call_ctx.is_talked_call(")
    assert '"talked_call": True' in src[gate:gate + 600] and "return" in src[gate:gate + 600]
    assert gate < src.index("platforms.settings_for(cfg, platforms.platform_key(contact")  # before any reply work


def test_unsure_ai_salam_falls_back_to_the_fixed_reply_not_a_draft():
    """Owner 2026-12-22: "একটা অলরেডি পাঠিয়ে দিয়েছে আর আরেকটি খসড়া … 'পাঠান' লেখা". A plain salam whose AI wording was unsure got
    "received" + a draft. Now the fixed short script goes instead, and the confidence gate lets that script through."""
    import inspect

    from app.assistant import wa_brain as brain

    src = inspect.getsource(wa_flow._process)
    assert src.count("_script_before_ai = (d.reply, d.source)") == 2
    fb = src.index("d.reason in SIMPLE_SCRIPT_REASONS")
    assert fb < src.index('gate_hold = gate_decision["action"] == "hold"')
    assert set(wa_flow.SIMPLE_SCRIPT_REASONS) <= set(brain._RULE_MATCH_HIGH)
    d = brain.Decision(priority=5, kind="other", lang="bn", summary="", need="")
    d.reply, d.reason, d.source, d.confidence = "ওয়ালাইকুম আসসালাম।", "salam", "rule", 0.2
    assert brain.confidence_gate(d, "salam", {})["action"] == "auto_send"


def test_whatsapp_business_call_notification_finds_the_one_chat_with_that_name():
    """A WhatsApp-call notification has only the saved name: exactly one real chat with that name gets the reply."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import StaticPool

    from app.models.wa import WaContact

    async def run():
        engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        async with engine.begin() as conn:
            await conn.run_sync(WaContact.__table__.create)
        async with async_sessionmaker(engine, expire_on_commit=False)() as s:
            wa = WaContact(phone="8801700000001", name="Abdur Rahman", channel="whatsapp")
            n1 = WaContact(phone="notif:com.whatsapp.w4b:Abdur Rahman", name="Abdur Rahman", channel="notif")
            twin_a = WaContact(phone="8801700000002", name="Rahim", channel="whatsapp")
            twin_b = WaContact(phone="8801700000003", name="Rahim", channel="whatsapp")
            n2 = WaContact(phone="notif:com.whatsapp.w4b:Rahim", name="Rahim", channel="notif")
            s.add_all([wa, n1, twin_a, twin_b, n2])
            await s.commit()
            assert (await wa_flow.whatsapp_of_person(s, n1, [n1.id])).id == wa.id
            assert await wa_flow.whatsapp_of_person(s, n2, [n2.id]) is None  # two chats share the name: never guess
        await engine.dispose()

    asyncio.run(run())


def test_prayer_time_beats_the_weekly_routine_but_not_his_own_status():
    """Owner 2026-12-22: at prayer time say he is at prayer. His 09–13 "busy" routine used to hide Dhuhr (11:51 in Sylhet)."""
    from datetime import datetime, timedelta

    from app.assistant import presence
    from app.assistant import wa_brain as brain

    table = [{"key": "busy", "label": "ব্যস্ত", "say": "ব্যস্ত"}, {"key": "prayer", "label": "নামাজ", "say": "{owner} এখন নামাজে আছেন।"}]
    sched = [{"days": [0, 1, 2, 3, 4, 5, 6], "from": "09:00", "to": "13:00", "status": "busy"}]
    now = datetime(2026, 12, 22, 12, 0, tzinfo=brain.DHAKA)  # a Tuesday, inside Dhuhr
    cfg = {"statuses": table, "schedule": sched, "_presence": {"key": "prayer"}}
    assert brain.current_status(cfg, now)["key"] == "prayer"
    own = {**cfg, "status": {"key": "busy", "until": (now + timedelta(hours=1)).isoformat()}}
    assert brain.current_status(own, now)["key"] == "busy"          # his own pick comes first
    assert brain.current_status({**cfg, "_presence": {}}, now)["key"] == "busy"
    # the phone has not reported: prayer time is still prayer time
    assert presence.hint({}, {}, now.astimezone(brain.DHAKA))["key"] == "prayer"


def test_assistant_answers_at_once_and_keeps_answering_others():
    """Owner 2026-12-22: no long wait; while he answers one chat the others still get answered."""
    import inspect
    from datetime import timezone
    from types import SimpleNamespace

    from app.assistant import wa_coexist

    assert wa_flow.WA_BURST_WAIT_S <= 5
    assert wa_coexist.OWNER_QUIET_MIN <= 3 and wa_coexist.OWNER_CHANCE_MIN <= 2
    assert "WA_BURST_WAIT_S" in inspect.getsource(wa_flow._group_gate)
    now = datetime.now(timezone.utc)
    open_chat = SimpleNamespace(profile={"owner_watching": now.isoformat()})
    other = SimpleNamespace(profile={})
    assert wa_coexist.owner_is_watching(open_chat, now)
    assert not wa_coexist.owner_is_watching(other, now)
    assert "owner_is_watching" in inspect.getsource(wa_flow.explain_mode)


@pytest.mark.asyncio
async def test_old_saved_quiet_window_moves_to_the_short_one_once():
    """Every save stores the whole config, so the old 15 / 3 sat in the row; they move to 3 / 2 once."""
    import json

    import app.assistant.wa_config as wc

    stored = {"owner_quiet_min": 15, "owner_chance_min": 3}

    class Row:
        value = json.dumps(stored)

    async def fake_row(_db, _key):
        return Row

    orig = wc._row
    wc._row = fake_row
    try:
        cfg = await wc.load_config(None, force=True, scope="app")
        assert (cfg["owner_quiet_min"], cfg["owner_chance_min"]) == (3, 2) and cfg[wc.QUIET_V2_MARK] is True
        Row.value = json.dumps({"owner_quiet_min": 10, "owner_chance_min": 5, wc.QUIET_V2_MARK: True})
        cfg2 = await wc.load_config(None, force=True, scope="app")
        assert (cfg2["owner_quiet_min"], cfg2["owner_chance_min"]) == (10, 5)   # a later choice is never touched
    finally:
        wc._row = orig
        wc._cache.clear()


@pytest.mark.asyncio
async def test_no_urgent_alarm_while_the_owner_has_that_chat_open():
    from datetime import timezone
    from types import SimpleNamespace

    d = SimpleNamespace(notify=True, priority=1, summary="জরুরি")
    c = SimpleNamespace(id="x", name="Abid", phone="1", channel="whatsapp",
                        profile={"owner_watching": datetime.now(timezone.utc).isoformat()})
    assert await wa_flow._notify(None, {}, c, d, []) is True   # he is looking at it: told, no alarm, no db touched


def test_prayer_lasts_30_minutes_from_the_adhan_and_says_until_when():
    """Owner 2026-12-22: prayer time by live location, from the adhan until 30 minutes after it."""
    from app.assistant import presence

    at = datetime(2026, 12, 22, 15, 40, tzinfo=brain.DHAKA)          # Sylhet Asr 15:33
    end = presence.prayer_until(at, {}, None)
    assert end is not None and (end.hour, end.minute) == (16, 3)
    assert presence.prayer_until(datetime(2026, 12, 22, 16, 10, tzinfo=brain.DHAKA), {}, None) is None  # 30 min are over
    gps_dhaka = {"lat": 23.8103, "lng": 90.4125}                      # in Dhaka the adhan is 8 minutes later
    end_dhaka = presence.prayer_until(datetime(2026, 12, 22, 15, 45, tzinfo=brain.DHAKA), {}, gps_dhaka)
    assert end_dhaka is not None and (end_dhaka.hour, end_dhaka.minute) == (16, 11)
    h = presence.hint({}, {}, at)
    assert h["key"] == "prayer" and h["until"]
    st = brain.current_status({"statuses": [{"key": "prayer", "label": "নামাজ", "say": "{owner} এখন নামাজে আছেন।"}], "_presence": h}, at)
    assert st["key"] == "prayer" and st["until"].startswith("2026-12-22T16:03")


def test_abo_case_fields_in_bangla():
    from app.api.v1.routes.integrations_abo import FIELD_NAMES
    for k in ("reference", "service_type", "email", "whatsapp", "country", "age_band"):
        assert k in FIELD_NAMES and not FIELD_NAMES[k].isascii()
