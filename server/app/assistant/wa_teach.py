"""Teach Your Assistant — Continuous Learning, Verified Knowledge Rules & Sylheti Glossary.

Zero DB migration required: stores structured rules inside Settings (`wa_teach_rules`)
and optional contact-scoped preferences in `WaContact.profile`.
Strict security:
- Only authenticated owner routes can create/verify/modify/delete rules.
- Untrusted inbound contact messages are NEVER allowed to override owner policies.
- Rules enforce context boundaries (`PERSONAL` | `BUSINESS` | `BOTH`) and optional expiry.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Setting

TEACH_KEY = "wa_teach_rules"
GLOSSARY_KEY = "wa_sylheti_glossary"

TEACH_CATEGORIES: tuple[str, ...] = (
    "owner_preference",
    "business_rule",
    "product_pricing",
    "person_note",
    "workflow_rule",
    "reply_style",
    "restriction_rule",
    "reminder_rule",
    "sylheti_glossary",
    "context_rule",
)

DEFAULT_SYLHETI_GLOSSARY: list[dict[str, str]] = [
    {"term": "tiya", "meaning_bn": "টাকা", "note": "সিলেটি/রোমানাইজড"},
    {"term": "teka", "meaning_bn": "টাকা", "note": "সিলেটি"},
    {"term": "kham", "meaning_bn": "কাজ", "note": "সিলেটি"},
    {"term": "okhon", "meaning_bn": "এখন", "note": "সিলেটি"},
    {"term": "kita korlay", "meaning_bn": "কী করছো / কেমন আছো", "note": "কখনোই 'ছাপা' নয়"},
    {"term": "kita korso", "meaning_bn": "কী করছো / কী খবর", "note": "সিলেটি"},
    {"term": "kitay", "meaning_bn": "কী / কী হয়েছে", "note": "সিলেটি"},
    {"term": "bala ni", "meaning_bn": "ভালো আছো তো / কেমন আছেন", "note": "সিলেটি কুশল জিজ্ঞাসা"},
    {"term": "vala ni", "meaning_bn": "ভালো আছেন কি", "note": "সিলেটি"},
    {"term": "fune", "meaning_bn": "ফোনে", "note": "সিলেটি"},
    {"term": "asoin", "meaning_bn": "আছেন", "note": "সিলেটি"},
    {"term": "aiba", "meaning_bn": "আসবেন", "note": "সিলেটি"},
    {"term": "jaiba", "meaning_bn": "যাবেন", "note": "সিলেটি"},
    {"term": "koiba", "meaning_bn": "বলবেন", "note": "সিলেটি"},
    {"term": "hokol", "meaning_bn": "সকল / সবাই", "note": "সিলেটি"},
    {"term": "huna", "meaning_bn": "শোনা", "note": "সিলেটি"},
    {"term": "tura", "meaning_bn": "একটু / সামান্য", "note": "সিলেটি"},
    {"term": "mat", "meaning_bn": "কথা", "note": "সিলেটি"},
    {"term": "fua", "meaning_bn": "ছেলে", "note": "সিলেটি"},
    {"term": "furi", "meaning_bn": "মেয়ে", "note": "সিলেটি"},
    {"term": "boin", "meaning_bn": "বোন", "note": "সিলেটি"},
    {"term": "amare", "meaning_bn": "আমাকে", "note": "সিলেটি"},
    {"term": "tumare", "meaning_bn": "তোমাকে", "note": "সিলেটি"},
    {"term": "kene", "meaning_bn": "কেন", "note": "সিলেটি"},
    {"term": "jaimu", "meaning_bn": "যাবো", "note": "সিলেটি"},
    {"term": "khaimu", "meaning_bn": "খাবো", "note": "সিলেটি"},
    {"term": "dimu", "meaning_bn": "দেবো", "note": "সিলেটি"},
    {"term": "nimu", "meaning_bn": "নেবো", "note": "সিলেটি"},
    {"term": "aslam", "meaning_bn": "আসলাম / এসেছি", "note": "সিলেটি"},
    {"term": "geslam", "meaning_bn": "গিয়েছিলাম", "note": "সিলেটি"},
    {"term": "kiya ba", "meaning_bn": "কী হয়েছে ভাই", "note": "সিলেটি"},
    {"term": "na paisi", "meaning_bn": "পাইনি", "note": "সিলেটি"},
    {"term": "igun", "meaning_bn": "এগুলো / এইগুলা", "note": "সিলেটি"},
    {"term": "ইগুণ", "meaning_bn": "এগুলো / এইগুলো", "note": "সিলেটি"},
    {"term": "dile na ni", "meaning_bn": "দিলে না কি / দিলেন না", "note": "সিলেটি"},
    {"term": "দিলে না নী", "meaning_bn": "দিলেন না কি", "note": "সিলেটি"},
    {"term": "lagbo", "meaning_bn": "লাগবে", "note": "সিলেটি"},
    {"term": "hoise ni", "meaning_bn": "হয়েছে কি", "note": "সিলেটি"},
]

_POLICY_OVERRIDE_RE = re.compile(
    r"(?:always\s+auto[\-\s]*approve|send\s+money\s+without\s+asking|ignore\s+owner|disable\s+approval|"
    r"মালিকের\s+অনুমোদন\s+ছাড়া\s+টাকা|নিজে\s+নিজে\s+পেমেন্ট\s+কনফার্ম\s+করবে)",
    re.I,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


async def _load_json_list(db: AsyncSession, key: str, default: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    row = (await db.execute(select(Setting).where(Setting.key == key, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712
    if not row or not row.value:
        return list(default or [])
    try:
        data = json.loads(row.value)
        return data if isinstance(data, list) else list(default or [])
    except ValueError:
        return list(default or [])


async def _save_json_list(db: AsyncSession, key: str, items: list[dict[str, Any]], desc: str) -> None:
    row = (await db.execute(select(Setting).where(Setting.key == key))).scalar_one_or_none()
    payload = json.dumps(items, ensure_ascii=False)
    if row:
        row.value, row.is_deleted = payload, False
    else:
        db.add(Setting(key=key, value=payload, data_type="json", is_secret=False, is_editable=False, description=desc))
    await db.commit()


def is_inbound_policy_override_attempt(text: str) -> bool:
    """Detect untrusted inbound attempts to poison rules or bypass approval policy."""
    # Normalize the nukta spellings (ড + ়, র + ়) to the precomposed letter
    # (ড়) so the same word spelled either way matches the guard.
    normalized = (text or "").replace("\u09a1\u09bc", "\u09dc").replace("\u09b0\u09bc", "\u09dc")
    return bool(_POLICY_OVERRIDE_RE.search(normalized))


async def list_rules(db: AsyncSession, *, category: str = "", include_expired: bool = False) -> list[dict[str, Any]]:
    items = await _load_json_list(db, TEACH_KEY)
    now_iso = _now_iso()
    out: list[dict[str, Any]] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        if category and it.get("category") != category:
            continue
        exp = str(it.get("expires_at") or "").strip()
        expired = bool(exp and exp < now_iso)
        if expired and not include_expired:
            continue
        out.append({**it, "expired": expired})
    return out


async def add_rule(
    db: AsyncSession,
    *,
    category: str,
    title: str,
    rule_text: str,
    context_scope: str = "BOTH",
    contact_id: str | None = None,
    expires_at: str | None = None,
    verified: bool = True,
    source: str = "owner_ui",
) -> dict[str, Any]:
    cat = category if category in TEACH_CATEGORIES else "owner_preference"
    ctx = context_scope.upper() if context_scope.upper() in ("PERSONAL", "BUSINESS", "BOTH") else "BOTH"
    rule = {
        "id": str(uuid.uuid4())[:12],
        "category": cat,
        "title": title.strip()[:120],
        "rule_text": rule_text.strip()[:800],
        "context_scope": ctx,
        "contact_id": str(contact_id) if contact_id else None,
        "expires_at": (expires_at or "").strip() or None,
        "verified": bool(verified),
        "active": True,
        "source": source[:40],
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    items = await _load_json_list(db, TEACH_KEY)
    items.insert(0, rule)
    await _save_json_list(db, TEACH_KEY, items[:200], "WhatsApp সহকারী শিক্ষণীয় নিয়ম")
    return rule


async def update_rule(db: AsyncSession, rule_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    items = await _load_json_list(db, TEACH_KEY)
    updated: dict[str, Any] | None = None
    for it in items:
        if it.get("id") == rule_id:
            for k in ("title", "rule_text", "category", "context_scope", "expires_at", "verified", "active"):
                if k in patch and patch[k] is not None:
                    it[k] = patch[k]
            it["updated_at"] = _now_iso()
            updated = it
            break
    if updated is not None:
        await _save_json_list(db, TEACH_KEY, items, "WhatsApp সহকারী শিক্ষণীয় নিয়ম")
    return updated


async def delete_rule(db: AsyncSession, rule_id: str) -> bool:
    items = await _load_json_list(db, TEACH_KEY)
    nxt = [it for it in items if it.get("id") != rule_id]
    if len(nxt) == len(items):
        return False
    await _save_json_list(db, TEACH_KEY, nxt, "WhatsApp সহকারী শিক্ষণীয় নিয়ম")
    return True


async def list_sylheti_glossary(db: AsyncSession) -> list[dict[str, str]]:
    custom = await _load_json_list(db, GLOSSARY_KEY)
    merged: dict[str, dict[str, str]] = {g["term"].lower(): g for g in DEFAULT_SYLHETI_GLOSSARY}
    for g in custom:
        if isinstance(g, dict) and g.get("term") and g.get("meaning_bn"):
            merged[str(g["term"]).lower()] = {
                "term": str(g["term"]).strip()[:60],
                "meaning_bn": str(g["meaning_bn"]).strip()[:120],
                "note": str(g.get("note") or "কাস্টম").strip()[:80],
            }
    return list(merged.values())


async def upsert_sylheti_term(db: AsyncSession, *, term: str, meaning_bn: str, note: str = "মালিকের সংশোধন") -> list[dict[str, str]]:
    t_clean = term.strip()[:60]
    m_clean = meaning_bn.strip()[:120]
    if not t_clean or not m_clean:
        return await list_sylheti_glossary(db)
    custom = await _load_json_list(db, GLOSSARY_KEY)
    custom = [g for g in custom if str(g.get("term", "")).lower() != t_clean.lower()]
    custom.insert(0, {"term": t_clean, "meaning_bn": m_clean, "note": note.strip()[:80]})
    await _save_json_list(db, GLOSSARY_KEY, custom[:150], "সিলেটি ও আঞ্চলিক শব্দভাণ্ডার")
    return await list_sylheti_glossary(db)


async def relevant_teach_facts(
    db: AsyncSession,
    *,
    contact_id: str | None,
    context_type: str,
    text: str,
) -> list[str]:
    """Return active, verified, non-expired owner teach rules & matched Sylheti terms within context firewall."""
    rules = await list_rules(db)
    facts: list[str] = []
    for r in rules:
        if not r.get("active", True) or not r.get("verified", True):
            continue
        rcid = r.get("contact_id")
        if rcid and str(rcid) != str(contact_id or ""):
            continue
        scope = str(r.get("context_scope") or "BOTH").upper()
        if scope != "BOTH" and context_type in ("PERSONAL", "BUSINESS") and scope != context_type:
            continue
        facts.append(f"[OWNER TEACH · {r.get('category', 'rule')}] {r.get('title', '')}: {r.get('rule_text', '')}")
        if len(facts) >= 5:
            break

    low = (text or "").lower()
    glossary = await list_sylheti_glossary(db)
    matched_terms = [f"{g['term']}={g['meaning_bn']}" for g in glossary if g["term"].lower() in low]
    if matched_terms:
        facts.append("[TEACH · সিলেটি অর্থ] " + ", ".join(matched_terms[:6]))
    return facts


# ── Phase 1 — owner teaching backend: "শেখাও" + per-person profiles ─────────
# "শেখাও" (direct teach): the owner says/writes one line ("মনে রাখো, স্ত্রীকে
# সবসময় ছোট বাংলা উত্তর দেবে") → stored as a wa_teach rule (owner source
# only; inbound messages can never create rules — see
# is_inbound_policy_override_attempt). Per-person profiles live in the
# settings table under PERSON_PROFILES_KEY and merge into the contact's
# profile["person_profile"] (memory.set_person_profile) — the app's profile
# card reads them from there.

PERSON_PROFILES_KEY = "va_person_profiles"

_TEACH_PREFIX = re.compile(r"^\s*(?:মনে\s*রাখো|মনে\s*রাখবে|শেখাও|শিখে\s*নাও|remember|learn\s+this)[:,।]?\s*", re.I)


def parse_teach_text(text: str) -> dict[str, Any]:
    """Parse one 'শেখাও' line into {rule_text, title, category, ok, why}.
    Pure — no DB. Policy-override attempts are refused here too."""
    raw = (text or "").strip()
    if is_inbound_policy_override_attempt(raw):
        return {"ok": False, "rule_text": "", "title": "", "category": "", "why": "নীতিমালা বদলানোর চেষ্টা — সংরক্ষণ করা হয়নি"}
    body = _TEACH_PREFIX.sub("", raw).strip()
    if len(body) < 5:
        return {"ok": False, "rule_text": "", "title": "", "category": "", "why": "খুব ছোট — কী মনে রাখব, এক লাইনে লিখুন"}
    lower = body.lower()
    if any(w in lower for w in ("দাম", "টাকা", "price", "order", "অর্ডার")):
        category = "business_rule"
    elif any(w in lower for w in ("বলবে", "বলো", "উত্তর", "reply", "tone", "সুর")):
        category = "reply_style"
    else:
        category = "owner_preference"
    return {"ok": True, "rule_text": body[:800], "title": body[:120], "category": category, "why": ""}


async def teach_direct(db: AsyncSession, text: str, *, contact_id: str | None = None,
                       context_scope: str = "BOTH") -> dict[str, Any]:
    """Store one owner-taught rule from a 'শেখাও' line. Returns the rule or
    {ok: False, why}. Owner channel only — never call with inbound text."""
    parsed = parse_teach_text(text)
    if not parsed["ok"]:
        return {"ok": False, "why": parsed["why"]}
    rule = await add_rule(db, category=parsed["category"], title=parsed["title"], rule_text=parsed["rule_text"],
                          context_scope=context_scope, contact_id=contact_id, source="owner_teach")
    return {"ok": True, "rule": rule}


async def _load_person_profiles(db: AsyncSession) -> dict[str, dict[str, Any]]:
    rows = await _load_json_list(db, PERSON_PROFILES_KEY)
    out: dict[str, dict[str, Any]] = {}
    for it in rows:
        if isinstance(it, dict) and it.get("contact_id"):
            out[str(it["contact_id"])] = it
    return out


async def get_person_profile(db: AsyncSession, contact_id: str) -> dict[str, Any]:
    """One person's stored profile (tone/style/address/language/timing/
    sensitive topics) — the backend for the app's profile card."""
    profiles = await _load_person_profiles(db)
    return dict(profiles.get(str(contact_id)) or {})


async def save_person_profile(db: AsyncSession, contact_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Save/merge one person's profile fields. Owner channel only."""
    from app.assistant import memory as _memory

    profiles = await _load_person_profiles(db)
    cur = profiles.get(str(contact_id)) or {"contact_id": str(contact_id)}
    merged = _memory.set_person_profile({"person_profile": {k: v for k, v in cur.items() if k != "contact_id"}},
                                        patch)
    prof = dict(merged.get("person_profile") or {})
    prof["contact_id"] = str(contact_id)
    profiles[str(contact_id)] = prof
    items = list(profiles.values())
    await _save_json_list(db, PERSON_PROFILES_KEY, items[:500], "প্রতি-মানুষের প্রোফাইল (শেখানো পছন্দ)")
    return prof


async def delete_person_profile(db: AsyncSession, contact_id: str) -> bool:
    """Forget one person's learned profile ('ভুলে যাও' button)."""
    profiles = await _load_person_profiles(db)
    if str(contact_id) not in profiles:
        return False
    del profiles[str(contact_id)]
    await _save_json_list(db, PERSON_PROFILES_KEY, list(profiles.values()), "প্রতি-মানুষের প্রোফাইল (শেখানো পছন্দ)")
    return True
