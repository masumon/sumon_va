"""Owner 2026-12-17: his exact location (map code, coordinates, map link) never goes out in a reply,
and an advert / stranger never learns where he is."""
from datetime import datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from app.assistant import privacy, timectx
from app.assistant import wa_brain as brain

D = ZoneInfo("Asia/Dhaka")


def person(**over):
    return SimpleNamespace(**{"is_family": False, "is_vip": False, "tags": None, "category": None,
                              "relation": None, "channel": "whatsapp", "phone": "8801711000000",
                              "is_blocked": False, "is_spam": False, **over})


def test_plus_code_is_removed_and_sentence_stays_natural():
    out = privacy.strip_location("Good night. Sumon is at R5W7+8PP right now. He will reply later.")
    assert "R5W7" not in out and "+8PP" not in out
    assert "Sumon is out right now" in out


def test_coordinates_and_map_links_are_removed():
    out = privacy.strip_location("আমি এখানে 23.8103, 90.4125 https://maps.app.goo.gl/abcXYZ")
    assert "23.8103" not in out and "goo.gl" not in out
    assert privacy.has_location("R5W7+8PP") and not privacy.has_location("অফিস")


def test_plain_text_is_untouched():
    s = "সুমন ভাই এখন মিটিংয়ে আছেন, পরে জানাবেন। Price 500+50 taka."
    assert privacy.strip_location(s) == s


def test_status_from_a_map_code_place_never_names_it():
    cfg = {"statuses": [], "schedule": [], "status": {"key": "free"}, "auto_presence": True,
           "_presence": {"place": {"key": "p1", "label": "R5W7+8PP"}}}
    st = brain.current_status(cfg, datetime(2026, 12, 17, 11, 0, tzinfo=D))
    assert st["source"] == "place"
    assert "R5W7" not in st["say_en"] and "R5W7" not in st["say"]
    assert st["say_en"] == "{owner} is out right now."


def test_saved_place_auto_wording():
    rows = timectx.normalize_places([
        {"key": "a", "label": "R5W7+8PP", "lat": 23.8, "lng": 90.4},
        {"key": "b", "label": "অফিস", "lat": 23.7, "lng": 90.3},
    ])
    assert rows[0]["say"] == "{owner} এখন বাইরে আছেন।"
    assert rows[1]["say"] == "{owner} এখন অফিস-এ আছেন।"


def test_who_may_hear_the_place():
    assert brain.knows_owner(person(is_family=True))
    assert brain.knows_owner(person(category="business"))
    assert not brain.knows_owner(person())  # a stranger
    assert not brain.knows_owner(None)
    assert not brain.knows_owner(person(category="spam"))
    assert not brain.knows_owner(person(category="business", is_blocked=True))
    ad = person(channel="email", phone="mail:no-reply@google.com")
    assert not brain.knows_owner(ad, "Your Google Wallet offer")
