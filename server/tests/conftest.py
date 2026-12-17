"""Test isolation: the local backend/.env points at the LIVE Supabase database
and LIVE Sentry. Environment variables win over .env (pydantic-settings), so
set safe values here — before any test imports the app — so a test run can
never open connections to production or report errors to production Sentry.
"""
import os

os.environ["DATABASE_URL"] = "postgresql+asyncpg://localhost:5999/abo_test_never_production"
os.environ["SENTRY_DSN"] = ""
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("SECRET_KEY", "test-secret-key-not-for-production")
os.environ["RESEND_API_KEY"] = ""


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _all_platforms_on_baseline(request, monkeypatch):
    """Most tests exercise a channel's behaviour (SMS, Telegram, imo…) and assume it is switched on.
    The real factory default since plan §8 (2026-12-17) is "only WhatsApp Business on"; tests marked
    `plan8` run with that real default instead."""
    if request.node.get_closest_marker("plan8"):
        yield
        return
    from app.assistant import wa_config as wc
    from app.assistant.channels import platforms

    monkeypatch.setattr(platforms, "ON_BY_DEFAULT", (*platforms.KEYS, "other"))
    monkeypatch.setitem(wc.DEFAULT_CONFIG, "platforms", platforms.default_block())
    yield


@pytest.fixture(autouse=True)
def _all_phone_apps_for_old_tests(request, monkeypatch):
    """Owner 2026-12-17: the live server reads only WhatsApp Business from the phone. Older tests exercise the
    general intake path, so they run with the filter off; tests marked `only_wa_business` keep it on."""
    if request.node.get_closest_marker("only_wa_business") is None:
        from app.api.v1.routes import inbox as _inbox
        monkeypatch.setattr(_inbox, "ONLY_PHONE_APP", None)
