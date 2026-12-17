"""Keep WhatsApp voice notes, photos, videos and files on Cloudinary, so they still play after Meta's 7-day expiry.

Owner decision 2026-12-14 ("Cloudinary করুন"). Files are uploaded as type "authenticated": a stored file can never be
opened by a guessed or shared link, only through a URL this server signs with the API secret. Only the server
(the owner's own phone, through /admin/wa/coex/media) reads them back. Never raises: storing is a bonus, the message
itself is already saved.
"""
from __future__ import annotations

import base64
import hashlib
import re
import time
from typing import Any

import httpx

from app.core.config import settings

FOLDER = "sumon_va"
FAMILY_FOLDER = "sumon_va_family"
# Cloudinary free plan per-file limits: image/raw 10 MB, video (audio counts as video) 100 MB. Ours stay well under.
_CAP = {"image": 10 * 1024 * 1024, "raw": 10 * 1024 * 1024, "video": 40 * 1024 * 1024}


def family_configured() -> bool:
    return bool(
        getattr(settings, "FAMILY_CLOUDINARY_CLOUD_NAME", "")
        and getattr(settings, "FAMILY_CLOUDINARY_API_KEY", "")
        and getattr(settings, "FAMILY_CLOUDINARY_API_SECRET", "")
    )


def configured(*, is_family: bool = False) -> bool:
    if is_family and family_configured():
        return True
    return bool(settings.CLOUDINARY_CLOUD_NAME and settings.CLOUDINARY_API_KEY and settings.CLOUDINARY_API_SECRET)


def _creds(*, is_family: bool = False) -> tuple[str, str, str]:
    if is_family and family_configured():
        return (
            settings.FAMILY_CLOUDINARY_CLOUD_NAME,
            settings.FAMILY_CLOUDINARY_API_KEY,
            settings.FAMILY_CLOUDINARY_API_SECRET,
        )
    return (
        settings.CLOUDINARY_CLOUD_NAME,
        settings.CLOUDINARY_API_KEY,
        settings.CLOUDINARY_API_SECRET,
    )


def resource_type(mime: str) -> str:
    m = (mime or "").lower()
    if m.startswith("image/"):
        return "image"
    if m.startswith(("audio/", "video/")):
        return "video"  # Cloudinary keeps audio under "video"
    return "raw"


def public_id_for(media_id: str, *, is_family: bool = False) -> str:
    folder = FAMILY_FOLDER if is_family else FOLDER
    return f"{folder}/{re.sub(r'[^A-Za-z0-9_-]', '_', str(media_id or ''))[:120]}"


def sign(params: dict[str, Any], secret: str) -> str:
    """Cloudinary API signature: sorted `k=v` pairs joined by '&', the secret appended, SHA-1 hex."""
    to_sign = "&".join(f"{k}={params[k]}" for k in sorted(params) if params[k] not in (None, ""))
    return hashlib.sha1((to_sign + secret).encode("utf-8")).hexdigest()  # noqa: S324 - Cloudinary's required scheme


async def upload(raw: bytes, mime: str, media_id: str, *, is_family: bool = False) -> dict[str, Any] | None:
    """Store the bytes; returns what is needed to read them back, or None (not set up / too big / failed)."""
    if not configured(is_family=is_family) or not raw or not media_id:
        return None
    rt = resource_type(mime)
    if len(raw) > _CAP[rt]:
        return None
    cloud_name, api_key, api_secret = _creds(is_family=is_family)
    params = {
        "public_id": public_id_for(media_id, is_family=is_family),
        "timestamp": int(time.time()),
        "type": "authenticated",
        "overwrite": "false",
    }
    data = {**{k: str(v) for k, v in params.items()}, "api_key": api_key,
            "signature": sign(params, api_secret)}
    url = f"https://api.cloudinary.com/v1_1/{cloud_name}/{rt}/upload"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=8.0)) as client:
            r = await client.post(url, data=data, files={"file": ("media", raw, mime or "application/octet-stream")})
        if r.status_code != 200:
            return None
        j = r.json()
    except Exception:  # noqa: BLE001 - storage is a bonus; the message is already saved
        return None
    if not isinstance(j, dict) or not j.get("public_id"):
        return None
    out: dict[str, Any] = {
        "pid": str(j["public_id"]),
        "rt": str(j.get("resource_type") or rt),
        "fmt": str(j.get("format") or ""),
        "ver": str(j.get("version") or ""),
        "mime": mime or "",
        "at": int(time.time()),
    }
    if is_family:
        out["vault"] = "family"
        if family_configured():
            out["dedicated_cloud"] = True
    return out


def delivery_url(arc: dict[str, Any]) -> str:
    """Signed URL for an "authenticated" file: s--<8 chars of base64url(SHA-1(path + secret))>--."""
    is_fam = isinstance(arc, dict) and arc.get("vault") == "family" and bool(arc.get("dedicated_cloud") or family_configured())
    cloud_name, _api_key, api_secret = _creds(is_family=is_fam)
    pid, fmt = str(arc.get("pid") or ""), str(arc.get("fmt") or "")
    source = f"{pid}.{fmt}" if fmt else pid
    digest = hashlib.sha1((source + api_secret).encode("utf-8")).digest()  # noqa: S324
    sig = base64.urlsafe_b64encode(digest).decode("ascii")[:8]
    ver = f"v{arc['ver']}/" if arc.get("ver") else ""
    return f"https://res.cloudinary.com/{cloud_name}/{arc.get('rt') or 'raw'}/authenticated/s--{sig}--/{ver}{source}"


async def fetch(arc: dict[str, Any], max_bytes: int) -> tuple[str, bytes] | None:
    """Read a stored file back (None = not there / too big / not set up)."""
    is_fam = isinstance(arc, dict) and arc.get("vault") == "family"
    if not configured(is_family=is_fam) or not isinstance(arc, dict) or not arc.get("pid"):
        return None
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(40.0, connect=8.0), follow_redirects=True) as client:
            r = await client.get(delivery_url(arc))
        if r.status_code != 200 or len(r.content) > max_bytes:
            return None
        return (str(arc.get("mime") or r.headers.get("content-type") or "application/octet-stream"), r.content)
    except Exception:  # noqa: BLE001
        return None
