"""Plan §8 (owner 2026-12-17): the inbox shows only switched-on platforms. Run against a real SQL engine (sqlite in memory)."""
import pytest
from sqlalchemy import Column, MetaData, String, Table, create_engine, insert, select

from app.assistant.channels import platforms

ROWS = [
    ("whatsapp", "8801842308832"),                 # WhatsApp Business (Meta coexistence)
    ("notif", "notif:com.whatsapp.w4b:Rahim"),     # Business app read from a notification
    ("notif", "notif:com.whatsapp:Karim"),         # WhatsApp Personal
    ("telegram", "tg:123"), ("sms", "01711"), ("device", "01722"), ("email", "mail:a@b.c"),
    ("notif", "notif:com.imo.android.imoim:Bhai"), ("notif", "notif:com.unknown.app:X"),
    ("device", "abo:alerts"),                      # ABO website's own notices: always kept
    ("web", "web:1"),                              # not a messaging platform: kept
]


def _visible(cfg):
    md = MetaData()
    t = Table("c", md, Column("channel", String), Column("phone", String))
    eng = create_engine("sqlite://")
    md.create_all(eng)
    with eng.begin() as con:
        con.execute(insert(t), [{"channel": c, "phone": p} for c, p in ROWS])
        return {r.phone for r in con.execute(select(t.c.phone).where(platforms.visible_condition(cfg, t.c)))}


@pytest.mark.plan8
def test_only_whatsapp_business_shows_by_default():
    # owner 2026-12-22: the Business app's notification copies are hidden — the coexistence chat is the only one
    assert _visible({}) == {"8801842308832", "abo:alerts", "web:1"}


@pytest.mark.plan8
def test_switching_a_platform_on_brings_its_chats_back():
    cfg = {"platforms": {"whatsapp_personal": {"enabled": True}, "sms": {"enabled": True}, "other": {"enabled": True}}}
    got = _visible(cfg)
    assert {"notif:com.whatsapp:Karim", "01711", "01722", "notif:com.unknown.app:X"} <= got
    assert "tg:123" not in got and "notif:com.imo.android.imoim:Bhai" not in got


@pytest.mark.plan8
def test_business_off_hides_business_even_when_personal_is_on():
    cfg = {"platforms": {"whatsapp": {"enabled": False}, "whatsapp_personal": {"enabled": True}}}
    got = _visible(cfg)
    assert "8801842308832" not in got and "notif:com.whatsapp.w4b:Rahim" not in got
    assert "notif:com.whatsapp:Karim" in got  # Personal's own switch is its own; the Business app's chats stay hidden


@pytest.mark.plan8
def test_owner_added_app_is_shown_under_its_own_switch():
    cfg = {"custom_platforms": [{"key": "bip", "name": "BiP", "packages": ["com.unknown.app"]}]}
    assert "notif:com.unknown.app:X" in _visible(cfg)
    cfg["platforms"] = {"bip": {"enabled": False}, "other": {"enabled": True}}
    assert "notif:com.unknown.app:X" not in _visible(cfg)
