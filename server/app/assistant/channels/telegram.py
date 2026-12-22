"""Telegram channel: customer chats with the bot, Telegram Business chats on the owner's own account, and owner commands.

Safety rules kept here:
* a request is accepted only with the secret header Telegram echoes back (set when the webhook is registered);
* commands that change anything (/stop, /resume, /baki) work only for the owner's Telegram id — anyone else gets a plain reply;
* /id is open to everyone on purpose: it is how the owner finds the id to paste into the app.

Where the bot token / owner id / webhook secret come from: the owner may paste the token and his id
in the app (Telegram module screen); they are stored Fernet-encrypted in the `settings` table
(`va_telegram_secrets_enc`, like the WhatsApp/call/ABO secrets), never returned to the app and never
logged. Stored values win; the old Render env vars (TELEGRAM_BOT_TOKEN / TELEGRAM_OWNER_ID /
TELEGRAM_WEBHOOK_SECRET) stay as fallback so an env-only setup keeps working unchanged. The webhook
secret is generated automatically when neither place has one.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import re
import secrets as _secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.assistant import privacy
from app.assistant import wa_config as wcfg
from app.assistant import presence, timectx
from app.assistant import wa_brain as brain
from app.assistant import wa_flow as flow
from app.assistant.channels import phone_login
from app.assistant.channels.ingest import ingest
from app.assistant.wa_send import SendError
from app.core.config import settings
from app.core.totp_crypto import decrypt_totp_secret as _dec, encrypt_totp_secret as _enc  # generic Fernet helper
from app.models.models import Setting
from app.models.wa import WaContact, WaMessage, WaTask

logger = logging.getLogger(__name__)
API = "https://api.telegram.org"
KEY = "tg:"

def greeting(now: datetime | None = None) -> str:
    """What a customer sees on /start. Time-aware, honest that it is an assistant, never 'good morning' at night."""
    return (timectx.greeting(now) + " আমি সুমন ভাইয়ের ভার্চুয়াল সহকারী (মানুষ নই)। "
            "আপনার প্রশ্ন বা প্রয়োজন এখানে লিখুন, তাঁকে জানিয়ে দেব।")


GREETING = greeting()  # kept for old imports; the live reply uses greeting() so it follows the hour
HELP = "\n".join([
    "সুমন ভাইয়ের ভার্চুয়াল সহকারী", "",
    "নিচের বোতামগুলো চাপলেই হবে — কিছু টাইপ করতে হবে না।", "",
    "অথবা যা ইচ্ছা সাধারণ কথায় লিখুন বা ভয়েস পাঠান, যেমন: “রহিমকে বলো কাল আসব”, “আজ কে কে ফোন করেছিল”, “করিমের টাকার কী হলো”।",
])
# Owner request 2026-12-16: a Bangla button menu instead of slash commands. Each button maps to a command.
MENU_BUTTONS: list[list[tuple[str, str]]] = [
    [("⏳ কার উত্তর বাকি", "/baki"), ("📋 আজকের হিসাব", "/today")],
    [("🔴 জরুরি", "/urgent"), ("📝 খসড়াগুলো", "/drafts")],
    [("⏸ সহকারী থামাও", "/stop"), ("▶️ সহকারী চালু করো", "/resume")],
    [("🛒 দোকানের খবর", "/abo"), ("💾 এখনই কপি রাখো", "/backup")],
    [("📶 আমার অবস্থা", "/status"), ("📱 যুক্ত ফোন", "/phones")],
    [("💻 আমার পিসি", "/pc"), ("🖼 পিসির পর্দা", "/pc_screen")],
    [("🔒 পিসি লক", "/pc_lock"), ("🗂 পিসির কাজ", "/pc_tasks")],
]
MENU_TEXT: dict[str, str] = {label: cmd for row in MENU_BUTTONS for label, cmd in row}
MENU_TEXT.update({"❓ সাহায্য": "/help", "সাহায্য": "/help", "মেনু": "/help"})


def menu_keyboard() -> dict[str, Any]:
    rows = [[{"text": label} for label, _c in row] for row in MENU_BUTTONS] + [[{"text": "❓ সাহায্য"}]]
    return {"keyboard": rows, "resize_keyboard": True, "is_persistent": True}


CHANNEL_BN = {"whatsapp": "WhatsApp Business", "sms": "SMS", "notif": "ফোনের অ্যাপ", "telegram": "Telegram", "email": "ই-মেইল",
              "device": "ফোন", "messenger": "Messenger", "imo": "imo"}
SOURCE_BN = {"manual": "আপনি নিজে বেছেছেন", "schedule": "আপনার সাপ্তাহিক রুটিন অনুযায়ী", "place": "সংরক্ষিত জায়গার সঙ্গে ফোনের অবস্থান মিলেছে",
             "presence": "ফোন দেখে স্বয়ংক্রিয়", "default": "কোনো অবস্থা সেট করা নেই"}
DURATIONS = [(30, "৩০ মিনিট"), (60, "১ ঘণ্টা"), (120, "২ ঘণ্টা")]


# ── bot token / owner id / webhook secret: app-saved (encrypted) first, env fallback ─────────────
SECRETS_KEY = "va_telegram_secrets_enc"
SECRET_FIELDS = ("bot_token", "owner_id", "webhook_secret")
_SECRETS_CACHE: dict[str, Any] = {"at": 0.0, "data": {}}
_SECRETS_TTL_S = 60  # lazy re-read: a save on another instance is picked up within a minute
TOKEN_RE = re.compile(r"^\d+:[A-Za-z0-9_-]{10,}$")
_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def _cached(field: str) -> str:
    return str((_SECRETS_CACHE.get("data") or {}).get(field) or "").strip()


def bot_token() -> str:
    return _cached("bot_token") or (settings.TELEGRAM_BOT_TOKEN or "").strip()


def owner_id() -> str:
    return _cached("owner_id") or (settings.TELEGRAM_OWNER_ID or "").strip()


def webhook_secret() -> str:
    return _cached("webhook_secret") or (settings.TELEGRAM_WEBHOOK_SECRET or "").strip()


def configured() -> bool:
    return bool(bot_token())


def is_owner(user_id: Any) -> bool:
    owner = owner_id()
    return bool(owner) and str(user_id) == owner


def verify_secret(header: str | None) -> bool:
    secret = webhook_secret()
    return bool(secret) and hmac.compare_digest(secret, header or "")


def normalize_owner_id(raw: Any) -> str:
    """Digits only (Bangla digits accepted); '' when it is not a plain Telegram user id."""
    v = str(raw or "").strip().translate(_BN_DIGITS).replace(" ", "")
    return v if v.isdigit() and len(v) <= 20 else ""


def _apply_cache(data: dict[str, str]) -> None:
    _SECRETS_CACHE.update(at=time.monotonic(), data=dict(data))
    # Mirror app-saved values into settings so older sync callers that still read
    # settings.TELEGRAM_* (alerts, dispatch, AI hub notice) see the same bot/owner.
    # Only fields actually stored are mirrored; env-only setups are untouched.
    if data.get("bot_token"):
        settings.TELEGRAM_BOT_TOKEN = data["bot_token"]
    if data.get("owner_id"):
        settings.TELEGRAM_OWNER_ID = data["owner_id"]
    if data.get("webhook_secret"):
        settings.TELEGRAM_WEBHOOK_SECRET = data["webhook_secret"]
    _INFO_CACHE.update(at=0.0, value=None)  # the bot may have changed; forget the old username/webhook info


def _reset_secrets_cache() -> None:
    """Tests only: forget the in-memory copy (stored row and env are untouched)."""
    _SECRETS_CACHE.update(at=0.0, data={})
    _INFO_CACHE.update(at=0.0, value=None)


async def _secrets_row(db: AsyncSession) -> Setting | None:
    return (await db.execute(select(Setting).where(Setting.key == SECRETS_KEY, Setting.is_deleted == False))).scalar_one_or_none()  # noqa: E712


async def get_stored_secrets(db: AsyncSession) -> dict[str, str]:
    row = await _secrets_row(db)
    if not row or not row.value:
        return {}
    try:
        data = json.loads(_dec(row.value))
    except Exception:  # noqa: BLE001 — unreadable → treated as not set (env fallback still applies)
        return {}
    return {k: str(v).strip() for k, v in data.items() if k in SECRET_FIELDS and str(v).strip()}


async def load_secrets(db: AsyncSession, force: bool = False) -> dict[str, str]:
    """Fill the in-memory cache from the encrypted row (lazy, TTL-cached; force after a save)."""
    if not force and _SECRETS_CACHE["at"] and time.monotonic() - _SECRETS_CACHE["at"] < _SECRETS_TTL_S:
        return dict(_SECRETS_CACHE["data"])
    data = await get_stored_secrets(db)
    _apply_cache(data)
    return data


async def ensure_loaded(db: AsyncSession) -> None:
    """Lazy load that never breaks the caller: on a DB hiccup the env fallback (or the last cache) stands."""
    try:
        await load_secrets(db)
    except Exception:  # noqa: BLE001 — type only in the log; values must never be logged
        logger.warning("telegram secrets load failed: %s", "db-error")


async def save_secrets(db: AsyncSession, patch: dict[str, str]) -> dict[str, str]:
    """Merge non-empty fields into the encrypted row, commit, and refresh the cache at once.
    An empty value keeps what is stored. The stored values are never returned to the app."""
    data = await get_stored_secrets(db)
    for k in SECRET_FIELDS:
        v = str(patch.get(k) or "").strip()
        if v:
            data[k] = v[:600]
    row = await _secrets_row(db)
    if row:
        row.value, row.is_secret, row.is_editable = _enc(json.dumps(data)), True, False
    else:
        db.add(Setting(key=SECRETS_KEY, value=_enc(json.dumps(data)), data_type="json", is_secret=True,
                       is_editable=False, description="Telegram বটের গোপন তথ্য (অ্যাপের Telegram পাতা থেকে বদলান)"))
    await db.commit()
    _apply_cache(data)
    return data


async def ensure_webhook_secret(db: AsyncSession) -> str:
    """The webhook secret, generating and storing one when neither the app row nor env has it."""
    await load_secrets(db, force=True)
    if webhook_secret():
        return webhook_secret()
    data = await save_secrets(db, {"webhook_secret": _secrets.token_urlsafe(32)})
    return data["webhook_secret"]


async def _call(method: str, payload: dict[str, Any], token: str | None = None) -> dict[str, Any]:
    tok = (token or bot_token()).strip()
    if not tok:
        raise SendError("Telegram বট এখনও সংযুক্ত নয় — অ্যাপের Telegram পাতায় বটের গোপন চাবি বসিয়ে “সংযোগ করুন” চাপুন")
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.post(f"{API}/bot{tok}/{method}", json=payload)
    except httpx.HTTPError as exc:
        logger.warning("telegram %s unreachable: %s", method, type(exc).__name__)
        raise SendError("টেলিগ্রামে এই মুহূর্তে পৌঁছানো যায়নি — একটু পরে আবার চেষ্টা হবে") from exc
    data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if not data.get("ok"):
        logger.warning("telegram %s refused: %s", method, str(data.get("description") or r.status_code)[:200])
        raise SendError("টেলিগ্রাম বার্তাটা নেয়নি — একটু পরে আবার চেষ্টা করুন")
    return data


async def send_text(chat_id: str | int, text: str, business_connection_id: str | None = None, reply_markup: dict[str, Any] | None = None) -> str | None:
    payload: dict[str, Any] = {"chat_id": chat_id, "text": text[:4000]}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    if business_connection_id:
        payload["business_connection_id"] = business_connection_id
    data = await _call("sendMessage", payload)
    return str((data.get("result") or {}).get("message_id") or "") or None


async def send_document(chat_id: str | int, filename: str, data: bytes, caption: str = "") -> bool:
    """Send one file (e.g. the weekly backup) to a chat. Bots may send up to 50 MB; bigger files are refused here."""
    token = bot_token()
    if not token or not data or len(data) > 49 * 1024 * 1024:
        return False
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(f"https://api.telegram.org/bot{token}/sendDocument",
                                  data={"chat_id": str(chat_id), "caption": caption[:1000]},
                                  files={"document": (filename, data, "application/gzip")})
        return bool(r.json().get("ok"))
    except (httpx.HTTPError, ValueError):
        logger.warning("telegram sendDocument failed")
        return False


async def answer_callback(callback_id: str, text: str = "") -> None:
    await _call("answerCallbackQuery", {"callback_query_id": callback_id, "text": text[:180]})


async def edit_text(chat_id: str | int, message_id: int, text: str, reply_markup: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {"chat_id": chat_id, "message_id": message_id, "text": text[:4000]}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    await _call("editMessageText", payload)


async def fetch_file(file_id: str) -> tuple[str, bytes]:
    """Download one file (voice, image, or video) sent to the bot. Refuses anything over 8 MB."""
    meta = (await _call("getFile", {"file_id": file_id})).get("result") or {}
    path = str(meta.get("file_path") or "")
    low = path.lower()
    max_b = 8_000_000 if low.endswith((".mp4", ".mov", ".webm")) else 5_000_000
    if not path or int(meta.get("file_size") or 0) > max_b:
        raise SendError("ফাইলটি বড় বা পাওয়া যায়নি")
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.get(f"{API}/file/bot{bot_token()}/{path}")
    if r.status_code != 200:
        raise SendError("ফাইল নামানো যায়নি")
    if low.endswith((".jpg", ".jpeg")):
        mime = "image/jpeg"
    elif low.endswith(".png"):
        mime = "image/png"
    elif low.endswith(".webp"):
        mime = "image/webp"
    elif low.endswith((".mp4", ".mov", ".webm")):
        mime = "video/mp4"
    elif low.endswith((".oga", ".ogg", ".opus")):
        mime = "audio/ogg"
    else:
        mime = "audio/mpeg"
    return mime, r.content


def expected_webhook_url() -> str:
    """Where Telegram must deliver messages and button presses: this server's own public address, never the website's."""
    base = (settings.PUBLIC_API_URL or "https://va-api.aboenterprise.com").strip().rstrip("/")
    return f"{base}/api/v1/telegram/webhook"


# The bot's "/" menu (Telegram shows it as a list the owner can tap).
BOT_COMMANDS = [
    ("help", "বোতামের মেনু দেখান"), ("baki", "কার উত্তর বাকি"), ("today", "আজকের হিসাব"), ("urgent", "জরুরি"),
    ("drafts", "খসড়াগুলো"), ("stop", "সহকারী থামাও (শুধু খসড়া)"), ("resume", "সহকারী চালু করো"),
    ("abo", "দোকানের খবর"), ("backup", "এখনই কপি রাখো"), ("status", "আমার অবস্থা"), ("phones", "যুক্ত ফোন"),
    ("places", "সংরক্ষিত জায়গা"), ("pc", "আমার পিসি"), ("pc_screen", "পিসির পর্দার ছবি"), ("pc_lock", "পিসি লক"),
    ("pc_tasks", "পিসির কাজের খাতা"),
]
_HEAL_STATE: dict[str, Any] = {"commands_set": False}


async def heal_webhook(db: AsyncSession, *, force: bool = False) -> dict[str, Any]:
    """Restoration 2026-12-15: keep the bot's incoming path healthy without the owner doing anything.
    Telegram is asked where it delivers and whether delivery is failing; a wrong address, a missing hook or recent
    delivery errors are repaired by registering the right address again (same secret). Never raises.
    Returns {ok, changed, url, last_error}."""
    out: dict[str, Any] = {"ok": False, "changed": False, "url": "", "last_error": ""}
    try:
        await ensure_loaded(db)
        if not configured():
            return out
        await ensure_webhook_secret(db)
        hook = (await _call("getWebhookInfo", {})).get("result") or {}
        want = expected_webhook_url()
        url, err = str(hook.get("url") or ""), str(hook.get("last_error_message") or "")
        recent_err = bool(err) and (time.time() - int(hook.get("last_error_date") or 0) < 900)
        out.update(url=url, last_error=err)
        if force or url != want or recent_err:
            await set_webhook(want)
            out.update(changed=True, url=want)
            _INFO_CACHE.update(at=0.0, value=None)
        if not _HEAL_STATE["commands_set"]:
            await _call("setMyCommands", {"commands": [{"command": c, "description": d} for c, d in BOT_COMMANDS]})
            _HEAL_STATE["commands_set"] = True
        out["ok"] = True
    except Exception as exc:  # noqa: BLE001 — the health check must never break its caller; type only (no secrets)
        logger.warning("telegram heal failed: %s", type(exc).__name__)
    return out


async def set_webhook(url: str) -> str:
    """Register our URL with Telegram (also asks for Business updates). Returns Telegram's own answer."""
    data = await _call("setWebhook", {
        "url": url, "secret_token": webhook_secret(), "drop_pending_updates": False,
        "allowed_updates": ["message", "callback_query", "business_message", "business_connection", "edited_business_message"],
    })
    return str(data.get("description") or "ok")


async def get_me(token: str | None = None) -> dict[str, Any]:
    """Ask Telegram who this bot is (validates a pasted token before it is saved). Raises SendError."""
    return (await _call("getMe", {}, token=token)).get("result") or {}


_INFO_CACHE: dict[str, Any] = {"at": 0.0, "value": None}
_INFO_TTL_S = 45  # the modules screen asks every 30 s: two Telegram calls each time made every refresh slow


async def info(force: bool = False) -> dict[str, Any]:
    import time as _time

    now = _time.monotonic()
    if not force and _INFO_CACHE["value"] is not None and now - _INFO_CACHE["at"] < _INFO_TTL_S:
        return _INFO_CACHE["value"]
    me = (await _call("getMe", {})).get("result") or {}
    hook = (await _call("getWebhookInfo", {})).get("result") or {}
    value = {"bot": me.get("username"), "url": hook.get("url") or "", "pending": hook.get("pending_update_count", 0),
             "last_error": hook.get("last_error_message") or ""}
    _INFO_CACHE.update(at=now, value=value)
    return value


def _name(frm: dict[str, Any], chat: dict[str, Any]) -> str | None:
    full = " ".join(p for p in (frm.get("first_name"), frm.get("last_name")) if p).strip()
    return (full or frm.get("username") or chat.get("title") or None)


def _content(msg: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
    """(kind, body, meta) — voice notes, photos, and videos keep their file id so AI can transcribe/analyze them."""
    if msg.get("text"):
        return "text", msg["text"], {}
    if msg.get("voice") or msg.get("audio"):
        v = msg.get("voice") or msg.get("audio")
        return "audio", "", {"file_id": v.get("file_id")}
    if msg.get("photo"):
        photos = msg.get("photo")
        ph = photos[-1] if isinstance(photos, list) and photos and isinstance(photos[-1], dict) else {}
        fid = ph.get("file_id")
        return "image", msg.get("caption") or "[ছবি]", ({"file_id": fid} if fid else {})
    if msg.get("video") or msg.get("video_note"):
        vd = msg.get("video") or msg.get("video_note") or {}
        fid = vd.get("file_id") if isinstance(vd, dict) else None
        return "video", msg.get("caption") or "[ভিডিও]", ({"file_id": fid} if fid else {})
    if msg.get("caption"):
        return "text", msg["caption"], {}
    for tag, word in (("document", "ফাইল"), ("sticker", "স্টিকার")):
        if msg.get(tag):
            return "text", f"[{word}]", {}
    return "text", "", {}


def status_keyboard(cfg: dict[str, Any]) -> dict[str, Any]:
    """Inline keyboard for /status: every status the owner has (custom ones included), then a duration row."""
    rows: list[list[dict[str, str]]] = []
    row: list[dict[str, str]] = []
    for i, s in enumerate(cfg.get("statuses") or []):
        row.append({"text": str(s.get("label") or s.get("key"))[:30], "callback_data": f"s:{i}"})
        if len(row) == 2:
            rows.append(row)
            row = []
    if row:
        rows.append(row)
    rows.append([{"text": label, "callback_data": f"d:{m}"} for m, label in DURATIONS])
    return {"inline_keyboard": rows}


def status_text(cfg: dict[str, Any], now: datetime | None = None) -> str:
    st = brain.current_status(cfg, now)
    c = timectx.time_context(now)
    head = f"এখন {c['weekday_bn']}, {c['day_part_bn']}।"
    if st["key"] == "free":
        body = "আপনার অবস্থা: ফ্রি। সহকারী কাউকে ব্যস্ত বা বিশ্রামে আছেন বলবে না।"
    else:
        body = f"আপনার অবস্থা: {st['label']}।\nকারণ: {SOURCE_BN.get(st['source'], st['source'])}।"
        until = brain._parse_dt((cfg.get("status") or {}).get("until"))
        if st["source"] == "manual" and until:
            body += f"\nশেষ হবে: {until.astimezone(brain.DHAKA):%H:%M}।"
    return f"{head}\n{body}\n\nবদলাতে নিচ থেকে বেছে নিন।"


async def _effective_cfg(db: AsyncSession) -> dict[str, Any]:
    return await presence.apply(db, await wcfg.load_config(db, force=True))


async def _today_text(db: AsyncSession) -> str:
    bn = timectx.bn_num
    waiting = (await db.execute(select(func.count()).select_from(WaContact).where(WaContact.unread > 0, WaContact.state != "done"))).scalar_one()
    urgent = (await db.execute(select(func.count()).select_from(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.priority == 1))).scalar_one()
    open_tasks = (await db.execute(select(func.count()).select_from(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned"))).scalar_one()  # noqa: E712
    nxt = (await db.execute(select(WaTask).where(WaTask.is_done == False, WaTask.source != "abandoned", WaTask.due_at.isnot(None)).order_by(WaTask.due_at.asc()).limit(1))).scalar_one_or_none()  # noqa: E712
    lines = ["আজকের সারসংক্ষেপ", f"জরুরি: {bn(urgent)}টি", f"উত্তরের অপেক্ষায়: {bn(waiting)} জন", f"বাকি কাজ: {bn(open_tasks)}টি"]
    if nxt:
        lines.append(f"পরের প্রতিশ্রুত কাজ: {nxt.title[:80]} ({bn(nxt.due_at.astimezone(brain.DHAKA).strftime('%d/%m %H:%M'))})")
    return "\n".join(lines)


def places_text(cfg: dict[str, Any]) -> str:
    places = timectx.normalize_places(cfg.get("places"))
    if not places:
        return "কোনো জায়গা সংরক্ষিত নেই। জায়গা সংরক্ষণ করলে ফোনের অবস্থান মিললে সহকারী সেটা বলতে পারবে।"
    return "সংরক্ষিত জায়গা\n" + "\n".join(f"• {p['label']} (ব্যাসার্ধ {timectx.bn_num(p['radius_m'])} মিটার)" for p in places)


async def _owner_command(db: AsyncSession, text: str) -> tuple[str, dict[str, Any] | None]:
    """(reply text, optional inline keyboard)."""
    cmd = text.split()[0].split("@")[0].lower()
    if cmd in ("/start", "/help"):
        return HELP, menu_keyboard()
    if cmd == "/stop":  # F-11: same meaning as the app's button and F0
        st = wcfg.automation_state(await wcfg.load_config(db, force=True, scope="app"))
        await wcfg.set_automation(db, "stopped" if st == "stopped" else "drafts")
        return "সব নিজে উত্তর বন্ধ। এখন শুধু খসড়া হবে। আবার চালু করতে /resume", None
    if cmd == "/resume":  # lifts the emergency stop too: "চালু হয়েছে" is now always true
        await wcfg.set_automation(db, "running")
        return "নিজে উত্তর চালু হয়েছে।", None
    if cmd in ("/phones", "/phone", "/fon"):  # F-14: list and revoke signed-in phones (there is no website any more)
        return await phones_text(db)
    if cmd == "/status":
        cfg = await _effective_cfg(db)
        return status_text(cfg), status_keyboard(cfg)
    if cmd == "/today":
        return await _today_text(db), None
    if cmd == "/places":
        return places_text(await wcfg.load_config(db)), None
    if cmd == "/baki":
        rows = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done")
                                 .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(10))).scalars().all()
        if not rows:
            return "কারও উত্তর বাকি নেই।", None
        return "উত্তর বাকি:\n" + "\n".join(
            f"• {c.name or c.phone} — {timectx.bn_num(c.unread)}টি ({CHANNEL_BN.get(c.channel or 'whatsapp', 'অন্য মাধ্যম')})"
            for c in rows), None
    if cmd == "/urgent":
        rows = (await db.execute(select(WaContact).where(WaContact.unread > 0, WaContact.state != "done", WaContact.priority <= 2)
                                 .order_by(WaContact.priority, WaContact.last_message_at.desc()).limit(10))).scalars().all()
        if not rows:
            return "এখন জরুরি কিছু নেই। 🙂", None
        return "🔴 জরুরি:\n" + "\n".join(
            f"• {c.name or c.phone} — {('🔒 ব্যক্তিগত — অ্যাপে দেখুন' if privacy.is_private(c) else (c.need or c.summary or 'দেখে নিন'))[:80]}"
            for c in rows), None
    if cmd == "/drafts":
        drafts = (await db.execute(select(WaMessage, WaContact).join(WaContact, WaContact.id == WaMessage.contact_id)
                                   .where(WaMessage.direction == "out", WaMessage.status == "draft")
                                   .order_by(WaMessage.created_at.desc()).limit(8))).all()
        if not drafts:
            return "অনুমোদনের অপেক্ষায় কোনো খসড়া নেই।", None
        lines = [f"📝 অপেক্ষায় থাকা খসড়া ({timectx.bn_num(len(drafts))}টি):"]
        for m, c in drafts:
            body = "🔒 ব্যক্তিগত — অ্যাপে দেখুন" if privacy.is_private(c) else (m.body or "")[:90]
            lines.append(f"• {c.name or c.phone}: {body}")
        lines.append("\nসব একসাথে পাঠাতে লিখুন “সব খসড়া পাঠাও”, অথবা অ্যাপে একটা একটা দেখে পাঠান।")
        return "\n".join(lines), None
    if cmd in ("/pc", "/pc_screen", "/pc_lock", "/pc_tasks"):  # Phase 3a: the owner's computer
        from app.api.v1.routes import pc_link
        return await pc_link.telegram_command(db, cmd), None
    if cmd == "/abo":
        return await _abo_text(db), None
    if cmd == "/backup":
        ok = False
        try:
            from app.assistant import backup as _backup
            res = await _backup.run(db)
            ok = bool((res or {}).get("ok"))
        except Exception:  # noqa: BLE001
            logger.exception("backup from telegram failed")
        return ("💾 কপি তৈরি করে এখানে পাঠানো হয়েছে।" if ok else "কপি এখন রাখা গেল না — একটু পরে আবার চাপুন।"), None
    return HELP, menu_keyboard()


async def _abo_text(db: AsyncSession) -> str:
    """The latest ABO website news (orders, bookings, payment problems) and whether the shop automation is on."""
    from app.assistant import abo_link
    from app.models.models import Notification
    rows = (await db.execute(select(Notification).where(Notification.type.in_(("abo_alert", "abo_lead", "abo_event")),
                                                        Notification.is_deleted == False)  # noqa: E712
                             .order_by(Notification.created_at.desc()).limit(6))).scalars().all()
    dot = {"red": "🔴", "yellow": "🟡", "green": "🟢"}
    lines = ["🛒 দোকানের খবর",
             "⏸ দোকানের অটোমেশন এখন বন্ধ রাখা আছে।" if await abo_link.is_stopped(db) else "✅ দোকানের অটোমেশন চালু।"]
    if not rows:
        lines.append("এখনো কোনো খবর আসেনি।")
    for n in rows:
        lines.append(f"{dot.get((n.meta or {}).get('color'), '•')} {n.title}")
    return "\n".join(lines)


async def _reply(chat_id: Any, text: str, markup: dict[str, Any] | None) -> None:
    if markup:
        await send_text(chat_id, text, reply_markup=markup)
    else:
        await send_text(chat_id, text)


# ── per-chat "approve in Telegram" ─────────────────────────────────────────────
# A chat whose reply style is "telegram": every new message is sent to the owner's own chat with the bot, with the assistant's
# draft and two buttons (send / discard). Whatever the owner writes as a Telegram *reply* to that card goes to the person instead.

def _engine_keyboard(contact_id: uuid.UUID) -> dict[str, Any]:
    """Per-contact engine switch, shown on every approval card (Phase 5, 2026-12-08)."""
    return {"inline_keyboard": [[{"text": brain.ENGINE_LABELS[e], "callback_data": f"e:{e}:{contact_id}"} for e in ("ai", "rules", "brain")],
                               [{"text": brain.ENGINE_LABELS[e], "callback_data": f"e:{e}:{contact_id}"} for e in ("telegram", "combined")]]}


CARD_TTL_S = 24 * 3600  # an approval card may be acted on for 24 h only; after that the owner uses the app


def _card_digest(contact_id: Any, incoming: WaMessage, draft: WaMessage | None, issued_at: int) -> str:
    """HMAC over exactly what the card approves (ids + stored bodies + issue
    time). Bodies are hashed as stored (sealed for private chats), so the
    digest itself reveals nothing; any later edit to the incoming message or
    the draft, or a forged/backdated timestamp, breaks it."""
    payload = json.dumps({
        "v": 1, "at": int(issued_at), "contact_id": str(contact_id),
        "incoming_id": str(incoming.id), "incoming_body": incoming.body or "",
        "incoming_transcript": incoming.transcript or "",
        "draft_id": str(draft.id) if draft is not None else "",
        "draft_body": (draft.body or "") if draft is not None else "",
    }, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    key = (settings.SECRET_KEY or webhook_secret() or "").encode()
    return hmac.new(key, payload.encode(), hashlib.sha256).hexdigest()


def _card_meta(contact: WaContact, incoming: WaMessage, draft: WaMessage | None,
               issued_at: int | None = None) -> dict[str, Any]:
    at = int(issued_at if issued_at is not None else time.time())
    return {"v": 1, "at": at, "hash": _card_digest(contact.id, incoming, draft, at),
            "contact_id": str(contact.id), "incoming_id": str(incoming.id),
            "draft_id": str(draft.id) if draft is not None else ""}


async def _verify_card(db: AsyncSession, holder: WaMessage, now: float | None = None) -> str | None:
    """None = this card may still be acted on; else the Bangla refusal.
    `holder` is a message carrying the card meta (incoming or draft). A card
    with a Telegram id but no hash/timestamp (sent before this check existed)
    is refused too — it cannot be proven unmutated or fresh."""
    meta = holder.meta or {}
    card = meta.get("tg_card")
    if not isinstance(card, dict):
        return "এই কার্ডটা যাচাই করা যাচ্ছে না (পুরনো কার্ড) — অ্যাপ থেকে উত্তর দিন।" if meta.get("tg_mid") else None
    try:
        issued_at = int(card.get("at") or 0)
        incoming = await db.get(WaMessage, uuid.UUID(str(card.get("incoming_id") or "")))
        draft = await db.get(WaMessage, uuid.UUID(str(card["draft_id"]))) if card.get("draft_id") else None
    except (ValueError, TypeError):
        return "এই কার্ডটা যাচাই করা যাচ্ছে না — অ্যাপ থেকে উত্তর দিন।"
    if incoming is None or (card.get("draft_id") and draft is None):
        return "এই কার্ডের বার্তাটা আর নেই — অ্যাপ থেকে উত্তর দিন।"
    if str(incoming.contact_id) != str(card.get("contact_id") or ""):
        return "কার্ডের তথ্য বদলে গেছে — নিরাপত্তার জন্য পাঠানো হয়নি। অ্যাপ থেকে দেখে উত্তর দিন।"
    expected = _card_digest(incoming.contact_id, incoming, draft, issued_at)
    if not hmac.compare_digest(expected, str(card.get("hash") or "")):
        return "কার্ডের তথ্য বদলে গেছে — নিরাপত্তার জন্য পাঠানো হয়নি। অ্যাপ থেকে দেখে উত্তর দিন।"
    age = (now if now is not None else time.time()) - issued_at
    if issued_at <= 0 or age > CARD_TTL_S or age < -300:
        return "এই কার্ডের মেয়াদ শেষ (২৪ ঘণ্টা) — অ্যাপ থেকে উত্তর দিন।"
    return None


def _card_text(text: str) -> str:
    """Non-private card text, with one-time codes and structured secrets
    (NID / bank card / labelled account) masked before it leaves for Telegram."""
    return privacy.tokenize_structured(privacy.mask_secrets(text or "")[0])[0]


def _approval_keyboard(draft_id: uuid.UUID, contact_id: uuid.UUID | None = None) -> dict[str, Any]:
    rows = [[{"text": "✅ পাঠান", "callback_data": f"a:{draft_id}"},
             {"text": "✏️ ঠিক করে পাঠান", "callback_data": f"w:{draft_id}"},
             {"text": "🗑 বাদ দিন", "callback_data": f"x:{draft_id}"}]]
    if contact_id is not None:
        rows += _engine_keyboard(contact_id)["inline_keyboard"]
    return {"inline_keyboard": rows}


async def send_approval(db: AsyncSession, contact: WaContact, incoming: WaMessage, text: str, draft: WaMessage | None) -> None:
    """Tell the owner on Telegram; never raises (a Telegram hiccup must not lose the message or the draft)."""
    await ensure_loaded(db)
    if not (configured() and owner_id()):
        return
    from app.assistant.channels import label as channel_label  # local: avoids an import cycle
    # Private/family chats: the words (and the draft) never leave for Telegram —
    # the card only says who wrote; the owner reads and approves in the app.
    # The buttons still work: they act on the stored draft, hash-checked.
    private = privacy.is_private(contact)
    who = contact.name or ("ব্যক্তিগত চ্যাট" if private else contact.phone.split(":")[-1])
    shown = "(ভেতরের কথা এখানে নেই, অ্যাপে দেখুন)" if private else _card_text(text or "(লেখা নেই)")[:1500]
    lines = [f"📩 {who} · {channel_label(contact.channel or 'whatsapp')}", shown]
    if draft is not None:
        draft_shown = "(খসড়া অ্যাপে দেখুন)" if private else _card_text(privacy.unseal(draft.body) or "")[:1500]
        lines += ["", "✍ সহকারীর খসড়া উত্তর:", draft_shown]
    else:
        lines += ["", "⚙ এই মানুষের উত্তর দেওয়ার ধরন বদলাতে নিচের বোতাম চাপুন — পরের বার্তা থেকে সেভাবেই উত্তর যাবে।"]
    lines += ["", "↩ এই বার্তার Reply-তে নিজে লিখলে সেটাই ওই মানুষের কাছে যাবে। ✏️ বোতাম চাপলেও Reply-তে ঠিক করা উত্তর লিখুন।"]
    try:
        mid = await send_text(owner_id(), chr(10).join(lines),
                              reply_markup=_approval_keyboard(draft.id, contact.id) if draft is not None else _engine_keyboard(contact.id))
    except SendError as exc:
        # No exc_info: the chained httpx error can carry the bot-token URL.
        logger.warning("telegram approval card failed: %s", type(exc).__name__)
        return
    if mid:
        card = _card_meta(contact, incoming, draft)
        incoming.meta = {**(incoming.meta or {}), "tg_mid": mid, "tg_card": card}
        if draft is not None:
            draft.meta = {**(draft.meta or {}), "tg_mid": mid, "tg_card": card}
        await db.commit()


async def _card_message(db: AsyncSession, tg_mid: Any) -> WaMessage | None:
    """The inbox message an approval card was about (looked up by the card's Telegram message id)."""
    want = str(tg_mid or "")
    if not want:
        return None
    since = datetime.now(timezone.utc) - timedelta(days=7)
    rows = (await db.execute(select(WaMessage).where(WaMessage.created_at >= since, WaMessage.meta.isnot(None))
                             .order_by(WaMessage.created_at.desc()).limit(2000))).scalars().all()
    return next((m for m in rows if str((m.meta or {}).get("tg_mid") or "") == want), None)


async def _owner_reply_from_telegram(db: AsyncSession, chat_id: Any, reply_to: dict[str, Any], text: str) -> None:
    card = await _card_message(db, reply_to.get("message_id"))
    if card is None:
        await _reply(chat_id, "এই বার্তাটা কোন চ্যাটের, খুঁজে পাইনি (৭ দিনের বেশি পুরনো হতে পারে)। অ্যাপ থেকে উত্তর দিন।", None)
        return
    refusal = await _verify_card(db, card)
    if refusal:
        await _reply(chat_id, refusal, None)
        return
    contact = await db.get(WaContact, card.contact_id)
    if contact is None:
        return
    now = datetime.now(timezone.utc)
    # Phase 1: the owner's edited reply IS the learning signal — record the
    # draft → final diff in the example bank BEFORE discarding the draft.
    # (Tier 0 is never stored; family examples are skipped by the recorder.)
    try:
        _cfg = await wcfg.load_config(db)
        _waiting = (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact.id, WaMessage.direction == "out", WaMessage.status == "draft")
                                     .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
        _draft_text = privacy.unseal(_waiting.body) if _waiting and _waiting.body else ""
        _inbound_text = privacy.unseal(card.transcript or card.body) or ""
        await flow.record_owner_correction(db, contact, _inbound_text, _draft_text, text[:4000],
                                           "telegram_edit", category=contact.category or "",
                                           family_ai=bool((_cfg.get("ai") or {}).get("family_ai")))
    except Exception:  # noqa: BLE001 — learning must never block the owner's reply
        logger.warning("telegram edit recording failed")
        await db.rollback()
        contact = await db.get(WaContact, card.contact_id)
        if contact is None:
            return
    # the owner answered: the assistant's waiting draft for this person is no longer needed
    for d in (await db.execute(select(WaMessage).where(WaMessage.contact_id == contact.id, WaMessage.direction == "out", WaMessage.status == "draft"))).scalars().all():
        d.status = "discarded"
    raw_text = text[:4000]
    stored_body = privacy.seal(raw_text) if privacy.is_private(contact) else raw_text
    m = WaMessage(contact_id=contact.id, direction="out", kind="text", body=stored_body, reason="owner", status="queued", send_after=now, meta={"via": "telegram"})
    db.add(m)
    from app.assistant import wa_coexist  # local: wa_coexist → wa_flow → channels (no import cycle)

    contact.unread = 0
    wa_coexist.start_owner_quiet(contact, await wcfg.load_config(db), now)  # #77: short, renewed per owner reply
    await db.commit()
    ok = await flow.deliver(db, m.id)
    await db.refresh(m)
    await _reply(chat_id, ("✅ পাঠানো হয়েছে" if m.status == "sent" else "⏳ ফোন থেকে যাচ্ছে") if ok else f"❌ যায়নি: {m.error or 'কারণ জানা নেই'}", None)


# The owner's plain words to the bot work like the app's "Tell the assistant" (F0): same brain, same auto/manual switch.
_PICK: dict[str, Any] = {"cmd": "", "ids": []}  # the last "which one?" question (in memory; after a restart: just ask again)


def _f0_text(res: dict[str, Any]) -> str:
    lines = [str(res.get("answer") or "")]
    for it in (res.get("items") or [])[:8]:
        lines.append("• " + str(it.get("title") or "") + (f" — {it['subtitle']}" if it.get("subtitle") else ""))
    d = res.get("draft")
    if d:
        lines += ["", f"✉ {d.get('to')}:", str(d.get("body") or "")]
        lines += [f"⚠ {w}" for w in d.get("warnings") or []]
    return chr(10).join(lines)[:3900]


async def owner_f0(db: AsyncSession, chat_id: Any, text: str) -> None:
    """The owner wrote to the bot in his own words: answer from his data; a message to someone follows the F0 switch."""
    from app.assistant import f0

    wcfg.use_scope("app")
    try:
        res = await f0.run(db, text)
    except Exception:  # noqa: BLE001 - the bot must always answer something
        logger.warning("owner F0 via Telegram failed")
        await send_text(chat_id, "এখন কাজটা করা গেল না, একটু পরে আবার লিখুন।")
        return
    markup = None
    if res.get("draft"):
        markup = {"inline_keyboard": [[{"text": "✅ পাঠান", "callback_data": f"a:{res['draft']['id']}"},
                                        {"text": "🗑 পাঠাবেন না", "callback_data": f"x:{res['draft']['id']}"}]]}
    elif res.get("choices"):
        _PICK.update(cmd=text, ids=[c["contact_id"] for c in res["choices"]][:8])
        markup = {"inline_keyboard": [[{"text": str(c["label"])[:40], "callback_data": f"p:{i}"}] for i, c in enumerate(res["choices"][:8])]}
    await send_text(chat_id, _f0_text(res), reply_markup=markup)


async def _approve_from_telegram(db: AsyncSession, draft_id: str, send: bool) -> str:
    try:
        m = await db.get(WaMessage, uuid.UUID(draft_id))
    except ValueError:
        return "বোঝা গেল না"
    if not m or m.direction != "out" or m.status not in ("draft", "failed"):
        return "এটা আর অপেক্ষায় নেই (আগেই পাঠানো বা বাদ দেওয়া হয়েছে)"
    refusal = await _verify_card(db, m)  # approval cards only; an F0 draft (no card meta) is unaffected
    if refusal:
        return refusal
    contact = await db.get(WaContact, m.contact_id)
    # Phase 1: every approval / rejection is a learning signal — record the
    # (inbound → approved reply) pair and the draft→final diff (for ✅ the
    # diff is empty; for 🗑 the pair is stored as a negative example, never
    # reused as a reply template). Tier 0 is never stored.
    try:
        _cfg = await wcfg.load_config(db)
        _inbound = (await db.execute(select(WaMessage).where(WaMessage.contact_id == m.contact_id, WaMessage.direction == "in")
                                     .order_by(WaMessage.created_at.desc()).limit(1))).scalar_one_or_none()
        _inbound_text = privacy.unseal(_inbound.transcript or _inbound.body) if _inbound else ""
        _draft_text = privacy.unseal(m.body) or ""
        if contact is not None:
            # For a rejection the "final" text is the draft itself: it is
            # stored as a NEGATIVE example (never reused as a reply).
            await flow.record_owner_correction(
                db, contact, _inbound_text, _draft_text, _draft_text,
                "telegram_approve" if send else "telegram_reject",
                category=contact.category or "", family_ai=bool((_cfg.get("ai") or {}).get("family_ai")))
    except Exception:  # noqa: BLE001 — learning must never block the approval
        logger.warning("telegram approval recording failed")
        await db.rollback()
        m = await db.get(WaMessage, uuid.UUID(draft_id))
        if not m:
            return "বোঝা গেল না"
    if not send:
        m.status = "discarded"
        await db.commit()
        return "🗑 বাদ দেওয়া হলো"
    if contact and contact.is_blocked:
        return "এই ব্যক্তি ব্লক করা আছেন — পাঠানো হয়নি"
    m.status, m.send_after, m.error = "queued", datetime.now(timezone.utc), None
    await db.commit()
    ok = await flow.deliver(db, m.id)
    await db.refresh(m)
    return ("✅ পাঠানো হয়েছে" if m.status == "sent" else "⏳ ফোন থেকে যাচ্ছে") if ok else f"❌ যায়নি: {m.error or ''}"[:190]


async def phones_text(db: AsyncSession) -> tuple[str, dict[str, Any] | None]:
    """F-14: every phone signed in to the assistant, newest first, each with a revoke button (the owner's own bot only)."""
    from app.models.wa import InboxDevice

    rows = (await db.execute(select(InboxDevice).where(InboxDevice.revoked_at.is_(None))
                             .order_by(InboxDevice.last_seen_at.desc().nullslast()))).scalars().all()
    from app.core.device_auth import is_pc

    rows = [d for d in rows if not is_pc(d)]  # computers are listed under /pc
    if not rows:
        return "কোনো ফোন যুক্ত নেই।", None
    lines, buttons = ["📱 যুক্ত ফোন (বাতিল করলে সেই ফোন আর কিছু দেখতে বা পাঠাতে পারবে না):"], []
    for i, d in enumerate(rows[:10], 1):
        seen = d.last_seen_at.astimezone(brain.DHAKA).strftime("%d/%m %H:%M") if d.last_seen_at else "কখনো না"
        lines.append(f"{brain.bn_digits(i)}. {d.name or 'ফোন'} · শেষ দেখা {brain.bn_digits(seen)}")
        buttons.append([{"text": f"❌ {brain.bn_digits(i)}. {(d.name or 'ফোন')[:20]} বাতিল করুন", "callback_data": f"v:{d.id.hex}"}])
    return "\n".join(lines), {"inline_keyboard": buttons}


async def _device_callback(db: AsyncSession, kind: str, arg: str) -> str:
    """v = ask "sure?", vy = revoke, vn = keep. Revoking is immediate: the phone's token stops working at once."""
    import uuid as _uuid

    from app.models.wa import InboxDevice

    try:
        did = _uuid.UUID(hex=arg)
    except ValueError:
        return "ফোনটি চেনা গেল না"
    dev = await db.get(InboxDevice, did)
    if dev is None or dev.revoked_at is not None:
        return "এই ফোন আগেই বাতিল হয়েছে বা নেই"
    if kind == "vn":
        return "ঠিক আছে, ফোনটি যেমন ছিল তেমনই থাকল"
    if kind == "v":
        return f"নিশ্চিত? “{dev.name or 'ফোন'}” বাতিল করলে সেটি আর সহকারীতে ঢুকতে পারবে না (আবার লগইন করতে হবে)।"
    dev.revoked_at = datetime.now(brain.DHAKA)
    await db.commit()
    logger.info("phone revoked from the owner's Telegram: %s", dev.id)
    return f"✅ “{dev.name or 'ফোন'}” বাতিল করা হলো — এখন থেকে সেটি কিছু দেখতে বা পাঠাতে পারবে না"


async def handle_callback(db: AsyncSession, cb: dict[str, Any]) -> None:
    """A button press. Only the owner is obeyed; anybody else is ignored without even an answer."""
    frm, msg = cb.get("from") or {}, cb.get("message") or {}
    if not is_owner(frm.get("id")):
        return
    chat_id, mid, data = (msg.get("chat") or {}).get("id"), msg.get("message_id"), str(cb.get("data") or "")
    cfg = await wcfg.load_config(db, force=True)
    note = ""
    now = datetime.now(brain.DHAKA)
    kind, _, arg = data.partition(":")
    if kind in ("v", "vy", "vn"):  # F-14 (restoration 2026-12-15): the owner revokes a lost/old phone from his own bot
        note = await _device_callback(db, kind, arg)
        try:
            await answer_callback(str(cb.get("id") or ""), note[:190])
        except SendError:
            pass
        if chat_id is not None and mid is not None:
            try:
                markup = None
                if kind == "v" and note.startswith("নিশ্চিত"):
                    markup = {"inline_keyboard": [[{"text": "✅ হ্যাঁ, বাতিল করুন", "callback_data": f"vy:{arg}"},
                                                   {"text": "❌ না", "callback_data": f"vn:{arg}"}]]}
                await edit_text(chat_id, mid, (msg.get("text") or "")[:3500] + chr(10) * 2 + note, markup)
            except SendError:
                pass
        return
    if kind == "l":  # the owner answers "may this phone sign in?"
        yes, _, short = arg.partition(":")
        decided = phone_login.decide(short, yes == "y")
        note = ("✅ ঢুকতে দেওয়া হলো" if yes == "y" else "❌ বাতিল করা হলো") if decided else "অনুরোধটি আর নেই (মেয়াদ শেষ বা আগেই সিদ্ধান্ত হয়েছে)"
        try:
            await answer_callback(str(cb.get("id") or ""), note[:190])
        except SendError:
            pass
        if chat_id is not None and mid is not None:
            try:
                await edit_text(chat_id, mid, (msg.get("text") or "")[:3800] + chr(10) * 2 + note, None)
            except SendError:
                pass
        return
    if kind == "p":  # the owner picked one person after "which one?"
        ids = _PICK.get("ids") or []
        try:
            await answer_callback(str(cb.get("id") or ""), "")
        except SendError:
            pass
        if arg.isdigit() and int(arg) < len(ids) and _PICK.get("cmd") and chat_id is not None:
            await owner_f0(db, chat_id, f"{_PICK['cmd']} #{ids[int(arg)]}")
        elif chat_id is not None:
            await send_text(chat_id, "তালিকাটা পুরোনো হয়ে গেছে, কথাটা আবার লিখুন।")
        return
    if kind == "e":  # the owner picked this contact's engine from an approval card (Phase 5)
        eng, _, cid = arg.partition(":")
        # No card hash/TTL gate here: that gate protects *sending* unseen text
        # (approve/edit/reply below). An engine pick only sets a per-contact
        # preference, the presser is already verified as the owner above, and
        # gating it broke legacy and >24 h cards for no safety gain.
        note = "বোঝা গেল না"
        if eng in brain.ENGINES:
            try:
                c = await db.get(WaContact, uuid.UUID(cid))
            except ValueError:
                c = None
            if c is not None:
                c.profile = {**(c.profile or {}), "engine": eng}
                await db.commit()
                note = f"✓ উত্তর দেবে: {brain.ENGINE_LABELS[eng]} — পরের বার্তা থেকে এভাবেই উত্তর যাবে"
        try:
            await answer_callback(str(cb.get("id") or ""), note[:190])
        except SendError:
            pass
        if chat_id is not None and mid is not None:
            try:
                await edit_text(chat_id, mid, (msg.get("text") or "")[:3800] + chr(10) * 2 + note, None)
            except SendError:
                pass
        return
    if kind == "w":  # ✏️ edit: the owner replies to the card with the corrected text (recorded as the approved reply)
        try:
            _draft = await db.get(WaMessage, uuid.UUID(arg))
        except ValueError:
            _draft = None
        note = (await _verify_card(db, _draft)) if _draft is not None else "বোঝা গেল না"
        note = note or "✏️ ঠিক করে পাঠাতে চাইলে এই কার্ডের Reply-তে ঠিক করা উত্তর লিখুন — সেটাই ওই মানুষের কাছে যাবে, আর সংশোধনটা শেখা হবে।"
        try:
            await answer_callback(str(cb.get("id") or ""), note[:190])
        except SendError:
            pass
        if chat_id is not None and mid is not None:
            try:
                await edit_text(chat_id, mid, (msg.get("text") or "")[:3800] + chr(10) * 2 + note, None)
            except SendError:
                pass
        return
    if kind in ("a", "x"):  # an approval card: send or discard the assistant's draft
        note = await _approve_from_telegram(db, arg, kind == "a")
        try:
            await answer_callback(str(cb.get("id") or ""), note[:190])
        except SendError:
            pass
        if chat_id is not None and mid is not None:
            try:
                await edit_text(chat_id, mid, (msg.get("text") or "")[:3800] + chr(10) * 2 + note, None)
            except SendError:
                pass
        return
    if kind == "s" and arg.isdigit() and int(arg) < len(cfg.get("statuses") or []):
        s = cfg["statuses"][int(arg)]
        await wcfg.save_config_all(db, {"status": {"key": str(s.get("key") or "free"), "until": None, "custom": ""}})  # F-03: WhatsApp Business too
        note = f"অবস্থা: {s.get('label')}"
    elif kind == "d" and arg.isdigit() and int(arg) in {m for m, _ in DURATIONS}:
        cur = cfg.get("status") or {}
        if cur.get("key", "free") == "free":
            note = "আগে একটি অবস্থা বেছে নিন"
        else:
            await wcfg.save_config_all(db, {"status": {"key": cur["key"], "until": (now + timedelta(minutes=int(arg))).isoformat(timespec="minutes"), "custom": cur.get("custom") or ""}})
            note = "সময় ঠিক করা হলো"
    else:
        return await answer_callback(str(cb.get("id") or ""), "বোঝা গেল না")
    try:
        await answer_callback(str(cb.get("id") or ""), note)
    except SendError:
        pass
    cfg = await _effective_cfg(db)
    if chat_id is not None and mid is not None:
        try:
            await edit_text(chat_id, mid, status_text(cfg), status_keyboard(cfg))
        except SendError:  # e.g. "message is not modified"
            pass


async def owner_media(db: AsyncSession, chat_id: Any, kind: str, file_id: str, caption: str = "") -> None:
    """The owner sent a voice note, photo, or video to @SumonVA_bot: transcribe/analyze with AI and act or suggest a reply."""
    from app.assistant import ai_hub
    from app.assistant import draft_writer as dw

    try:
        mime, raw = await fetch_file(file_id)
        if kind == "audio":
            spoken = (await ai_hub.run(
                db,
                "vision",
                "Transcribe this voice message exactly as spoken in Bangla/Sylheti/English. Output only the spoken words.",
                "Transcribe.",
                images=[(mime, raw)],
                max_tokens=450,
            ) or "").strip()
            if not spoken:
                await send_text(chat_id, "🎤 ভয়েসটি পরিষ্কার বোঝা যায়নি, অনুগ্রহ করে আবার বলুন বা লিখে দিন।")
                return
            await send_text(chat_id, f"🎤 আপনার কথা: “{spoken}”")
            await owner_f0(db, chat_id, spoken)
            return
        label = "ভিডিও" if kind == "video" else "ছবি"
        sys_p = (
            "You are Sumon's personal assistant. Analyze this image or video in simple, natural Bangla (3-5 lines): "
            "what is shown, any visible text/money/date/number, and what action or reply is needed. Never invent details."
        )
        summary = (await ai_hub.run(
            db,
            "vision",
            sys_p,
            f"{label}. {caption}".strip(),
            images=[(mime, raw)],
            max_tokens=600,
        ) or "").strip()
        pat = dw.read_pattern(f"{caption} {summary}")
        suggested = dw.rule_draft(pat, "bn", "আপনি", False, 0)
        out = f"🔍 {label} বিশ্লেষণ ({pat.label}):\n{summary}\n\n✍ প্রস্তাবিত কৌশলী উত্তর:\n{suggested}"
        await send_text(chat_id, out[:3900])
    except Exception:  # noqa: BLE001
        logger.warning("owner media analysis via Telegram failed")
        await send_text(chat_id, "এই ফাইলটি এখন বিশ্লেষণ করা গেল না, একটু পরে আবার চেষ্টা করুন।")


async def handle_update(db: AsyncSession, update: dict[str, Any]) -> list[uuid.UUID]:
    """Process one Telegram update. Returns the ids of new inbound messages for the brain to answer."""
    await ensure_loaded(db)
    if update.get("callback_query"):
        await handle_callback(db, update["callback_query"])
        return []
    business = update.get("business_message")
    msg = update.get("message") or business
    if not msg:
        return []
    chat, frm = msg.get("chat") or {}, msg.get("from") or {}
    chat_id, uid = chat.get("id"), frm.get("id")
    text = (msg.get("text") or "").strip()
    bc = (business or {}).get("business_connection_id")

    if business is None:  # a direct chat with the bot
        if text.startswith("/id"):
            await send_text(chat_id, f"আপনার Telegram আইডি: {uid}")
            return []
        if is_owner(uid):
            if text in MENU_TEXT:  # a tap on the Bangla button menu
                text = MENU_TEXT[text]
            if text.startswith("/"):
                reply, markup = await _owner_command(db, text)
                await _reply(chat_id, reply, markup)
            elif text and msg.get("reply_to_message"):  # the owner answered an approval card: send his words to that person
                await _owner_reply_from_telegram(db, chat_id, msg["reply_to_message"], text)
            elif text:  # his own words: the bot is the same assistant as F0 in the app
                await owner_f0(db, chat_id, text)
            else:
                mkind, mbody, mmeta = _content(msg)
                if mkind in ("audio", "image", "video") and mmeta.get("file_id"):
                    await owner_media(db, chat_id, mkind, str(mmeta["file_id"]), mbody if mbody not in ("[ছবি]", "[ভিডিও]") else "")
            return []  # the owner's own chat with the bot is the control room, never a customer thread
        if text.startswith("/"):  # a stranger's slash command is never a command; /start from a customer is just a hello
            if text.split()[0].split("@")[0].lower() == "/start":
                await send_text(chat_id, greeting())
            return []
    elif is_owner(uid):  # the owner answered a customer himself on his own account → the assistant steps back
        contact = (await db.execute(select(WaContact).where(WaContact.phone == f"{KEY}{chat_id}"))).scalar_one_or_none()
        if contact:
            now = datetime.now(timezone.utc)
            cfg = await wcfg.load_config(db)
            stored_tg_self = privacy.seal((text or "")[:4000]) if privacy.is_private(contact) else (text or "")[:4000]
            db.add(WaMessage(contact_id=contact.id, direction="out", channel="telegram", kind="text", body=stored_tg_self,
                             status="sent", reason="owner", sent_at=now))
            from app.assistant import wa_coexist  # local: no import cycle

            contact.unread = 0
            wa_coexist.start_owner_quiet(contact, cfg, now)  # #77: short, renewed per owner reply
            contact.last_outbound_at = contact.last_message_at = now
        return []

    kind, body, meta = _content(msg)
    if not (body or kind == "audio") or chat_id is None:
        return []
    if business is not None and not await business_connection_is_owners(db, bc):
        return []  # someone else's Telegram Business account linked to this bot: never stored, never answered
    if bc:
        meta = {**meta, "bc": bc}
    at = datetime.fromtimestamp(int(msg.get("date") or datetime.now(timezone.utc).timestamp()), tz=timezone.utc)
    mid = await ingest(db, channel="telegram", key=f"{KEY}{chat_id}", name=_name(frm, chat), body=body,
                       ext_id=f"{chat_id}:{msg.get('message_id')}", kind=kind, meta=meta, at=at)
    return [mid] if mid else []


_BC_OK: dict[str, bool] = {}  # business_connection_id → belongs to the owner (asked once per id, then remembered)


async def business_connection_is_owners(db: AsyncSession, bc: str | None) -> bool:
    """Security (audit 2026-12-16): any Telegram Premium user could link their OWN Business account to this bot. Only the
    owner's connection is served: Telegram is asked once who owns the connection id, and the answer is remembered."""
    if not bc:
        return False
    if bc in _BC_OK:
        return _BC_OK[bc]
    known = await flow._get_val(db, "tg_bc_owner_ids")
    if bc in (known or "").split(","):
        _BC_OK[bc] = True
        return True
    try:
        res = (await _call("getBusinessConnection", {"business_connection_id": bc})).get("result") or {}
        ok = is_owner(((res.get("user") or {}).get("id")))
    except Exception:  # noqa: BLE001 — cannot ask now: do not serve it this time, ask again next time
        return False
    _BC_OK[bc] = ok
    if ok:
        await flow._set_val(db, "tg_bc_owner_ids", ",".join([x for x in (known or "").split(",") if x][-9:] + [bc]))
    return ok


async def business_id_for(db: AsyncSession, contact: WaContact) -> str | None:
    """The Business connection the person last wrote through (needed to answer inside the owner's own chat)."""
    row = (await db.execute(select(WaMessage.meta).where(WaMessage.contact_id == contact.id, WaMessage.direction == "in")
                            .order_by(WaMessage.created_at.desc()).limit(1))).first()
    return ((row[0] or {}).get("bc") if row else None) or None
