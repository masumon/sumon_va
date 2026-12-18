"""GAP-06: Gemini 4 Live Full-Duplex Real-Time Voice Relay (optional, zero-regression).

Uses the official Gemini Live API (`v1beta` `BidiGenerateContent` WebSocket) directly via
`websockets` — no heavy SDK upgrade or Pydantic conflict.
Audio contract:
- Input  (phone mic → Gemini): raw PCM 16-bit LE mono, 16 kHz (`audio/pcm;rate=16000`)
- Output (Gemini → phone spk): raw PCM 16-bit LE mono, 24 kHz

Security & privacy:
- Owner's Gemini API key is read strictly on the server (env or encrypted `ai_hub` store)
  and is NEVER returned to clients or logged.
- Only authenticated owner/device requests can inspect status or open a live session.
- Existing `LiveVoice.kt` + Edge-TTS path remains 100% untouched as the safe fallback.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import ai_hub, knowledge_base as kb, wa_config as wcfg

logger = logging.getLogger(__name__)

LIVE_MODEL = "models/gemini-4-live"
LIVE_WS_URL = (
    "wss://generativelanguage.googleapis.com/ws/"
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
)
INPUT_SAMPLE_RATE = 16000
OUTPUT_SAMPLE_RATE = 24000


async def get_gemini_key(db: AsyncSession) -> str:
    """Return an active Gemini API key from ai_hub DB store or environment (server-only)."""
    env_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    try:
        await ai_hub._load(db)  # noqa: SLF001
        for conn in ai_hub._state.get("conns") or []:  # noqa: SLF001
            if (
                conn.get("enabled")
                and conn.get("provider") == "gemini"
                and conn.get("status") != "bad"
                and str(conn.get("key") or "").strip()
            ):
                return str(conn["key"]).strip()
    except Exception:  # noqa: BLE001 — fall back to env key cleanly
        pass
    return env_key


async def build_owner_system_prompt(db: AsyncSession) -> str:
    """Build a crisp, Sylheti-first voice system instruction grounded in LIVE app data & verified knowledge."""
    cfg = await wcfg.load_config(db, force=False)
    owner = str(cfg.get("owner_name") or "সুমন ভাই").strip()
    my_name = str(cfg.get("secretary_name") or cfg.get("assistant_name") or "সহকারী").strip()
    lang_mode = str(cfg.get("owner_language_mode") or "sylheti").strip().lower()

    lang_line = (
        "তুমি মালিকের সাথে সবসময় স্বাভাবিক, আন্তরিক ও সম্মানজনক সিলেটি বাংলায় ছোট ও স্পষ্ট বাক্যে কথা বলবে "
        "(যেমন: 'জি ভাই', 'অখন', 'কিতা', 'জানাইরাম', 'করমু')। "
        if lang_mode != "bangla"
        else "তুমি মালিকের সাথে স্বাভাবিক, আন্তরিক ও স্পষ্ট প্রমিত বাংলায় ছোট বাক্যে কথা বলবে। "
    )

    live_ctx = ""
    try:
        from app.assistant import privacy, wa_ai
        raw_ctx = await wa_ai.overview_text(db, cfg)
        live_ctx = privacy.mask_sensitive((raw_ctx or "").strip()[:1800])
    except Exception:  # noqa: BLE001 — live snapshot is best-effort
        live_ctx = ""

    kb_bits = kb.retrieve("ABO অর্ডার রিটার্ন ডেলিভারি SUMONIX অফলাইন ভয়েস", cfg=cfg, audience="owner", limit=3)
    kb_text = "\n".join(f"- {e.topic}: {e.content_bn}" for e in kb_bits)

    return (
        f"তুমি {owner}-এর ব্যক্তিগত রিয়েল-টাইম ভয়েস সহকারী ({my_name})। "
        f"{lang_line}"
        "তিনি সালাম দিলে 'ওয়া আলাইকুমুস সালাম ভাই' দিয়ে শুরু করবে; 'আদাব' বলবে না। "
        "উত্তর সবসময় ১–২টি সংক্ষিপ্ত ও স্বাভাবিক বাক্যে দেবে যাতে কথোপকথন মানুষের মতো দ্রুত ও প্রাণবন্ত হয়। "
        "মানুষজন, বার্তা, কাজ, কল, অবস্থা বা ABO ব্যবসার প্রশ্নে নিচের লাইভ অ্যাপের তথ্য থেকে সরাসরি বলবে; "
        "সেখানে না থাকলে সোজা বলবে 'ই তথ্য আমার কাছে নাই — আন্দাজে বানাইতাম না'। "
        "কখনো দাম, স্টক, পেমেন্ট নিশ্চিতকরণ বা নীতি আন্দাজে বানাবে না।\n"
        + (f"\nঅ্যাপের লাইভ অবস্থা (এখনকার বাস্তব তথ্য):\n{live_ctx}\n" if live_ctx else "")
        + (f"\nযাচাইকৃত জ্ঞান:\n{kb_text}" if kb_text else "")
    )


def build_setup_payload(system_prompt: str, voice_name: str = "Aoede") -> dict[str, Any]:
    """Build the initial Gemini 4 Live BidiGenerateContent setup frame."""
    return {
        "setup": {
            "model": LIVE_MODEL,
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {
                        "prebuiltVoiceConfig": {
                            "voiceName": voice_name,
                        }
                    }
                },
            },
            "systemInstruction": {
                "parts": [{"text": system_prompt}],
            },
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
        }
    }


async def status_info(db: AsyncSession) -> dict[str, Any]:
    key = await get_gemini_key(db)
    return {
        "available": bool(key),
        "model": LIVE_MODEL,
        "input_sample_rate": INPUT_SAMPLE_RATE,
        "output_sample_rate": OUTPUT_SAMPLE_RATE,
        "ws_path": "/api/v1/admin/wa/live-voice/ws",
    }


async def relay_session(ws: WebSocket, *, api_key: str, system_prompt: str, voice_name: str = "Aoede") -> None:
    """Bidirectional WebSocket relay between the Android app and Gemini 4 Live."""
    try:
        import websockets  # bundled with uvicorn[standard]
    except ImportError:
        await ws.send_json({"type": "error", "code": "no_websockets", "message": "সার্ভারে WebSocket প্যাকেজ নেই।"})
        return

    upstream_url = f"{LIVE_WS_URL}?key={api_key}"
    try:
        async with websockets.connect(upstream_url, max_size=4 * 1024 * 1024, ping_interval=20) as upstream:
            await upstream.send(json.dumps(build_setup_payload(system_prompt, voice_name=voice_name)))
            await ws.send_json({"type": "ready", "model": LIVE_MODEL, "output_sample_rate": OUTPUT_SAMPLE_RATE})

            async def client_to_gemini() -> None:
                while True:
                    raw = await ws.receive_text()
                    msg = json.loads(raw)
                    kind = msg.get("type")
                    if kind == "audio" and msg.get("data"):
                        await upstream.send(json.dumps({
                            "realtimeInput": {
                                "audio": {
                                    "mimeType": f"audio/pcm;rate={INPUT_SAMPLE_RATE}",
                                    "data": msg["data"],
                                }
                            }
                        }))
                    elif kind == "text" and msg.get("text"):
                        await upstream.send(json.dumps({
                            "realtimeInput": {"text": str(msg["text"])[:500]}
                        }))
                    elif kind == "stop":
                        break

            async def gemini_to_client() -> None:
                async for raw in upstream:
                    data = json.loads(raw)
                    sc = data.get("serverContent") or {}
                    if sc.get("interrupted"):
                        await ws.send_json({"type": "interrupted"})
                    if sc.get("inputTranscription", {}).get("text"):
                        await ws.send_json({"type": "user_text", "text": sc["inputTranscription"]["text"]})
                    if sc.get("outputTranscription", {}).get("text"):
                        await ws.send_json({"type": "ai_text", "text": sc["outputTranscription"]["text"]})
                    for part in (sc.get("modelTurn") or {}).get("parts") or []:
                        inline = part.get("inlineData") or {}
                        if inline.get("data") and str(inline.get("mimeType") or "").startswith("audio/pcm"):
                            await ws.send_json({
                                "type": "audio",
                                "data": inline["data"],
                                "rate": OUTPUT_SAMPLE_RATE,
                            })
                    if sc.get("turnComplete"):
                        await ws.send_json({"type": "turn_complete"})

            t1 = asyncio.create_task(client_to_gemini())
            t2 = asyncio.create_task(gemini_to_client())
            done, pending = await asyncio.wait({t1, t2}, return_when=asyncio.FIRST_COMPLETED)
            for p in pending:
                p.cancel()
            for d in done:
                exc = d.exception()
                if exc and not isinstance(exc, (WebSocketDisconnect, asyncio.CancelledError)):
                    logger.warning("gemini_live relay ended with error: %s", type(exc).__name__)
    except WebSocketDisconnect:
        return
    except Exception as exc:  # noqa: BLE001 — never leak API key or URL
        logger.warning("gemini_live upstream failed: %s", type(exc).__name__)
        try:
            await ws.send_json({"type": "error", "code": "live_unavailable", "message": "লাইভ ভয়েস সংযোগ করা যায়নি — সাধারণ ভয়েস চালু থাকছে।"})
        except Exception:  # noqa: BLE001
            pass
