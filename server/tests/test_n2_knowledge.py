"""N2 — the brain hears only what the ABO site itself says (store facts + its own FAQ)."""
from __future__ import annotations

import json

from app.assistant import abo_store_sync as s

CACHE = {"store": {
    "address": "জিন্দাবাজার, সিলেট", "hours": "সকাল ১০টা – রাত ৯টা", "phone": "01700000000", "whatsapp": "01800000000",
    "charge_sylhet": "60", "charge_dhaka": "120", "free_min": "3000",
    "faq_json": json.dumps([
        {"q": "ওয়ারেন্টি কতদিনের?", "a": "সব ইলেকট্রনিক পণ্যে ৬ মাস সার্ভিস ওয়ারেন্টি।"},
        {"q": "Website-e account kivabe khulbo?", "a": "Login pata theke 'নতুন অ্যাকাউন্ট' chapun."},
    ], ensure_ascii=False),
}}


def test_store_facts_match_the_question():
    assert any("জিন্দাবাজার" in x for x in s.knowledge_facts(CACHE, "আপনাদের দোকান কোথায়?"))
    assert any("রাত ৯টা" in x for x in s.knowledge_facts(CACHE, "কয়টা পর্যন্ত খোলা থাকে?"))
    d = " ".join(s.knowledge_facts(CACHE, "ঢাকায় ডেলিভারি চার্জ কত?"))
    assert "৳120" in d and "৳3000+" in d


def test_faq_answer_found_and_unrelated_question_gets_nothing():
    assert any("৬ মাস" in x for x in s.knowledge_facts(CACHE, "এই পণ্যের ওয়ারেন্টি কতদিনের হবে?"))
    assert any("Login" in x for x in s.knowledge_facts(CACHE, "account kivabe khulbo website"))
    assert s.knowledge_facts(CACHE, "ভাই কেমন আছেন") == []


def test_missing_or_broken_data_is_safe():
    assert s.knowledge_facts({}, "ঠিকানা কোথায়") == []
    assert s.knowledge_facts(None, "ঠিকানা") == []
    assert s.knowledge_facts({"store": {"faq_json": "{not json"}}, "ওয়ারেন্টি কতদিন") == []
    lines = s._faq_items("ফেরত নীতি কী? ৭ দিনের মধ্যে ফেরত দেওয়া যায়")
    assert lines == [("ফেরত নীতি কী?", "৭ দিনের মধ্যে ফেরত দেওয়া যায়")]


# ── Live ABO data check 2026-12-17 ──
def test_charger_is_not_a_delivery_charge_question():
    assert not any("ডেলিভারি" in x for x in s.knowledge_facts(CACHE, "৩৩ ওয়াটের চার্জার আছে নি? দাম কত"))
    assert any("ডেলিভারি" in x for x in s.knowledge_facts(CACHE, "চার্জারের ডেলিভারি চার্জ কত"))


def test_sylheti_where_question_gets_the_address():
    assert any("জিন্দাবাজার" in x for x in s.knowledge_facts(CACHE, "আফনারার দোকান কই?"))
    assert not any("জিন্দাবাজার" in x for x in s.knowledge_facts(CACHE, "আম্মা কইছইন আইতা"))


def test_services_question_lists_the_site_services():
    cache = {**CACHE, "services": [{"name_bn": "মোবাইল রিপেয়ার"}, {"name_en": "Web Development"}]}
    line = " ".join(s.knowledge_facts(cache, "কিতা সার্ভিস দেন আপনারা"))
    assert "মোবাইল রিপেয়ার" in line and "Web Development" in line and "/services" in line
    assert not any("সেবা" in x for x in s.knowledge_facts(CACHE, "কিতা সার্ভিস দেন"))  # no list → nothing invented


# ── Live site pages (owner 2026-12-17: nothing fixed — the site changes, read what it shows now) ──
REFUND_BODY = """ABO Enterprise — হাজী বাহার উদ্দিন মার্কেট
১. যেসব ক্ষেত্রে বদলি বা রিফান্ড পাবেন
- ভুল পণ্য পাঠানো হলে
৩. মন পরিবর্তনের ক্ষেত্রে রিটার্ন
৩.১. পণ্যে কোনো ত্রুটি না থাকলেও, ডেলিভারির ৭ দিনের মধ্যে অব্যবহৃত পণ্য ফেরত দেওয়া যাবে।
৪. রিফান্ডের মাধ্যম ও সময়
৪.২. আমরা যাচাই শেষে ৭২ ঘণ্টার মধ্যে রিফান্ড প্রসেস শুরু করি।"""


def test_site_setting_names_are_read():
    kv = {"data": [{"key": "contact_hours_bn", "value": "শনি-বৃহঃ, সকাল ১০টা-রাত ১০টা"}, {"key": "site_name", "value": "ABO Enterprise"},
                   {"key": "free_delivery_min_amount", "value": "2000"}, {"key": "min_order_amount", "value": "200"},
                   {"key": "site_faq_json", "value": json.dumps([{"q_bn": "ডেলিভারি কতদিন লাগে?", "a_bn": "সিলেটে একই দিন।"}], ensure_ascii=False)},
                   {"key": "legal_refund_updated", "value": "2026-12-08"}]}
    st = s._extract_store_settings(kv)
    assert st["hours"].startswith("শনি") and st["free_min"] == "2000" and st["min_order"] == "200"
    assert s._faq_items(st["faq_json"]) == [("ডেলিভারি কতদিন লাগে?", "সিলেটে একই দিন।")]
    assert st["pages_rev"].startswith("2026-12-08")
    assert s._extract_store_settings({"data": [{"key": "contact_hours_bn", "value": "ABO ENTERPRISE"}]})["hours"] == ""


def test_page_text_is_extracted_without_scripts_or_menus():
    html = "<nav>মেনু</nav><main><h2>১ . সারসংক্ষেপ</h2><p>পণ্য বুঝে পাওয়ার ৭ (সাত) দিনের মধ্যে রিটার্ন করতে হবে।</p><script>x=1</script></main>"
    lines = s.page_lines(html)
    assert "পণ্য বুঝে পাওয়ার ৭ (সাত) দিনের মধ্যে রিটার্ন করতে হবে।" in lines and not any("মেনু" in x or "x=1" in x for x in lines)


def test_page_answers_come_from_the_live_text():
    cache = {"store": {}, "site_pages": {"refund": s.page_lines(REFUND_BODY)}}
    a = " ".join(s.knowledge_facts(cache, "রিফান্ডের টাকা কবে পাইমু"))
    assert "৭২ ঘণ্টার" in a and "/legal/refund" in a
    b = " ".join(s.knowledge_facts(cache, "রিটার্ন পলিসি কী? জিনিস ফেরত দেওয়া যায়?"))
    assert "৭ দিনের" in b
    assert s.knowledge_facts(cache, "ভাই কেমন আছেন") == []


def test_page_copy_refreshes_on_age_or_site_edit():
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    fresh = {"store": {"pages_rev": "a"}, "site_pages": {"fetched_at": now.isoformat(), "rev": "a"}}
    assert not s.site_pages_stale(fresh)
    assert s.site_pages_stale({**fresh, "store": {"pages_rev": "b"}})  # the site says the policy changed
    old = (now - timedelta(hours=s.SITE_PAGES_FRESH_HOURS + 1)).isoformat()
    assert s.site_pages_stale({**fresh, "site_pages": {"fetched_at": old, "rev": "a"}})
    assert s.site_pages_stale({})
    assert s.asks_site_topic("রিফান্ড কবে পাব") and not s.asks_site_topic("৩৩ ওয়াটের চার্জার আছে নি")


def test_refresh_reads_pages_and_admin_body_without_the_db(monkeypatch):
    import asyncio
    import httpx

    mem = {"d": {**s._empty_snapshot(), "store": {"pages_rev": "r1"}}}

    async def get(_db, **_k):
        return mem["d"]

    async def save(_db, snap):
        mem["d"] = snap

    monkeypatch.setattr(s, "get_cached_store", get)
    monkeypatch.setattr(s, "_save_cached_store", save)
    calls = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        if req.url.path.endswith("legal_refund_content_bn"):
            return httpx.Response(200, json={"data": {"key": "legal_refund_content_bn", "value": REFUND_BODY}})
        return httpx.Response(200, text="<main><p>সিলেটে একই দিন থেকে ১ দিনে ডেলিভারি করা হয়।</p></main>")

    ok = asyncio.run(s.refresh_site_pages(None, transport=httpx.MockTransport(handler)))
    assert ok and len(calls) == 4  # three pages + one small admin-text call, nothing else
    sp = mem["d"]["site_pages"]
    assert any("৭২ ঘণ্টার" in x for x in sp["refund"]) and sp["rev"] == "r1"
