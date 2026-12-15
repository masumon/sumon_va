"""Telegram connect from the app: paste token + owner id, stored Fernet-encrypted, env fallback kept.

No network (Telegram API is mocked) and no real database (an in-memory settings row).
The token below is a made-up test value, never a real bot token.
"""
import asyncio
import uuid

import pytest
from fastapi import HTTPException

from app.api.v1.routes import inbox
from app.assistant.channels import telegram
from app.assistant.wa_send import SendError
from app.core.config import settings
from app.models.models import Setting

FAKE_TOKEN = "123456:TESTTOKEN_test-token-1234567890ab"
ENV_TOKEN = "654321:ENVTOKEN_env-token-0987654321zy"


class _Result:
    def __init__(self, row):
        self._row = row

    def scalar_one_or_none(self):
        return self._row


class FakeDB:
    """Just enough AsyncSession for the telegram secrets row + audit insert."""

    def __init__(self):
        self.row: Setting | None = None
        self.added = []

    async def execute(self, *a, **k):
        return _Result(self.row)

    def add(self, obj):
        self.added.append(obj)
        if isinstance(obj, Setting):
            self.row = obj

    async def commit(self):
        pass

    async def rollback(self):
        pass


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    telegram._reset_secrets_cache()
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "")
    monkeypatch.setattr(settings, "TELEGRAM_OWNER_ID", "")
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "")
    yield
    telegram._reset_secrets_cache()


def run(coro):
    return asyncio.run(coro)


# ── storage ───────────────────────────────────────────────────────────────────

def test_saved_secrets_are_encrypted_and_drive_configured_owner_verify(monkeypatch):
    db = FakeDB()
    run(telegram.save_secrets(db, {"bot_token": FAKE_TOKEN, "owner_id": "4242", "webhook_secret": "hook-secret"}))
    assert db.row is not None and db.row.key == telegram.SECRETS_KEY and db.row.is_secret
    assert FAKE_TOKEN not in db.row.value and "hook-secret" not in db.row.value  # ciphertext only
    assert telegram.configured() and telegram.is_owner(4242) and not telegram.is_owner(1)
    assert telegram.verify_secret("hook-secret") and not telegram.verify_secret("wrong")
    # a fresh process (cache forgotten) lazy-loads the same values from the row
    telegram._reset_secrets_cache()
    for field in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_OWNER_ID", "TELEGRAM_WEBHOOK_SECRET"):
        monkeypatch.setattr(settings, field, "")  # a fresh process has neither cache nor mirror
    assert not telegram.configured()
    run(telegram.load_secrets(db))
    assert telegram.configured() and telegram.owner_id() == "4242"


def test_env_fallback_still_works_when_nothing_saved(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", ENV_TOKEN)
    monkeypatch.setattr(settings, "TELEGRAM_OWNER_ID", "777")
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "env-secret")
    db = FakeDB()
    run(telegram.load_secrets(db, force=True))  # empty row must not wipe the env path
    assert telegram.configured() and telegram.bot_token() == ENV_TOKEN
    assert telegram.is_owner(777) and telegram.verify_secret("env-secret")


def test_saved_values_win_over_env(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", ENV_TOKEN)
    monkeypatch.setattr(settings, "TELEGRAM_OWNER_ID", "777")
    db = FakeDB()
    run(telegram.save_secrets(db, {"bot_token": FAKE_TOKEN, "owner_id": "4242"}))
    assert telegram.bot_token() == FAKE_TOKEN and telegram.is_owner(4242) and not telegram.is_owner(777)


def test_webhook_secret_is_generated_once_and_persisted():
    db = FakeDB()
    first = run(telegram.ensure_webhook_secret(db))
    assert len(first) >= 32 and telegram.verify_secret(first)
    telegram._reset_secrets_cache()
    assert run(telegram.ensure_webhook_secret(db)) == first  # same secret after a restart, not a new one


def test_normalize_owner_id_accepts_bangla_digits_only():
    assert telegram.normalize_owner_id("৪২৪২") == "4242"
    assert telegram.normalize_owner_id(" 4242 ") == "4242"
    assert telegram.normalize_owner_id("@sumon") == ""
    assert telegram.normalize_owner_id("") == ""


def test_send_uses_the_saved_token(monkeypatch):
    db = FakeDB()
    run(telegram.save_secrets(db, {"bot_token": FAKE_TOKEN, "owner_id": "4242"}))
    seen = {}

    class FakeResp:
        headers = {"content-type": "application/json"}
        status_code = 200

        def json(self):
            return {"ok": True, "result": {"message_id": 9}}

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json=None):
            seen["url"] = url
            seen["json"] = json
            return FakeResp()

    monkeypatch.setattr(telegram.httpx, "AsyncClient", FakeClient)
    assert run(telegram.send_text(telegram.owner_id(), "হ্যালো")) == "9"
    assert f"/bot{FAKE_TOKEN}/sendMessage" in seen["url"]
    assert seen["json"] == {"chat_id": "4242", "text": "হ্যালো"}


# ── connect endpoint ──────────────────────────────────────────────────────────

def connect(db, body, monkeypatch, me=None, webhook_error=None):
    calls = {}

    async def fake_get_me(token=None):
        calls["get_me_token"] = token
        if isinstance(me, Exception):
            raise me
        return me or {"username": "SumonVA_test_bot"}

    async def fake_set_webhook(url):
        calls["webhook_url"] = url
        if webhook_error:
            raise webhook_error
        return "Webhook was set"

    monkeypatch.setattr(telegram, "get_me", fake_get_me)
    monkeypatch.setattr(telegram, "set_webhook", fake_set_webhook)
    monkeypatch.setenv("BACKUP_API_URL", "https://va.example.test")
    # restoration 2026-12-15: the Telegram hook follows PUBLIC_API_URL (this server), never FRONTEND_URL/BACKUP_API_URL
    from app.core.config import settings as _s
    monkeypatch.setattr(_s, "PUBLIC_API_URL", "https://va.example.test")
    res = run(inbox.telegram_connect(body, db, str(uuid.uuid4())))
    return res, calls


def test_connect_with_pasted_token_and_owner(monkeypatch):
    db = FakeDB()
    res, calls = connect(db, inbox.TelegramConnectIn(bot_token=FAKE_TOKEN, owner_id="৪২৪২"), monkeypatch)
    assert res.data["bot"] == "SumonVA_test_bot" and res.data["owner_set"] is True
    assert FAKE_TOKEN not in str(res.data) and FAKE_TOKEN not in res.message  # never handed back
    assert calls["get_me_token"] == FAKE_TOKEN
    assert calls["webhook_url"] == "https://va.example.test/api/v1/telegram/webhook"
    assert db.row is not None and FAKE_TOKEN not in db.row.value
    assert telegram.configured() and telegram.is_owner(4242)
    assert telegram.webhook_secret()  # auto-generated, owner never had to invent one
    assert "SumonVA_test_bot" in res.message


def test_connect_token_only_then_owner_only(monkeypatch):
    db = FakeDB()
    res, _ = connect(db, inbox.TelegramConnectIn(bot_token=FAKE_TOKEN), monkeypatch)
    assert res.data["owner_set"] is False and "/id" in res.message  # honest next step, not fake success
    res2, calls2 = connect(db, inbox.TelegramConnectIn(owner_id="4242"), monkeypatch)
    assert res2.data["owner_set"] is True
    assert calls2["get_me_token"] == FAKE_TOKEN  # saved token reused, field may stay empty
    assert telegram.is_owner(4242)


def test_connect_wrong_token_saves_nothing(monkeypatch):
    db = FakeDB()
    with pytest.raises(HTTPException) as ei:
        connect(db, inbox.TelegramConnectIn(bot_token=FAKE_TOKEN, owner_id="4242"), monkeypatch,
                me=SendError("Telegram: Unauthorized"))
    assert ei.value.status_code == 400 and "BotFather" in ei.value.detail
    assert db.row is None and not telegram.configured()


def test_connect_without_any_token_explains_steps(monkeypatch):
    db = FakeDB()
    with pytest.raises(HTTPException) as ei:
        connect(db, inbox.TelegramConnectIn(), monkeypatch)
    assert ei.value.status_code == 400 and "BotFather" in ei.value.detail


def test_connect_rejects_bad_format_and_bad_owner(monkeypatch):
    db = FakeDB()
    with pytest.raises(HTTPException) as ei:
        connect(db, inbox.TelegramConnectIn(bot_token="not-a-token"), monkeypatch)
    assert ei.value.status_code == 400 and "not-a-token" not in ei.value.detail
    with pytest.raises(HTTPException) as ei2:
        connect(db, inbox.TelegramConnectIn(bot_token=FAKE_TOKEN, owner_id="@sumon"), monkeypatch)
    assert ei2.value.status_code == 400 and "/id" in ei2.value.detail
    assert db.row is None


def test_connect_webhook_failure_is_honest_but_keeps_saved_token(monkeypatch):
    db = FakeDB()
    with pytest.raises(HTTPException) as ei:
        connect(db, inbox.TelegramConnectIn(bot_token=FAKE_TOKEN, owner_id="4242"), monkeypatch,
                webhook_error=SendError("Telegram: bad webhook url"))
    assert ei.value.status_code == 502 and "SumonVA_test_bot" in ei.value.detail
    assert FAKE_TOKEN not in ei.value.detail
    assert telegram.configured()  # validated token stays saved; pressing Connect again retries the webhook


def test_connect_env_only_setup_still_works(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", ENV_TOKEN)
    monkeypatch.setattr(settings, "TELEGRAM_OWNER_ID", "777")
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "env-secret")
    db = FakeDB()
    res, calls = connect(db, inbox.TelegramConnectIn(), monkeypatch)
    assert res.data["owner_set"] is True and calls["get_me_token"] == ENV_TOKEN
    assert telegram.verify_secret("env-secret")  # existing env secret kept, not replaced
