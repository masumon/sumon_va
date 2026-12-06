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


def mask_secrets(text: str | None) -> tuple[str, bool]:
    """Hide one-time codes in a message that talks about OTP/verification/PIN/password. Returns (text, changed).

    Only runs of 4-8 digits (or 123-456) are hidden, and only when such a word is in the same message; amounts of money are left alone.
    The phone may keep the original, but the server never stores, shows, alerts or sends a code to an AI."""
    if not text or not _SECRET_WORDS.search(text):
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


import contextvars

# Names of the people in the conversation being processed (set by wa_flow._process); masked like numbers before an AI call.
NAMES: contextvars.ContextVar[tuple[str, ...]] = contextvars.ContextVar("va_mask_names", default=())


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
