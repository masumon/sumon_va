"""Secure 6-digit OTP password reset for standalone WhatsApp Co_Ex admin accounts.

Zero DB schema changes: stores HMAC-SHA256 OTP digests, expiry, and attempt
counters inside the existing `settings` table (`admin_password_reset_otps`).
Delivers OTP via Email (SMTP / Resend) and/or Phone Messenger (WhatsApp Cloud +
Telegram bot) with automatic fallback so the owner is never locked out.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import secrets
import smtplib
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import wa_config as wcfg
from app.assistant import wa_send
from app.core.config import settings
from app.models.models import AdminUser, Setting

logger = logging.getLogger(__name__)

OTP_SETTING_KEY = "admin_password_reset_otps"
OTP_TTL_SECONDS = 600  # 10 minutes
MAX_OTP_ATTEMPTS = 5


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _otp_digest(email: str, code: str) -> str:
    msg = f"{email.strip().lower()}:{code.strip()}".encode("utf-8")
    return hmac.new(settings.SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def generate_otp_code() -> str:
    """Cryptographically random 6-digit numeric code (100000–999999)."""
    return f"{secrets.randbelow(900000) + 100000:06d}"


async def _load_store(db: AsyncSession) -> dict[str, dict[str, Any]]:
    row = (
        await db.execute(
            select(Setting).where(Setting.key == OTP_SETTING_KEY, Setting.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()
    if not row or not row.value:
        return {}
    try:
        raw = json.loads(row.value)
        return raw if isinstance(raw, dict) else {}
    except ValueError:
        return {}


async def _save_store(db: AsyncSession, data: dict[str, dict[str, Any]]) -> None:
    now_ts = int(_now().timestamp())
    cleaned = {
        k: v for k, v in data.items()
        if isinstance(v, dict) and int(v.get("exp") or 0) > now_ts
    }
    payload = json.dumps(cleaned, ensure_ascii=False)
    row = (
        await db.execute(
            select(Setting).where(Setting.key == OTP_SETTING_KEY, Setting.is_deleted == False)  # noqa: E712
        )
    ).scalar_one_or_none()
    if row:
        row.value = payload
        row.data_type = "json"
        row.is_secret = True
    else:
        db.add(
            Setting(
                key=OTP_SETTING_KEY,
                value=payload,
                data_type="json",
                is_secret=True,
                is_editable=False,
                description="Temporary hashed OTP records for admin password reset",
            )
        )


def _send_smtp_sync(to_email: str, code: str) -> bool:
    host = (settings.SMTP_HOST or "").strip()
    user = (settings.SMTP_USER or "").strip()
    pw = (settings.SMTP_PASSWORD or "").strip()
    if not (host and user and pw):
        return False
    sender = (settings.SMTP_FROM or user).strip()
    sender_name = (settings.EMAIL_SENDER_NAME or "সুমনের সহকারী").strip()

    msg = EmailMessage()
    msg["Subject"] = f"পাসওয়ার্ড পরিবর্তনের গোপন কোড: {code} · সুমনের সহকারী"
    msg["From"] = f"{sender_name} <{sender}>"
    msg["To"] = to_email
    msg.set_content(
        f"আসসালামু আলাইকুম সুমন ভাই,\n\n"
        f"আপনার সুমনের সহকারী (WhatsApp Co_Ex) অ্যাকাউন্টের পাসওয়ার্ড বদলানোর ৬-সংখ্যার কোড:\n\n"
        f"    {code}\n\n"
        f"এই কোডটি আগামী ১০ মিনিট কার্যকর থাকবে। আপনি যদি এটি না চেয়ে থাকেন, তবে এই বার্তাটি উপেক্ষা করুন।\n"
    )
    port = int(settings.SMTP_PORT or 587)
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=12) as srv:
            srv.login(user, pw)
            srv.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=12) as srv:
            if settings.SMTP_TLS:
                srv.starttls()
            srv.login(user, pw)
            srv.send_message(msg)
    return True


async def _send_email_otp(to_email: str, code: str) -> bool:
    resend_key = (settings.RESEND_API_KEY or "").strip()
    if resend_key:
        sender = (settings.SMTP_FROM or settings.BUSINESS_EMAIL or "onboarding@resend.dev").strip()
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                r = await client.post(
                    "https://api.resend.com/emails",
                    headers={"Authorization": f"Bearer {resend_key}"},
                    json={
                        "from": f"সুমনের সহকারী <{sender}>",
                        "to": [to_email],
                        "subject": f"পাসওয়ার্ড পরিবর্তনের গোপন কোড: {code}",
                        "text": f"আসসালামু আলাইকুম সুমন ভাই,\nআপনার পাসওয়ার্ড পরিবর্তনের কোড: {code} (মেয়াদ ১০ মিনিট)।",
                    },
                )
                if r.status_code in (200, 201):
                    return True
        except Exception as exc:  # noqa: BLE001
            logger.warning("Resend OTP email failed: %s", type(exc).__name__)

    try:
        return await asyncio.to_thread(_send_smtp_sync, to_email, code)
    except Exception as exc:  # noqa: BLE001
        logger.warning("SMTP OTP email failed: %s", type(exc).__name__)
        return False


async def _send_messenger_otp(db: AsyncSession, code: str) -> bool:
    """Deliver OTP via Telegram Bot (cloud env or local helper) and/or WhatsApp Cloud."""
    sent = False
    text = (
        f"🔐 সুমনের সহকারী — পাসওয়ার্ড পরিবর্তনের কোড:\n"
        f"👉 {code}\n"
        f"(মেয়াদ ১০ মিনিট। অন্য কারো সাথে শেয়ার করবেন না।)"
    )

    # 1. Cloud Telegram Bot env vars if configured
    tg_token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    tg_chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if tg_token and tg_chat:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                r = await client.post(
                    f"https://api.telegram.org/bot{tg_token}/sendMessage",
                    json={"chat_id": tg_chat, "text": text},
                )
                if r.status_code == 200:
                    sent = True
        except Exception:  # noqa: BLE001
            pass

    # 2. Local PC Telegram helper script (when running on Sumon Bhai's machine)
    local_tg = Path(r"C:\SumonAssistant\scripts\send-telegram-report.py")
    if not sent and local_tg.exists():
        try:
            res = await asyncio.to_thread(
                subprocess.run,
                [sys.executable, str(local_tg), text],
                capture_output=True,
                timeout=12,
                check=False,
            )
            if res.returncode == 0:
                sent = True
        except Exception:  # noqa: BLE001
            pass

    # 3. Connected WhatsApp Cloud API to owner's WhatsApp number
    owner_wa = "".join(ch for ch in (settings.WHATSAPP_NUMBER or "") if ch.isdigit())
    if owner_wa:
        try:
            creds = await wcfg.get_secrets(db)
            if wa_send.ready(creds):
                await wa_send.send_text(creds, owner_wa, text)
                sent = True
        except Exception:  # noqa: BLE001
            pass

    return sent


async def request_password_reset_otp(
    db: AsyncSession,
    email: str,
    channel: str = "messenger",
) -> dict[str, Any]:
    """Generate & send a 6-digit OTP if `email` belongs to an active admin."""
    clean_email = (email or "").strip().lower()
    user = (
        await db.execute(
            select(AdminUser).where(
                func.lower(AdminUser.email) == clean_email,
                AdminUser.is_active == True,  # noqa: E712
                AdminUser.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()

    # Prevent account enumeration: return calm generic shape when unknown
    if not user:
        return {
            "sent": True,
            "delivered_via": channel,
            "expires_in": OTP_TTL_SECONDS,
        }

    code = generate_otp_code()
    exp_ts = int((_now() + timedelta(seconds=OTP_TTL_SECONDS)).timestamp())
    store = await _load_store(db)
    store[clean_email] = {
        "digest": _otp_digest(clean_email, code),
        "exp": exp_ts,
        "attempts": 0,
    }
    await _save_store(db, store)
    await db.commit()

    delivered_channels: list[str] = []
    want_msg = channel in ("messenger", "both", "whatsapp", "telegram")
    want_mail = channel in ("email", "both")

    if want_msg and await _send_messenger_otp(db, code):
        delivered_channels.append("ফোন/টেলিগ্রাম")
    if (want_mail or not delivered_channels) and await _send_email_otp(user.email, code):
        delivered_channels.append("ইমেইল")
    if not delivered_channels and not want_msg and await _send_messenger_otp(db, code):
        delivered_channels.append("ফোন/টেলিগ্রাম")

    return {
        "sent": bool(delivered_channels),
        "delivered_via": " ও ".join(delivered_channels) if delivered_channels else channel,
        "expires_in": OTP_TTL_SECONDS,
    }


async def verify_and_consume_otp(
    db: AsyncSession,
    email: str,
    code: str,
) -> AdminUser | None:
    """Validate a 6-digit OTP in constant time; burn after 5 failed attempts or on match."""
    clean_email = (email or "").strip().lower()
    clean_code = "".join(ch for ch in (code or "") if ch.isdigit())
    if len(clean_code) != 6:
        return None

    store = await _load_store(db)
    entry = store.get(clean_email)
    now_ts = int(_now().timestamp())
    if not entry or int(entry.get("exp") or 0) <= now_ts:
        store.pop(clean_email, None)
        await _save_store(db, store)
        await db.commit()
        return None

    expected = str(entry.get("digest") or "")
    actual = _otp_digest(clean_email, clean_code)
    if not hmac.compare_digest(expected, actual):
        attempts = int(entry.get("attempts") or 0) + 1
        if attempts >= MAX_OTP_ATTEMPTS:
            store.pop(clean_email, None)
        else:
            entry["attempts"] = attempts
        await _save_store(db, store)
        await db.commit()
        return None

    # Valid match — consume immediately so it cannot be replayed
    store.pop(clean_email, None)
    await _save_store(db, store)

    user = (
        await db.execute(
            select(AdminUser).where(
                func.lower(AdminUser.email) == clean_email,
                AdminUser.is_active == True,  # noqa: E712
                AdminUser.is_deleted == False,  # noqa: E712
            )
        )
    ).scalar_one_or_none()
    return user
