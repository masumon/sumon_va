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
