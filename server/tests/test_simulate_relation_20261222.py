"""Owner 2026-12-22: the test page can say who sent the message (মা, ভাই, গ্রাহক…)."""
from types import SimpleNamespace

from app.api.v1.routes.wa_assistant import SIM_FAMILY, SimIn
from app.assistant import wa_brain as brain


def test_relation_field_and_family_set():
    assert SimIn(text="x", relation="মা").relation == "মা"
    assert "মা" in SIM_FAMILY and "গ্রাহক" not in SIM_FAMILY


def test_relation_drives_seniority():
    mom = SimpleNamespace(name=None, relation="মা", tags=None, calls_him=None, is_family=True, is_vip=False)
    assert brain.infer_relationship(mom, "kita koro")[1] == "elder"
    cust = SimpleNamespace(name=None, relation="গ্রাহক", tags=None, calls_him=None, is_family=False, is_vip=False)
    assert brain.infer_relationship(cust, "dam koto")[1] == "peer"
