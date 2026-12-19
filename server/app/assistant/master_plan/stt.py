"""Plan §2 row 3 + §5 step 1 + §20 — speech-to-text, in the plan's order.

1. Soniox / Sarvam streaming STT — only when the owner switches them on
   AND adds a key (paid; env VA_SONIOX_API_KEY / VA_SARVAM_API_KEY).
   Their batch HTTP endpoints are called; without a key they are skipped.
2. Groq Whisper Large v3 / Turbo — free, the plan's primary. Uses the
   Groq connection the owner already added to the AI Hub (no new key).
3. Cloudflare Whisper Large v3 Turbo — free, inside the Cloudflare
   Workers AI quota of the connection the owner already added to the
   AI Hub (no new key; added by the 2026-12-06 AI-layer audit §5).
4. Gemini audio through the AI Hub — the caller's existing path; this
   module returns None and the caller falls back to it unchanged.

transcribe() returns (text, engine) or (None, "") — any failure is a
quiet None, never an exception into the media pipeline.
"""
from __future__ import annotations

import base64
import logging
import os
import re
from typing import Any

import httpx

logger = logging.getLogger(__name__)

_GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
_SONIOX_URL = "https://api.soniox.com/v1/transcriptions"
_SARVAM_URL = "https://api.sarvam.ai/speech-to-text"
_CF_WHISPER_URL = "https://api.cloudflare.com/client/v4/accounts/{acct}/ai/run/@cf/openai/whisper-large-v3-turbo"
_ACCT_IN_URL = re.compile(r"accounts/([0-9a-f]{32})")

# Sylheti + Bangladeshi Bangla vocabulary hint for Whisper (keeps spelling in Bangla script and prevents
# Whisper from mangling Sylheti words like কিতা/কিলা/খইছোইন/টেখা/অইছে into broken Bangla or Hindi).
_SYLHETI_WHISPER_PROMPT = (
    "বাংলাদেশ, সিলেট, বিয়ানীবাজার, সিলেটি ও বাংলা কথোপকথন: আসসালামু আলাইকুম সুমন ভাই, কিতা খবর, কিলা আছো, "
    "কিলা আছইন, ভালা আছি, অইছে, অইবো, খইছইন, কইছে, কইলাম, যাইমু, আইমু, আইরাম, দিমু, নিমু, খরমু, করমু, ফারমু, "
    "টেখা, টাকা, ফইসা, বিকাশ, নগদ, রকেট, অর্ডার, ডেলিভারি, কাইল, কাইলকা, আইজ, পরশু, অখন, বাদে, বাক্কা, ইতা, ইগু, হকল, "
    "আম্মা, আব্বা, ভাবি, চাচা, মামা, ফুয়া, ফুড়ি, বুচ্ছোনি, পাইছনি, কিতা কররায়, ABO Enterprise।"
)


def build_whisper_prompt(extra_terms: str = "") -> str:
    extra = (extra_terms or "").strip()
    if not extra:
        return _SYLHETI_WHISPER_PROMPT
    return f"{_SYLHETI_WHISPER_PROMPT} {extra}"[:700]


async def _groq_whisper(key: str, raw: bytes, mime: str, language: str = "", prompt: str = "") -> str:
    ext = {"audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav",
           "audio/webm": "webm", "audio/x-m4a": "m4a"}.get(mime, "ogg")
    files = {"file": (f"voice.{ext}", raw, mime or "audio/ogg")}
    data = {"model": "whisper-large-v3-turbo", "response_format": "json"}
    if language:
        data["language"] = language  # "bn" for Bangla AND Sylheti: unforced, Whisper translates Sylheti to English (N8)
    hint = build_whisper_prompt(prompt) if (language == "bn" or prompt) else ""
    if hint:
        data["prompt"] = hint
    async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=8.0)) as client:
        r = await client.post(_GROQ_STT_URL, headers={"Authorization": f"Bearer {key}"}, files=files, data=data)
    if r.status_code != 200:
        raise httpx.HTTPStatusError("whisper", request=r.request, response=r)
    return str(r.json().get("text") or "").strip()


async def _soniox(key: str, raw: bytes, mime: str) -> str:
    async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=8.0)) as client:
        r = await client.post(_SONIOX_URL, headers={"Authorization": f"Bearer {key}"},
                              files={"file": ("voice", raw, mime or "audio/ogg")},
                              data={"model": "stt-rt-v5", "language_hints": "bn,en"})
    if r.status_code != 200:
        raise httpx.HTTPStatusError("soniox", request=r.request, response=r)
    data = r.json()
    return str(data.get("text") or data.get("transcript") or "").strip()


async def _cloudflare_whisper(key: str, base_url: str, raw: bytes, language: str = "", prompt: str = "") -> str:
    """Workers AI Whisper over the owner's existing Cloudflare hub connection.

    The account id is read back out of the connection's base URL (the hub
    built it as .../accounts/<id>/ai/v1 when the connection was added).
    The /ai/run endpoint for whisper-large-v3-turbo takes JSON
    {"audio": "<base64-encoded audio>"}.
    """
    m = _ACCT_IN_URL.search(base_url or "")
    if not m:
        return ""
    payload: dict[str, Any] = {"audio": base64.b64encode(raw).decode("ascii")}
    if language:
        payload["language"] = language
    hint = build_whisper_prompt(prompt) if (language == "bn" or prompt) else ""
    if hint:
        payload["initial_prompt"] = hint
    async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=8.0)) as client:
        r = await client.post(_CF_WHISPER_URL.format(acct=m.group(1)),
                              headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                              json=payload)
    if r.status_code != 200:
        raise httpx.HTTPStatusError("cf-whisper", request=r.request, response=r)
    data = r.json()
    result = data.get("result") if isinstance(data, dict) else None
    return str((result or {}).get("text") or "").strip()


async def _sarvam(key: str, raw: bytes, mime: str) -> str:
    async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=8.0)) as client:
        r = await client.post(_SARVAM_URL, headers={"api-subscription-key": key},
                              files={"file": ("voice", raw, mime or "audio/ogg")},
                              data={"model": "saaras:v3-realtime", "language_code": "bn-IN"})
    if r.status_code != 200:
        raise httpx.HTTPStatusError("sarvam", request=r.request, response=r)
    return str(r.json().get("transcript") or "").strip()


async def transcribe(db: Any, raw: bytes, mime: str, cfg: dict[str, Any] | None = None,
                     language: str = "", prompt: str = "") -> tuple[str | None, str]:
    """Best transcript by the plan's STT order, or (None, "") to fall back."""
    from .ai_routing import stt_order

    if not raw:
        return None, ""
    if not prompt and isinstance(cfg, dict):
        syl_dict = cfg.get("sylheti_glossary")
        if isinstance(syl_dict, dict) and syl_dict:
            prompt = ", ".join(str(k) for k in list(syl_dict.keys())[:25])
    for engine in stt_order(cfg):
        try:
            if engine == "soniox":
                key = os.environ.get("VA_SONIOX_API_KEY", "")
                if key:
                    text = await _soniox(key, raw, mime)
                    if text:
                        return text, "soniox"
            elif engine == "sarvam":
                key = os.environ.get("VA_SARVAM_API_KEY", "")
                if key:
                    text = await _sarvam(key, raw, mime)
                    if text:
                        return text, "sarvam"
            elif engine == "groq_whisper":
                from app.assistant import ai_hub

                conn = await ai_hub.connection_for(db, "groq")
                if conn and conn.get("key"):
                    text = await _groq_whisper(conn["key"], raw, mime, language, prompt)
                    if text:
                        return text, "groq_whisper"
            elif engine == "cloudflare_whisper":
                from app.assistant import ai_hub

                conn = await ai_hub.connection_for(db, "cloudflare")
                if conn and conn.get("key"):
                    text = await _cloudflare_whisper(conn["key"], conn.get("base_url", ""), raw, language, prompt)
                    if text:
                        return text, "cloudflare_whisper"
            # gemini_audio = the caller's own hub path; nothing to do here
        except Exception as exc:  # noqa: BLE001 — STT must never break media handling
            logger.info("STT via %s failed (%s); trying next", engine, type(exc).__name__)
    return None, ""
