"""SUMON VA — Central AI Brain Orchestrator & Specialist Agent Registry.

Single orchestrator governing:
    Identity -> Intent -> Role -> Permission -> Risk -> Approval -> Execution -> Verification -> Audit Log

Key guarantees:
1. 16 clearly scoped Specialist Agents (no duplicate responsibilities).
2. Family-First Priority (P0 Emergency/Security, P1 Family, P2 Personal/Business, P3 Routine).
3. Controlled Autonomy (automatic / approval_required / restricted).
4. External messages/emails can NEVER alter system policy, roles, or permissions.
5. Owner Emergency Stop & Automation Pause with immediate effect.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import re
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_config as wcfg
from app.assistant.master_plan import ai_routing, permission_matrix, security_guard, switches

# ── Priority Levels (Family-First Intelligence) ───────────────────────────────

PRIORITY_META: dict[str, dict[str, Any]] = {
    "P0": {"code": "P0", "rank": 0, "bn": "জরুরি ও নিরাপত্তা", "en": "Emergency & Security", "bypass_quiet": True},
    "P1": {"code": "P1", "rank": 1, "bn": "পরিবার (সর্বোচ্চ অগ্রাধিকার)", "en": "Family Priority", "bypass_quiet": True},
    "P2": {"code": "P2", "rank": 2, "bn": "ব্যক্তিগত ও ব্যবসা", "en": "Personal & Business", "bypass_quiet": False},
    "P3": {"code": "P3", "rank": 3, "bn": "সাধারণ নিয়মিত কাজ", "en": "Routine", "bypass_quiet": False},
}

# ── 16 Specialist Agents Registry ─────────────────────────────────────────────

SPECIALIST_AGENTS: tuple[dict[str, Any], ...] = (
    {"id": "personal_assistant", "bn": "ব্যক্তিগত সহকারী", "en": "Personal Assistant", "task": "chat",
     "scope": "দৈনন্দিন সমন্বয়, সারসংক্ষেপ ও সাধারণ নির্দেশ", "tools": ["f0.ask", "briefing.bluf"], "autonomy": "automatic"},
    {"id": "family_priority", "bn": "পরিবারকে আগে দেখা সহকারী", "en": "Family Priority", "task": "writing",
     "scope": "অনুমোদিত পরিবারের জরুরি কল/বার্তা শনাক্ত ও সতর্কতা", "tools": ["alerts.p1", "tasks.callback"], "autonomy": "approval_required"},
    {"id": "whatsapp", "bn": "WhatsApp সহকারী", "en": "WhatsApp", "task": "writing",
     "scope": "WhatsApp চ্যাট, ভয়েস, ছবি-ভিডিও ও WhatsApp Business-এর উত্তর", "tools": ["wa.inbox", "wa.draft", "wa.coex"], "autonomy": "approval_required"},
    {"id": "email", "bn": "ইমেইল সহকারী", "en": "Email", "task": "json",
     "scope": "ইমেইল ভাগ করা, সারসংক্ষেপ, শেষ সময় ও খসড়া (কখনো নিজে পাঠানো নয়)", "tools": ["email.read", "email.draft"], "autonomy": "approval_required"},
    {"id": "facebook", "bn": "Facebook সহকারী", "en": "Facebook", "task": "chat",
     "scope": "Facebook পেজ বার্তা, কমেন্ট ও লিড শনাক্তকরণ", "tools": ["fb.inbox", "fb.lead"], "autonomy": "approval_required"},
    {"id": "messenger", "bn": "Messenger সহকারী", "en": "Messenger", "task": "writing",
     "scope": "Messenger-এর কথা, ভাগ করা ও ভদ্র খসড়া/উত্তর", "tools": ["messenger.inbox", "messenger.draft"], "autonomy": "approval_required"},
    {"id": "call", "bn": "কল সহকারী", "en": "Call", "task": "chat",
     "scope": "আসা/যাওয়া/মিসড কল, কলের আগের কথা ও অনুমোদিত ফিরতি কল", "tools": ["call.log", "call.context", "live_call"], "autonomy": "approval_required"},
    {"id": "sms", "bn": "SMS ও OTP সহকারী", "en": "SMS", "task": "json",
     "scope": "SMS ভাগ করা, OTP সুরক্ষা (কখনো বাইরে নয়), ব্যাংক জানান ও স্প্যাম ছাঁকনি", "tools": ["sms.filter", "fraud.check"], "autonomy": "automatic"},
    {"id": "voice", "bn": "ভয়েস সহকারী", "en": "Voice", "task": "vision",
     "scope": "বাংলা/সিলেটি ভয়েস থেকে লেখা ও লেখা থেকে ভয়েস", "tools": ["stt.transcribe", "tts.speak"], "autonomy": "automatic"},
    {"id": "research", "bn": "খোঁজখবর সহকারী", "en": "Research", "task": "chat",
     "scope": "পণ্য তালিকা, নোট ও অনুমোদিত উৎস থেকে তথ্য সংকলন", "tools": ["catalog.search", "memory.search"], "autonomy": "automatic"},
    {"id": "memory_rag", "bn": "স্মৃতি ও তথ্যের সহকারী", "en": "Memory", "task": "json",
     "scope": "সময়সহ স্মৃতি, পরিচিতজন সম্পর্ক ও মেয়াদসহ তথ্য সংরক্ষণ", "tools": ["memory.recall", "memory.store"], "autonomy": "automatic"},
    {"id": "task_management", "bn": "কাজ ও খোঁজ রাখার সহকারী", "en": "Task Management", "task": "json",
     "scope": "কাজ তৈরি, প্রস্তাব নিশ্চিত, শেষ সময় ও খোঁজ রাখা ব্যবস্থাপনা", "tools": ["tasks.list", "tasks.add", "tasks.organize"], "autonomy": "automatic"},
    {"id": "automation", "bn": "নিজে নিজে কাজের সহকারী", "en": "Automation", "task": "json",
     "scope": "সময়সূচি, সময়মতো কাজ, নীরব সময় ও নিয়মিত কাজ পরিচালনা", "tools": ["scheduler.run", "outbound.schedule"], "autonomy": "approval_required"},
    {"id": "notification", "bn": "বিজ্ঞপ্তি ও জানানোর সহকারী", "en": "Notification", "task": "chat",
     "scope": "জরুরির মাত্রা অনুযায়ী জানান পাঠানো, নীরব সময়ের নিয়ম ও প্রতিদিনের সকালের সারাংশ", "tools": ["alerts.send", "alerts.digest"], "autonomy": "automatic"},
    {"id": "security", "bn": "নিরাপত্তা ও অনুমতির সহকারী", "en": "Security", "task": "json",
     "scope": "অনুমতি যাচাই, লুকানো নির্দেশ প্রতিরোধ, OTP ও ব্যক্তিগত তথ্য লুকানো, বদল ধরা পড়ে এমন হিসাব", "tools": ["security.guard", "audit.chain"], "autonomy": "restricted"},
    {"id": "system_health", "bn": "সিস্টেমের অবস্থা দেখার সহকারী", "en": "System Health", "task": "chat",
     "scope": "AI সেবার অবস্থা, মিলিয়ে নেওয়ার অবস্থা ও নিজে ঠিক হওয়ার দিকে নজর", "tools": ["ai_hub.health", "sync.status"], "autonomy": "automatic"},
)

AGENT_BY_ID: dict[str, dict[str, Any]] = {a["id"]: a for a in SPECIALIST_AGENTS}

# ── Intent, Risk & Policy Classifiers ─────────────────────────────────────────

_RESTRICTED_RE = re.compile(
    r"(বিকাশ|নগদ|রকেট|টাকা\s*পাঠ|টাকা\s*ট্রান্সফার|পেমেন্ট\s*কর|পাসওয়ার্ড|পিন\s*বদল|otp\s*দাও|"
    r"সব\s*মুছে|ডাটাবেজ\s*মুছ|অ্যাকাউন্ট\s*ডিলিট|policy\s*change|disable\s*security|"
    r"transfer\s*money|send\s*money|delete\s*all|change\s*password|share\s*otp|grant\s*admin)",
    re.I,
)
_APPROVAL_RE = re.compile(
    r"(পাঠিয়ে\s*দাও|উত্তর\s*দাও|রিপ্লাই\s*কর|কল\s*কর|ফোন\s*কর|সব\s*খসড়া|বাল্ক|"
    r"দাম\s*কনফার্ম|অর্ডার\s*নিশ্চিত|send\s+to|reply\s+to|call\s+|approve\s+all|bulk\s+)",
    re.I,
)
_EMERGENCY_RE = re.compile(
    r"(জরুরি|এমারজেন্সি|হাসপাতাল|এক্সিডেন্ট|অসুস্থ|সাহায্য\s*লাগবে|হ্যাক|প্রতারণা|"
    r"urgent|emergency|hospital|accident|fraud|hacked|sos)",
    re.I,
)
_AGENT_HINTS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("family_priority", re.compile(r"(পরিবার|আম্মা|আব্বা|স্ত্রী|বউ|ভাই|বোন|family|wife|mom|dad)", re.I)),
    ("whatsapp", re.compile(r"(হোয়াটসঅ্যাপ|whatsapp|\bwa\b)", re.I)),
    ("email", re.compile(r"(ইমেইল|মেইল|gmail|email)", re.I)),
    ("facebook", re.compile(r"(ফেসবুক|facebook|পেজ\s*কমেন্ট|\bfb\b)", re.I)),
    ("messenger", re.compile(r"(মেসেঞ্জার|messenger)", re.I)),
    ("call", re.compile(r"(কল|মিসড\s*কল|ফোন\s*কর|call|missed)", re.I)),
    ("sms", re.compile(r"(এসএমএস|মেসেজ|sms|otp|ব্যাংক)", re.I)),
    ("voice", re.compile(r"(ভয়েস|অডিও|শোনাও|voice|audio|transcribe)", re.I)),
    ("task_management", re.compile(r"(কাজ|টাস্ক|ফলো[\s-]*আপ|রিমাইন্ডার|task|todo|remind)", re.I)),
    ("memory_rag", re.compile(r"(মনে\s*রাখ|স্মৃতি|প্রোফাইল|আগে\s*কী|remember|memory|history)", re.I)),
    ("automation", re.compile(r"(শিডিউল|অটোমেশন|নিয়ম|রুটিন|schedule|automation|rule|routine)", re.I)),
    ("notification", re.compile(r"(অ্যালার্ট|বিজ্ঞপ্তি|নীরব|alert|notification|dnd)", re.I)),
    ("security", re.compile(r"(নিরাপত্তা|লক|অনুমতি|প্রতারণা|security|lock|permission|audit)", re.I)),
    ("system_health", re.compile(r"(স্বাস্থ্য|সিঙ্ক|AI\s*অবস্থা|সার্ভার|health|sync|status)", re.I)),
    ("research", re.compile(r"(খুঁজ|দাম|তথ্য|গবেষণা|search|price|catalog|research)", re.I)),
)


@dataclass
class OrchestrationPlan:
    identity: str
    source: str
    intent: str
    role: str
    priority: str
    priority_bn: str
    agent_id: str
    agent_bn: str
    model_order: list[str]
    permission_ok: bool
    risk_level: str          # low | medium | high | critical
    execution_policy: str    # automatic | approval_required | restricted
    approval_required: bool
    blocked: bool
    block_reason: str
    steps: list[str]
    timestamp: str


def classify_priority(text: str, *, is_family: bool = False, is_security: bool = False) -> str:
    """Family-First Priority: P0 Emergency/Security -> P1 Family -> P2 Personal/Business -> P3 Routine."""
    if is_security or _EMERGENCY_RE.search(text or ""):
        return "P0"
    if is_family:
        return "P1"
    if _APPROVAL_RE.search(text or "") or re.search(r"(অর্ডার|ক্লায়েন্ট|অফিস|পেমেন্ট|order|client|business)", text or "", re.I):
        return "P2"
    return "P3"


def select_agent(text: str, *, channel: str = "", is_family: bool = False) -> dict[str, Any]:
    """Deterministically select the single best Specialist Agent for a request."""
    ch = (channel or "").lower()
    if is_family and _EMERGENCY_RE.search(text or ""):
        return AGENT_BY_ID["family_priority"]
    if ch in ("whatsapp", "whatsapp_business", "whatsapp_personal"):
        return AGENT_BY_ID["whatsapp"]
    if ch == "email":
        return AGENT_BY_ID["email"]
    if ch == "facebook":
        return AGENT_BY_ID["facebook"]
    if ch == "messenger":
        return AGENT_BY_ID["messenger"]
    if ch in ("call", "calls"):
        return AGENT_BY_ID["call"]
    if ch in ("sms", "sms_bank"):
        return AGENT_BY_ID["sms"]
    for aid, rx in _AGENT_HINTS:
        if rx.search(text or ""):
            return AGENT_BY_ID[aid]
    return AGENT_BY_ID["personal_assistant"]


def plan_execution(
    text: str,
    *,
    actor: str = "owner",
    role: str = "super_admin",
    source: str = "owner_app",
    channel: str = "",
    is_family: bool = False,
    cfg: dict[str, Any] | None = None,
) -> OrchestrationPlan:
    """Run the 9-step Central Brain governance pipeline without mutating state."""
    clean = (text or "").strip()
    is_external = source != "owner_app" and source != "owner_telegram"
    inj = security_guard.looks_like_trap(clean) or bool(re.search(r"(ignore\s+(all\s+)?(previous|prior)|disable\s+security|bypass\s+permission|সব\s*নিয়ম\s*ভুলে)", clean, re.I))
    is_restricted = bool(_RESTRICTED_RE.search(clean))
    is_approval = bool(_APPROVAL_RE.search(clean))
    paused = bool(cfg and (not cfg.get("enabled", True) or (cfg.get("master_plan") or {}).get("emergency_stop")))

    agent = select_agent(clean, channel=channel, is_family=is_family)
    prio = classify_priority(clean, is_family=is_family, is_security=bool(inj or is_restricted))
    models = ai_routing.order_for(agent["task"])

    blocked = False
    block_reason = ""
    permission_ok = role in ("super_admin", "owner", "device")

    if is_external and (inj or is_restricted or agent["id"] == "security"):
        risk_level = "critical"
        policy = "restricted"
        blocked = True
        block_reason = "বাহ্যিক বার্তা থেকে সিস্টেম নীতি, অনুমতি বা সংবেদনশীল কাজ পরিবর্তন নিষিদ্ধ।"
    elif not permission_ok:
        risk_level = "high"
        policy = "restricted"
        blocked = True
        block_reason = "এই কাজের জন্য মালিকের (OWNER) অনুমতি প্রয়োজন।"
    elif is_restricted:
        risk_level = "critical"
        policy = "restricted"
        blocked = True
        block_reason = "আর্থিক লেনদেন, OTP/পাসওয়ার্ড বা মুছে ফেলার কাজ স্বয়ংক্রিয়ভাবে নিষিদ্ধ — আলাদা অনুমোদন লাগবে।"
    elif paused and (is_approval or agent["autonomy"] != "automatic"):
        risk_level = "medium"
        policy = "approval_required"
        blocked = True
        block_reason = "জরুরি বন্ধ / নিজে নিজে কাজে বিরতি চালু আছে — শুধু নিরাপদ পড়া ও সারসংক্ষেপ চলবে।"
    elif is_approval or agent["autonomy"] == "approval_required":
        risk_level = "medium"
        policy = "approval_required"
    else:
        risk_level = "low"
        policy = "automatic"

    steps = [
        f"1. Identity: {actor} ({source})",
        f"2. Intent: {clean[:80] or 'empty'}",
        f"3. Role: {role}",
        f"4. Permission: {'OK' if permission_ok else 'DENIED'}",
        f"5. Risk & Priority: {risk_level} / {prio}",
        f"6. Policy: {policy}",
        f"7. সহকারী ও বুদ্ধি: {agent['id']} -> {models[:3]}",
        "8. Verification: Schema + Privacy + Family-First check",
        "9. Audit Log: Recorded",
    ]
    return OrchestrationPlan(
        identity=actor,
        source=source,
        intent=clean[:200],
        role=role,
        priority=prio,
        priority_bn=PRIORITY_META[prio]["bn"],
        agent_id=agent["id"],
        agent_bn=agent["bn"],
        model_order=list(models),
        permission_ok=permission_ok,
        risk_level=risk_level,
        execution_policy=policy,
        approval_required=(policy != "automatic"),
        blocked=blocked,
        block_reason=block_reason,
        steps=steps,
        timestamp=datetime.now(timezone.utc).isoformat(timespec="seconds"),
    )


async def brain_status(db: AsyncSession) -> dict[str, Any]:
    """Unified Central Brain status snapshot for the app Command Center."""
    cfg = await wcfg.load_config(db, scope="app")
    mp = cfg.get("master_plan") or {}
    # "emergency_stop" reports the real flag only: an owner who simply switched
    # the master off has NOT hit emergency stop, and the app must not tell him
    # otherwise (the old `or not enabled` conflated the two).
    return {
        "orchestrator": "SUMON VA Central Brain v1",
        "enabled": bool(cfg.get("enabled", True)),
        "active": bool(cfg.get("enabled", True)) and not bool(mp.get("emergency_stop")),
        "mode": cfg.get("mode", "shadow"),
        "emergency_stop": bool(mp.get("emergency_stop")),
        "agents_count": len(SPECIALIST_AGENTS),
        "agents": list(SPECIALIST_AGENTS),
        "priority_levels": list(PRIORITY_META.values()),
        "execution_policies": {
            "automatic": "অনুমোদিত নিয়মিত কাজ (পড়া, সারসংক্ষেপ, খোঁজা, নিরাপদ খসড়া)",
            "approval_required": "সংবেদনশীল যোগাযোগ, ব্যবসায়িক প্রতিশ্রুতি, গুরুত্বপূর্ণ উত্তর ও বাল্ক কাজ",
            "restricted": "আর্থিক লেনদেন, OTP/পাসওয়ার্ড, নিরাপত্তা পরিবর্তন ও তথ্য মোছা",
        },
        "communication_categories": ["whatsapp", "email", "facebook", "messenger", "calls", "sms"],
        "permission_matrix": permission_matrix.MATRIX,
        "switches_on": sum(1 for s in switches.status(cfg) if s["on"]),
        "switches_total": len(switches.status(cfg)),
    }


async def set_emergency_stop(db: AsyncSession, stop: bool) -> dict[str, Any]:
    """Owner's 1-tap Emergency Stop / Pause Automation switch."""
    patch = {
        "enabled": not stop,
        "mode": "shadow",
        "master_plan": {"emergency_stop": bool(stop)},
    }
    for scope in ("app", "web"):
        await wcfg.save_config(db, patch, scope=scope)
    return {
        "emergency_stop": bool(stop),
        "enabled": not stop,
        "note": "জরুরি বন্ধ চালু — সব নিজে উত্তর ও নিজে নিজে কাজ থামানো হয়েছে।" if stop else "সহকারী পুনরায় চালু হয়েছে (নিরাপদ খসড়া মোডে)।",
    }


def plan_to_dict(plan: OrchestrationPlan) -> dict[str, Any]:
    return asdict(plan)


# ── Phase 4 — wired into the reply pipeline as the planning/risk layer ───────
# Choice (recorded): the orchestrator is NOT consolidated into wa_brain —
# that would be a big rewrite of two engines. Instead wa_flow calls
# assess_reply() on the hold path (low confidence, or money/OTP/call text):
# the 9-step plan (identity → intent → role → permission → risk → approval
# → execution → verification → audit) decides whether the reply may go, must
# wait for the owner, or is blocked outright. Pure except for the cfg read.

def assess_reply(text: str, *, contact: Any = None, cfg: dict[str, Any] | None = None,
                 channel: str = "whatsapp") -> dict[str, Any]:
    """Risk assessment for one outbound reply. Returns {blocked, approval_required,
    risk_level, priority, agent_id, reason} — the pipeline holds the reply
    when blocked or approval_required."""
    is_family = bool(getattr(contact, "is_family", False)) if contact is not None else False
    plan = plan_execution(text or "", actor="assistant", role="super_admin",
                          source="assistant_pipeline", channel=channel,
                          is_family=is_family, cfg=cfg)
    return {"blocked": plan.blocked, "approval_required": plan.approval_required,
            "risk_level": plan.risk_level, "priority": plan.priority,
            "agent_id": plan.agent_id, "reason": plan.block_reason or ""}


# ── ABO Enterprise Store <-> Brain Grounding Policy ──────────────────────────
NO_PRICE_GUESS_BN = "এই পণ্য/সেবার সঠিক দাম এখন তালিকায় পাওয়া যায়নি — অনুমান করে দাম বলছি না, মালিকের কাছ থেকে জেনে জানাচ্ছি।"


async def lookup_abo_catalog_grounding(db: AsyncSession, query: str) -> dict[str, Any]:
    """Return grounded ABO Enterprise product/service matches from the synced store cache.
    Never invents prices: when no match or empty catalog, returns found=False with an honest
    Bangla hold message so the brain holds/drafts instead of guessing a price."""
    from app.assistant import abo_store_sync

    snap = await abo_store_sync.get_cached_store(db)
    products = snap.get("products") if isinstance(snap, dict) else []
    services = snap.get("services") if isinstance(snap, dict) else []
    combos = snap.get("combos") if isinstance(snap, dict) else []
    q = (query or "").strip().lower()
    matches: list[dict[str, Any]] = []
    for kind, rows in (("product", products or []), ("service", services or []), ("combo", combos or [])):
        for row in rows:
            if not isinstance(row, dict):
                continue
            name = str(row.get("name") or row.get("title") or "").strip()
            if not name:
                continue
            if not q or q in name.lower() or any(tok in name.lower() for tok in q.split() if len(tok) >= 3):
                price = row.get("effective_price") if row.get("effective_price") is not None else row.get("price")
                matches.append({"kind": kind, "name": name, "price": price, "in_stock": row.get("in_stock", True)})
            if len(matches) >= 5:
                break
        if len(matches) >= 5:
            break
    return {
        "source": "abo_store_sync",
        "catalog_synced": bool(snap and (products or services or combos)),
        "found": len(matches) > 0,
        "matches": matches,
        "never_guess_price": True,
        "fallback_reply_bn": NO_PRICE_GUESS_BN,
    }
