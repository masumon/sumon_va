"""Owner 2026-12-22: one tap makes the assistant fully autonomous on BOTH scopes (WhatsApp Business + app)."""
import asyncio
import json
from types import SimpleNamespace

from app.api.v1.routes.wa_assistant import FULL_AUTO_PATCH
from app.assistant import wa_config as wcfg


class FakeDb:
    async def commit(self):
        pass


def test_full_auto_patch_turns_every_gate_on_for_both_scopes(monkeypatch):
    off = {"enabled": False, "mode": "shadow", "ai": {"enabled": False, "family_ai": False}, "master_plan": {"emergency_stop": True}}
    rows = {k: SimpleNamespace(value=json.dumps(off)) for k in ("wa_config", "va_app_config")}

    async def _row(db, key):
        return rows.get(key)

    async def _put(db, key, value, secret):
        rows[key] = SimpleNamespace(value=value)

    monkeypatch.setattr(wcfg, "_row", _row)
    monkeypatch.setattr(wcfg, "_put", _put)
    wcfg.invalidate()

    async def go():
        await wcfg.save_config_all(FakeDb(), FULL_AUTO_PATCH)
        for sc in ("web", "app"):
            cfg = await wcfg.load_config(FakeDb(), force=True, scope=sc)
            assert wcfg.is_active(cfg) and cfg["mode"] == "auto"
            assert cfg["ai"]["enabled"] and cfg["ai"]["family_ai"] and cfg["ai"]["private_voice"]
            assert wcfg.automation_state(cfg) == "running"
    asyncio.run(go())
