"""সহকারীর ভূমিকা multi-select: একসঙ্গে দুটি/তিনটি/সবগুলো চালু, সংঘর্ষে
নিরাপদ নিয়ম (ব্যক্তিগত তথ্য সবার উপরে > শুধু-জরুরি ফিল্টার > বাকি),
আর পুরনো single-role তথ্য যেন না ভাঙে।"""
from __future__ import annotations

import asyncio
import copy
import json
from types import SimpleNamespace

from app.assistant import wa_brain as brain
from app.assistant import wa_config as wcfg


def _cfg(**over):
    k = copy.deepcopy(wcfg.DEFAULT_CONFIG)
    k.update(over)
    return k


# ── storage / backward compat ────────────────────────────────────────────────

def test_legacy_single_role_data_unchanged():
    k = _cfg(active_role="shop_manager")
    assert "active_roles" not in k
    assert wcfg.active_role_ids(k) == ["shop_manager"]
    assert wcfg.active_role_obj(k)["id"] == "shop_manager"
    assert not wcfg.roles_explicit(k)


def test_two_three_and_all_roles_on_together():
    k = _cfg(active_roles=["personal_secretary", "shop_manager"])
    assert wcfg.active_role_ids(k) == ["personal_secretary", "shop_manager"]
    k = _cfg(active_roles=["personal_secretary", "shop_manager", "project_assistant", "urgent_only"])
    assert [r["id"] for r in wcfg.active_role_objs(k)] == [
        "personal_secretary", "shop_manager", "project_assistant", "urgent_only"]
    assert wcfg.active_role_obj(k)["id"] == "personal_secretary"  # first = legacy active_role


def test_unknown_duplicate_and_deleted_roles_never_leave_zero():
    k = _cfg(active_roles=["gone", "shop_manager", "shop_manager", ""])
    assert wcfg.active_role_ids(k) == ["shop_manager"]
    k = _cfg(active_role="shop_manager", active_roles=["gone"])
    assert wcfg.active_role_ids(k) == ["shop_manager"]  # falls back, never empty
    assert wcfg.active_role_ids({"custom_roles": []}) == ["personal_secretary"]


class _FakeDb:
    async def commit(self):
        pass


def _store(monkeypatch, initial):
    rows = {k: SimpleNamespace(value=json.dumps(v)) for k, v in initial.items()}

    async def _row(db, key):
        return rows.get(key)

    async def _put(db, key, value, secret):
        rows[key] = SimpleNamespace(value=value)

    monkeypatch.setattr(wcfg, "_row", _row)
    monkeypatch.setattr(wcfg, "_put", _put)
    wcfg.invalidate()
    return rows


def test_save_load_roundtrip_and_old_app_patch(monkeypatch):
    rows = _store(monkeypatch, {"wa_config": {"active_role": "shop_manager"}})
    db = _FakeDb()

    async def go():
        legacy = await wcfg.load_config(db, force=True, scope="web")
        assert "active_roles" not in legacy  # legacy row untouched until owner changes roles
        assert wcfg.active_role_ids(legacy) == ["shop_manager"]

        saved = await wcfg.save_config(
            db, {"active_roles": ["personal_secretary", "shop_manager", "urgent_only"]}, scope="web")
        assert saved["active_roles"] == ["personal_secretary", "shop_manager", "urgent_only"]
        assert saved["active_role"] == "personal_secretary"  # kept in sync for old versions
        again = await wcfg.load_config(db, force=True, scope="web")
        assert again["active_roles"] == saved["active_roles"]

        # Empty/garbage pick never switches everything off.
        saved = await wcfg.save_config(db, {"active_roles": []}, scope="web")
        assert saved["active_roles"] == ["personal_secretary", "shop_manager", "urgent_only"]

        # Old app version picking one role: that becomes the whole pick.
        saved = await wcfg.save_config(db, {"active_role": "project_assistant"}, scope="web")
        assert saved["active_roles"] == ["project_assistant"]
        assert saved["active_role"] == "project_assistant"

        # Deleting a custom role prunes it from the pick; pick never empties.
        roles = [r for r in saved["custom_roles"] if r["id"] != "project_assistant"]
        saved = await wcfg.save_config(db, {"custom_roles": roles}, scope="web")
        assert saved["active_roles"] == [roles[0]["id"]]
        assert saved["active_role"] == roles[0]["id"]

    asyncio.run(go())
    assert json.loads(rows["wa_config"].value)["active_roles"]


# ── conflict rules ───────────────────────────────────────────────────────────

def test_conflict_rules_privacy_first_urgent_filter_wins():
    k = _cfg(active_roles=["shop_manager", "urgent_only", "personal_secretary"])
    merged = wcfg.merged_role(wcfg.active_role_objs(k))
    assert merged["ids"] == ["shop_manager", "urgent_only", "personal_secretary"]
    assert merged["auto_level"] == "low"   # urgent-only beats shop's "high"
    assert merged["tone"] == "short"       # most restrained tone wins
    assert merged["instruction"].startswith(wcfg.ROLE_SAFETY_LINE)  # privacy above all
    for marker in ("ব্যবসায়িক", "শুধু জরুরি বিষয়ে", "ভদ্র ও আন্তরিক"):
        assert marker in merged["instruction"]  # every active role speaks
    assert "বেশি সতর্কটাই মানবে" in merged["instruction"]
    # Urgent-filter instruction is listed before the freer roles.
    assert merged["instruction"].index("শুধু জরুরি বিষয়ে") < merged["instruction"].index("ব্যবসায়িক")


def test_ai_context_carries_every_active_role():
    ctx = brain.ai_context(_cfg(active_roles=["personal_secretary", "shop_manager"]))
    assert "ব্যক্তিগত সচিব" in ctx and "দোকান ও ব্যবসা ম্যানেজার" in ctx
    assert wcfg.ROLE_SAFETY_LINE in ctx


def test_category_role_not_resurrected_after_owner_turned_it_off():
    who = SimpleNamespace(profile={})
    # Explicit pick without shop: a business chat must not switch shop back on.
    k = _cfg(active_roles=["personal_secretary", "urgent_only"])
    assert [r["id"] for r in brain.roles_for(who, "business", k)] == ["personal_secretary", "urgent_only"]
    # Category role inside the pick leads, the rest stay on.
    k = _cfg(active_roles=["personal_secretary", "shop_manager"])
    assert [r["id"] for r in brain.roles_for(who, "business", k)] == ["shop_manager", "personal_secretary"]
    # Legacy single-role data: old behaviour (category role leads) preserved.
    k = _cfg(active_role="personal_secretary")
    assert brain.role_for(who, "business", k)["id"] == "shop_manager"


def test_per_person_role_leads_but_active_roles_stay_on():
    who = SimpleNamespace(profile={"role": "project_assistant"})
    k = _cfg(active_roles=["personal_secretary", "shop_manager"])
    eff = brain.role_for(who, "business", k)
    assert eff["id"] == "project_assistant"
    assert eff["ids"] == ["project_assistant", "shop_manager", "personal_secretary"]


def test_urgent_filter_holds_non_urgent_reply_even_with_freer_roles_on():
    contact = SimpleNamespace(name="করিম", is_family=False, is_vip=False, tags=None, lang=None,
                              channel="whatsapp", mode="inherit", state="assistant",
                              hold_until=None, is_blocked=False, category="business", priority=5,
                              profile={})

    async def go(active):
        k = _cfg(enabled=True, mode="auto", active_roles=active)
        k["ai"] = {"enabled": False, "voice": False}
        return await brain.decide(None, k, contact, "আসসালামু আলাইকুম", "text", None, [], [])

    held = asyncio.run(go(["shop_manager", "urgent_only"]))
    assert held.reply and held.priority > 1
    assert held.handoff is True and "শুধু জরুরি" in held.note
    assert held.roles == ["shop_manager", "urgent_only"]

    free = asyncio.run(go(["shop_manager", "personal_secretary"]))
    assert free.reply and free.handoff is False
    assert free.roles == ["shop_manager", "personal_secretary"]
