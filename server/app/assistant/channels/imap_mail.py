"""Real e-mail channel without any paid service: read the owner's mailbox over IMAP (a Gmail "app password" works), keep only mail that
matters (email_filter), and put it in the same inbox as every other channel.

Free-tier friendly: a cron job (cron-job.org, every 5 minutes) calls /api/v1/email/cron; each run opens one short IMAP session,
asks only for the newest few messages' headers and a short text snippet (BODY.PEEK, so nothing is marked as read), and closes.
The id of the last message handled is remembered, so every mail is looked at once. Nothing is sent from here: replies are drafts.

Env (set on Render, never in chat): EMAIL_IMAP_USER, EMAIL_IMAP_PASSWORD (app password), optional EMAIL_IMAP_HOST (default imap.gmail.com).
"""
from __future__ import annotations

import email
import imaplib
import logging
import re
from email.header import decode_header, make_header
from email.utils import parseaddr
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import privacy
from app.assistant import wa_config as wcfg
from app.assistant import wa_flow as flow
from app.assistant.channels import email_filter
from app.assistant.channels.ingest import ingest
from app.core.config import settings
from app.core.email import valid_email_address
from app.models.wa import WaContact

logger = logging.getLogger(__name__)
MAX_PER_RUN = 15
KEY = "email_last_uid"


def configured() -> bool:
    return bool(settings.EMAIL_IMAP_USER and settings.EMAIL_IMAP_PASSWORD)


def _text(value: str | None) -> str:
    if not value:
        return ""
    try:
        return str(make_header(decode_header(value))).strip()
    except Exception:  # noqa: BLE001 - a badly encoded header must not stop the run
        return value.strip()


def _snippet(raw: bytes) -> str:
    """A short plain-text snippet of the body (first text/plain part, tags stripped), at most 400 characters."""
    try:
        msg = email.message_from_bytes(raw)
        part = msg if not msg.is_multipart() else next((p for p in msg.walk() if p.get_content_type() == "text/plain"), msg)
        payload = part.get_payload(decode=True) or b""
        text = payload.decode(part.get_content_charset() or "utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        text = raw.decode("utf-8", errors="replace")
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()[:400]


_NO_REPLY = re.compile(r"^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|mailer-daemon|postmaster)([-_.+].*)?@", re.I)
_OTP_WORDS = re.compile(r"\botp\b|one[\s-]*time|verification code|security code|passcode|ওটিপি|যাচাইকরণ কোড", re.I)
_PHISH_PHRASES = re.compile(
    r"verify your (password|account|identity)|confirm your password|password (expires|expiring|reset required)|"
    r"account (suspended|locked|will be (closed|deleted))|urgent action required|click here to (verify|confirm|unlock)|"
    r"unusual (sign-in|login) activity|আপনার পাসওয়ার্ড যাচাই|অ্যাকাউন্ট বন্ধ", re.I)
_RISKY_EXT = {"exe", "scr", "bat", "cmd", "com", "pif", "js", "jse", "vbs", "vbe", "ps1", "msi", "jar", "apk", "dll", "hta", "lnk", "docm", "xlsm", "pptm", "iso", "img"}
_URL = re.compile(r"https?://|www\.", re.I)


def _attachment_names(msg: Any) -> list[str]:
    """Attachment filenames (never contents), decoded, capped, secrets masked."""
    out: list[str] = []
    try:
        parts = msg.walk() if msg.is_multipart() else [msg]
        for part in parts:
            filename = part.get_filename()
            if filename or (part.get_content_disposition() == "attachment"):
                name = privacy.mask_secrets(_text(filename) or "(unnamed)")[0][:120]
                out.append(name)
                if len(out) >= 10:
                    break
    except Exception:  # noqa: BLE001 - a broken MIME tree must not lose the mail
        return out
    return out


def mail_flags(m: dict[str, Any]) -> list[str]:
    """Safety flags for one parsed message: otp / no_reply / phishing_suspect /
    risky_attachment / reply_to_mismatch / auth_fail. Flag-only — filtering and
    the approval-only reply rule are unchanged; dispatch/brain read these."""
    addr = str(m.get("addr") or "")
    subject, snippet = str(m.get("subject") or ""), str(m.get("snippet") or "")
    attachments = [str(a) for a in (m.get("attachments") or [])]
    flags: list[str] = []
    if _OTP_WORDS.search(f"{subject} {snippet}") or privacy.mask_secrets(f"{subject} {snippet}")[1]:
        flags.append("otp")
    if _NO_REPLY.match(addr):
        flags.append("no_reply")
    risky = any(a.rsplit(".", 1)[-1].lower() in _RISKY_EXT for a in attachments if "." in a)
    if risky:
        flags.append("risky_attachment")
    reply_to = valid_email_address(m.get("reply_to") or "")
    mismatch = bool(reply_to and addr and reply_to.rsplit("@", 1)[-1] != addr.rsplit("@", 1)[-1].lower())
    if mismatch:
        flags.append("reply_to_mismatch")
    if re.search(r"\b(spf|dkim|dmarc)\s*=\s*fail\b", str(m.get("auth") or ""), re.I):
        flags.append("auth_fail")
    if _PHISH_PHRASES.search(f"{subject} {snippet}") and (_URL.search(snippet) or risky or mismatch or "auth_fail" in flags):
        flags.append("phishing_suspect")
    return flags


def _masked_subject(subject: str, snippet: str) -> str:
    """Subject with one-time codes hidden, using the snippet as context (the code
    may sit in the subject while the word 'verification' sits in the body)."""
    masked = privacy.mask_secrets(f"{subject}\n@@SEP@@\n{snippet}")[0]
    return masked.split("\n@@SEP@@\n", 1)[0].strip()


def parse_raw(raw: bytes) -> dict[str, Any]:
    """One whole message (as Cloudflare Email Routing hands it over) -> the same small record the IMAP reader builds."""
    head = email.message_from_bytes(raw)
    name, addr = parseaddr(_text(head.get("From")))
    to = parseaddr(_text(head.get("To")))[1]
    reply_to = parseaddr(_text(head.get("Reply-To")))[1]
    return {"uid": 0, "name": name or addr, "addr": addr.lower(), "to": to.lower(), "subject": _text(head.get("Subject")),
            "id": _text(head.get("Message-ID")) or "", "snippet": _snippet(raw),
            "reply_to": reply_to.lower(), "auth": _text(head.get("Authentication-Results"))[:300],
            "attachments": _attachment_names(head)}


async def accept(db: AsyncSession, cfg: dict[str, Any], m: dict[str, Any]):
    """Filter one message and store it. Returns (message id or None, dropped?). Shared by the IMAP reader and the Cloudflare hook.

    Ingest contract unchanged (channel/key/body/ext_id); meta only gains fields:
    masked subject, message_id for threading, safety flags, attachment filenames.
    """
    addr = valid_email_address(m.get("addr") or "")
    if not addr:  # no parseable sender -> no contact, no reply target; drop like filtered mail
        return None, True
    subject, snippet = str(m.get("subject") or ""), str(m.get("snippet") or "")
    masked_subject = _masked_subject(subject, snippet)
    key = f"mail:{addr}"[:80]
    person = (await db.execute(select(WaContact).where(WaContact.phone == key))).scalar_one_or_none()
    known = bool(person and (person.is_vip or person.is_family or person.tags))
    keep, _why = email_filter.decide(cfg, f"{m['name']} <{addr}>", subject, snippet, known)
    if not keep:
        return None, True
    # Fallback dedup id is stored (wa_id), so it must never carry a one-time code either.
    ext = (m.get("id") or f"{addr}:{masked_subject}:{privacy.mask_secrets(snippet[:40])[0]}")[:80]
    meta: dict[str, Any] = {"subject": masked_subject[:200], "to": m.get("to", ""),
                            "message_id": m.get("id") or "", "flags": mail_flags({**m, "addr": addr})}
    if isinstance(m.get("attachments"), list):  # IMAP header-only reads don't know; omit rather than claim none
        meta["attachments"] = [str(a)[:120] for a in m["attachments"][:10]]
    mid = await ingest(db, channel="email", key=key, name=privacy.mask_secrets(str(m.get("name") or addr))[0],
                       body=(masked_subject + "\n" + snippet).strip(), ext_id=ext, meta=meta)
    return mid, False


def fetch_new(last_uid: int) -> tuple[list[dict[str, Any]], int]:
    """Blocking IMAP read (called from a thread). Returns (messages, newest uid seen)."""
    host = settings.EMAIL_IMAP_HOST or "imap.gmail.com"
    out: list[dict[str, Any]] = []
    newest = last_uid
    box = imaplib.IMAP4_SSL(host, timeout=20)
    try:
        box.login(settings.EMAIL_IMAP_USER, settings.EMAIL_IMAP_PASSWORD)
        box.select("INBOX", readonly=True)
        typ, data = box.uid("search", None, f"UID {last_uid + 1}:*" if last_uid else "UNSEEN")
        uids = [int(u) for u in (data[0].split() if typ == "OK" and data and data[0] else [])]
        uids = [u for u in uids if u > last_uid][-MAX_PER_RUN:]
        for uid in uids:
            typ, msgdata = box.uid("fetch", str(uid), "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT MESSAGE-ID DATE REPLY-TO AUTHENTICATION-RESULTS)] BODY.PEEK[TEXT]<0.2500>)")
            newest = max(newest, uid)
            if typ != "OK":
                continue
            chunks = [p[1] for p in msgdata if isinstance(p, tuple)]
            if len(chunks) < 2:
                continue
            head = email.message_from_bytes(chunks[0])
            name, addr = parseaddr(_text(head.get("From")))
            out.append({"uid": uid, "name": name or addr, "addr": addr.lower(), "subject": _text(head.get("Subject")), "id": _text(head.get("Message-ID")) or str(uid), "snippet": _snippet(chunks[1]),
                        "reply_to": parseaddr(_text(head.get("Reply-To")))[1].lower(),
                        "auth": _text(head.get("Authentication-Results"))[:300],
                        "attachments": None})  # header+snippet fetch cannot see attachments
    finally:
        try:
            box.logout()
        except Exception:  # noqa: BLE001
            pass
    return out, newest


async def run(db: AsyncSession) -> dict[str, int]:
    """One poll: returns counts (read, kept, dropped). The caller commits and schedules the brain for each kept message."""
    import asyncio

    cfg = await wcfg.load_config(db, scope="app")  # e-mail is part of the phone app's inbox
    last = int((await flow._get_val(db, KEY)) or 0)
    items, newest = await asyncio.to_thread(fetch_new, last)
    kept_ids, dropped = [], 0
    for m in items:
        mid, was_dropped = await accept(db, cfg, m)
        dropped += 1 if was_dropped else 0
        if mid:
            kept_ids.append(mid)
    if dropped:
        await email_filter.count_dropped(db, dropped)
    if newest != last:
        await flow._set_val(db, KEY, str(newest))
    await db.commit()
    return {"read": len(items), "kept": len(kept_ids), "dropped": dropped, "ids": kept_ids}  # type: ignore[dict-item]
