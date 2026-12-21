"""Owner 2026-12-22: no "নমস্কার"/"আদাব" unless the sender said it first."""
from app.assistant.wa_ai import fix_greeting


def test_namaskar_becomes_salam_when_sender_did_not_say_it():
    assert fix_greeting("নমস্কার, আমি সহকারী।", "bhai dam koto").startswith("আসসালামু আলাইকুম, আমি সহকারী")


def test_namaskar_kept_when_sender_said_it():
    assert fix_greeting("নমস্কার! ভালো আছি", "নমস্কার দাদা") == "নমস্কার! ভালো আছি"


def test_plain_reply_untouched():
    assert fix_greeting("জি, আছে।", "printer ase?") == "জি, আছে।"
