"""Owner UI/UX audit 2026-12-16: every incoming message names the app it came from."""
from app.api.v1.routes.wa_assistant import app_label


def test_app_label_names_the_source_app():
    assert app_label("notif", {"app": "com.whatsapp.w4b"}) == "WhatsApp Business"  # owner audit 2026-12-22 #66: no technical words
    assert app_label("notif", {"app": "com.whatsapp"}) == "WhatsApp Personal"
    assert app_label("notif", {"app": "com.facebook.orca"}) == "Messenger"
    assert app_label("notif", {"app": "com.imo.android.imoim"}) == "imo"
    assert app_label("notif", {"app": "org.telegram.messenger"}) == "Telegram"
    assert app_label("notif", {"app": "com.google.android.gm"}) == "Gmail"
    assert app_label("sms", {}) == "SMS"
    assert app_label("whatsapp", {}) == "WhatsApp Business"  # owner audit 2026-12-22 #66: no technical words
    assert app_label("sms", {"call": True}, "call") == "ফোন কল"
    assert app_label("notif", {"app": "com.whatsapp", "call": True}, "call") == "WhatsApp Personal কল"
    assert app_label("notif", {"app": "com.unknown.thing"}) == "ফোনের অ্যাপ"
