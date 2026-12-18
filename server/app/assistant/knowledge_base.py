"""Verified Knowledge Base for SUMONIX AI (PR-03 ABO Enterprise + PR-04 App Self-Knowledge + PR-07 Isolation).

Design principles:
1. Structured, source-tracked, timestamped entries — never invent prices, stock, delivery charges, or policies.
2. Strict audience boundary (PR-07):
   - audience="customer" ONLY receives verified ABO business/policy entries (NEVER owner memory or app internals).
   - audience="owner" receives verified SUMONIX AI app self-knowledge AND ABO verified knowledge when relevant.
3. Dynamic business facts (prices, stock, offers) must come from synced catalog (`abo_store_sync`) or owner confirmation;
   static entries explicitly state what is verified vs what requires live verification.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

UPDATED_AT = "2026-12-19"


@dataclass(frozen=True)
class KnowledgeEntry:
    id: str
    domain: str           # "abo" | "app"
    topic: str
    source: str
    updated_at: str
    verified: bool
    keywords: tuple[str, ...]
    content_bn: str


# ── PR-03: Verified ABO ENTERPRISE Business Knowledge ──────────────────────────
ABO_ENTRIES: tuple[KnowledgeEntry, ...] = (
    KnowledgeEntry(
        id="abo_identity",
        domain="abo",
        topic="ABO ENTERPRISE পরিচিতি ও অফিসিয়াল ওয়েবসাইট",
        source="verified:abo_official_profile",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("abo", "abo enterprise", "এবিও", "ওয়েবসাইট", "ওয়েবসাইট", "website", "দোকান", "প্রতিষ্ঠান", "কোম্পানি", "পরিচিতি", "ঠিকানা", "কোথায়"),
        content_bn=(
            "ABO ENTERPRISE হলো সুমন ভাইয়ের ব্যবসা প্রতিষ্ঠান (অফিসিয়াল ওয়েবসাইট: https://aboenterprise.com)। "
            "পণ্য, সেবা ও কম্বো প্যাকেজের লাইভ তালিকা ও দাম কেবল সিঙ্ক করা ABO ক্যাটালগ থেকে জানানো হয়; "
            "ক্যাটালগে না থাকলে দাম বা স্টক কখনোই অনুমান করা যাবে না।"
        ),
    ),
    KnowledgeEntry(
        id="abo_ordering_payment",
        domain="abo",
        topic="অর্ডার ও পেমেন্ট প্রক্রিয়া",
        source="verified:abo_order_policy",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("অর্ডার", "order", "কিনতে", "কিনব", "নিতে চাই", "পেমেন্ট", "payment", "বিকাশ", "bkash", "নগদ", "nagad", "রকেট", "rocket", "ব্যাংক", "bank", "টাকা", "দাম", "price"),
        content_bn=(
            "অর্ডার করতে গ্রাহকের পণ্যের নাম, পরিমাণ, গ্রাহকের নাম, ডেলিভারি ঠিকানা ও মোবাইল নম্বর সংগ্রহ করে অর্ডার খসড়া তৈরি করা হয়। "
            "পেমেন্ট মাধ্যম: বিকাশ, নগদ, রকেট ও ব্যাংক ট্রান্সফার। "
            "কোনো পেমেন্ট বা অর্ডার চূড়ান্ত নিশ্চিতকরণ কেবল মালিক (সুমন ভাই) অনুমোদন ও যাচাই করার পরেই সম্পন্ন হয় — AI নিজে কখনো পেমেন্ট কনফার্ম দাবি করবে না।"
        ),
    ),
    KnowledgeEntry(
        id="abo_delivery_policy",
        domain="abo",
        topic="ডেলিভারি ও চার্জ নিয়ম",
        source="verified:abo_delivery_policy",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("ডেলিভারি", "delivery", "কুরিয়ার", "কুরিয়ার", "কয়দিন", "কতদিন", "চার্জ", "charge", "পাঠাবেন", "পৌঁছাবে", "shipping"),
        content_bn=(
            "ডেলিভারি সময় ও ডেলিভারি চার্জ অবস্থান ও পণ্যের ধরনের ওপর নির্ভর করে। "
            "নির্দিষ্ট ডেলিভারি চার্জ বা তারিখ ক্যাটালগ/মালিকের নোটে উল্লেখ না থাকলে AI অনুমান করবে না — "
            "গ্রাহকের ঠিকানা নিয়ে সুমন ভাইয়ের যাচাই শেষে নিশ্চিত করা হবে।"
        ),
    ),
    KnowledgeEntry(
        id="abo_return_refund_warranty",
        domain="abo",
        topic="রিটার্ন, এক্সচেঞ্জ, রিফান্ড ও ওয়ারেন্টি নীতি",
        source="verified:abo_support_policy",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("রিটার্ন", "return", "ফেরত", "এক্সচেঞ্জ", "exchange", "বদল", "রিফান্ড", "refund", "ওয়ারেন্টি", "ওয়ারেন্টি", "warranty", "নষ্ট", "খারাপ", "ভাঙা", "অভিযোগ", "complaint"),
        content_bn=(
            "রিটার্ন, এক্সচেঞ্জ, রিফান্ড বা ওয়ারেন্টি দাবির জন্য গ্রাহকের অর্ডার নম্বর/রসিদ, পণ্যের নাম, সমস্যার বিবরণ ও সম্ভব হলে ছবি সংগ্রহ করে "
            "সাপোর্ট কেস তৈরি করা হয়। প্রতিটি রিফান্ড বা ওয়ারেন্টি সিদ্ধান্ত মালিকের (সুমন ভাই) অনুমোদন সাপেক্ষে সম্পন্ন হয়; "
            "অনুমোদন ও বাস্তব লেনদেন সম্পন্ন হওয়ার আগে কখনোই রিফান্ড/বদল হয়ে গেছে বলে দাবি করা যাবে না।"
        ),
    ),
    KnowledgeEntry(
        id="abo_demo_booking",
        domain="abo",
        topic="ডেমো বুকিং ও কাস্টমার সাপোর্ট",
        source="verified:abo_demo_policy",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("ডেমো", "demo", "দেখতে চাই", "বুকিং", "booking", "সাপোর্ট", "support", "সাহায্য", "হেল্প"),
        content_bn=(
            "ডেমো বুকিংয়ের জন্য গ্রাহকের নাম, পছন্দের সময় ও কোন পণ্য/সেবার ডেমো চান তা সংগ্রহ করে বুকিং অনুরোধ তৈরি করা হয়। "
            "মালিক সময় নিশ্চিত করার পরই বুকিং কনফার্ম বলে জানানো হয়।"
        ),
    ),
)


# ── PR-04: Verified SUMONIX AI Application Self-Knowledge ──────────────────────
APP_ENTRIES: tuple[KnowledgeEntry, ...] = (
    KnowledgeEntry(
        id="app_overview_nav",
        domain="app",
        topic="SUMONIX AI অ্যাপের মূল পাতা ও নেভিগেশন",
        source="verified:sumonix_app_v2",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("অ্যাপ", "app", "sumonix", "পাতা", "স্ক্রিন", "screen", "মেনু", "menu", "কোথায়", "কোথায়", "কীভাবে ব্যবহার", "কিলা ব্যবহার", "ব্যবহার", "ফিচার", "feature", "কাজ করে"),
        content_bn=(
            "SUMONIX AI-এর নিচের বারে মূল পাতাগুলো হলো: "
            "১) হোম (আজকের সারাংশ, জরুরি খবর, কে কী জানালেন, AI সারসংক্ষেপ), "
            "২) ইনবক্স (সব WhatsApp কথোপকথন ও খসড়া), "
            "৩) কথা / F0 (সহকারীর সাথে সরাসরি টেক্সট ও ভয়েস আলাপ), "
            "৪) দোকান (ABO পণ্য, অর্ডার খসড়া, সাপোর্ট/রিফান্ড অনুমোদন ও পেমেন্ট যাচাই), "
            "৫) আরও মেনু (কাজ, অ্যালার্ট, মানুষ, সেটিংস, অন-ফোন AI, স্মৃতি, বুদ্ধি ও নিয়ম)।"
        ),
    ),
    KnowledgeEntry(
        id="app_voice_usage",
        domain="app",
        topic="ভয়েস কথা বলা ও মাইক সমস্যা সমাধান",
        source="verified:sumonix_voice_v2",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("ভয়েস", "ভয়েস", "voice", "মাইক", "mic", "microphone", "শুনতে", "কথা বলতে", "ডিক্টেশন", "dictation", "কাজ করছে না", "কাজ করে না", "চ্যাটজিপিটি"),
        content_bn=(
            "ভয়েসে কথা বলতে: 'কথা (F0)' পাতায় গিয়ে নিচের মাইক বাটনে ট্যাপ করলে অ্যাপের ভেতরেই আপনার কথা অটো লেখা হয়ে যাবে; "
            "আর 'ভয়েস আলাপ' বাটনে ট্যাপ করলে দু-মুখী কথা বলা যায়। কথা বলা থামাতে আবার মাইকে ট্যাপ করুন। "
            "মাইক কাজ না করলে: ফোনের অনুমতি (Setup / Permissions) পাতায় গিয়ে 'মাইক্রোফোন অনুমতি' চালু আছে কিনা দেখুন, "
            "এবং সেটিংসে 'অ্যাপের ভেতরের শব্দ' ও ফোনের মিডিয়া ভলিউম চেক করুন।"
        ),
    ),
    KnowledgeEntry(
        id="app_offline_ai",
        domain="app",
        topic="অফলাইন AI (Gemma 1B) চালু ও ব্যবহার",
        source="verified:sumonix_ondevice_v2",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("অফলাইন", "offline", "অন-ফোন", "on-device", "লোকাল", "local", "gemma", "জেমা", "ইন্টারনেট ছাড়া", "ইন্টারনেট ছাড়া", "নেট ছাড়া"),
        content_bn=(
            "অফলাইন AI চালু করতে: মেনু → 'অন-ফোন AI' পাতায় যান → Gemma 1B মডেল ডাউনলোড করা না থাকলে ডাউনলোড করুন → "
            "'অফলাইন AI চালু' সুইচ অন করুন। ইন্টারনেট বা ক্লাউড AI বন্ধ থাকলে ফোনের লোকাল Gemma 1B স্বয়ংক্রিয়ভাবে উত্তর দেয় "
            "এবং উত্তরের নিচে 'ফোনের লোকাল AI' ব্যাজ দেখায়।"
        ),
    ),
    KnowledgeEntry(
        id="app_ai_providers",
        domain="app",
        topic="ক্লাউড AI প্রোভাইডার ও API Key সেটআপ",
        source="verified:sumonix_ai_hub_v2",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("api", "key", "এপিআই", "ক্লাউড", "cloud", "gemini", "groq", "cerebras", "প্রোভাইডার", "provider", "মডেল", "model", "বুদ্ধি"),
        content_bn=(
            "AI প্রোভাইডার সাজাতে: মেনু → 'বুদ্ধি ও নিয়ম (AI Audit)' পাতায় যান। "
            "এখানে ফ্রি প্রোভাইডার (Cerebras, Groq, Gemini) আগে চলে এবং হেজড রেসিংয়ে দ্রুততম উত্তর আসে; "
            "প্রয়োজনে নতুন API Key যোগ বা পরীক্ষা করা যায়। ক্লাউড না পারলে সার্ভার ব্রেইন ও ফোনের লোকাল AI ফলব্যাক দেয়।"
        ),
    ),
    KnowledgeEntry(
        id="app_memory_privacy",
        domain="app",
        topic="স্মৃতি (Memory) ও ব্যক্তিগত গোপনীয়তা",
        source="verified:sumonix_privacy_v2",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("স্মৃতি", "memory", "মনে রাখ", "গোপন", "privacy", "পরিবার", "family", "লক", "lock", "পিন", "pin", "ফিঙ্গারপ্রিন্ট", "fingerprint"),
        content_bn=(
            "মেনু → 'স্মৃতি' পাতায় আপনার ব্যক্তিগত তথ্য, পছন্দ ও প্রতিশ্রুতি সংরক্ষিত থাকে। "
            "পারিবারিক ও ব্যক্তিগত চ্যাট এনক্রিপ্ট করে রাখা হয় এবং কখনোই ব্যবসায়িক গ্রাহকের কাছে যায় না। "
            "অ্যাপ লক (PIN বা আঙুলের ছাপ) চালু/বদলাতে 'সেটিংস → তালা ও ঢোকা' অংশে যান।"
        ),
    ),
    KnowledgeEntry(
        id="app_permissions_alerts",
        domain="app",
        topic="পারমিশন, অ্যালার্ম, ভাষা ও WhatsApp Coexistence",
        source="verified:sumonix_setup_v2",
        updated_at=UPDATED_AT,
        verified=True,
        keywords=("পারমিশন", "permission", "অনুমতি", "অ্যালার্ম", "alarm", "নোটিফিকেশন", "notification", "ভাষা", "সিলেটি", "sylheti", "whatsapp", "হোয়াটসঅ্যাপ", "হোয়াটসঅ্যাপ", "সেটিংস", "settings", "vivo", "ব্যাটারি"),
        content_bn=(
            "সব অনুমতি দেখতে: মেনু → 'অনুমতি (Setup)' পাতায় গিয়ে যেকোনো কার্ডে ট্যাপ করলে সরাসরি ফোনের সঠিক সেটিংসে নিয়ে যাবে "
            "(নোটিফিকেশন অ্যাক্সেস, সঠিক সময়ের অ্যালার্ম, ব্যাটারি আনরেস্ট্রিক্টেড, Vivo অটোস্টার্ট)। "
            "আপনার সাথে সহকারীর ভাষা (সিলেটি বা প্রমিত বাংলা) বদলাতে 'সেটিংস → দেখতে কেমন / ভাষা' অংশে যান। "
            "WhatsApp Business Coexistence মোডে সহকারী সব বার্তা পড়ে, খসড়া বা অনুমোদিত উত্তর দেয় এবং জরুরি খবরে অ্যালার্ম বাজায়।"
        ),
    ),
)


_WORD_SPLIT = re.compile(r"[^\u0980-\u09FFa-zA-Z0-9]+")


def _score(query_cf: str, tokens: set[str], entry: KnowledgeEntry) -> int:
    score = 0
    for kw in entry.keywords:
        kw_cf = kw.casefold()
        if kw_cf in query_cf:
            score += 3 if len(kw_cf) >= 4 else 2
        elif kw_cf in tokens:
            score += 2
    return score


def retrieve(
    query: str,
    *,
    cfg: dict[str, Any] | None = None,
    audience: str = "owner",
    limit: int = 3,
) -> list[KnowledgeEntry]:
    """Retrieve verified knowledge snippets with strict PR-07 audience isolation.

    - audience == "customer": ONLY verified ABO business entries (+ owner-saved ABO facts if configured).
      App internals and owner personal data are NEVER returned.
    - audience == "owner": verified SUMONIX AI app self-knowledge + ABO business entries matching the query.
    """
    q = (query or "").strip()
    if not q:
        return []
    q_cf = q.casefold()
    tokens = {t for t in _WORD_SPLIT.split(q_cf) if len(t) >= 2}

    pool: list[KnowledgeEntry] = list(ABO_ENTRIES)
    if audience == "owner":
        pool.extend(APP_ENTRIES)

    # Include owner-verified custom ABO facts from wa_config if present
    abo_facts = str(((cfg or {}).get("abo") or {}).get("facts") or "").strip()
    if abo_facts:
        pool.append(
            KnowledgeEntry(
                id="abo_owner_facts",
                domain="abo",
                topic="মালিকের যুক্ত করা ABO তথ্য",
                source="verified:owner_abo_config",
                updated_at=UPDATED_AT,
                verified=True,
                keywords=("abo", "দোকান", "পণ্য", "দাম", "অর্ডার", "ডেলিভারি", "রিটার্ন", "ওয়ারেন্টি", "ওয়ারেন্টি", "পেমেন্ট", "সাপোর্ট"),
                content_bn=abo_facts[:600],
            )
        )

    scored = [(sc, entry) for entry in pool if (sc := _score(q_cf, tokens, entry)) > 0]
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [entry for _, entry in scored[:max(1, limit)]]


def format_context(entries: list[KnowledgeEntry]) -> str:
    """Format retrieved verified entries for injection into AI context."""
    if not entries:
        return ""
    lines = ["যাচাইকৃত জ্ঞানভাণ্ডার (শুধু এখানকার তথ্য ব্যবহার করবে, অজানা কিছু বানাবে না):"]
    for e in entries:
        lines.append(f"- [{e.topic} | উৎস: {e.source}]: {e.content_bn}")
    return "\n".join(lines)
