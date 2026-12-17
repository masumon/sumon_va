"""Privacy rules for family and personal messages.

1. Their words never go to an AI service (wa_brain.decide skips the AI reading when `is_private`).
2. Their text is stored encrypted ("enc1:..."), readable only through the owner's own API calls (`unseal`).
3. They are deleted sooner than business messages (`retention_for`, used by the daily cleanup).

Business and social chats stay readable in the database so the admin can search and answer them.
"""
from __future__ import annotations

import logging
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.totp_crypto import decrypt_totp_secret, encrypt_totp_secret

logger = logging.getLogger(__name__)
PREFIX = "enc1:"
UNREADABLE = "(এই লেখা পড়া যায়নি)"


def is_private(contact: Any, category: str | None = None) -> bool:
    """Family is always private; so is anyone sorted as personal."""
    return bool(getattr(contact, "is_family", False)) or (category or getattr(contact, "category", None)) == "personal"


def seal(text: str | None) -> str | None:
    if not text or text.startswith(PREFIX):
        return text
    return PREFIX + encrypt_totp_secret(text)


def unseal(text: str | None) -> str | None:
    if not text or not text.startswith(PREFIX):
        return text
    token = text[len(PREFIX):]
    try:
        out = decrypt_totp_secret(token)
        return UNREADABLE if out == token else out  # the helper hands back its input when it cannot decrypt: never show that as if it were the message
    except Exception:  # noqa: BLE001 - a key change must never break the inbox, only hide that one line
        logger.warning("could not decrypt a stored message")
        return UNREADABLE


async def seal_contact_messages(db: AsyncSession, contact_id: Any) -> int:
    """Encrypt everything already stored for a person who has just become family/personal. Returns how many messages changed."""
    from app.models.wa import WaMessage

    rows = (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact_id))).scalars().all()
    changed = 0
    for m in rows:
        body, transcript = seal(m.body), seal(m.transcript)
        if body != m.body or transcript != m.transcript:
            m.body, m.transcript = body, transcript
            changed += 1
    return changed


def retention_days(cfg: dict[str, Any], category: str | None, family: bool) -> int:
    """How long messages of this kind are kept (days). Family is its own setting; categories fall back to the general one."""
    general = int(cfg.get("retention_days", 90))
    if family:
        return max(1, int(cfg.get("retention_family_days", 30)))
    by = cfg.get("retention_by_category") or {}
    return max(1, int(by.get(category or "", general)))


# ── one-time codes (OTP / PIN / password) ───────────────────────────────────────

_SECRET_WORDS = re.compile(r"otp|one[\s-]*time|verification|verify|passcode|password|passwd|\bpin\b|security\s*code|confirmation\s*code|auth(?:entication)?\s*code|"
                           r"\bcode\b|ওটিপি|কোড|পিন|পাসওয়ার্ড|পাসকোড|যাচাই", re.I)
_BN_TO_EN = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_CODE = re.compile(r"(?<![\d.,])(?:\d{3}[-\s]\d{3}|\d{4,8})(?![\d.,]?\d)")
_MONEY_BEFORE = re.compile(r"(?:৳|tk\.?|bdt|rs\.?|usd|\$|taka|টাকা)\s*$", re.I)
_MONEY_AFTER = re.compile(r"^\s*(?:tk\.?|bdt|taka|টাকা|৳|usd)", re.I)
MASK = "••••••"
# A message that is ONLY a code ("482913", "123 456", "৪৮২৯১৩", "A3F9K2") is
# treated as a one-time code even with no OTP/PIN word around it: that is
# exactly how codes get forwarded. Whole-message only, so a price, year or
# quantity inside a sentence ("দাম 5000 টাকা", "2026 সালে") is never touched;
# a bare number sent alone is masked on the safe side.
_BARE_CODE = re.compile(
    r"^(\s*)(?:\d{3}[-\s]\d{3}|\d{4,8}|(?=[A-Za-z0-9]{4,8}\s*[.!?।]?\s*$)(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{4,8})(\s*[.!?।]?\s*)$"
)


def is_bare_code(text: str | None) -> bool:
    """True when the whole message is just a code-like token (see _BARE_CODE)."""
    return bool(text and _BARE_CODE.match(text.translate(_BN_TO_EN)))


def mask_secrets(text: str | None) -> tuple[str, bool]:
    """Hide one-time codes in a message that talks about OTP/verification/PIN/password. Returns (text, changed).

    Only runs of 4-8 digits (or 123-456) are hidden, and only when such a word is in the same message; amounts of money are left alone.
    A bare code-only message is hidden too (is_bare_code).
    The phone may keep the original, but the server never stores, shows, alerts or sends a code to an AI."""
    if not text:
        return text or "", False
    bare = _BARE_CODE.match(text.translate(_BN_TO_EN))
    if bare:
        return bare.group(1) + MASK + bare.group(2), True
    if not _SECRET_WORDS.search(text):
        return text or "", False
    changed = False
    out, last = [], 0
    for m in _CODE.finditer(text.translate(_BN_TO_EN)):
        a, b = m.span()
        if _MONEY_BEFORE.search(text[:a]) or _MONEY_AFTER.search(text[b:b + 12]):
            continue
        out.append(text[last:a])
        out.append(MASK)
        last = b
        changed = True
    out.append(text[last:])
    return "".join(out), changed


# ── masking before text leaves for an AI provider (free tiers may use the input to train) ───────────────────
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(r"(?<![\w])(?:\+?৮৮|\+?88)?[0০][1১][3-9৩-৯][\d০-৯][\s-]?[\d০-৯]{3}[\s-]?[\d০-৯]{4}(?![\w])|(?<![\w])\+?\d{1,3}[\s-]?\d{6,12}(?![\w])")
_LONG_NUM = re.compile(r"(?<![\w])[\d০-৯]{9,}(?![\w])")
PLACEHOLDER_NOTE = "Personal identifiers (phone numbers, e-mails, long numbers, ID/bank-card numbers) are replaced by placeholders like [PHONE_1] or <PII_CARD_1>; keep them exactly as written."


# ── structured secrets: NID / bank card / labelled account numbers (plan §19.3) ──
# This is the ONE structured-PII implementation. It used to live only in
# master_plan/security_guard and ran on just the smart-reply path, so analyze /
# vision / chat calls sent card and NID numbers unmasked (2026-12-06 audit §6.5).
# pseudonymize() below applies it on every path; security_guard.pii_tokenize is
# now a thin alias of tokenize_structured().
_NID = re.compile(r"(?<![\d০-৯])(?:\d{10}|\d{13}|\d{17})(?![\d০-৯])")
_CARD = re.compile(r"(?<![\d])\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}(?![\d])")
_ACCT = re.compile(r"(?i)(?:account|a/c|acct|হিসাব|অ্যাকাউন্ট)[\s:.-]*([0-9][0-9\s-]{7,20}[0-9])")


def _luhn_ok(digits: str) -> bool:
    if len(digits) != 16:
        return False
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2 == 1:
            d = d * 2 - 9 if d * 2 > 9 else d * 2
        total += d
    return total % 10 == 0


def tokenize_structured(text: str | None) -> tuple[str, dict[str, str]]:
    """Replace NID / card / bank-account numbers with <PII_...> tokens.

    Returns (safe_text, {token: original}). Deliberately conservative:
    cards must pass the Luhn check, account numbers must follow an
    account-like label — plain long numbers are left to pseudonymize().
    """
    if not text:
        return text or "", {}
    mapping: dict[str, str] = {}
    counters = {"NID": 0, "CARD": 0, "ACCT": 0}

    def take(kind: str, original: str) -> str:
        counters[kind] += 1
        token = f"<PII_{kind}_{counters[kind]}>"
        mapping[token] = original
        return token

    def card_sub(m: re.Match[str]) -> str:
        digits = re.sub(r"[\s-]", "", m.group(0))
        return take("CARD", m.group(0)) if _luhn_ok(digits) else m.group(0)

    def acct_sub(m: re.Match[str]) -> str:
        return m.group(0).replace(m.group(1), take("ACCT", m.group(1)), 1)

    out = _CARD.sub(card_sub, text)
    out = _ACCT.sub(acct_sub, out)
    out = _NID.sub(lambda m: take("NID", m.group(0)), out)
    return out, mapping


_ID_DOC_WORDS = re.compile(r"\bNID\b|জাতীয়\s*পরিচয়পত্র|আইডি\s*কার্ড|পাসপোর্ট|passport|জন্ম\s*নিবন্ধন|birth\s*certificate", re.I)
_PASSPORT_NO = re.compile(r"\b[A-Z]{1,2}\d{6,9}\b")


def hide_id_numbers(text: str | None) -> tuple[str, bool]:
    """Restoration phase 5 (task 26, owner wish চ-৮): ID / card / account numbers never sit in a summary, an alert or a
    Telegram message — they become plain-Bangla placeholders. A Bangladesh phone number (880…) is left alone.
    Returns (text, True when anything was hidden)."""
    if not text:
        return text or "", False
    hidden = False

    def mark(label: str):
        def _sub(m: re.Match[str]) -> str:
            nonlocal hidden
            hidden = True
            return label
        return _sub

    out = _CARD.sub(lambda m: (mark("[কার্ড নম্বর]")(m) if _luhn_ok(re.sub(r"[\s-]", "", m.group(0))) else m.group(0)), text)
    out = _ACCT.sub(lambda m: m.group(0).replace(m.group(1), mark("[অ্যাকাউন্ট নম্বর]")(m), 1), out)
    out = _NID.sub(lambda m: m.group(0) if (len(m.group(0)) == 13 and m.group(0).startswith("880")) else mark("[পরিচয়পত্রের নম্বর]")(m), out)
    if _ID_DOC_WORDS.search(out):
        out = _PASSPORT_NO.sub(mark("[পাসপোর্ট নম্বর]"), out)
    return out, hidden


def mentions_id_document(text: str | None) -> bool:
    return bool(_ID_DOC_WORDS.search(text or "")) or hide_id_numbers(text)[1]


import contextvars

# Names of the people in the conversation being processed (set by wa_flow._process); masked like numbers before an AI call.
NAMES: contextvars.ContextVar[tuple[str, ...]] = contextvars.ContextVar("va_mask_names", default=())
# N9 privacy floor: request/task-scoped contact privacy context so no inner helper can ever call ai_hub.run without `is_family`.
CALL_CONTEXT: contextvars.ContextVar[dict[str, Any]] = contextvars.ContextVar("va_privacy_call_ctx", default={})


def set_call_context(
    *,
    is_family: bool = False,
    is_private: bool = False,
    family_ai: bool = False,
    private_voice: bool = False,
    category: str | None = None,
    message_id: str | None = None,
) -> contextvars.Token[dict[str, Any]]:
    return CALL_CONTEXT.set({
        "is_family": bool(is_family),
        "is_private": bool(is_private or is_family or (category == "personal")),
        "family_ai": bool(family_ai),
        "private_voice": bool(private_voice),
        "category": category,
        "message_id": message_id,
    })


def current_call_context() -> dict[str, Any]:
    return dict(CALL_CONTEXT.get() or {})


def pseudonymize(text: str | None, names: tuple[str, ...] | None = None) -> tuple[str, dict[str, str]]:
    """Replace phone numbers, e-mail addresses, long numbers and the known names by placeholders. Returns (masked text, {placeholder: original})."""
    if not text:
        return text or "", {}
    mapping: dict[str, str] = {}
    for i, nm in enumerate(sorted({n.strip() for n in (names if names is not None else NAMES.get()) if n and len(n.strip()) >= 3}, key=len, reverse=True), 1):
        if nm in text:
            key = f"[PERSON_{i}]"
            text = text.replace(nm, key)
            mapping[key] = nm
    counts = {"EMAIL": 0, "PHONE": 0, "NUM": 0}

    def sub(kind: str):
        def inner(m: "re.Match[str]") -> str:
            orig = m.group(0)
            for k, v in mapping.items():
                if v == orig and k.startswith(f"[{kind}_"):
                    return k
            counts[kind] += 1
            key = f"[{kind}_{counts[kind]}]"
            mapping[key] = orig
            return key
        return inner

    # Structured secrets (NID / card / labelled account) go first, while their
    # digit runs are still intact for the Luhn check and the account label.
    out, structured = tokenize_structured(text)
    mapping.update(structured)
    out = _EMAIL.sub(sub("EMAIL"), out)
    out = _PHONE.sub(sub("PHONE"), out)
    out = _LONG_NUM.sub(sub("NUM"), out)
    return out, mapping


def restore(text: str | None, mapping: dict[str, str]) -> str:
    """Put the original values back into an AI answer."""
    out = text or ""
    for key, orig in mapping.items():
        out = out.replace(key, orig)
    return out


# Owner decision 2026-12-17: the owner's whereabouts (map plus-codes, coordinates, map links) never
# leave in a reply — not to ads, not to strangers, not to anyone. A saved place may only be
# mentioned in words the owner wrote himself (the place's own "say" text).
_PLUS_CODE = re.compile(r"(?<![A-Za-z0-9])[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}(?![A-Za-z0-9])", re.I)
_LATLNG = re.compile(r"-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}")
_MAP_LINK = re.compile(r"https?://(?:www\.)?(?:maps\.google\.[a-z.]+|google\.[a-z.]+/maps|goo\.gl/maps|maps\.app\.goo\.gl|plus\.codes)\S*", re.I)
_AT_PLACE_EN = re.compile(r"\bis at (?:<LOC>\s*)+(right now|now)?", re.I)


def has_location(text: str | None) -> bool:
    t = text or ""
    return bool(_PLUS_CODE.search(t) or _LATLNG.search(t) or _MAP_LINK.search(t))


def strip_location(text: str | None) -> str:
    """Remove the owner's exact location (plus-code, coordinates, map link) from outgoing text.
    "X is at R5W7+8PP right now" becomes "X is out right now"; anything else just loses the code."""
    if not text or not has_location(text):
        return text or ""
    out = _MAP_LINK.sub("<LOC>", text)
    out = _LATLNG.sub("<LOC>", out)
    out = _PLUS_CODE.sub("<LOC>", out)
    out = _AT_PLACE_EN.sub(lambda m: "is out " + (m.group(1) or "right now"), out)
    out = re.sub(r"\s*(?:এ|তে|-এ)?\s*<LOC>\s*", " ", out)
    return re.sub(r"[ \t]{2,}", " ", out).replace(" .", ".").replace(" ,", ",").strip()


def mask_sensitive(text: str | None) -> str:
    """For transcripts & descriptions of voice/photos (owner decision 2026-12-16 & N9 §7ক-5): hide one-time
    codes/PINs/passwords, and show card / NID / passport / bank-account numbers only by their last 3-4 digits —
    the meaning stays, the secret does not."""
    if not text:
        return text or ""
    safe, mapping = tokenize_structured(text)
    pass_map: dict[str, str] = {}
    if _ID_DOC_WORDS.search(safe):
        def _take_pass(m: re.Match[str]) -> str:
            tok = f"<PII_PASS_{len(pass_map) + 1}>"
            pass_map[tok] = m.group(0)
            return tok

        safe = _PASSPORT_NO.sub(_take_pass, safe)
    safe, _ = mask_secrets(safe)
    for token, original in mapping.items():
        digits = re.sub(r"\D", "", original.translate(str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")))
        safe = safe.replace(token, "••••" + digits[-4:] if len(digits) >= 4 else MASK)
    for token, original in pass_map.items():
        safe = safe.replace(token, "••••" + original[-3:] if len(original) >= 4 else MASK)
    return safe


# ── Phase 0 — privacy gate: detect → classify → decide → act → audit ─────────
# Research: FULL_AUTOMATION_CLONE_RESEARCH §1. The gate sits at the ONE choke
# point every cloud-AI call passes through (ai_hub.run); no path may bypass it.
# Tier 0 NEVER goes to AI (local brain only). Tier 1 only pseudonymized.
# Tier 2 may go plain. Family = Tier 0 unless the owner's family_ai switch is
# on (then Tier 1); non-family personal = Tier 1 pseudonymized by default,
# never raw (assumption — no owner decision on file for the personal tier).

TIER_LOCAL_ONLY = 0   # OTP/PIN/password, NID, passport, bank/card, health, family-private talk
TIER_PSEUDONYMIZED = 1  # name, phone, address, money amounts, dates
TIER_PLAIN = 2        # general text

_HEALTH_WORDS = re.compile(
    r"অসুস্থ|হাসপাতাল|ডাক্তার|রোগ|ঔষধ|ওষুধ|চিকিৎসা|অপারেশন|প্রেসক্রিপশন|ডায়াবেটিস|ক্যান্সার|"
    r"hospital|sick|illness|disease|doctor|diagnos|prescription|treatment|surgery|patient",
    re.I,
)
_PASSPORT_WORDS = re.compile(r"পাসপোর্ট|passport", re.I)
_ADDRESS_WORDS = re.compile(
    r"ঠিকানা|বাসা|বাড়ি|বাড়ি|ফ্ল্যাট|রোড|গলি|এলাকা|থানা|জেলা|পোস্ট|address|road|street|house|flat|apartment",
    re.I,
)
_MONEY = re.compile(r"(?:৳|টাকা|\btk\b|\btaka\b|\bbdt\b|\$|\busd|ডলার)\s*[0-9০-৯,]+|[0-9০-৯,]+\s*(?:টাকা|৳|\btk\b|taka)", re.I)
_DATE = re.compile(r"\b\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}\b|\b\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2}\b")


def _has_tier0_secrets(text: str) -> bool:
    """Tier 0 content that can be detected deterministically (regex is the floor:
    an AI may raise the sensitivity, never lower it)."""
    if not text:
        return False
    masked, changed = mask_secrets(text)
    if changed:
        return True  # an OTP/PIN/password code is present
    if tokenize_structured(text)[1]:
        return True  # NID / Luhn-valid card / labelled bank account
    if _PASSPORT_WORDS.search(text) and re.search(r"[A-Z]{1,2}\d{6,9}|\d{7,9}", text):
        return True
    return bool(_HEALTH_WORDS.search(text))


def _has_blocking_tier0(text: str) -> bool:
    """Tier 0 content that CANNOT be reduced to an opaque token, so it must
    never reach an AI at all: OTP/PIN/password codes (mask_secrets has no
    restore mapping by design — a code is never sent, even masked) and
    passport numbers. Structured NID/card/account numbers are NOT
    blocking: pseudonymize() replaces them with <PII_...> tokens and the
    value never leaves — the existing test
    test_hub_sends_no_card_or_nid_to_provider pins exactly that.

    Health words are NOT blocking (restoration 2026-12-15, F-30, owner decision 1-ক): the gate reads the whole AI
    prompt (8–10 recent messages + facts), so one "ডাক্তার"/"ঔষধ"/"হাসপাতাল" anywhere used to switch the AI off for
    the whole conversation — Mother's "ঔষধ শেষ" or "মামি হাসপাতালে" got only robotic scripts. Health text still
    counts as Tier 0 (audit label) but leaves only pseudonymized: names, phones and numbers become placeholders."""
    if not text:
        return False
    if mask_secrets(text)[1]:
        return True
    return bool(_PASSPORT_WORDS.search(text) and re.search(r"[A-Z]{1,2}\d{6,9}|\d{7,9}", text))


def classify_tier(text: str | None, *, is_family: bool = False, family_ai: bool = False,
                  category: str | None = None) -> int:
    """Which privacy tier a text belongs to (0/1/2). Family-private talk is
    Tier 0 unless family_ai is on (then Tier 1); non-family personal is
    Tier 1 pseudonymized by default, never raw."""
    t = text or ""
    if _has_tier0_secrets(t):
        return TIER_LOCAL_ONLY
    if is_family:
        if category == "personal" or not family_ai:
            # Family-private talk (health, money, quarrels) is Tier 0; with
            # family_ai on the owner explicitly allows Tier 1 handling.
            return TIER_LOCAL_ONLY if not family_ai else TIER_PSEUDONYMIZED
        return TIER_PSEUDONYMIZED if family_ai else TIER_LOCAL_ONLY
    if (category or "") == "personal":
        return TIER_PSEUDONYMIZED
    if _EMAIL.search(t) or _PHONE.search(t) or _LONG_NUM.search(t) or _MONEY.search(t) or _DATE.search(t) or _ADDRESS_WORDS.search(t):
        return TIER_PSEUDONYMIZED
    return TIER_PLAIN


def privacy_gate(text: str | None, *, is_family: bool = False, family_ai: bool = False,
                 category: str | None = None, names: tuple[str, ...] | None = None) -> dict[str, Any]:
    """The 5-stage gate, pure. Returns {tier, decision, safe_text, mapping} where
    decision is 'local_only' | 'pseudonymized' | 'plain'. Stage 5 (audit) is a
    separate call — record_ai_audit() — so pure callers stay testable.

    Tier 0 blocks the call when the content is family-private talk or
    un-tokenizable (OTP/health/passport). When the ONLY Tier 0 signals are
    structured numbers, the decision is 'pseudonymized': pseudonymize()
    replaces them with opaque <PII_...> tokens, so the secret VALUE never
    leaves this server (the established, tested behaviour)."""
    tier = classify_tier(text, is_family=is_family, family_ai=family_ai, category=category)
    if tier == TIER_LOCAL_ONLY:
        family_private = bool(is_family) and not family_ai
        if family_private or _has_blocking_tier0(text or ""):
            return {"tier": tier, "decision": "local_only", "safe_text": None, "mapping": {}}
    safe, mapping = pseudonymize(text, names)
    return {"tier": tier,
            "decision": "pseudonymized" if (tier in (TIER_LOCAL_ONLY, TIER_PSEUDONYMIZED) or mapping) else "plain",
            "safe_text": safe, "mapping": mapping}


def media_gate(*, is_family: bool = False, family_ai: bool = False, brain_allowed: bool = False) -> bool:
    """Images/voice cannot be pseudonymized, so they go to the cloud ONLY on the
    brain's explicit decision. Family media stays local unless family_ai is on
    AND the brain explicitly allows it."""
    if is_family and not family_ai:
        return False
    return bool(brain_allowed)


# ── Phase 0 audit log (metadata ONLY — never content) ─────────────────────────
# Choice: a capped list (last 200 entries) in the settings table under the key
# below. The existing mp_audit_chain is a hash-chained outbound log gated by
# the hash_chain_audit switch and stores free-form detail — the wrong shape
# for a per-AI-call metadata log, so the AI audit lives separately.

AI_AUDIT_KEY = "va_ai_audit_log"
AI_AUDIT_MAX = 200


def audit_entry(*, provider: str, tier: int, pseudonymized: bool, message_id: str | None = None,
                event: str = "ai_call", now: str | None = None, model: str | None = None,
                kind: str = "chat", chars: int = 0) -> dict[str, Any]:
    """One metadata-only audit entry. Content is NEVER included."""
    from datetime import datetime as _dt
    from datetime import timezone as _tz

    out: dict[str, Any] = {"at": now or _dt.now(_tz.utc).isoformat(timespec="seconds"), "event": event,
                           "provider": (provider or "")[:40], "tier": int(tier),
                           "pseudonymized": bool(pseudonymized), "message_id": (message_id or "")[:40]}
    if model is not None:
        out["model"] = str(model)[:80]
    if kind and kind != "chat":
        out["kind"] = str(kind)[:24]
    if chars:
        out["chars"] = max(0, int(chars))
    return out


def audit_append(entries: list[dict[str, Any]], entry: dict[str, Any], cap: int = AI_AUDIT_MAX) -> list[dict[str, Any]]:
    """Pure append with cap (last `cap` entries survive)."""
    return [*entries, entry][-cap:]


async def record_ai_audit(db: Any, entry: dict[str, Any]) -> None:
    """Persist one audit entry (best-effort; never breaks the caller's flow).
    A missing/unusable db is silently skipped — the in-memory list in ai_hub
    is flushed separately by the stats flush."""
    if db is None:
        return
    try:
        from app.models.models import Setting

        row = (await db.execute(select(Setting).where(Setting.key == AI_AUDIT_KEY, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712
        import json as _json

        entries: list[dict[str, Any]] = []
        if row and row.value:
            try:
                entries = _json.loads(row.value) or []
            except ValueError:
                entries = []
        if not isinstance(entries, list):
            entries = []
        payload = _json.dumps(audit_append(entries, entry), ensure_ascii=False)
        if row:
            row.value = payload
        else:
            db.add(Setting(key=AI_AUDIT_KEY, value=payload, data_type="json", is_secret=False, is_editable=False,
                           description="AI audit log — metadata only, never message content (Phase 0)"))
        await db.commit()
    except Exception:  # noqa: BLE001 — audit must never break a reply
        logger.warning("AI audit log save failed", exc_info=True)
        try:
            await db.rollback()
        except Exception:  # noqa: BLE001
            pass


async def save_ai_audit(db: Any, entries: list[dict[str, Any]]) -> None:
    """Persist new in-memory audit entries by appending onto the stored DB log
    (capped to AI_AUDIT_MAX) so restarts and stayed_silent:* entries are never clobbered."""
    if db is None or not entries:
        return
    try:
        import json as _json

        from app.models.models import Setting

        row = (await db.execute(select(Setting).where(Setting.key == AI_AUDIT_KEY, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712
        existing: list[dict[str, Any]] = []
        if row and row.value:
            try:
                existing = _json.loads(row.value) or []
            except ValueError:
                existing = []
        if not isinstance(existing, list):
            existing = []
        seen = {(str(e.get("at", "")), str(e.get("provider", "")), str(e.get("message_id", "")), str(e.get("event", "")))
                for e in existing if isinstance(e, dict)}
        merged = list(existing)
        for e in entries:
            if not isinstance(e, dict):
                continue
            sig = (str(e.get("at", "")), str(e.get("provider", "")), str(e.get("message_id", "")), str(e.get("event", "")))
            if sig not in seen:
                merged.append(e)
                seen.add(sig)
        payload = _json.dumps(merged[-AI_AUDIT_MAX:], ensure_ascii=False)
        if row:
            row.value = payload
        else:
            db.add(Setting(key=AI_AUDIT_KEY, value=payload, data_type="json", is_secret=False, is_editable=False,
                           description="AI audit log — metadata only, never message content (Phase 0)"))
        await db.commit()
    except Exception:  # noqa: BLE001
        logger.warning("AI audit log save failed", exc_info=True)
        try:
            await db.rollback()
        except Exception:  # noqa: BLE001
            pass


async def read_ai_audit(db: Any) -> list[dict[str, Any]]:
    """Read the persisted AI audit log (metadata only). Empty list when absent."""
    if db is None:
        return []
    try:
        from app.models.models import Setting

        import json as _json

        row = (await db.execute(select(Setting).where(Setting.key == AI_AUDIT_KEY, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712
        if not row or not row.value:
            return []
        data = _json.loads(row.value)
        return data if isinstance(data, list) else []
    except Exception:  # noqa: BLE001
        return []
