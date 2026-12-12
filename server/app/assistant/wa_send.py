"""Talking to Meta's WhatsApp Cloud API: send a text, fetch a voice note, check the connection, verify webhooks."""
from __future__ import annotations

import hashlib
import hmac
from typing import Any

import httpx

GRAPH = "https://graph.facebook.com"
MAX_MEDIA = 18 * 1024 * 1024  # allow WhatsApp voice notes, photos, PDFs, and short videos up to 18 MB
_MEDIA_CHUNK = 64 * 1024  # fetch_media streams in chunks so an oversize body is aborted, not buffered whole


class SendError(Exception):
    def __init__(
        self,
        message: str,
        *,
        code: int | None = None,
        subcode: int | None = None,
        retryable: bool = False,
        details: str = "",
    ) -> None:
        super().__init__(message)
        self.code = code
        self.subcode = subcode
        self.retryable = retryable
        self.details = details


def _ver(creds: dict[str, str]) -> str:
    v = (creds.get("graph_version") or "v26.0").strip()
    return v if v.startswith("v") else f"v{v}"


def ready(creds: dict[str, str]) -> bool:
    return bool(creds.get("token") and creds.get("phone_number_id"))


def verify_signature(app_secret: str, raw: bytes, header: str | None) -> bool:
    """Meta signs every webhook with the app secret: `X-Hub-Signature-256: sha256=<hex>`."""
    if not app_secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header[7:])


def _why(r: httpx.Response) -> str:
    try:
        err = (r.json().get("error") or {})
        return f"{r.status_code} {err.get('message', '')}"[:280]
    except Exception:  # noqa: BLE001
        return f"{r.status_code}"


async def send_text(creds: dict[str, str], to: str, body: str) -> str:
    """Returns the WhatsApp message id; raises SendError with a short reason."""
    if not ready(creds):
        raise SendError("Meta সংযোগ এখনও বসানো হয়নি")
    url = f"{GRAPH}/{_ver(creds)}/{creds['phone_number_id']}/messages"
    payload = {"messaging_product": "whatsapp", "to": to, "type": "text", "text": {"body": body[:3800], "preview_url": False}}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=6.0)) as client:
            r = await client.post(url, json=payload, headers={"Authorization": f"Bearer {creds['token']}"})
    except httpx.HTTPError as exc:
        raise SendError(f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}", retryable=True) from exc
    if r.status_code != 200:
        err = _err(r)
        raise SendError(
            send_reason(err),
            code=err.get("code"),
            subcode=err.get("subcode"),
            retryable=is_retryable_error(err),
            details=str(err.get("details") or ""),
        )
    return ((r.json().get("messages") or [{}])[0]).get("id") or ""


async def mark_read_and_typing(creds: dict[str, str], message_id: str, typing: bool = True) -> bool:
    """Send blue-tick read receipt and optional native WhatsApp 'typing...' indicator (best-effort)."""
    if not (ready(creds) and message_id):
        return False
    url = f"{GRAPH}/{_ver(creds)}/{creds['phone_number_id']}/messages"
    payload: dict[str, Any] = {"messaging_product": "whatsapp", "status": "read", "message_id": message_id}
    if typing:
        payload["typing_indicator"] = {"type": "text"}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(6.0, connect=3.0)) as client:
            r = await client.post(url, json=payload, headers={"Authorization": f"Bearer {creds['token']}"})
            return r.status_code == 200
    except httpx.HTTPError:
        return False


async def send_reaction(creds: dict[str, str], to: str, message_id: str, emoji: str) -> str:
    """React to a specific WhatsApp message with an emoji (e.g. 👍, ❤️, 👀, ✅, 🤲)."""
    if not (ready(creds) and to and message_id and emoji):
        return ""
    url = f"{GRAPH}/{_ver(creds)}/{creds['phone_number_id']}/messages"
    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": to,
        "type": "reaction",
        "reaction": {"message_id": message_id, "emoji": emoji},
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=4.0)) as client:
            r = await client.post(url, json=payload, headers={"Authorization": f"Bearer {creds['token']}"})
        if r.status_code == 200:
            return ((r.json().get("messages") or [{}])[0]).get("id") or ""
    except httpx.HTTPError:
        pass
    return ""


async def upload_media(creds: dict[str, str], data: bytes, mime: str, filename: str = "voice.ogg") -> str:
    """Upload audio/media bytes to Meta Cloud API and return media_id."""
    if not ready(creds):
        raise SendError("Meta সংযোগ নেই")
    url = f"{GRAPH}/{_ver(creds)}/{creds['phone_number_id']}/media"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=6.0)) as client:
            r = await client.post(
                url,
                data={"messaging_product": "whatsapp", "type": mime},
                files={"file": (filename, data, mime)},
                headers={"Authorization": f"Bearer {creds['token']}"},
            )
    except httpx.HTTPError as exc:
        raise SendError(f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}", retryable=True) from exc
    if r.status_code != 200:
        err = _err(r)
        raise SendError(
            send_reason(err),
            code=err.get("code"),
            subcode=err.get("subcode"),
            retryable=is_retryable_error(err),
            details=str(err.get("details") or ""),
        )
    return str(r.json().get("id") or "")


async def send_audio(creds: dict[str, str], to: str, media_id: str, *, voice: bool = False) -> str:
    """Send a WhatsApp audio message by uploaded media_id.

    ``voice=True`` adds Meta's ``"voice": true`` flag so the message renders
    as a native voice-note bubble. Pass it ONLY for a true voice note
    (mono Ogg/Opus); a regular audio file / MP3 fallback must leave it off,
    otherwise Meta can reject the message or misrender it. The default
    omits the flag entirely, preserving the exact payload existing callers
    have always sent (backward compatible).
    """
    if not (ready(creds) and to and media_id):
        raise SendError("অডিও পাঠানো যায়নি")
    url = f"{GRAPH}/{_ver(creds)}/{creds['phone_number_id']}/messages"
    audio: dict[str, Any] = {"id": media_id}
    if voice:
        audio["voice"] = True
    payload = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to, "type": "audio", "audio": audio}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=6.0)) as client:
            r = await client.post(url, json=payload, headers={"Authorization": f"Bearer {creds['token']}"})
    except httpx.HTTPError as exc:
        raise SendError(f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}", retryable=True) from exc
    if r.status_code != 200:
        err = _err(r)
        raise SendError(
            send_reason(err),
            code=err.get("code"),
            subcode=err.get("subcode"),
            retryable=is_retryable_error(err),
            details=str(err.get("details") or ""),
        )
    return ((r.json().get("messages") or [{}])[0]).get("id") or ""


SEND_REASONS = {  # Meta's sending error codes → what the owner should do
    190: "চাবির মেয়াদ শেষ বা ভুল — System user-এর স্থায়ী চাবি বানিয়ে বসান",
    130429: "Meta কিছুক্ষণের জন্য পাঠানো সীমিত করেছে — একটু পরে আবার চেষ্টা করুন",
    131000: "Meta-তে সাময়িক ত্রুটি হয়েছে — একটু পরে নিজে থেকেই আবার চেষ্টা হবে",
    131005: "Meta এই চাবিকে বার্তা পাঠাতে দিচ্ছে না (অনুমতি নেই) — System user-এর স্থায়ী চাবি বানান, তাতে অ্যাপ ও এই WhatsApp অ্যাকাউন্ট যোগ করে দুটি অনুমতি দিন",
    131016: "Meta WhatsApp সেবা সাময়িকভাবে ব্যস্ত — একটু পরে নিজে থেকেই আবার চেষ্টা হবে",
    131026: "নম্বরটি WhatsApp-এ নেই বা বার্তা নিতে পারছে না",
    131030: "এই নম্বর পরীক্ষার নম্বরের প্রাপক-তালিকায় নেই — Meta-র API Setup পাতায় নম্বরটি যোগ করুন",
    131047: "২৪ ঘণ্টা পার — ব্যক্তি আবার লিখলে তবে উত্তর দেওয়া যাবে",
    131048: "Meta স্প্যাম সীমাবদ্ধতার কারণে সাময়িকভাবে পাঠানো থামিয়েছে — একটু বিরতি দিয়ে চেষ্টা করুন",
    131051: "এই ধরনের বার্তা Meta সমর্থন করছে না — সাধারণ টেক্সট হিসেবে পাঠান",
    131056: "একই ব্যক্তিকে খুব দ্রুত পরপর বার্তা গেছে — কয়েক সেকেন্ড পরে নিজে নিজে আবার চেষ্টা হয়",
    135000: "Meta বার্তাটি গ্রহণ করেনি (Generic user error #135000) — বার্তার লেখা/লিঙ্ক/ফরম্যাট বা Meta অ্যাকাউন্টের অবস্থা যাচাই করুন",
    1350000: "Meta বার্তাটি গ্রহণ করেনি (Generic user error #1350000) — বার্তার লেখা/লিঙ্ক/ফরম্যাট বা Meta অ্যাকাউন্টের অবস্থা যাচাই করুন",
}

RETRYABLE_META_CODES = {130429, 131000, 131016, 131056, 135000, 1350000}


def is_retryable_error(err: dict[str, Any] | str) -> bool:
    """Classify transient Meta/network errors vs permanent auth/recipient/window failures."""
    if isinstance(err, dict):
        code = err.get("code")
        status = int(err.get("status") or 0)
        if code in RETRYABLE_META_CODES:
            return True
        if status == 0 or status >= 500 or status == 429:
            return True
        return False
    text = str(err or "")
    return any(tok in text for tok in ("#131056", "#130429", "#131016", "#131000", "#135000", "#1350000", "নেটওয়ার্ক ত্রুটি"))


def send_reason(err: dict[str, Any]) -> str:
    """Plain Bangla reason + Meta's own diagnostic details, so a failed reply always says what to do."""
    code = err.get("code")
    subcode = err.get("subcode")
    details = str(err.get("details") or "").strip()
    head = SEND_REASONS.get(code) or ("চাবির মেয়াদ শেষ — নতুন স্থায়ী চাবি বসান" if err.get("status") == 401 else "Meta বার্তাটি নেয়নি")
    meta_parts = [f"#{code}" if code is not None else ""]
    if subcode:
        meta_parts.append(f"sub:{subcode}")
    msg = str(err.get("message") or "").strip()
    if msg:
        meta_parts.append(msg)
    if details and details.lower() not in msg.lower():
        meta_parts.append(details)
    meta_str = " ".join(p for p in meta_parts if p).strip()
    return f"{head} (Meta: {meta_str})"[:290]


def _media_why(r: httpx.Response) -> str:
    """Bangla reason for a failed media download. Meta's raw error text is
    NEVER shown to the owner (old media ids return a long English "Object
    with ID ... does not exist" that used to land in a toast)."""
    if r.status_code in (400, 404):
        return "ছবিটি আর পাওয়া যাচ্ছে না"  # old media id: expired or deleted on Meta's side
    if r.status_code in (401, 403):
        return "Meta সংযোগের অনুমতি নেই — চাবি দেখুন"
    return "ছবি-ভিডিও ডাউনলোড হয়নি"


async def fetch_media(creds: dict[str, str], media_id: str) -> tuple[str, bytes]:
    """Download a voice note/photo. Capped at 18 MB (MAX_MEDIA).

    The body is streamed and the cap is enforced as bytes arrive (plus the
    declared ``file_size``/``Content-Length`` up front), so a missing or
    lying size header can never make the server buffer an unbounded file
    before the check runs.
    """
    if not ready(creds):
        raise SendError("Meta সংযোগ নেই")
    headers = {"Authorization": f"Bearer {creds['token']}"}
    info: dict[str, Any] = {}
    data = b""
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(25.0, connect=6.0)) as client:
            meta = await client.get(f"{GRAPH}/{_ver(creds)}/{media_id}", headers=headers)
            if meta.status_code != 200:
                raise SendError(_media_why(meta), retryable=meta.status_code == 429 or meta.status_code >= 500)
            try:
                parsed = meta.json()
            except Exception:  # noqa: BLE001 — a non-JSON meta body is a download failure, not a crash
                parsed = None
            if not isinstance(parsed, dict) or not parsed.get("url"):
                raise SendError("ছবি-ভিডিও ডাউনলোড হয়নি")
            info = parsed
            try:
                declared = int(info.get("file_size") or 0)
            except (TypeError, ValueError):
                declared = 0
            if declared > MAX_MEDIA:
                raise SendError("ফাইল অনেক বড়")
            async with client.stream("GET", str(info["url"]), headers=headers) as r:
                if r.status_code != 200:
                    raise SendError(_media_why(r), retryable=r.status_code == 429 or r.status_code >= 500)
                try:
                    content_length = int(r.headers.get("content-length") or 0)
                except (TypeError, ValueError):
                    content_length = 0
                if content_length > MAX_MEDIA:
                    raise SendError("ফাইল অনেক বড়")
                chunks: list[bytes] = []
                total = 0
                async for chunk in r.aiter_bytes(_MEDIA_CHUNK):
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > MAX_MEDIA:
                        # Abort mid-stream: leaving the stream context closes
                        # the response instead of downloading the rest.
                        raise SendError("ফাইল অনেক বড়")
                    chunks.append(chunk)
                data = b"".join(chunks)
    except httpx.HTTPError as exc:
        raise SendError(f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}", retryable=True) from exc
    mime = str(info.get("mime_type") or "audio/ogg").split(";")[0]
    return mime, data


async def check(creds: dict[str, str]) -> dict[str, Any]:
    """Ask Meta about the phone number id — proves the id and token work together and checks Coexistence vs Cloud API."""
    if not ready(creds):
        return {"ok": False, "message": "প্রথমে নম্বরের আইডি আর গোপন চাবি বসান"}
    url = f"{GRAPH}/{_ver(creds)}/{creds['phone_number_id']}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=6.0)) as client:
            r = await client.get(
                url,
                params={"fields": "display_phone_number,verified_name,quality_rating,is_on_biz_app,platform_type"},
                headers={"Authorization": f"Bearer {creds['token']}"},
            )
    except httpx.HTTPError as exc:
        return {"ok": False, "message": f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}"}
    if r.status_code != 200:
        return {"ok": False, "message": f"Meta বলছে: {_why(r)}"}
    d = r.json()
    on_biz = d.get("is_on_biz_app") is True
    ptype = str(d.get("platform_type") or "")
    real_coexist = on_biz and ptype == "CLOUD_API"
    warn = (
        ""
        if real_coexist
        else (
            "সতর্কতা: নম্বরটি শুধু ফোনের WhatsApp অ্যাপে যুক্ত আছে, এখনো WhatsApp Business চালু হয়নি — তাই সহকারীর সিস্টেমে বার্তা আসবে না!"
            if on_biz
            else "সতর্কতা: এটি শুধু WhatsApp Business সংযোগ / পরীক্ষার নম্বর — ফোনের WhatsApp Business অ্যাপের সাথে WhatsApp Business সংযোগ যুক্ত নেই!"
        )
    )
    return {
        "ok": True,
        "message": "আসল WhatsApp Business সংযোগ ঠিক আছে" if real_coexist else "সংযোগ আছে, তবে WhatsApp Business সংযোগ চালু নয়",
        "number": d.get("display_phone_number"),
        "name": d.get("verified_name"),
        "quality": d.get("quality_rating"),
        "is_on_biz_app": real_coexist,
        "platform_type": ptype,
        "connection_type": "coexistence" if real_coexist else "cloud_api",
        "coexistence_warning": warn,
    }


async def exchange_es_code(app_id: str, app_secret: str, code: str, ver: str = "v26.0") -> str | None:
    """Exchange Meta Embedded Signup OAuth code for a business token (best-effort)."""
    if not (app_id and app_secret and code):
        return None
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=6.0)) as client:
            r = await client.get(
                f"{GRAPH}/{ver}/oauth/access_token",
                params={"client_id": app_id, "client_secret": app_secret, "code": code},
            )
        if r.status_code == 200:
            return str(r.json().get("access_token") or "") or None
    except httpx.HTTPError:
        return None
    return None


async def trigger_coexistence_sync(creds: dict[str, str]) -> dict[str, Any]:
    """Trigger Meta Coexistence one-time contact sync ('smb_app_state_sync') and 180-day chat history sync ('history').

    Note: Meta only allows calling POST /{phone_number_id}/smb_app_data once within 24h of QR onboarding.
    After initial onboarding is complete, Meta returns (#135000) Generic user error on /smb_app_data while
    continuing to stream live chats & contacts automatically via webhooks. We verify live phone status via
    check(creds) so the owner gets a clear, accurate Bangla confirmation instead of a raw #135000 error.
    """
    if not ready(creds):
        return {"ok": False, "message": "আগে নম্বরের আইডি ও গোপন চাবি সংরক্ষণ করুন"}
    pid = creds["phone_number_id"]
    c_ok, c_res = await graph_post(creds, f"{pid}/smb_app_data", {"messaging_product": "whatsapp", "sync_type": "smb_app_state_sync"})
    h_ok, h_res = await graph_post(creds, f"{pid}/smb_app_data", {"messaging_product": "whatsapp", "sync_type": "history"})
    ok = c_ok or h_ok
    already_synced = False
    if c_ok and h_ok:
        msg = "ফোনের পরিচিতজন ও পুরোনো চ্যাট মিলিয়ে নেওয়ার নির্দেশ Meta-কে পাঠানো হয়েছে — কয়েক মিনিটের মধ্যে বার্তার বাক্সে চলে আসবে"
    elif h_ok:
        msg = "পুরোনো চ্যাট মিলিয়ে নেওয়া শুরু হয়েছে (পরিচিতজন মিলিয়ে নেওয়া আগেই সম্পন্ন হয়েছে)"
    elif c_ok:
        msg = "ফোনের পরিচিতজন মিলিয়ে নেওয়া শুরু হয়েছে (পুরোনো চ্যাট মিলিয়ে নেওয়া আগেই সম্পন্ন হয়েছে)"
    else:
        h_err = h_res.get("error") or {}
        c_err = c_res.get("error") or {}
        h_code = h_err.get("code")
        c_code = c_err.get("code")
        err_msg = str(h_err.get("message") or c_err.get("message") or "")
        is_135k = (
            h_code in (135000, 1350000)
            or c_code in (135000, 1350000)
            or "135000" in err_msg
            or "generic user error" in err_msg.lower()
        )
        chk = await check(creds)
        if is_135k and chk.get("ok"):
            ok = True
            already_synced = True
            num = chk.get("number") or "ফোনের WhatsApp"
            msg = f"ফোনের WhatsApp সংযোগ সচল আছে ({num}) — শুরুর এককালীন পুরোনো চ্যাট মিলিয়ে নেওয়া আগেই সম্পন্ন হয়েছে। এখন ফোনের নতুন সব চ্যাট ও পরিচিতজন স্বয়ংক্রিয়ভাবে রিয়েল-টাইমে যুক্ত হচ্ছে।"
        elif chk.get("ok"):
            ok = True
            already_synced = True
            msg = "ফোনের চ্যাট ও পরিচিতজন মিলিয়ে নেওয়া ইতিমধ্যে সক্রিয় আছে — নতুন বার্তা স্বয়ংক্রিয়ভাবে বার্তার বাক্সে আসছে।"
        else:
            msg = chk.get("message") or f"Meta সংযোগ যাচাই করুন: {send_reason(h_err or c_err)}"
    return {
        "ok": ok,
        "already_synced": already_synced,
        "contacts_ok": c_ok,
        "history_ok": h_ok,
        "contacts": c_res,
        "history": h_res,
        "message": msg,
    }


# ── read-only checks used by the setup health panel ────────────────────────────────

def _err(r: httpx.Response) -> dict[str, Any]:
    try:
        e = r.json().get("error") or {}
    except Exception:  # noqa: BLE001
        e = {}
    err_data = e.get("error_data") if isinstance(e.get("error_data"), dict) else {}
    return {
        "status": r.status_code,
        "code": e.get("code"),
        "subcode": e.get("error_subcode"),
        "type": str(e.get("type") or "")[:60],
        "details": str(err_data.get("details") or "")[:200],
        "fbtrace_id": str(e.get("fbtrace_id") or "")[:64],
        "message": str(e.get("message") or "")[:300],
    }


async def graph_get(creds: dict[str, str], path: str, params: dict[str, str] | None = None, token: str | None = None) -> tuple[bool, dict[str, Any]]:
    """GET on the Graph API. Returns (ok, json) or (False, {"error": {...}}). Never raises."""
    url = f"{GRAPH}/{_ver(creds)}/{path.lstrip('/')}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=6.0)) as client:
            r = await client.get(url, params=params or {}, headers={"Authorization": f"Bearer {token or creds.get('token', '')}"})
    except httpx.HTTPError as exc:
        return False, {"error": {"status": 0, "code": None, "subcode": None, "message": f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}"}}
    if r.status_code != 200:
        return False, {"error": _err(r)}
    return True, r.json()


async def graph_post(creds: dict[str, str], path: str, data: dict[str, Any]) -> tuple[bool, dict[str, Any]]:
    """POST to the Graph API (used only for the owner's own "connect webhook" button). Never raises."""
    url = f"{GRAPH}/{_ver(creds)}/{path.lstrip('/')}"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=6.0)) as client:
            r = await client.post(url, json=data, headers={"Authorization": f"Bearer {creds.get('token', '')}"})
    except httpx.HTTPError as exc:
        return False, {"error": {"status": 0, "code": None, "subcode": None, "message": f"নেটওয়ার্ক ত্রুটি: {type(exc).__name__}"}}
    if r.status_code != 200:
        return False, {"error": _err(r)}
    return True, r.json()


def explain(err: dict[str, Any]) -> str:
    """Meta's error in plain Bangla (the raw Meta text is always shown next to it)."""
    code, status, msg = err.get("code"), err.get("status"), (err.get("message") or "").lower()
    if status == 0:
        return "সহকারীর সিস্টেম থেকে Meta-র সঙ্গে যোগাযোগ করা যায়নি। একটু পরে আবার চেষ্টা করুন।"
    if code == 190 or ("access token" in msg and ("expired" in msg or "invalid" in msg or "parse" in msg)):
        return "গোপন চাবি ভুল বা মেয়াদ শেষ। নতুন স্থায়ী চাবি বানিয়ে বসান।"
    if code in (10, 200, 299) or "permission" in msg:
        return "চাবির অনুমতি কম। চাবি বানানোর সময় whatsapp_business_messaging ও whatsapp_business_management দুটোই টিক দিতে হবে, আর অ্যাপটি System user-এর অ্যাসেটে যোগ থাকতে হবে।"
    if code == 100 or "does not exist" in msg or "unsupported get" in msg:
        return "নম্বরের আইডি ভুল, অথবা এই চাবি ওই নম্বর দেখার অধিকার রাখে না। ID আবার কপি করুন এবং System user-কে WhatsApp অ্যাকাউন্ট যোগ করুন।"
    if code in (4, 17, 32, 613, 80007) or status == 429:
        return "Meta কিছুক্ষণের জন্য অনুরোধ সীমিত করেছে। ১০ মিনিট পরে আবার চেষ্টা করুন।"
    return "Meta একটি সমস্যা জানিয়েছে। নিচের Meta-র লেখাটি দেখুন।"
