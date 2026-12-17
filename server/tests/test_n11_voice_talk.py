"""Owner 2026-12-17: one-to-one talk with the assistant, like any voice assistant."""
from app.assistant import f0


def test_hearing_check_is_answered_like_a_person():
    for t in ("আপনি কি আমার কথা বুঝতে পারছেন?", "আমার কথা শুনতে পাচ্ছ?", "can you hear me"):
        ans = f0.small_talk(t)
        assert "বুঝতে পারছি" in ans and "কী সাহায্য" in ans, t


def test_who_called_by_day():
    assert f0.parse("কালকে কে কল করেছে?")[ "intent"] == "missed_calls" and f0.parse("কালকে কে কল করেছে?")["msg"] == "yesterday"
    assert f0.parse("আজ কে কে ফোন দিছিল")["msg"] == "today"
    assert f0.parse("who called yesterday")["msg"] == "yesterday"
    assert f0.parse("রহিমকে কল দাও")["intent"] != "missed_calls"  # an order to call is not a question about calls


def test_pending_work_questions_open_the_task_list():
    for t in ("কি কাজ বাকি রয়েছে", "বাকি কাজগুলো বলো", "আমার কাজ"):
        assert f0.parse(t)["intent"] == "tasks", t
