"""Tests for Autonomous Phases 1–4: AI Quota Profiles, Topic Routing, Auto Mode & Heartbeat."""
from __future__ import annotations

from datetime import datetime, timezone, timedelta

from app.assistant import ai_hub, auto_mode
from app.assistant.master_plan import ai_routing


def test_ai_quota_profiles_and_failure_classification():
    assert "gemini" in ai_hub.QUOTA_PROFILES
    assert "groq" in ai_hub.QUOTA_PROFILES
    assert "chutes" in ai_hub.QUOTA_PROFILES
    assert ai_hub.classify_failure(401) == "bad_key"
    assert ai_hub.classify_failure(402) == "quota_exhausted"
    assert ai_hub.classify_failure(429) == "rate_limit"
    assert ai_hub.classify_failure(503) == "down"


def test_topic_routing_excludes_political_and_routes_correctly():
    assert "political" not in ai_routing.TOPIC_ORDER
    assert ai_routing.classify_topic("জরুরি হাসপাতাল যেতে হবে") == "urgent"
    assert ai_routing.classify_topic("আজকের নামাজ ও ইফতারের সময়") == "religious"
    assert ai_routing.classify_topic("প্যানা ব্যানারের দাম কত?") == "business"
    assert ai_routing.classify_topic("কেমন আছেন?", is_family=True) == "family"
    assert ai_routing.classify_topic("হ্যালো") == "general"
    assert len(ai_routing.order_for_topic("business", "chat")) >= 3


def test_auto_mode_manual_override_wins_over_everything():
    dhaka = timezone(timedelta(hours=6))
    dt = datetime(2026, 12, 7, 2, 30, tzinfo=dhaka)  # 2:30 AM sleep window
    res = auto_mode.resolve_auto_mode({}, dt, still_seconds=3600, manual_override="free")
    assert res["mode"] == "free"
    assert res["source"] == "manual"


def test_auto_mode_detects_sleep_and_heartbeat_format():
    dhaka = timezone(timedelta(hours=6))
    dt = datetime(2026, 12, 7, 2, 30, tzinfo=dhaka)
    res = auto_mode.resolve_auto_mode({}, dt, still_seconds=2400)
    assert res["mode"] == "sleep"
    assert "ঘুম মোডে" in res["notice_bn"]
    line = auto_mode.daily_heartbeat_line(replied_24h=12, working_ai=4, total_ai=6, failed_24h=1)
    assert "১২টি উত্তর গেছে" in line
    assert "৪/৬টি" in line
    assert "১টি উত্তর ব্যর্থ" in line


def test_social_system_noise_filter_and_message_serializer():
    from types import SimpleNamespace
    import uuid
    from app.assistant import promo
    from app.api.v1.routes.wa_assistant import _message

    assert promo.is_promo("notif", "notif:com.facebook.katana:Friend suggestion", "Friend suggestion", "Do you know Rahim?", {}) is True
    assert promo.is_promo("notif", "notif:com.facebook.katana:People You May Know", "People You May Know", "হয়তো আপনি চেনেন", {}) is True
    assert promo.is_promo("notif", "notif:com.whatsapp:Client", "Client", "ভাই অর্ডারটা পাঠাবেন?", {}) is False
    assert promo.is_promo("notif", "notif:com.facebook.katana:Friend suggestion", "bKash", "bKash Cash In Tk 500 OTP 1234", {}) is False

    msg = SimpleNamespace(
        id=uuid.uuid4(), wa_id="wamid.123", direction="in", kind="audio",
        body="[voice]", transcript="আসসালামু আলাইকুম", status="received",
        reason=None, delivery=None, error=None, feedback=None,
        created_at=datetime.now(timezone.utc), send_after=None,
        meta={"media_id": "m_999", "reaction": "👍", "note": "টেস্ট"},
    )
    out = _message(msg)
    assert out["wa_id"] == "wamid.123"
    assert out["media_id"] == "m_999"
    assert out["reaction"] == "👍"
