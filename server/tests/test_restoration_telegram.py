"""Restoration 2026-12-15 (owner's live finding): the Telegram approve button kept spinning.

The webhook address must be THIS server (not FRONTEND_URL, which the ABO fork used for the website); the server
repairs a wrong/failing hook by itself; every button press is answered; the "/" menu lists the commands.
"""
from __future__ import annotations

import time

import pytest

from app.assistant.channels import telegram
from app.core.config import settings


def test_the_webhook_address_is_this_server_even_when_frontend_url_is_the_old_website(monkeypatch):
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://www.aboenterprise.com")
    assert telegram.expected_webhook_url() == "https://va-api.aboenterprise.com/api/v1/telegram/webhook"


@pytest.mark.asyncio
@pytest.mark.parametrize("hook, should_fix", [
    ({"url": "https://www.aboenterprise.com/api/v1/telegram/webhook"}, True),     # the old website
    ({"url": ""}, True),                                                          # no hook at all
    ({"url": "https://va-api.aboenterprise.com/api/v1/telegram/webhook",
      "last_error_message": "Wrong response from the webhook: 404 Not Found", "last_error_date": int(time.time()) - 60}, True),
    ({"url": "https://va-api.aboenterprise.com/api/v1/telegram/webhook"}, False),  # healthy: nothing to do
])
async def test_the_server_repairs_a_broken_telegram_hook_by_itself(monkeypatch, hook, should_fix):
    calls: list[tuple[str, dict]] = []

    async def fake_call(method, payload, token=None):
        calls.append((method, payload))
        return {"ok": True, "result": hook if method == "getWebhookInfo" else True}

    async def nothing(db, *a, **k):
        return "secret"

    monkeypatch.setattr(telegram, "_call", fake_call)
    monkeypatch.setattr(telegram, "ensure_loaded", nothing)
    monkeypatch.setattr(telegram, "ensure_webhook_secret", nothing)
    monkeypatch.setattr(telegram, "configured", lambda: True)
    telegram._HEAL_STATE["commands_set"] = False
    out = await telegram.heal_webhook(None)
    set_calls = [p for m, p in calls if m == "setWebhook"]
    assert out["ok"] and out["changed"] is should_fix and bool(set_calls) is should_fix
    if should_fix:
        assert set_calls[0]["url"] == telegram.expected_webhook_url() and "callback_query" in set_calls[0]["allowed_updates"]
    menu = [p for m, p in calls if m == "setMyCommands"]
    assert menu and any(c["command"] == "phones" for c in menu[0]["commands"])
