"""At-rest encryption for AdminUser.totp_secret (and every other sealed value:
AI Hub connections, Gemini keys, family messages, ABO secrets).

Uses Fernet (symmetric AES-128-CBC + HMAC) keyed from a SHA-256 derivation of
SECRET_KEY, so no new secret needs to be provisioned.

KEY VERSIONING (2026-12-08): values written from now on carry their key id —
``enc2:<kid>:<fernet-token>`` — where <kid> is the first 8 hex chars of the
SHA-256 of the SECRET_KEY that encrypted them. Decryption tries the key that
matches the id: the current SECRET_KEY, or SECRET_KEY_PREVIOUS when the key
was rotated. Values written before versioning (a bare Fernet token) still
decrypt with the current key, exactly as before — no data migration.

ROTATION (only when unavoidable): 1) put the OLD key in SECRET_KEY_PREVIOUS
and deploy; 2) then put the NEW key in SECRET_KEY and deploy. Old values stay
readable; new writes use the new key. NEVER regenerate SECRET_KEY on Render
without step 1 — every sealed family message, AI key, TOTP secret and cron
token becomes unreadable ("(এই লেখা পড়া যায়নি)") and cannot be recovered.

decrypt_totp_secret() falls back to returning the raw value when it isn't a
valid Fernet token — this keeps pre-existing plaintext secrets (written before
this module existed) working without a data migration; they are transparently
re-encrypted the next time the user goes through setup/enable.
"""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings

VERSION_PREFIX = "enc2:"


def _kid(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()[:8]


def _fernet_for(secret: str) -> Fernet:
    key = hashlib.sha256(secret.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _fernet() -> Fernet:
    return _fernet_for(settings.SECRET_KEY)


def _key_for_kid(kid: str) -> Fernet | None:
    """The Fernet for a stored key id: the current key, else the previous key
    (SECRET_KEY_PREVIOUS, set only during a rotation). None = unknown key."""
    if kid == _kid(settings.SECRET_KEY):
        return _fernet()
    prev = getattr(settings, "SECRET_KEY_PREVIOUS", "") or ""
    if prev and kid == _kid(prev):
        return _fernet_for(prev)
    return None


def encrypt_totp_secret(plain_secret: str) -> str:
    token = _fernet().encrypt(plain_secret.encode("utf-8")).decode("utf-8")
    return f"{VERSION_PREFIX}{_kid(settings.SECRET_KEY)}:{token}"


def decrypt_totp_secret(stored_value: str) -> str:
    if stored_value.startswith(VERSION_PREFIX):
        rest = stored_value[len(VERSION_PREFIX):]
        kid, _, token = rest.partition(":")
        f = _key_for_kid(kid) if token else None
        if f is not None:
            try:
                return f.decrypt(token.encode("utf-8")).decode("utf-8")
            except (InvalidToken, ValueError):
                return stored_value
        # Unknown key id (rotated without keeping the old key): the value is
        # unrecoverable — hand it back unchanged, exactly like the legacy
        # undecryptable path below; callers show "(এই লেখা পড়া যায়নি)".
        return stored_value
    try:
        return _fernet().decrypt(stored_value.encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError):
        # Legacy plaintext secret written before encryption-at-rest was added.
        return stored_value
