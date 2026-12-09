"""Audit S9 (2026-12-06): parse tests for the e-mail channel (`imap_mail.parse_raw` / `_snippet`).

Until now nothing in the suite referenced imap_mail at all, although every inbound e-mail
is parsed by it before reaching the brain. These are fixture-based tests of the pure parsing
half (no IMAP server, no database): ordinary mail, a Bangla (encoded-word) subject, a
multipart mail with an attachment, an HTML-only mail, and broken input that must not raise.
"""
from app.assistant.channels import imap_mail


def _raw(headers: str, body: str = "") -> bytes:
    return (headers + "\n\n" + body).encode("utf-8")


def test_plain_mail_parses_sender_subject_and_snippet():
    m = imap_mail.parse_raw(_raw(
        "From: Rahim Uddin <rahim@example.com>\nTo: Owner <owner@example.com>\nSubject: Order question\nMessage-ID: <m1@example.com>",
        "Hello, is the red shirt in stock?",
    ))
    assert m["name"] == "Rahim Uddin"
    assert m["addr"] == "rahim@example.com"
    assert m["to"] == "owner@example.com"
    assert m["subject"] == "Order question"
    assert m["id"] == "<m1@example.com>"
    assert "red shirt" in m["snippet"]


def test_bangla_encoded_word_subject_decodes():
    # "অর্ডার" in UTF-8, RFC 2047 base64 encoded-word — how real Bangla mail arrives.
    m = imap_mail.parse_raw(_raw(
        "From: Karim <karim@example.com>\nSubject: =?UTF-8?B?4KaF4Kaw4KeN4Kah4Ka+4Kaw?=",
        "দাম কত?",
    ))
    assert m["subject"] == "অর্ডার"
    assert m["snippet"] == "দাম কত?"


def test_multipart_with_attachment_uses_the_text_part():
    raw = (
        "From: Shop <shop@example.com>\nSubject: Invoice\nMIME-Version: 1.0\n"
        "Content-Type: multipart/mixed; boundary=\"BB\"\n\n"
        "--BB\nContent-Type: text/plain; charset=\"utf-8\"\n\nYour invoice is attached.\n"
        "--BB\nContent-Type: application/pdf; name=\"inv.pdf\"\nContent-Transfer-Encoding: base64\n\nJVBERi0xLjQK\n"
        "--BB--\n"
    ).encode("utf-8")
    m = imap_mail.parse_raw(raw)
    assert m["subject"] == "Invoice"
    assert m["snippet"] == "Your invoice is attached."


def test_html_only_mail_snippet_strips_tags():
    m = imap_mail.parse_raw(_raw(
        "From: News <news@example.com>\nSubject: Hi\nContent-Type: text/html; charset=\"utf-8\"",
        "<html><body><p>Big <b>sale</b> today</p></body></html>",
    ))
    assert "Big sale today" in m["snippet"]
    assert "<" not in m["snippet"]


def test_broken_input_never_raises():
    m = imap_mail.parse_raw(b"\xff\xfe\x00not really a message\x00\x01")
    assert m["addr"] == "" and m["subject"] == ""  # empty fields, not an exception
    assert imap_mail._snippet(b"") == ""
    assert imap_mail._text(None) == ""
    # A header with a bogus charset must come back as text, not crash the run.
    assert isinstance(imap_mail._text("=?X-UNKNOWN?B?QUJD?="), str)


def test_long_body_snippet_is_capped():
    m = imap_mail.parse_raw(_raw("From: A <a@example.com>\nSubject: Long", "x" * 900))
    assert len(m["snippet"]) == 400


def test_parse_raw_collects_attachment_filenames_and_reply_to():
    raw = (
        "From: Shop <shop@example.com>\nReply-To: Help <help@other.example.net>\nSubject: Invoice\n"
        "Authentication-Results: mx; spf=fail smtp.mailfrom=example.com\nMIME-Version: 1.0\n"
        "Content-Type: multipart/mixed; boundary=\"BB\"\n\n"
        "--BB\nContent-Type: text/plain; charset=\"utf-8\"\n\nSee attached.\n"
        "--BB\nContent-Type: application/octet-stream; name=\"run.exe\"\n"
        "Content-Disposition: attachment; filename=\"run.exe\"\nContent-Transfer-Encoding: base64\n\nTVo=\n"
        "--BB--\n"
    ).encode("utf-8")
    m = imap_mail.parse_raw(raw)
    assert m["attachments"] == ["run.exe"]
    assert m["reply_to"] == "help@other.example.net"
    flags = imap_mail.mail_flags(m)
    assert "risky_attachment" in flags and "reply_to_mismatch" in flags and "auth_fail" in flags


def test_mail_flags_otp_no_reply_phishing():
    otp = {"addr": "no-reply@bank.example.com", "subject": "Your verification code is 123456", "snippet": "", "attachments": []}
    assert set(imap_mail.mail_flags(otp)) >= {"otp", "no_reply"}
    phish = {"addr": "support@bank.example.com", "subject": "Urgent action required",
             "snippet": "Verify your password now at https://evil.example.net/login", "attachments": []}
    assert "phishing_suspect" in imap_mail.mail_flags(phish)
    plain = {"addr": "rahim@example.com", "subject": "Order question", "snippet": "Is it in stock?", "attachments": ["photo.jpg"]}
    assert imap_mail.mail_flags(plain) == []


def test_masked_subject_hides_code_using_snippet_context():
    assert "123456" not in imap_mail._masked_subject("123456", "your verification code")
    assert imap_mail._masked_subject("Order 123456 confirmed", "thanks") == "Order 123456 confirmed"


def test_accept_masks_subject_meta_and_flags_otp(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    captured = {}

    async def fake_ingest(db, **kw):
        captured.update(kw)
        return "mid-1"

    class FakeDB:
        async def execute(self, _q):
            return SimpleNamespace(scalar_one_or_none=lambda: None)

    monkeypatch.setattr(imap_mail, "ingest", fake_ingest)
    m = {"name": "Bank", "addr": "no-reply@bank.example.com", "to": "owner@example.com",
         "subject": "Your verification code is 123456", "snippet": "Do not share it.",
         "id": "<otp1@bank.example.com>", "attachments": []}
    mid, dropped = asyncio.run(imap_mail.accept(FakeDB(), {}, m))
    assert (mid, dropped) == ("mid-1", False)
    assert captured["key"] == "mail:no-reply@bank.example.com"
    assert "123456" not in captured["meta"]["subject"] and "123456" not in captured["body"]
    assert captured["meta"]["message_id"] == "<otp1@bank.example.com>"
    assert set(captured["meta"]["flags"]) >= {"otp", "no_reply"}
    assert captured["meta"]["attachments"] == []


def test_accept_drops_unparseable_sender(monkeypatch):
    import asyncio

    async def fake_ingest(db, **kw):  # pragma: no cover - must not be reached
        raise AssertionError("ingest called for invalid sender")

    monkeypatch.setattr(imap_mail, "ingest", fake_ingest)
    m = {"name": "X", "addr": "not-an-address", "subject": "Hi", "snippet": "", "id": ""}
    assert asyncio.run(imap_mail.accept(object(), {}, m)) == (None, True)
