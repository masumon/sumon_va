"""In-process once-a-minute job (replaces cron-job.org on this server).

The phone long-polls this server all day, so the process is always awake. Each tick runs the same work the old
`/wa/cron` URL did: delayed replies, stuck-message sweep, expired "busy" status, daily clean-up. A failure is logged and
the loop continues; nothing here can stop the API from starting.
"""
from __future__ import annotations

from app.core import bg as _bg
import asyncio
import logging
import time

logger = logging.getLogger(__name__)
INTERVAL_S = 60
IMAP_EVERY_S = 300
TG_HEAL_EVERY_S = 600
_tg_heal_last: dict[str, float] = {"at": 0.0}  # 0 = check on the first tick after every start/deploy
_imap_last: dict[str, float] = {"at": 0.0}


LAST_TICK: dict[str, float] = {"at": 0.0}  # epoch seconds of the last tick start (shown by /health)


async def tick() -> None:
    LAST_TICK["at"] = time.time()
    from app.assistant import wa_flow as flow
    from app.core.database import AsyncSessionLocal
    from app.core.service_health import mark_cron

    async with AsyncSessionLocal() as db:
        try:
            await mark_cron(db, "wa")
        except Exception:  # noqa: BLE001 — bookkeeping must never block the work
            await db.rollback()
        try:  # F-10 (restoration 2026-12-15): the bot saved from the app is loaded within a minute of every restart,
            # so owner alerts that read the mirrored settings never silently skip Telegram.
            from app.assistant.channels import telegram as _tg

            await _tg.ensure_loaded(db)
            # Every 10 minutes: is Telegram delivering button presses and messages to THIS server? If the address is
            # wrong or delivery keeps failing, register the right one again and tell the owner once.
            if time.monotonic() - _tg_heal_last["at"] >= TG_HEAL_EVERY_S:
                _tg_heal_last["at"] = time.monotonic()
                healed = await _tg.heal_webhook(db)
                if healed.get("changed"):
                    from app.assistant.channels import alerts as _alerts

                    await _alerts.owner_notice(db, "🔧 Telegram বটের বার্তা আসার পথ আটকে ছিল — সহকারী নিজেই ঠিক করেছে। "
                                                   "এখন বটের বোতাম ও নির্দেশ (/status, /phones…) আবার কাজ করবে।", target="p3", open_path="channels")
        except Exception:  # noqa: BLE001
            logger.exception("telegram secrets load failed")
        await flow.run_cron(db)
        try:  # F-29: e-mail is read by the server itself (owner decision 6-ক), at most every 5 minutes
            from app.assistant.channels import imap_mail as _imap

            if _imap.configured() and time.monotonic() - _imap_last["at"] >= IMAP_EVERY_S:
                _imap_last["at"] = time.monotonic()
                from app.assistant import wa_config as _wcfg

                _wcfg.use_scope("app")  # e-mail belongs to the phone app's inbox and settings (same as /email/cron)
                mail_cfg = await _wcfg.load_config(db, scope="app")
                if mail_cfg.get("enabled") and (mail_cfg.get("channels", {}).get("email") or {}).get("enabled"):
                    res = await _imap.run(db)
                    from app.assistant.channels import wake as _wake

                    _wake.notify()
                    for mid in res.get("ids") or []:  # same as /email/cron: each new mail goes through the brain
                        _bg.spawn(flow.process_inbound(mid), name="mail-inbound")
        except Exception:  # noqa: BLE001 — mail must never break the tick
            logger.exception("imap check failed")
            await db.rollback()
        # Phase 10a: phone offline >3 days → alert the owner (Telegram + notification row).
        # Cloud-API WhatsApp replies keep working in-window while the phone is off.
        try:
            from app.assistant import wa_config as wcfg
            from app.assistant.channels import dispatch as _dispatch

            await _dispatch.check_phone_offline_alert(db, await wcfg.load_config(db, scope="app"))
        except Exception:  # noqa: BLE001 — an alert check must never break the tick
            logger.exception("phone-offline check failed")
            await db.rollback()
        # Phase 8: start the LiveKit secretary worker only when the owner entered the
        # SIP/LiveKit details and flipped the live_call switch on (otherwise a no-op).
        try:
            from app.assistant.master_plan import livekit_worker as _lk

            await _lk.maybe_start_worker(db)
        except Exception:  # noqa: BLE001 — a worker check must never break the tick
            logger.exception("livekit worker check failed")
            await db.rollback()
    await _ai_daily()
    await _lang_review()


_ai_running = {"on": False}


async def _lang_review(batch: int = 300) -> int:
    """Once a day: people whose language was never learned get their last 30 messages read once
    (owner 2026-12-16 — "প্রতিটা চ্যাট পর্যালোচনা করে কে সিলেটি, বাংলা, ইংরেজি")."
    No AI, no message leaves the server; only a small vote count is saved on the person."""
    from sqlalchemy import select

    from app.assistant import privacy
    from app.assistant import wa_brain as brain
    from app.assistant import wa_flow as flow
    from app.assistant.master_plan import dialect
    from app.core.database import AsyncSessionLocal
    from app.models.wa import WaContact, WaMessage

    today = brain.now_dhaka().date().isoformat()
    done = 0
    try:
        async with AsyncSessionLocal() as db:
            if await flow._get_val(db, "lang_review_last") == today:
                return 0
            await flow._set_val(db, "lang_review_last", today)
            contacts = (await db.execute(select(WaContact).order_by(WaContact.last_message_at.desc().nullslast()).limit(2000))).scalars().all()
            for c in contacts:
                if done >= batch:
                    break
                if (c.profile or {}).get("lang_seen") is not None:
                    continue
                rows = (await db.execute(select(WaMessage.body).where(WaMessage.contact_id == c.id, WaMessage.direction == "in")
                                         .order_by(WaMessage.created_at.desc()).limit(30))).scalars().all()
                prof = dict(c.profile or {})
                prof.setdefault("lang_seen", {})  # marks "reviewed" even when the chat says too little
                for body in reversed(rows):
                    prof = dialect.learn(prof, privacy.unseal(body) or "")
                c.profile = prof
                done += 1
            await db.commit()
    except Exception:  # noqa: BLE001 — a review must never break the tick
        logger.exception("language review failed")
    return done


async def _ai_daily() -> None:
    """Once a day after 06:00 Dhaka: test every AI connection (the old external cron-job.org call is no longer needed).
    Runs in the background, because real AI test calls can take a minute; one at a time."""
    from app.assistant import wa_brain as brain
    from app.assistant import wa_flow as flow
    from app.core.database import AsyncSessionLocal

    local = brain.now_dhaka()
    if local.hour < 6 or _ai_running["on"]:
        return
    today = local.date().isoformat()
    async with AsyncSessionLocal() as db:
        if await flow._get_val(db, "ai_daily_check_last") == today:
            return
        await flow._set_val(db, "ai_daily_check_last", today)
        await db.commit()

    async def run() -> None:
        from app.assistant import ai_hub

        _ai_running["on"] = True
        try:
            async with AsyncSessionLocal() as s:
                logger.info("AI daily check: %s", await ai_hub.daily_check(s))
        except Exception:  # noqa: BLE001
            logger.exception("AI daily check failed")
        finally:
            _ai_running["on"] = False

    _bg.spawn(run(), name="ai-daily-check")


async def _loop(interval: float) -> None:
    await asyncio.sleep(interval)  # let the server finish starting first
    while True:
        try:
            await tick()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("scheduled tick failed")
        await asyncio.sleep(interval)


def start(interval: float = INTERVAL_S) -> "asyncio.Task[None]":
    return asyncio.create_task(_loop(interval), name="va-scheduler")
