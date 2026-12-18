"""Unified SUMONIX AI Real-Time Voice Engine (Gemini 4 Live + F0 Tool Execution).

Unifies real-time bidirectional speech (`models/gemini-4-live` over `v1beta` `BidiGenerateContent`
WebSocket) with SUMONIX AI's full `f0` action & data engine (`run_sumonix_command` tool).

Audio contract:
- Input  (phone mic → Gemini): raw PCM 16-bit LE mono, 16 kHz (`audio/pcm;rate=16000`)
- Output (Gemini → phone spk): raw PCM 16-bit LE mono, 24 kHz

Security & privacy:
- Owner's Gemini API key stays strictly on the server (never sent to client or logged).
- Tool calls execute through `f0.run(db, command)` — outgoing WhatsApp messages ALWAYS create
  a draft requiring the owner's explicit 1-tap confirmation (`পাঠান`) on the phone screen.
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
TOOL_NAME = "run_sumonix_command"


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
        f"তুমি {owner}-এর একক ব্যক্তিগত ভয়েস সহকারী ({my_name} · SUMONIX AI)। "
        f"{lang_line}"
        "তিনি সালাম দিলে 'ওয়া আলাইকুমুস সালাম ভাই' দিয়ে শুরু করবে; 'আদাব' বলবে না। "
        "উত্তর সবসময় ১–২টি সংক্ষিপ্ত ও স্বাভাবিক বাক্যে দেবে যাতে কথোপকথন মানুষের মতো দ্রুত ও প্রাণবন্ত হয়। "
        f"খুব গুরুত্বপূর্ণ নিয়ম: মালিক যদি কাউকে বার্তা পাঠাতে বলেন ('রহিমকে বলো...'), নতুন কাজ/টাস্ক যোগ করতে বলেন, "
        f"কোনো তথ্য মনে রাখতে বলেন, নিজের অবস্থা বদলাতে বলেন ('আমি এখন ফ্রি/মিটিংয়ে'), অথবা মিসড কল, কার উত্তর বাকি, "
        f"বাকি কাজ বা নির্দিষ্ট কারো বার্তার খোঁজ চান — তবে অবশ্যই `{TOOL_NAME}` টুল কল করে আসল ফলাফল জেনে বলবে; "
        "টুল না চালিয়ে কখনোই কাজ হয়ে গেছে বা খসড়া তৈরি হয়েছে বলবে না। "
        "সাধারণ প্রশ্নে নিচের লাইভ অ্যাপের তথ্য ও যাচাইকৃত জ্ঞান থেকে বলবে; জানা না থাকলে সোজা বলবে 'ই তথ্য আমার কাছে নাই — আন্দাজে বানাইতাম না'। "
        "কখনো দাম, স্টক, পেমেন্ট নিশ্চিতকরণ বা নীতি আন্দাজে বানাবে না।\n"
        + (f"\nঅ্যাপের লাইভ অবস্থা (এখনকার বাস্তব তথ্য):\n{live_ctx}\n" if live_ctx else "")
        + (f"\nযাচাইকৃত জ্ঞান:\n{kb_text}" if kb_text else "")
    )


def build_setup_payload(system_prompt: str, voice_name: str = "Aoede") -> dict[str, Any]:
    """Build the initial Gemini 4 Live BidiGenerateContent setup frame with unified SUMONIX F0 tool."""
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
            "tools": [
                {
                    "functionDeclarations": [
                        {
                            "name": TOOL_NAME,
                            "description": (
                                "Execute a real SUMONIX AI assistant action or live database lookup for the owner: "
                                "prepare a WhatsApp reply draft ('রহিমকে বলো কাল আসব'), add a task ('কাজ যোগ করো...'), "
                                "save a memory ('মনে রাখো...'), update owner status ('আমি এখন মিটিংয়ে/ফ্রি'), "
                                "or check missed calls, who is waiting for a reply, open tasks, alerts, or message search."
                            ),
                            "behavior": "NON_BLOCKING",
                            "parameters": {
                                "type": "OBJECT",
                                "properties": {
                                    "command": {
                                        "type": "STRING",
                                        "description": "The owner's exact command or lookup phrase in Bangla, Sylheti, Banglish, or English.",
                                    }
                                },
                                "required": ["command"],
                            },
                        }
                    ]
                }
            ],
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
        }
    }


async def execute_sumonix_tool(command: str) -> dict[str, Any]:
    """Execute an F0 assistant command in an isolated DB session and return its structured result."""
    cmd = (command or "").strip()[:400]
    if not cmd:
        return {"intent": "unknown", "answer": "নির্দেশটি খালি ছিল।", "items": [], "choices": [], "draft": None}
    from app.assistant import f0
    from app.core.database import AsyncSessionLocal

    try:
        async with AsyncSessionLocal() as db:
            res = await f0.run(db, cmd)
            await db.commit()
            return res if isinstance(res, dict) else {"intent": "ai_answer", "answer": str(res), "items": [], "choices": [], "draft": None}
    except Exception as exc:  # noqa: BLE001
        logger.warning("gemini_live tool execution failed: %s", type(exc).__name__)
        return {"intent": "error", "answer": "এই মুহূর্তে অ্যাপের কাজটা সম্পন্ন করা যায়নি।", "items": [], "choices": [], "draft": None}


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
    """Bidirectional WebSocket relay between the Android app and Gemini 4 Live with live F0 tool execution."""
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

            # Keep a strong reference to every tool task (a bare create_task can be garbage-collected mid-run)
            # and cancel any still running when the call ends, so none writes to a closed socket.
            tool_tasks: set[asyncio.Task[None]] = set()

            def _tool_done(task: asyncio.Task[None]) -> None:
                tool_tasks.discard(task)
                if not task.cancelled() and task.exception() is not None:
                    logger.warning("gemini_live tool task failed: %s", type(task.exception()).__name__)

            async def handle_tool_calls(calls: list[dict[str, Any]]) -> None:
                responses: list[dict[str, Any]] = []
                for fc in calls:
                    call_id = fc.get("id")
                    name = str(fc.get("name") or "")
                    args = fc.get("args") if isinstance(fc.get("args"), dict) else {}
                    if name == TOOL_NAME:
                        cmd = str(args.get("command") or "").strip()
                        res = await execute_sumonix_tool(cmd)
                        if res.get("draft") or res.get("choices") or res.get("items"):
                            await ws.send_json({"type": "f0_result", "asked": cmd, "result": res})
                        summary_items = [
                            f"{it.get('title', '')} ({it.get('subtitle', '')})".strip(" ()")
                            for it in (res.get("items") or [])[:5]
                            if isinstance(it, dict)
                        ]
                        responses.append({
                            "id": call_id,
                            "name": name,
                            "response": {
                                "result": {
                                    "intent": res.get("intent", ""),
                                    "answer": res.get("answer", ""),
                                    "items": summary_items,
                                    "draft_created_awaiting_owner_tap": bool(res.get("draft")),
                                    "choices": [c.get("label", "") for c in (res.get("choices") or [])[:5] if isinstance(c, dict)],
                                }
                            },
                        })
                    else:
                        responses.append({
                            "id": call_id,
                            "name": name,
                            "response": {"error": "unknown_tool"},
                        })
                if responses:
                    await upstream.send(json.dumps({"toolResponse": {"functionResponses": responses}}))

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
                    tool_call = data.get("toolCall") or {}
                    fn_calls = tool_call.get("functionCalls") or []
                    if fn_calls:
                        task = asyncio.create_task(handle_tool_calls(fn_calls))
                        tool_tasks.add(task)
                        task.add_done_callback(_tool_done)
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
            for tt in list(tool_tasks):
                tt.cancel()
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
