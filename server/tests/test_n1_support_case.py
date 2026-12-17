"""N1 — refund / exchange / warranty / demo / complaint become a support case; only the owner may say it is done."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.assistant import support_case as sc
from app.assistant import wa_brain as brain
from app.assistant import wa_flow
from app.models.wa import WaContact, WaTask
from tests.test_assignments import Session, alerts_sent, inbound, person  # noqa: F401 — shared fixtures

NOW = datetime(2026, 12, 17, 10, tzinfo=timezone.utc)


@pytest.mark.parametrize("text,kind", [
    ("পণ্যটা ফেরত দিয়ে রিফান্ড চাই", "refund"),
    ("taka ferot chai, refund korben?", "refund"),
    ("সাইজ মেলেনি, বদলে দিন", "exchange"),
    ("ওয়ারেন্টিতে মেরামত হবে?", "warranty"),
    ("POS সফটওয়্যারের একটা ডেমো দেখতে চাই", "demo"),
    ("ভাঙা এসেছে, অভিযোগ করতে চাই", "complaint"),
    ("ভাই কেমন আছেন?", None),
])
def test_detect(text, kind):
    assert sc.detect(text) == kind


@pytest.mark.parametrize("reply,held", [
    ("আপনার রিফান্ড হয়ে গেছে।", True),
    ("টাকা ফেরত পাঠানো হয়েছে", True),
    ("Your refund has been processed.", True),
    ("ডেমো নিশ্চিত, কাল ৩টায়", True),
    ("বিষয়টি নোট করা হয়েছে, দেখে শিগগিরই জানানো হবে।", False),
    ("রিফান্ডের জন্য অর্ডার নম্বরটা দেবেন?", False),
])
def test_claims_done(reply, held):
    assert sc.claims_done(reply) is held


def test_case_opens_once_and_expires():
    c = WaContact(phone="1", name="রাকিব", channel="whatsapp", category="business", profile={})
    assert sc.open_case(c, "refund", NOW) is True
    assert sc.open_case(c, "refund", NOW + timedelta(hours=1)) is False  # same case → no second task
    assert sc.case_open(c.profile, NOW + timedelta(hours=71))
    assert not sc.case_open(c.profile, NOW + timedelta(hours=73))
    assert sc.open_case(c, "demo", NOW + timedelta(hours=2)) is True  # a different wish is a new case
    sc.close_case(c, NOW)
    assert not sc.case_open(c.profile, NOW)


def test_guide_never_promises():
    g = sc.guide("refund")
    assert "সিদ্ধান্ত মালিকের" in g and "\"হয়ে গেছে\" কখনো বলবে না" in g
    assert "নিজে নিশ্চিত করবে না" in sc.guide("demo")


@pytest.mark.asyncio
async def test_flow_makes_one_owner_task_per_case(Session, alerts_sent):  # noqa: F811
    async with Session() as s:
        c = await person(s, name="রাকিব")
        m = await inbound(s, c, "পণ্যটা নষ্ট, ফেরত দিয়ে রিফান্ড চাই", 1)
        await wa_flow._process(s, m.id)
        m2 = await inbound(s, c, "রিফান্ড কবে পাব?", 0)
        await wa_flow._process(s, m2.id)
        titles = [t.title for t in (await s.execute(select(WaTask).where(WaTask.contact_id == c.id))).scalars().all()]
        assert sum("↩️ রিফান্ড/টাকা ফেরত" in t for t in titles) == 1, titles
        await s.refresh(c)
        assert c.profile[sc.CASE_KEY]["kind"] == "refund"
        assert alerts_sent, "the owner was not told"


@pytest.mark.asyncio
async def test_family_never_becomes_a_case(Session, alerts_sent):  # noqa: F811
    async with Session() as s:
        c = await person(s, name="মা", phone="sms:+8801711000099")
        c.category, c.is_family = "family", True
        await s.commit()
        m = await inbound(s, c, "ছেলে, ওই জামাটা ফেরত দিয়ে দিও", 1)
        await wa_flow._process(s, m.id)
        await s.refresh(c)
        assert sc.CASE_KEY not in (c.profile or {})


@pytest.mark.asyncio
async def test_a_reply_claiming_refund_done_is_held_for_the_owner(Session, alerts_sent, monkeypatch):  # noqa: F811
    real = brain.decide

    async def fake_decide(*a, **k):
        d = await real(*a, **k)
        d.reply = "আপনার রিফান্ড হয়ে গেছে, ধন্যবাদ।"
        return d

    monkeypatch.setattr(wa_flow.brain, "decide", fake_decide)
    async with Session() as s:
        c = await person(s, name="করিম", phone="sms:+8801711000077")
        m = await inbound(s, c, "রিফান্ড চাই", 1)
        await wa_flow._process(s, m.id)
        from app.models.wa import WaMessage
        outs = (await s.execute(select(WaMessage).where(WaMessage.contact_id == c.id, WaMessage.direction == "out"))).scalars().all()
        real_reply = [o for o in outs if "রিফান্ড হয়ে গেছে" in (o.body or "")]
        assert real_reply and all(o.status == "draft" for o in real_reply), [(o.body, o.status) for o in outs]


# ── Live-data check 2026-12-17: a question about the rule is not a case; Sylheti requests are ──
def test_policy_question_opens_no_case():
    for q in ("রিটার্ন পলিসি কী? জিনিস ফেরত দেওয়া যায়?", "ওয়ারেন্টি আছে নি", "ওয়ারেন্টি আছে কিনা জানাবেন",
              "কয় দিনের ওয়ারেন্টি", "Is there a warranty?"):
        assert sc.detect(q) == "policy", q
    assert "বানাবে না" in sc.guide("policy")


def test_own_problem_still_opens_a_case():
    assert sc.detect("আমার ফোনের ওয়ারেন্টি আছে কি?") == "warranty"
    assert sc.detect("টাকা ফেরত চাই") == "refund"
    assert sc.detect("চার্জারটা নষ্ট অই গেছে, বদলাই দিবায় নি") == "exchange"
    assert sc.detect("ফোনটা কাম করে না") == "complaint"
    assert sc.detect("my charger is broken, need replacement") == "exchange"
