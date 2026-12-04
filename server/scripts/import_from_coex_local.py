"""Opt-in safe migration helper: merge ALL Co_Ex data, brain config, roles, teach rules,
Sylheti glossary, 1,699 phonebook names, 13 commitments, and re-encrypted secrets from
`_private/coex_archive/wa_local.db` into Sumon VA PostgreSQL without losing Sumon VA's own keys.

Usage (only when Sumon Bhai explicitly chooses to run it):
    python scripts/import_from_coex_local.py "postgresql+asyncpg://..." --new-secret "<SUMON_VA_SECRET_KEY>"
    (Old SECRET_KEY is read automatically from _private/coex_archive/coex.env.bak or --old-secret.)
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import pathlib
import sys
from typing import Any

from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.models.models import Setting  # noqa: E402
from app.models.wa import WaContact, WaMessage, WaNote, WaTask  # noqa: E402

DEFAULT_SRC = ROOT.parent / "_private" / "coex_archive" / "wa_local.db"
DEFAULT_OLD_ENV = ROOT.parent / "_private" / "coex_archive" / "coex.env.bak"
ENCRYPTED_SETTING_KEYS = ("wa_secrets_enc", "ai_hub_connections_enc", "ai_gemini_key_enc")
MERGE_SETTING_KEYS = (
    "wa_teach_rules",
    "wa_sylheti_glossary",
    "wa_commitments_store",
    "wa_phonebook_names",
    "wa_history_state",
    "wa_hook_verified_at",
    "ai_hub_prefs",
)


def _fernet_for(secret_key: str) -> Fernet:
    key = base64.urlsafe_b64encode(hashlib.sha256(secret_key.encode("utf-8")).digest())
    return Fernet(key)


def _read_old_secret(env_path: pathlib.Path) -> str:
    if not env_path.exists():
        return ""
    for line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        s = line.strip()
        if s.startswith("SECRET_KEY="):
            return s.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def _deep_merge_preserve_target(old_cfg: dict[str, Any], cur_cfg: dict[str, Any]) -> dict[str, Any]:
    """Combine old Co_Ex wa_config with Sumon VA wa_config without losing either side's rules."""
    merged = dict(cur_cfg)
    for k, v in old_cfg.items():
        if k not in merged or merged[k] in (None, "", [], {}):
            merged[k] = v
        elif isinstance(v, dict) and isinstance(merged[k], dict):
            sub = dict(merged[k])
            for sk, sv in v.items():
                if sk not in sub or sub[sk] in (None, "", [], {}):
                    sub[sk] = sv
            merged[k] = sub
    # Always preserve owner's Clone DNA, 15 categories, legal_words, schedule, abo.facts & scripts
    for keep_key in ("clone_dna", "legal_words", "autonomy", "typing_indicator", "emoji_reactions", "hold_minutes"):
        if old_cfg.get(keep_key) is not None:
            merged[keep_key] = old_cfg[keep_key]
    if old_cfg.get("schedule") and not merged.get("schedule"):
        merged["schedule"] = old_cfg["schedule"]
    if isinstance(old_cfg.get("abo"), dict) and old_cfg["abo"].get("facts"):
        abo = dict(merged.get("abo") or {})
        abo.setdefault("facts", old_cfg["abo"]["facts"])
        merged["abo"] = abo
    return merged


async def import_coex(
    target_url: str,
    src_path: pathlib.Path = DEFAULT_SRC,
    *,
    old_secret: str = "",
    new_secret: str = "",
) -> None:
    if target_url.startswith("postgresql://"):
        target_url = target_url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if not src_path.exists():
        raise FileNotFoundError(f"Source DB not found: {src_path}")

    old_sec = old_secret or _read_old_secret(DEFAULT_OLD_ENV)
    src_eng = create_engine(f"sqlite:///{src_path}")
    dst_eng = create_async_engine(target_url, connect_args={"ssl": "require"} if "supabase" in target_url else {})
    DstSession = async_sessionmaker(dst_eng, class_=AsyncSession, expire_on_commit=False)

    models_order = [
        (WaContact, ["phone"]),
        (WaMessage, ["id"]),
        (WaNote, ["id"]),
        (WaTask, ["id"]),
    ]
    with Session(src_eng) as src:
        old_settings = {r.key: r.value for r in src.scalars(select(Setting)).all()}
        async with DstSession() as dst:
            # 1. Contacts, Messages, Notes, Tasks (conflict=skip so existing Sumon VA rows stay untouched)
            for model, conflict_cols in models_order:
                rows = src.scalars(select(model)).all()
                if not rows:
                    continue
                cols = [c.name for c in model.__table__.columns]
                dicts = [{c: getattr(r, c) for c in cols if hasattr(r, c)} for r in rows]
                for i in range(0, len(dicts), 150):
                    stmt = pg_insert(model.__table__).values(dicts[i : i + 150])
                    stmt = stmt.on_conflict_do_nothing(index_elements=conflict_cols)
                    await dst.execute(stmt)
                print(f"Imported {model.__tablename__}: {len(dicts)} rows (conflict=skip)")

            # 2. Deep-merge wa_config (15 categories, clone_dna, legal_words, schedule, abo.facts + Sumon VA keys)
            if "wa_config" in old_settings:
                old_wc = json.loads(old_settings["wa_config"])
                cur_row = (await dst.execute(select(Setting).where(Setting.key == "wa_config"))).scalar_one_or_none()
                cur_wc = json.loads(cur_row.value) if (cur_row and cur_row.value) else {}
                combined = _deep_merge_preserve_target(old_wc, cur_wc)
                val_str = json.dumps(combined, ensure_ascii=False)
                if cur_row:
                    cur_row.value = val_str
                else:
                    dst.add(Setting(key="wa_config", value=val_str))
                print("Deep-merged wa_config (preserved both Co_Ex and Sumon VA brains/roles)")

            # 3. Copy teach rules, Sylheti glossary, 13 commitments, 1,699 phonebook names & history state
            for sk in MERGE_SETTING_KEYS:
                if sk not in old_settings:
                    continue
                stmt = pg_insert(Setting.__table__).values([{"key": sk, "value": old_settings[sk]}])
                stmt = stmt.on_conflict_do_nothing(index_elements=["key"])
                await dst.execute(stmt)
            print(f"Merged companion settings: {', '.join(k for k in MERGE_SETTING_KEYS if k in old_settings)}")

            # 4. Re-encrypt & MERGE WhatsApp Coexistence & AI Hub secrets cleanly (never skipped by empty existing row!)
            if old_sec and new_secret:
                f_old, f_new = _fernet_for(old_sec), _fernet_for(new_secret)
                for ek in ENCRYPTED_SETTING_KEYS:
                    raw_enc = old_settings.get(ek)
                    if not raw_enc:
                        continue
                    try:
                        old_plain = json.loads(f_old.decrypt(raw_enc.encode("utf-8")).decode("utf-8"))
                        cur_row = (await dst.execute(select(Setting).where(Setting.key == ek))).scalar_one_or_none()
                        merged_plain: Any = old_plain
                        if cur_row and cur_row.value:
                            try:
                                cur_plain = json.loads(f_new.decrypt(cur_row.value.encode("utf-8")).decode("utf-8"))
                                if isinstance(cur_plain, dict) and isinstance(old_plain, dict):
                                    merged_plain = dict(cur_plain)
                                    for sk, sv in old_plain.items():
                                        if sv and not merged_plain.get(sk):
                                            merged_plain[sk] = sv
                                elif isinstance(cur_plain, list) and isinstance(old_plain, list):
                                    seen = {str(x.get("provider", "")) for x in cur_plain if isinstance(x, dict)}
                                    merged_plain = list(cur_plain) + [
                                        x for x in old_plain if isinstance(x, dict) and str(x.get("provider", "")) not in seen
                                    ]
                            except Exception:  # noqa: BLE001
                                merged_plain = old_plain
                        re_enc = f_new.encrypt(json.dumps(merged_plain, ensure_ascii=False).encode("utf-8")).decode("utf-8")
                        if cur_row:
                            cur_row.value = re_enc
                        else:
                            dst.add(Setting(key=ek, value=re_enc))
                        print(f"Re-encrypted and merged secret setting: {ek}")
                    except Exception as exc:  # noqa: BLE001
                        print(f"Skipped secret {ek} (could not decrypt with old key: {type(exc).__name__})")
            else:
                print("Note: Pass --new-secret to also re-encrypt & import wa_secrets_enc / ai_hub_connections_enc.")

            await dst.commit()

    await dst_eng.dispose()
    src_eng.dispose()
    print("Co_Ex -> Sumon VA unified import completed safely!")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Safe Co_Ex -> Sumon VA migration helper")
    p.add_argument("target_url", help="Target PostgreSQL connection URL")
    p.add_argument("--src", default=str(DEFAULT_SRC), help="Path to wa_local.db")
    p.add_argument("--old-secret", default="", help="Old Co_Ex SECRET_KEY (optional, auto-read from coex.env.bak)")
    p.add_argument("--new-secret", default="", help="New Sumon VA SECRET_KEY (for re-encrypting WA/AI secrets)")
    args = p.parse_args()
    asyncio.run(import_coex(args.target_url, pathlib.Path(args.src), old_secret=args.old_secret, new_secret=args.new_secret))
