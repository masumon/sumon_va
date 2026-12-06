"""Master Plan §16 + §20 + §21 — LiveKit + Gemini Live Bangla Voice Secretary Worker.

Run standalone when 096XX IPTSP SIP trunk + LiveKit are active:
    python -m app.assistant.master_plan.livekit_worker start

All external SDK imports (`livekit.agents`, `livekit.plugins.google`) are kept
lazy inside `run_worker()` so the main FastAPI server and pytest suite stay fast
and zero-dependency while the worker switch (`live_call`) is OFF.
"""
from __future__ import annotations

import logging
import os
from typing import Any

from . import dialect, digital_life, live_call

logger = logging.getLogger(__name__)
AGENT_NAME = "sumon-va-secretary"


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


if __name__ == "__main__":  # pragma: no cover
    logging.basicConfig(level=logging.INFO)
    run_worker()
