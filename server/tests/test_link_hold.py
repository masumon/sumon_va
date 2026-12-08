from types import SimpleNamespace

from app.assistant import wa_brain as brain


def test_a_link_message_is_always_held_for_the_owner():
    d = SimpleNamespace(kind="text", reason="ask1", confidence=0.95, priority=5)
    for txt in ("আপনার একাউন্ট বন্ধ হবে http://bit.ly/x", "দেখুন www.example.com/offer", "tinyurl.com/abc চাপুন"):
        assert brain.needs_owner_approval(txt, d, {}) == "link"
        assert brain.confidence_gate(d, txt, {})["action"] == "hold"


def test_a_plain_message_without_link_is_not_held_for_link():
    d = SimpleNamespace(kind="text", reason="salam", confidence=0.95, priority=5)
    assert brain.needs_owner_approval("আসসালামু আলাইকুম", d, {}) != "link"
