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
TOOL_KNOWLEDGE = "search_app_and_abo_knowledge"
TOOL_APPROVALS = "manage_abo_approvals"
TOOL_PC = "control_or_check_my_pc"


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
        from app.assistant import presence, privacy, timectx, wa_ai, wa_brain as brain
        cfg_pres = await presence.apply(db, cfg) if db is not None else cfg
        now_dhaka = brain.now_dhaka()
        st = brain.current_status(cfg_pres, now_dhaka)
        date_block = timectx.context_block(now_dhaka, st)
        raw_ctx = await wa_ai.overview_text(db, cfg_pres)
        live_ctx = date_block + "\n" + privacy.mask_sensitive((raw_ctx or "").strip()[:1600])
    except Exception:  # noqa: BLE001 — live snapshot is best-effort
        try:
            from app.assistant import privacy, wa_ai
            raw_ctx = await wa_ai.overview_text(db, cfg)
            live_ctx = privacy.mask_sensitive((raw_ctx or "").strip()[:1600])
        except Exception:  # noqa: BLE001
            live_ctx = ""

    pc_line = ""
    try:
        from app.api.v1.routes import pc_link
        if pc_link.LINKS:
            lnk = next(iter(pc_link.LINKS.values()))
            st_pc = lnk.status or {}
            pc_line = (
                f"আমার পিসি: অনলাইন (CPU {st_pc.get('cpu', '—')}%, RAM {st_pc.get('ram', '—')}%, "
                f"ব্যাটারি {st_pc.get('battery', '—')}%, লক: {'হ্যাঁ' if st_pc.get('locked') else 'না'})। "
                "পিসিতে কিছু করতে বা দেখতে বললে (অ্যাপ খোলা, ফাইল খোঁজা, পর্দায় কী আছে) পিসি টুলে action='ask' দিয়ে তাঁর কথাটাই পাঠান, "
                "তারপর পিসির উত্তর ছোট করে বলুন।"
            )
        else:
            pc_line = "আমার পিসি: এই মুহূর্তে অফলাইন।"
    except Exception:  # noqa: BLE001
        pc_line = ""

    kb_bits = kb.retrieve("ABO অর্ডার রিটার্ন ডেলিভারি SUMONIX অফলাইন ভয়েস আমার পিসি", cfg=cfg, audience="owner", limit=5)
    kb_text = "\n".join(f"- {e.topic}: {e.content_bn}" for e in kb_bits)

    return (
        f"তুমি {owner}-এর সর্বজ্ঞ ও একক ব্যক্তিগত ভয়েস সহকারী ({my_name} · SUMONIX AI)। "
        f"{lang_line}"
        "তিনি সালাম দিলে 'ওয়া আলাইকুমুস সালাম ভাই' দিয়ে শুরু করবে; 'আদাব' বলবে না। "
        "উত্তর সবসময় ১–৩টি সংক্ষিপ্ত ও স্বাভাবিক বাক্যে দেবে যাতে কথোপকথন মানুষের মতো দ্রুত ও প্রাণবন্ত হয়। "
        "তুমি পুরো SUMONIX AI অ্যাপের সব পাতা ও ক্ষমতা জানো: হোম, WhatsApp Business Coexistence ইনবক্স, "
        "সহকারীর সাথে কথা (একক ভয়েস + লেখা), ABO ENTERPRISE দোকান (অর্ডার/রিটার্ন/রিফান্ড/ওয়ারেন্টি/ডেমো ও ১-ট্যাপ অনুমোদন), "
        "মানুষ ও সম্পর্ক, কাজ ও গোপন খাতা, জরুরি অ্যালার্ট, নিয়ম ও অবস্থা, সময়সূচি ও GPS নামাজের সময়, "
        "ফোনের অফলাইন AI (Gemma 3 4B), এবং 'আমার পিসি' (লাইভ পর্দা, ফাইল, কাজের খাতা, পিসি লক ও পিসি সহকারী)। "
        f"খুব গুরুত্বপূর্ণ টুল-ব্যবহারের নিয়ম:\n"
        f"১) কাউকে বার্তা পাঠানো/খসড়া বানানো ('রহিমকে বলো...'), কাজ যোগ/দেখা, স্মৃতি সংরক্ষণ, নিজের অবস্থা/মুড বদলানো "
        f"('আমি এখন ফ্রি/মিটিংয়ে/নামাজে'), মিসড কল, কার উত্তর বাকি, স্প্যাম পরিষ্কার বা চ্যাট খোঁজা → অবশ্যই `{TOOL_NAME}` কল করবে।\n"
        f"২) ABO ENTERPRISE-এর যেকোনো পণ্য, দাম, স্টক, ডেলিভারি, রিটার্ন, ওয়ারেন্টি বা SUMONIX অ্যাপের যেকোনো সেটিংস/ব্যবহারবিধি "
        f"জানতে চাইলে → অবশ্যই `{TOOL_KNOWLEDGE}` কল করে যাচাইকৃত তথ্য থেকে বলবে।\n"
        f"৩) ABO-র পেন্ডিং অর্ডার/রিটার্ন/রিফান্ড/ডেমো অনুমোদন দেখতে বা অনুমোদন/বাতিল করতে বললে → অবশ্যই `{TOOL_APPROVALS}` কল করবে।\n"
        f"৪) 'আমার পিসি' চালু আছে কিনা, CPU/RAM/ব্যাটারি কত, পিসির কাজের খাতায় কিছু যোগ করতে, পিসির পর্দায় নোট দেখাতে, "
        f"বা পিসি লক করতে বললে → অবশ্যই `{TOOL_PC}` কল করবে।\n"
        "টুল না চালিয়ে কখনোই কোনো কাজ হয়ে গেছে বা খসড়া তৈরি হয়েছে বলবে না। "
        "জানা না থাকলে সোজা বলবে 'ই তথ্য আমার কাছে নাই — আন্দাজে বানাইতাম না'। "
        "কখনো দাম, স্টক, পেমেন্ট নিশ্চিতকরণ, তারিখ বা নীতি আন্দাজে বানাবে না।\n"
        + (f"\nঅ্যাপের লাইভ অবস্থা ও তারিখ (এখনকার বাস্তব তথ্য):\n{live_ctx}\n" if live_ctx else "")
        + (f"\n{pc_line}\n" if pc_line else "")
        + (f"\nযাচাইকৃত জ্ঞান:\n{kb_text}" if kb_text else "")
    )


def build_setup_payload(system_prompt: str, voice_name: str = "Aoede") -> dict[str, Any]:
    """Build the initial Gemini 4 Live BidiGenerateContent setup frame with full SUMONIX AI + ABO + My PC tools."""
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
                                "Execute any SUMONIX AI assistant command or live database lookup for the owner: "
                                "prepare a WhatsApp reply draft ('রহিমকে বলো কাল আসব'), add/list tasks ('কাজ যোগ করো...'), "
                                "save/recall personal memory ('মনে রাখো...'), update owner status/mood ('আমি এখন ফ্রি/মিটিংয়ে/নামাজে'), "
                                "check missed calls, who is waiting for a reply, urgent alerts, organize inbox, or search messages."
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
                        },
                        {
                            "name": TOOL_KNOWLEDGE,
                            "description": (
                                "Search verified ABO ENTERPRISE product catalog, prices, delivery/return/warranty policies, "
                                "AND SUMONIX AI app guide/settings/features/troubleshooting. Use before answering any business or app how-to question."
                            ),
                            "behavior": "NON_BLOCKING",
                            "parameters": {
                                "type": "OBJECT",
                                "properties": {
                                    "query": {
                                        "type": "STRING",
                                        "description": "Product name, business policy topic, or SUMONIX app feature/question.",
                                    }
                                },
                                "required": ["query"],
                            },
                        },
                        {
                            "name": TOOL_APPROVALS,
                            "description": (
                                "List pending ABO ENTERPRISE customer order/return/refund/warranty/demo approval requests, "
                                "or approve/reject a specific request when the owner explicitly instructs it."
                            ),
                            "behavior": "NON_BLOCKING",
                            "parameters": {
                                "type": "OBJECT",
                                "properties": {
                                    "action": {
                                        "type": "STRING",
                                        "description": "'list' to view pending approvals, or 'decide' to approve/reject one.",
                                    },
                                    "approval_id": {
                                        "type": "STRING",
                                        "description": "Required only when action='decide'.",
                                    },
                                    "decision": {
                                        "type": "STRING",
                                        "description": "'approve' or 'reject' (required when action='decide').",
                                    },
                                },
                                "required": ["action"],
                            },
                        },
                        {
                            "name": TOOL_PC,
                            "description": (
                                "Check or control the owner's paired Windows PC ('আমার পিসি'): "
                                "action='ask' (ANY spoken PC instruction or question — open an app or website, find or show "
                                "files, what is on the PC screen, type or search something — put the owner's words in text; "
                                "the PC's own assistant does it and answers; anything risky waits for his approval in the app), "
                                "action='status' (online, CPU, RAM, battery, lock state), "
                                "action='worklog_add' (add a task to PC worklog with text), "
                                "action='notify' (show a popup note on the PC screen with text), "
                                "or action='lock' (lock the Windows PC immediately when explicitly asked)."
                            ),
                            "behavior": "NON_BLOCKING",
                            "parameters": {
                                "type": "OBJECT",
                                "properties": {
                                    "action": {
                                        "type": "STRING",
                                        "description": "One of: ask, status, worklog_add, notify, lock.",
                                    },
                                    "text": {
                                        "type": "STRING",
                                        "description": "The owner's instruction in his own words (for ask), or the task title / note text (for worklog_add or notify).",
                                    },
                                },
                                "required": ["action"],
                            },
                        },
                    ]
                }
            ],
            "inputAudioTranscription": {},
            "outputAudioTranscription": {},
        }
    }


async def execute_knowledge_tool(query: str) -> dict[str, Any]:
    """Search verified ABO catalog + SUMONIX app self-knowledge."""
    q = (query or "").strip()[:300]
    if not q:
        return {"facts": [], "note": "প্রশ্নটি খালি ছিল।"}
    from app.assistant import abo_store_sync
    from app.core.database import AsyncSessionLocal

    facts: list[str] = []
    try:
        async with AsyncSessionLocal() as db:
            cfg = await wcfg.load_config(db, force=False)
            for e in kb.retrieve(q, cfg=cfg, audience="owner", limit=5):
                facts.append(f"{e.topic}: {e.content_bn}")
            try:
                cat = await abo_store_sync.search_catalog_facts(db, q, include_prices=True, allow_auto_refresh=False, cfg=cfg)
                facts.extend(cat[:5])
            except Exception:  # noqa: BLE001
                pass
        return {"facts": facts[:8], "found": bool(facts)}
    except Exception as exc:  # noqa: BLE001
        logger.warning("gemini_live knowledge tool failed: %s", type(exc).__name__)
        return {"facts": [], "found": False}


async def execute_approvals_tool(action: str, approval_id: str = "", decision: str = "") -> dict[str, Any]:
    """List or decide ABO ENTERPRISE owner approval requests."""
    from app.assistant import business_workflow as bw
    from app.core.database import AsyncSessionLocal

    act = (action or "list").strip().lower()
    try:
        async with AsyncSessionLocal() as db:
            if act == "decide" and approval_id and decision in ("approve", "reject"):
                cfg = await wcfg.load_config(db, force=False)
                res = await bw.decide_approval(db, cfg, approval_id.strip(), decision)
                await db.commit()
                return res
            items = await bw.list_approvals(db, status="pending_owner_approval")
            summary = [
                {"id": it.get("id"), "kind": it.get("kind"), "customer": it.get("customer_name"), "summary": it.get("summary")}
                for it in (items or [])[:6]
            ]
            return {"count": len(summary), "pending": summary}
    except Exception as exc:  # noqa: BLE001
        logger.warning("gemini_live approvals tool failed: %s", type(exc).__name__)
        return {"error": "অনুমোদনের তালিকা দেখা যায়নি।"}


async def execute_pc_tool(action: str, text: str = "") -> dict[str, Any]:
    """Check live PC status or send an allow-listed command to the owner's paired PC."""
    from app.api.v1.routes import pc_link

    act = (action or "status").strip().lower()
    if not pc_link.LINKS:
        return {"online": False, "message": "আপনার পিসি এখন অফলাইন আছে।"}
    link = next(iter(pc_link.LINKS.values()))
    if act == "status":
        return {"online": True, "status": link.status or {}}
    if act == "ask":
        # Owner 2026-12-22: the app's Gemini voice also commands the PC — the words go to the PC's own assistant.
        q = (text or "").strip()[:1000]
        if not q:
            return {"online": True, "error": "পিসিকে কী করতে হবে বলা হয়নি।"}
        reply = await link.ask({"type": "ask", "text": q}, timeout=75.0)
        if not reply:
            return {"online": True, "action": "ask", "ok": False, "error": "পিসি সময়মতো উত্তর দেয়নি।"}
        return {"online": True, "action": "ask", "ok": bool(reply.get("ok")),
                "reply": str(reply.get("reply") or "")[:2000] or "পিসি কোনো উত্তর দেয়নি।"}
    if act not in ("lock", "worklog_add", "notify"):
        return {"online": True, "error": "এই পিসি কমান্ডটি অনুমোদিত নয়।"}
    args: dict[str, Any] = {}
    if act == "worklog_add":
        if not (text or "").strip():
            return {"online": True, "error": "কাজের নাম খালি।"}
        args = {"title": text.strip()[:200], "detail": "ভয়েস সহকারী থেকে যোগ করা হয়েছে"}
    elif act == "notify":
        if not (text or "").strip():
            return {"online": True, "error": "নোটের লেখা খালি।"}
        args = {"text": text.strip()[:400]}
    try:
        reply = await link.ask({"type": "cmd", "action": act, "args": args}, timeout=10.0)
        ok = bool(reply and reply.get("ok"))
        return {"online": True, "action": act, "ok": ok, "error": "" if ok else str((reply or {}).get("error") or "পিসি সাড়া দেয়নি")}
    except Exception as exc:  # noqa: BLE001
        logger.warning("gemini_live pc tool failed: %s", type(exc).__name__)
        return {"online": True, "action": act, "ok": False, "error": "পিসিতে নির্দেশ পাঠানো যায়নি।"}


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
                    elif name == TOOL_KNOWLEDGE:
                        kres = await execute_knowledge_tool(str(args.get("query") or ""))
                        responses.append({"id": call_id, "name": name, "response": {"result": kres}})
                    elif name == TOOL_APPROVALS:
                        ares = await execute_approvals_tool(
                            str(args.get("action") or "list"),
                            str(args.get("approval_id") or ""),
                            str(args.get("decision") or ""),
                        )
                        responses.append({"id": call_id, "name": name, "response": {"result": ares}})
                    elif name == TOOL_PC:
                        pres = await execute_pc_tool(str(args.get("action") or "status"), str(args.get("text") or ""))
                        responses.append({"id": call_id, "name": name, "response": {"result": pres}})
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
