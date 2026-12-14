"""Owner request 2026-12-14: emoji understanding, natural owner talk, calling the assistant by name, no "আদাব"."""
from app.assistant import f0
from app.assistant import wa_brain as brain
from app.assistant import wa_voice_tts as tts


def test_strip_address_understands_being_called_by_name():
    assert f0.strip_address("রফি, রহিমকে বলো কাল আসব", ["রফি"]) == "রহিমকে বলো কাল আসব"
    assert f0.strip_address("সহকারী শোনো, আজ কে ফোন করেছিল", []) == "আজ কে ফোন করেছিল"
    assert f0.strip_address("সহকারী", []) == ""  # only called by name
    # a word that merely starts with the name is never cut
    assert f0.strip_address("সহকারীর নাম কী", []) == "সহকারীর নাম কী"
    assert f0.strip_address("রহিমকে বলো", ["রফি"]) == "রহিমকে বলো"


def test_small_talk_answers_the_owner_as_the_owner():
    assert f0.small_talk("আসসালামু আলাইকুম").startswith("ওয়া আলাইকুমুস সালাম")
    assert "ভালো আছি" in f0.small_talk("কেমন আছো?")
    assert "ধন্যবাদ" in f0.small_talk("ধন্যবাদ")
    assert f0.small_talk("শুভ সকাল").startswith("শুভ সকাল")
    assert "শুভ রাত্রি" in f0.small_talk("শুভ রাত্রি")
    assert f0.small_talk("রহিমকে বলো কাল আসব") == ""
    for t in ("আসসালামু আলাইকুম", "কেমন আছো?", "ধন্যবাদ", "শুভ সকাল"):
        r = f0.small_talk(t)
        assert "আদাব" not in r and "ব্যস্ত" not in r


def test_emoji_reply_matches_the_feeling():
    assert brain.emoji_reply("🙏") == "🙏"
    assert brain.emoji_reply("❤️❤️") == "❤️"
    assert brain.emoji_reply("😂") == "😄"
    assert brain.emoji_reply("😭") == "🤲"
    assert brain.emoji_reply("👍") == ""


def test_ack_and_alarm_patterns():
    assert brain._ACK_ONLY.match("ঠিক আছে ভাই")  # noqa: SLF001
    assert brain._ACK_ONLY.match("ok")  # noqa: SLF001
    assert not brain._ACK_ONLY.match("ঠিক আছে, কাল টাকা পাঠাবেন?")  # noqa: SLF001
    assert any(e in "🆘" for e in brain._ALARM_EMOJI)  # noqa: SLF001
    assert any(e in "😡😡" for e in brain._ALARM_EMOJI)  # noqa: SLF001


def test_tts_says_sohokari_not_sorkari():
    out = "আমি আপনার সহকারী"
    for pat, rep in tts._BN_SPEECH_WORDS:  # noqa: SLF001
        out = pat.sub(rep, out)
    assert "সহকারী" not in out and "সরকারী" not in out
