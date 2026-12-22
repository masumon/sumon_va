"""Natural Bangla/English TTS generator for WhatsApp voice notes & Assistant responses.

Supports:
- Voice output modes: `TEXT_ONLY`, `VOICE_ONLY`, `TEXT_AND_VOICE`
- Verified Bangladeshi Edge-TTS personas (`male`: bn-BD-PradeepNeural, `female`: bn-BD-NabanitaNeural)
- `sanitize_for_speech()` — removes URLs, markdown symbols, raw JSON/tags, emojis, and normalizes currency/numbers
- MP3 -> mono audio/ogg (Opus codec) when ffmpeg is available, otherwise audio/mpeg
- Output is capped at 512 KB (``MAX_VOICE_BYTES``): Opus re-encodes at a lower
  bitrate before giving up, and anything still oversize returns ``None`` so
  the caller falls back to text instead of sending a mislabeled/oversize file
"""
from __future__ import annotations

import asyncio
import io
import logging
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any

import httpx

logger = logging.getLogger(__name__)

VOICE_MODES = ("TEXT_ONLY", "VOICE_ONLY", "TEXT_AND_VOICE")
VOICE_GENDERS = ("male", "female")
TTS_FALLBACK_REASON_BN = "ভয়েস তৈরি করা যায়নি — তাই লেখা হিসেবে উত্তর দেওয়া হয়েছে।"
EDGE_ATTEMPT_TIMEOUT_SEC = 5.0
MAX_VOICE_BYTES = 512 * 1024  # hard cap for a WhatsApp voice note we generate
_MIN_AUDIO_BYTES = 256  # anything at/below this is an empty/error stub, not speech
_MAX_TTS_SOURCE_BYTES = 8 * 1024 * 1024  # bound provider MP3 buffering before conversion
_OPUS_BITRATES_KBPS = (32, 16)  # try quality first, then shrink to fit MAX_VOICE_BYTES

EDGE_VOICES: dict[str, dict[str, str]] = {
    "male": {"bn": "bn-BD-PradeepNeural", "en": "en-US-AndrewNeural", "label": "পুরুষ (প্রদীপ — বাংলাদেশ)", "rate": "+2%", "pitch": "-2Hz"},
    "female": {"bn": "bn-BD-NabanitaNeural", "en": "en-US-JennyNeural", "label": "নারী (নবনীতা — বাংলাদেশ)", "rate": "+3%", "pitch": "+0Hz"},
}

_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_URL_RE = re.compile(r"https?://\S+", re.I)
_MD_RE = re.compile(r"[`*_~#>|\[\]{}]+")
_EMOJI_RE = re.compile(r"[\U00010000-\U0010ffff\u2600-\u27bf]+")
_CURRENCY_SPEECH_RE = re.compile(r"৳\s*([0-9০-৯,]+(?:\.[0-9০-৯]+)?)")
_DOLLAR_SPEECH_RE = re.compile(r"\$\s*([0-9০-৯,]+(?:\.[0-9০-৯]+)?)")
_PCT_SPEECH_RE = re.compile(r"([0-9০-৯]+)\s*%")
_BRACKET_TAG_RE = re.compile(r"\[[^\]]{1,60}\]")
_BN_SPEECH_WORDS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"সহকারী"), "শহোকারী"),  # owner 2026-12-14: the Bangla voice said "সরকারী" (speech only, text unchanged)
    (re.compile(r"সহকারি"), "শহোকারি"),
    (re.compile(r"\bwhatsapp\b", re.I), "হোয়াটসঅ্যাপ"),
    (re.compile(r"\bassistant\b", re.I), "অ্যাসিস্ট্যান্ট"),
    (re.compile(r"\bvirtual\b", re.I), "ভার্চুয়াল"),
    (re.compile(r"\bpwa\b", re.I), "অ্যাপ"),
    (re.compile(r"\botp\b", re.I), "ও-টি-পি"),
    (re.compile(r"\bvip\b", re.I), "ভি-আই-পি"),
    (re.compile(r"\bsms\b", re.I), "এস-এম-এস"),
    (re.compile(r"\bai\b", re.I), "এ-আই"),
    (re.compile(r"\bok\b|\bokay\b", re.I), "ঠিক আছে"),
    (re.compile(r"\bsorry\b", re.I), "দুঃখিত"),
    (re.compile(r"\bthank\s*you\b|\bthanks\b", re.I), "ধন্যবাদ"),
    (re.compile(r"\bsir\b", re.I), "স্যার"),
    (re.compile(r"\bbro\b", re.I), "ভাই"),
    (re.compile(r"\bcall\b", re.I), "কল"),
    (re.compile(r"\bupdate\b", re.I), "আপডেট"),
    (re.compile(r"\bpayment\b", re.I), "পেমেন্ট"),
    (re.compile(r"\border\b", re.I), "অর্ডার"),
    (re.compile(r"\bdelivery\b", re.I), "ডেলিভারি"),
    (re.compile(r"\bBDT\b", re.I), "টাকা"),
    (re.compile(r"\bUSD\b", re.I), "ডলার"),
    (re.compile(r"([0-9০-৯]+)\s*ঘ(?![\u0980-\u09FF])"), r"\1 ঘণ্টা"),
    (re.compile(r"([0-9০-৯]+)\s*মি\."), r"\1 মিনিট"),
    (re.compile(r"([0-9০-৯]+)\s*সে\."), r"\1 সেকেন্ড"),
)


def sanitize_for_speech(text: str, *, lang: str = "bn", max_chars: int = 1200) -> str:
    """Clean a WhatsApp/Assistant reply into natural Bangladeshi speakable sentences for TTS."""
    s = (text or "").strip()
    if not s:
        return ""
    s = _URL_RE.sub(" ", s)
    s = _BRACKET_TAG_RE.sub(" ", s)
    s = _MD_RE.sub(" ", s)
    s = s.replace("•", ", ").replace("·", ", ").replace("—", ", ").replace("–", ", ")
    s = _EMOJI_RE.sub(" ", s)
    if lang == "bn":
        s = _CURRENCY_SPEECH_RE.sub(lambda m: f"{m.group(1).replace(',', '')} টাকা", s)
        s = _DOLLAR_SPEECH_RE.sub(lambda m: f"{m.group(1).replace(',', '')} ডলার", s)
        s = _PCT_SPEECH_RE.sub(lambda m: f"{m.group(1)} শতাংশ", s)
        for pat, rep in _BN_SPEECH_WORDS:
            s = pat.sub(rep, s)
    else:
        s = _CURRENCY_SPEECH_RE.sub(lambda m: f"{m.group(1).replace(',', '')} taka", s)
        s = _DOLLAR_SPEECH_RE.sub(lambda m: f"{m.group(1).replace(',', '')} dollars", s)
    s = re.sub(r"\s+", " ", s).strip()
    if len(s) > max_chars:
        cut = s[:max_chars]
        last_p = max(cut.rfind("।"), cut.rfind("."), cut.rfind("!"), cut.rfind("?"))
        s = cut[: last_p + 1] if last_p > 60 else cut
    return s.strip()


# Owner 2026-12-22 (Khairul Canada): a fixed "received / he has been told" line spoken by the robot voice
# sounds mechanical. Voice goes only to a real answer; these scripted acknowledgements always go as text.
SCRIPT_REASONS = frozenset({
    "voice", "media_ack", "doc", "hold_ack", "minimal_ack", "urgent", "urgent_repeat", "family", "sensitive",
    "call", "repeat", "unknown", "quiet", "one_way_sms", "spam", "otp", "otp_or_code", "scam_guard", "injection",
})


def is_script_reply(reason: str | None, meta: dict[str, Any] | None = None) -> bool:
    """True for a fixed acknowledgement (never spoken by TTS)."""
    if str(reason or "") in SCRIPT_REASONS:
        return True
    return str((meta or {}).get("source") or "") == "minimal_ack"


def resolve_voice_policy(cfg: dict[str, Any] | None, *, inbound_is_audio: bool = False) -> dict[str, Any]:
    """Return effective voice output settings from WaConfig."""
    c = cfg or {}
    vcfg = c.get("voice") if isinstance(c.get("voice"), dict) else {}
    legacy_on = bool((c.get("ai") or {}).get("voice_reply", False))
    mode = str(vcfg.get("mode") or ("TEXT_AND_VOICE" if legacy_on else "TEXT_ONLY")).upper()
    if mode not in VOICE_MODES:
        mode = "TEXT_ONLY"
    gender = str(vcfg.get("gender") or "male").lower()
    if gender not in VOICE_GENDERS:
        gender = "male"
    reply_on_text = bool(vcfg.get("on_text_inbound", False))
    # Owner rule (2026-12-14): a voice message is answered in voice, a text message in text.
    # VOICE_ONLY used to force voice even on a typed message; now voice goes only to a voice
    # message, or to text too when the owner turned "লিখিত বার্তাতেও কণ্ঠ" on.
    should_send_voice = mode in ("VOICE_ONLY", "TEXT_AND_VOICE") and (inbound_is_audio or reply_on_text)
    return {
        "mode": mode,
        "gender": gender,
        "fallback_to_text": bool(vcfg.get("fallback_to_text", True)),
        "should_send_voice": should_send_voice,
        "voices": EDGE_VOICES[gender],
    }


def _opus_ffmpeg_args(in_p: Path, out_p: Path, bitrate_kbps: int) -> list[str]:
    """ffmpeg args for a true WhatsApp voice note: mono (-ac 1) Ogg/Opus."""
    return [
        "ffmpeg", "-y", "-i", str(in_p),
        "-ac", "1", "-ar", "48000",
        "-c:a", "libopus", "-b:a", f"{bitrate_kbps}k",
        str(out_p),
    ]


async def _convert_mp3_to_opus(mp3_bytes: bytes) -> bytes | None:
    """MP3 -> mono Ogg/Opus within MAX_VOICE_BYTES, or None.

    Retries at a lower bitrate when the first encode is oversize; a failed
    ffmpeg run (non-zero exit / stub output) is never returned as audio.
    """
    if not shutil.which("ffmpeg"):
        return None
    try:
        with tempfile.TemporaryDirectory() as td:
            in_p = Path(td) / "in.mp3"
            out_p = Path(td) / "out.ogg"
            in_p.write_bytes(mp3_bytes)
            for bitrate in _OPUS_BITRATES_KBPS:
                proc = await asyncio.create_subprocess_exec(
                    *_opus_ffmpeg_args(in_p, out_p, bitrate),
                    stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                )
                try:
                    await asyncio.wait_for(proc.wait(), timeout=15.0)
                except asyncio.TimeoutError:
                    proc.kill()
                    await proc.wait()
                    return None
                if proc.returncode != 0 or not out_p.exists():
                    continue
                data = out_p.read_bytes()
                if _MIN_AUDIO_BYTES < len(data) <= MAX_VOICE_BYTES:
                    return data
                if len(data) <= _MIN_AUDIO_BYTES:
                    continue
                # Oversize: loop re-encodes at the lower bitrate.
    except Exception:  # noqa: BLE001 — conversion failure falls back truthfully in the caller
        logger.warning("wa opus conversion failed", exc_info=True)
    return None


async def _edge_tts_mp3(clean: str, voice: str, rate: str | None = None, pitch: str | None = None) -> bytes | None:
    """One Edge-TTS attempt; bounded buffering, stub output rejected."""
    import edge_tts  # type: ignore

    kwargs: dict[str, str] = {}
    if rate is not None:
        kwargs["rate"] = rate
    if pitch is not None:
        kwargs["pitch"] = pitch
    comm = edge_tts.Communicate(clean, voice, **kwargs)
    buf = io.BytesIO()

    async def _pull() -> bool:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                buf.write(chunk["data"])
                if buf.tell() > _MAX_TTS_SOURCE_BYTES:
                    return False
        return True

    # one attempt never hangs a caller (the owner's live voice talk waits for this): a normal answer takes ~1.5 s
    if not await asyncio.wait_for(_pull(), timeout=EDGE_ATTEMPT_TIMEOUT_SEC):
        return None
    data = buf.getvalue()
    return data if len(data) > _MIN_AUDIO_BYTES else None


async def synthesize_bangla_voice(
    text: str,
    *,
    gender: str = "male",
    lang_hint: str | None = None,
) -> tuple[bytes, str, str] | None:
    """Convert short Bangla/English text into spoken audio bytes: (data, mime, filename).

    ``audio/ogg`` means a true mono Opus voice note; ``audio/mpeg`` is the
    truthful non-voice-note fallback. Either is at most MAX_VOICE_BYTES;
    oversize/failed synthesis returns None (caller falls back to text).
    """
    raw = (text or "").strip()
    if not raw or len(raw) < 2:
        return None
    is_bn = (lang_hint == "bn") if lang_hint in ("bn", "en") else any("\u0980" <= ch <= "\u09ff" for ch in raw)
    if not is_bn and lang_hint is None:
        try:
            from app.assistant import wa_brain

            is_bn = wa_brain.detect_lang(raw) == "bn"
        except Exception:  # noqa: BLE001
            is_bn = False

    clean = sanitize_for_speech(raw, lang="bn" if is_bn else "en")
    if not clean or len(clean) < 2:
        return None

    g = gender if gender in VOICE_GENDERS else "male"
    mp3_bytes: bytes | None = None

    # 1. Edge-TTS (verified natural Bangladeshi Pradeep / Nabanita neural voices with human cadence + retry)
    # Strictly honor configured voice gender; never silently swap male -> female or Kolkata voice.
    voice = EDGE_VOICES[g]["bn" if is_bn else "en"]
    rate = EDGE_VOICES[g].get("rate", "+0%") if is_bn else "+0%"
    pitch = EDGE_VOICES[g].get("pitch", "+0Hz") if is_bn else "+0Hz"
    for attempt in range(2):
        try:
            mp3_bytes = await _edge_tts_mp3(clean, voice, rate=rate, pitch=pitch)
            if mp3_bytes:
                break
        except Exception as exc:  # noqa: BLE001
            logger.warning("wa edge-tts attempt=%d failed for voice=%s: %s", attempt + 1, voice, type(exc).__name__)
            mp3_bytes = None
            if attempt == 0:
                await asyncio.sleep(0.25)

    # 2. Fallback path A: Edge-TTS neutral prosody retry (guards against transient SSML rate/pitch rejection)
    if not mp3_bytes:
        try:
            mp3_bytes = await _edge_tts_mp3(clean, voice)
        except Exception as exc:  # noqa: BLE001
            logger.warning("wa edge-tts neutral fallback failed: %s", type(exc).__name__)

    # 2b. Fallback path B: gTTS if installed in the server environment
    if not mp3_bytes:
        try:
            from gtts import gTTS  # type: ignore

            def _gtts_sync() -> bytes:
                buf = io.BytesIO()
                gTTS(text=clean, lang="bn" if is_bn else "en").write_to_fp(buf)
                return buf.getvalue()

            data = await asyncio.to_thread(_gtts_sync)
            if _MIN_AUDIO_BYTES < len(data) <= _MAX_TTS_SOURCE_BYTES:
                mp3_bytes = data
        except Exception as exc:  # noqa: BLE001
            logger.info("wa gTTS fallback unavailable/failed: %s", type(exc).__name__)

    if not mp3_bytes:
        return None

    # 3. Convert MP3 -> mono audio/ogg (Opus) if ffmpeg is present so WhatsApp
    # renders a native voice note bubble. _convert_mp3_to_opus enforces the
    # 512 KB cap (with a lower-bitrate retry) before returning anything.
    ogg_bytes = await _convert_mp3_to_opus(mp3_bytes)
    if ogg_bytes:
        return ogg_bytes, "audio/ogg", "voice.ogg"

    # Truthful fallback: MP3 bytes are labelled audio/mpeg / voice.mp3 (never
    # passed off as an Ogg voice note), and only within the same 512 KB cap.
    # Oversize audio returns None so the caller falls back to text instead.
    if len(mp3_bytes) <= MAX_VOICE_BYTES:
        return mp3_bytes, "audio/mpeg", "voice.mp3"
    logger.warning("wa tts audio oversize (%d bytes > %d cap); falling back to text", len(mp3_bytes), MAX_VOICE_BYTES)
    return None
