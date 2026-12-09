"""E-mail/other-channel safety slice: mail: recipient, send_email bool, original
subject/threading, parseaddr validation, SMS daily cap. No network."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.assistant.channels import dispatch
from app.assistant.wa_send import SendError
from app.core import email as core_email
from app.core.database import Base
from app.models.models import Notification, Setting  # noqa: F401
from app.models.wa import InboxCommand, InboxDevice, WaContact, WaMessage

_TABLES = [Setting.__table__, Notification.__table__, InboxDevice.__table__,
           InboxCommand.__table__, WaContact.__table__, WaMessage.__table__]


async def _make_db() -> AsyncSession:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(lambda c: Base.metadata.create_all(c, tables=_TABLES))
    return async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)()


# ── recipient / subject helpers ─────────────────────────────────────────────

def test_email_recipient_strips_mail_and_email_prefixes():
    assert dispatch.email_recipient("mail:rahim@example.com") == "rahim@example.com"
    assert dispatch.email_recipient("email:Rahim@Example.COM") == "rahim@example.com"
    assert dispatch.email_recipient("Rahim <rahim@example.com>") == "rahim@example.com"


@pytest.mark.parametrize("bad", ["mail:not-an-address", "mail:a@localhost", "mail:a@b",
                                 "mail:a b@example.com", "mail:a@example.com\r\nBcc: x@y.com",
                                 "garbage rahim@example.com", "", None])
def test_email_recipient_rejects_garbage(bad):
    assert dispatch.email_recipient(bad) is None
    assert core_email.valid_email_address(bad) is None


def test_reply_subject_uses_original_once():
    assert dispatch.reply_subject("Order question", "Rahim") == "Re: Order question"
    assert dispatch.reply_subject("Re: Re: Order question", "Rahim") == "Re: Order question"
    assert dispatch.reply_subject("Hi\r\nBcc: x@y.com", "Rahim") == "Re: Hi Bcc: x@y.com"
    assert dispatch.reply_subject("", "Rahim") == "Re: Rahim"
    assert dispatch.reply_subject(None, None) == "Re: বার্তা"


# ── send_email bool ─────────────────────────────────────────────────────────

class _Provider:
    def __init__(self, *, ok=True, configured=True, cfg=None):
        self.ok, self.configured, self.cfg = ok, configured, cfg
        self.sent = []

    def validate(self):
        return self.configured

    async def send(self, to, subject, html, attachments=None):
        self.sent.append((to, subject))
        if not self.ok:
            raise RuntimeError("smtp down")


def _use_provider(monkeypatch, provider):
    import app.core.email_factory as factory

    async def fake_get():
        return provider

    monkeypatch.setattr(factory, "get_email_provider", fake_get)


@pytest.mark.asyncio
async def test_send_email_returns_true_only_on_accept(monkeypatch):
    p = _Provider()
    _use_provider(monkeypatch, p)
    assert await core_email.send_email("Rahim <rahim@example.com>", "Hi\r\nthere", "<p>x</p>", retries=0) is True
    assert p.sent == [("rahim@example.com", "Hi there")]  # normalised recipient, one-line subject


@pytest.mark.asyncio
async def test_send_email_returns_false_on_failure_unconfigured_and_invalid(monkeypatch):
    _use_provider(monkeypatch, _Provider(ok=False))
    assert await core_email.send_email("a@example.com", "Hi", "x", retries=0) is False
    unconfigured = _Provider(configured=False)
    _use_provider(monkeypatch, unconfigured)
    assert await core_email.send_email("a@example.com", "Hi", "x", retries=0) is False
    assert unconfigured.sent == []
    assert await core_email.send_email("mail:a@example.com", "Hi", "x", retries=0) is False


@pytest.mark.asyncio
async def test_send_email_threading_headers_go_to_smtp_path(monkeypatch):
    captured = {}
    monkeypatch.setattr(core_email, "_send_sync",
                        lambda cfg, to, subject, html, attachments=None, headers=None: captured.update(
                            to=to, subject=subject, headers=headers))
    p = _Provider(cfg={"host": "smtp.example.com", "user": "u"})
    _use_provider(monkeypatch, p)
    headers = {"In-Reply-To": "<m1@example.com>", "References": "<m1@example.com>"}
    assert await core_email.send_email("a@example.com", "Re: Hi", "x", retries=0, headers=headers) is True
    assert captured == {"to": "a@example.com", "subject": "Re: Hi", "headers": headers}
    assert p.sent == []


def test_send_sync_unconfigured_raises_instead_of_silent_success():
    with pytest.raises(RuntimeError):
        core_email._send_sync({}, "a@example.com", "Hi", "x")


# ── deliver_other e-mail branch ─────────────────────────────────────────────

async def _seed_mail(db, *, phone="mail:rahim@example.com", reason="manual", flags=None):
    contact = WaContact(phone=phone, channel="email", name="Rahim")
    db.add(contact)
    await db.flush()
    db.add(WaMessage(contact_id=contact.id, direction="in", channel="email",
                     wa_id=f"email:<{phone}>", body="Order question\nIs it in stock?",
                     status="received",
                     meta={"subject": "Order question", "message_id": "<m1@example.com>", "flags": flags or []}))
    out = WaMessage(contact_id=contact.id, direction="out", channel="email",
                    body="Yes, in stock.", status="sending", reason=reason)
    db.add(out)
    await db.commit()
    return contact, out


@pytest.mark.asyncio
async def test_deliver_email_to_mail_contact_with_original_subject_and_threading(monkeypatch):
    captured = {}

    async def fake_send(to, subject, html, attachments=None, *, retries=2, headers=None):
        captured.update(to=to, subject=subject, headers=headers)
        return True

    monkeypatch.setattr(core_email, "send_email", fake_send)
    db = await _make_db()
    contact, out = await _seed_mail(db)
    assert await dispatch.deliver_other(db, out, contact) is True
    assert out.status == "sent"
    assert captured["to"] == "rahim@example.com"
    assert captured["subject"] == "Re: Order question"
    assert captured["headers"] == {"In-Reply-To": "<m1@example.com>", "References": "<m1@example.com>"}
    await db.close()


@pytest.mark.asyncio
async def test_deliver_email_failure_and_invalid_recipient_mark_failed(monkeypatch):
    async def fake_send(*a, **kw):
        return False

    monkeypatch.setattr(core_email, "send_email", fake_send)
    db = await _make_db()
    contact, out = await _seed_mail(db)
    assert await dispatch.deliver_other(db, out, contact) is False
    assert out.status == "failed"
    contact2, out2 = await _seed_mail(db, phone="mail:not-an-address")
    assert await dispatch.deliver_other(db, out2, contact2) is False
    assert out2.status == "failed" and "বৈধ ইমেইল" in out2.error
    await db.close()


@pytest.mark.asyncio
async def test_assistant_reply_to_no_reply_mail_is_refused_but_owner_is_not(monkeypatch):
    calls = []

    async def fake_send(*a, **kw):
        calls.append(a)
        return True

    monkeypatch.setattr(core_email, "send_email", fake_send)
    db = await _make_db()
    contact, out = await _seed_mail(db, reason="auto", flags=["no_reply"])
    assert await dispatch.deliver_other(db, out, contact) is False
    assert out.status == "failed" and calls == []
    contact2, out2 = await _seed_mail(db, phone="mail:bank@example.com", reason="manual", flags=["no_reply"])
    assert await dispatch.deliver_other(db, out2, contact2) is True  # approval-only: owner's own send stands
    await db.close()


# ── SMS daily cap ───────────────────────────────────────────────────────────

async def _device(db):
    dev = InboxDevice(name="Vivo", token_hash="a" * 64, last_seen_at=datetime.now(timezone.utc))
    db.add(dev)
    await db.commit()
    return dev


@pytest.mark.asyncio
async def test_sms_daily_cap_blocks_sms_but_not_other_kinds(monkeypatch):
    monkeypatch.delenv("SMS_DAILY_CAP", raising=False)
    monkeypatch.setattr(dispatch, "SMS_DAILY_CAP", 2)
    db = await _make_db()
    dev = await _device(db)
    now = datetime.now(timezone.utc)
    for status in ("done", "pending"):
        db.add(InboxCommand(device_id=dev.id, kind="sms", target="+8801700000001", body="x",
                            status=status, created_at=now))
    await db.commit()
    with pytest.raises(SendError) as e:
        await dispatch.queue_for_device(db, kind="sms", target="+8801700000002", body="hi")
    assert "সীমা" in str(e.value)
    cmd = await dispatch.queue_for_device(db, kind="reply", target="notif:x:y", body="hi")
    assert cmd.kind == "reply"
    await db.close()


@pytest.mark.asyncio
async def test_sms_cap_ignores_failed_commands(monkeypatch):
    monkeypatch.delenv("SMS_DAILY_CAP", raising=False)
    monkeypatch.setattr(dispatch, "SMS_DAILY_CAP", 1)
    db = await _make_db()
    dev = await _device(db)
    db.add(InboxCommand(device_id=dev.id, kind="sms", target="+8801700000001", body="x",
                        status="failed", created_at=datetime.now(timezone.utc)))
    await db.commit()
    cmd = await dispatch.queue_for_device(db, kind="sms", target="+8801700000002", body="hi")
    assert cmd.kind == "sms"
    await db.close()
