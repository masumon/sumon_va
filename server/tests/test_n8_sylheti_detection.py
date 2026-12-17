"""N8 (2026-12-17): Sylheti detection measured on real speech transcripts.

Held-out Ben-10 validation lines (Sylhet district) and lines from other districts.
Measured result at the time of writing: Sylhet 95% recognised (was 48%), other
districts 0-12% (was up to 25%), standard Bangla chat 0%.
"""
from app.assistant.master_plan import dialect

REAL_SYLHETI = [
    "তোরা উটছসও না তখন। কিতা? না, গাড়িত উঠছি না",
    "এন্ড মেজরিটি মানুষ তারা জবে ডুকের এন্ড আমার রুমমেটও অলরেডি এখটা জবে আছে",
    "এরার দেইক্কা মনো অয় যে, জানি না ভবিষ্যতে কিতা খরমু?",
    "আস্তে-আস্তে প্র্যাক্টিস খরা শুরু করলাম। এন্ড প্রথম দিকে প্রচুর স্ট্রাগল আইসিল",
    "মাইনসের লগে এডযাস্ট হওয়া, তো তারার লগে মিলাইয়া চলা বহুত কষ্ট হইসে",
]
CHAT_SYLHETI = ["কিতা খবর ভাই", "অখন কিতা করবায়", "তুমি কিলা আছো", "আম্মা কইছইন বাড়িত আইতা",
                "আইজ কুনু কাম নাই", "তাইন অখন বাসাত নাই", "আমি এখটু পরে আইমু"]
STANDARD = ["আপনি কেমন আছেন? আমি ভালো আছি", "কাল সকালে অফিসে আসবেন", "তারা আজ বাড়ি যাবে",
            "অর্ডারটা কবে পাব ভাই", "আমার টাকা ফেরত দিন", "বাদে আর কিছু লাগবে না",
            "অনলাইনে লাইন দিয়ে অর্ডার করেছি", "চার্জারটা কাজ করছে না"]
# One shared eastern word alone (Kishoreganj/Chittagong speech) is not proof of Sylheti.
OTHER_DIALECT = ["কাম কইরা আইবে না, অইছে তো", "হেয় ভালা মানুষ, আপনে চিনেন", "মুই কাইল যামু"]


def test_real_sylheti_speech_is_recognised():
    assert all(dialect.vote_for(s) == "sylheti" for s in REAL_SYLHETI)


def test_sylheti_chat_lines_are_recognised():
    assert [s for s in CHAT_SYLHETI if dialect.vote_for(s) != "sylheti"] == []


def test_standard_bangla_never_reads_as_sylheti():
    assert [s for s in STANDARD if dialect.detect(s) == "sylheti"] == []


def test_one_shared_eastern_word_is_not_enough():
    assert [s for s in OTHER_DIALECT if dialect.vote_for(s) == "sylheti"] == []


def test_decomposed_unicode_still_matches():
    import unicodedata
    assert dialect.vote_for(unicodedata.normalize("NFD", "তারার লগে অখন কথা নাই")) == "sylheti"


def test_whisper_is_always_told_bangla(monkeypatch):
    """N8: unforced, Whisper turned real Sylheti speech into English translations or Hindi letters
    (the second costs a paid Gemini pass). The inbound voice path always asks for "bn"."""
    import asyncio
    from app.assistant import wa_flow
    from app.assistant.master_plan import stt

    seen = {}

    async def fake(db, raw, mime, cfg=None, language=""):
        seen["language"] = language
        return "কিতা খবর", "groq_whisper"

    monkeypatch.setattr(stt, "transcribe", fake)
    out = asyncio.run(wa_flow._whisper_first(None, {"ai": {"enabled": True, "voice": True}}, b"x", "audio/ogg"))
    assert out == "কিতা খবর" and seen["language"] == "bn"


def test_whole_cloud_outage_is_told_once_then_recovery(monkeypatch):
    """Owner 2026-12-17: tell me when every cloud AI fails, once per 6 h, and tell me when it works again."""
    from app.assistant import ai_hub

    told: list[str] = []
    monkeypatch.setattr(ai_hub, "OWNER_NOTICE", lambda text, target: told.append(text))
    monkeypatch.setitem(ai_hub._OUTAGE, "told_at", 0.0)
    ai_hub._outage_event("up")          # nothing was wrong: silent
    ai_hub._outage_event("down")
    ai_hub._outage_event("down")        # same outage: not repeated
    ai_hub._outage_event("up")
    ai_hub._outage_event("up")          # already said
    assert len(told) == 2 and "কোনো ক্লাউড AI" in told[0] and "আবার কাজ করছে" in told[1]
