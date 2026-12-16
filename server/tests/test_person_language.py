"""Owner 2026-12-16: each person's own language is learned from their chats and becomes their default."""
from types import SimpleNamespace

from app.assistant.master_plan import dialect


def _learn(lines):
    p = {}
    for t in lines:
        p = dialect.learn(p, t)
    return p


def test_sylheti_bangla_english_writers_are_told_apart():
    assert dialect.learned_language(_learn(["কিতা খবর ভাই", "আফনে কেমন আছেন", "কাইল আইমু"])) == "sylheti"
    assert dialect.learned_language(_learn(["তুমি কেমন আছো", "আমি আসছি এখন", "ঠিক আছে ভাই"])) == "bangla"
    assert dialect.learned_language(_learn(["hello how are you", "please send the invoice", "thanks a lot"])) == "english"


def test_everyday_bangla_words_never_make_someone_sylheti():
    # তুমি / দাদা are in the dialect hint list but are ordinary Bangla
    assert dialect.learned_language(_learn(["তুমি কোথায় দাদা", "দাদা আসবে কাল", "তুমি খেয়েছো"])) == "bangla"


def test_needs_three_real_lines_and_ignores_one_word_noise():
    assert dialect.learned_language(_learn(["ok", "hmm", "👍", "hello there"])) == ""
    assert dialect.vote_for("ok") == ""


def test_a_quarter_sylheti_lines_is_enough():
    lines = ["কিতা করো", "আমি বাজারে যাচ্ছি", "ঠিক আছে ভাই", "পরে কথা বলব"]
    assert dialect.learned_language(_learn(lines)) == "sylheti"


def test_votes_stay_recent():
    p = _learn(["hello how are you"] * 40)
    assert sum(p["lang_seen"].values()) <= 31


def test_brain_uses_learned_language_but_owner_choice_wins():
    from app.assistant import wa_brain as brain

    learned = SimpleNamespace(profile=_learn(["hello how are you", "please send it", "thanks a lot"]))
    assert brain.saved_language(learned) == ""  # nothing chosen by the owner
    assert dialect.learned_language(learned.profile) == "english"
    chosen = SimpleNamespace(profile={**learned.profile, "lang": "bn"})
    assert brain.saved_language(chosen) == "bangla"
