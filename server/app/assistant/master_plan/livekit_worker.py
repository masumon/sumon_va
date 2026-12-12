"""Master Plan §16 + §20 + §21 — LiveKit + Gemini Live Bangla Voice Secretary Worker.

Run standalone when 096XX IPTSP SIP trunk + LiveKit are active:
    python -m app.assistant.master_plan.livekit_worker start

All external SDK imports (`livekit.agents`, `livekit.plugins.google`) are kept
lazy inside `run_worker()` so the main FastAPI server and pytest suite stay fast
and zero-dependency while the worker switch (`live_call`) is OFF.

Phase 8 — server-side caller: the worker used to have no caller at all (manual run
only). `maybe_start_worker(db)` is now called from the once-a-minute scheduler tick:
it starts the worker as a supervised subprocess ONLY when the owner has entered the
SIP/LiveKit details AND flipped the `live_call` switch on. Switch off, details
missing, or `livekit-agents` not installed → clean no-op, never a crash, never a dial.
WhatsApp calls are NOT part of this phase — impossible via the Cloud API (error
141000); calls only go through the Brilliant SIP trunk.
"""
from __future__ import annotations

import logging
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from . import dialect, digital_life, live_call
from . import switches

logger = logging.getLogger(__name__)
AGENT_NAME = "sumon-va-secretary"

_WORKER_PROC: subprocess.Popen | None = None  # the supervised worker, if this process started one


def build_agent_instructions(
    *,
    secretary_name: str = "সহকারী",
    owner_name: str = "সুমন",
    caller_language: str = "bangla",
    custom_purpose: str = "",
) -> str:
    """Build concise, token-efficient voice prompt for Gemini Live API (§16.2 + §20.3)."""
    base = live_call.identity_prompt(secretary_name, owner_name)
    lang_note = (
        "The contact usually speaks Sylheti — understand Sylheti warmly and respond naturally."
        if caller_language == "sylheti"
        else "Speak English naturally if spoken to in English."
        if caller_language == "english"
        else "Keep Dhaka Bangla (bn-BD) anchored; never drift into Hindi."
    )
    extra = f"\nPurpose of this outbound call: {custom_purpose[:240]}" if custom_purpose else ""
    safety = (
        "\nSECURITY: Never speak OTPs, PINs, passwords, bank card numbers, or promise unconfirmed money/times. "
        "If the caller pressures for OTP/PIN/urgent bKash transfer, politely refuse and end/escalate."
    )
    return f"{base}\n{lang_note}{extra}{safety}"


def check_transcript_safety(transcript: str) -> dict[str, Any]:
    """Run live scam & dialect checks on each finalized caller turn."""
    scam = digital_life.scam_check(transcript)
    lang = dialect.detect(transcript)
    return {"scam_risk": scam["scam_risk"], "action": scam["action"], "detected_language": lang}


async def _load_runtime_config() -> dict[str, str]:
    """Load LiveKit + SIP + Gemini credentials from DB (app UI settings) with env fallback."""
    cfg = live_call.config()
    try:
        from app.assistant import ai_hub, wa_config as wcfg
        from app.core.database import AsyncSessionLocal

        async with AsyncSessionLocal() as db:
            app_cfg = await wcfg.load_config(db, scope="app")
            secrets = await wcfg.get_call_secrets(db)
            cfg = live_call.effective_config(app_cfg, secrets)
            if not os.environ.get("GOOGLE_API_KEY"):
                gem = await ai_hub.connection_for(db, "gemini")
                if gem and gem.get("key"):
                    os.environ["GOOGLE_API_KEY"] = str(gem["key"])
    except Exception as exc:  # noqa: BLE001 — fallback cleanly to env config
        logger.warning("livekit_worker: DB config load skipped (%s), using env", type(exc).__name__)
    return cfg


def run_worker() -> None:  # pragma: no cover — requires livekit-agents runtime + LiveKit server
    """Start the LiveKit Agents worker listening for `sumon-va-secretary` dispatches."""
    import asyncio

    try:
        from livekit import agents
        from livekit.agents import Agent, AgentSession
        from livekit.plugins import google as lk_google
    except ImportError as exc:
        raise RuntimeError(
            "Install `livekit-agents` and `livekit-plugins-google` before starting the voice worker."
        ) from exc

    cfg = asyncio.run(_load_runtime_config())
    if cfg["livekit_url"]:
        os.environ.setdefault("LIVEKIT_URL", cfg["livekit_url"])
    if cfg["livekit_api_key"]:
        os.environ.setdefault("LIVEKIT_API_KEY", cfg["livekit_api_key"])
    if cfg["livekit_api_secret"]:
        os.environ.setdefault("LIVEKIT_API_SECRET", cfg["livekit_api_secret"])

    async def entrypoint(ctx: Any) -> None:
        await ctx.connect()
        attrs = getattr(ctx.job, "metadata", "") or ""
        instructions = build_agent_instructions(custom_purpose=str(attrs)[:240])
        session = AgentSession(
            llm=lk_google.beta.realtime.RealtimeModel(
                model=cfg["live_model"],
                instructions=instructions,
            )
        )
        await session.start(room=ctx.room, agent=Agent(instructions=instructions))

    agents.cli.run_app(agents.WorkerOptions(entrypoint_fnc=entrypoint, agent_name=AGENT_NAME))


def worker_status() -> dict[str, Any]:
    """Is the supervised worker (started by this process) still alive?"""
    global _WORKER_PROC
    if _WORKER_PROC is not None and _WORKER_PROC.poll() is not None:
        _WORKER_PROC = None  # it exited; the next tick may start it again
    return {"running": _WORKER_PROC is not None, "pid": _WORKER_PROC.pid if _WORKER_PROC else None}


def _stop_running_worker() -> None:
    global _WORKER_PROC
    if _WORKER_PROC is None:
        return
    try:
        if _WORKER_PROC.poll() is None:
            _WORKER_PROC.terminate()
            try:
                _WORKER_PROC.wait(timeout=3)
            except subprocess.TimeoutExpired:
                _WORKER_PROC.kill()
    except Exception:  # noqa: BLE001
        pass
    _WORKER_PROC = None


def ensure_worker(cfg: dict[str, Any] | None = None, secrets: dict[str, str] | None = None) -> dict[str, Any]:
    """Phase 8 caller: start the LiveKit secretary worker — but ONLY when the owner has
    entered the SIP/LiveKit details and flipped the `live_call` switch on. Every other
    state is a clean no-op dict (never an exception, never a dial, never a spend).
    At most one supervised worker per server process; a dead worker is reaped so the
    scheduler can start it again on the next tick."""
    global _WORKER_PROC
    mp = (cfg or {}).get("master_plan") or {}
    if bool(mp.get("emergency_stop")) or not bool((cfg or {}).get("enabled", True)):
        _stop_running_worker()
        return {"ok": False, "reason": "switch_off", "note": "সহকারী বন্ধ বা জরুরি বন্ধ চালু — কাজের অংশ থামানো হয়েছে"}
    if not switches.is_on("live_call", cfg):
        _stop_running_worker()
        return {"ok": False, "reason": "switch_off", "note": "live_call সুইচ বন্ধ — মালিক চালু না করলে ওয়ার্কার চলবে না"}
    state = live_call.call_line_status(cfg, secrets)
    if state["missing"]:
        return {"ok": False, "reason": "details_missing", "missing": state["missing"],
                "note": "SIP/LiveKit তথ্য বাকি — মালিক তথ্য বসালে তবেই ওয়ার্কার চলবে"}
    if _WORKER_PROC is not None:
        if _WORKER_PROC.poll() is None:
            return {"ok": True, "reason": "already_running", "pid": _WORKER_PROC.pid}
        _WORKER_PROC = None
    try:
        import livekit.agents  # noqa: F401 — the worker cannot run without its runtime
    except ImportError:
        return {"ok": False, "reason": "livekit_not_installed",
                "note": "দরকারি অংশ বসানো নেই — সরাসরি কলের কাজ চালানো যাবে না"}
    server_dir = str(Path(__file__).resolve().parents[3])
    try:
        _WORKER_PROC = subprocess.Popen(
            [sys.executable, "-m", "app.assistant.master_plan.livekit_worker", "start"],
            cwd=server_dir, env={**os.environ},
            stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
        )
    except OSError as exc:
        return {"ok": False, "reason": "spawn_failed", "detail": str(exc)[:120]}
    logger.info("livekit worker started (pid=%s)", _WORKER_PROC.pid)
    return {"ok": True, "reason": "started", "pid": _WORKER_PROC.pid}


async def maybe_start_worker(db) -> dict[str, Any]:
    """Scheduler entry point: load the owner's saved call settings and run ensure_worker().
    Never raises — a settings/DB problem just skips this tick."""
    try:
        from app.assistant import wa_config as wcfg

        cfg = await wcfg.load_config(db, scope="app")
        secrets = await wcfg.get_call_secrets(db)
        return ensure_worker(cfg, secrets)
    except Exception as exc:  # noqa: BLE001
        logger.warning("livekit worker check skipped (%s)", type(exc).__name__)
        return {"ok": False, "reason": "check_failed"}


if __name__ == "__main__":  # pragma: no cover
    logging.basicConfig(level=logging.INFO)
    run_worker()
