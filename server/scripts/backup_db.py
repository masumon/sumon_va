"""Manual / schedulable database backup for Sumon VA (audit D1, 2026-12-06).

Supabase's free tier has NO automatic backup, and everything the assistant knows —
contacts, config, encrypted AI keys, history — lives in that one database. This script
takes a full `pg_dump` of it into a timestamped, gzipped file and prunes backups older
than the retention window (14 days by default, the plan recorded in docs/HANDOFF.md).

Usage (DATABASE_URL must point at the VA database — the same value Render uses):

    DATABASE_URL=postgresql://... python scripts/backup_db.py [--out DIR] [--keep-days 14]

Requires `pg_dump` on PATH (any recent PostgreSQL client). The dump is written via a
temporary file and renamed only when pg_dump succeeds, so a failed run never leaves a
truncated file that looks like a good backup. Restoring is a plain `psql < file` (see
docs/BACKUP.md). Scheduling this daily is the owner's decision — see docs/BACKUP.md for
the ready GitHub Actions recipe and the one action still needed from the owner.
"""
from __future__ import annotations

import argparse
import gzip
import os
import shutil
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser(description="Back up the Sumon VA database with pg_dump.")
    ap.add_argument("--out", default=os.environ.get("VA_BACKUP_DIR", "backups"), help="directory for backup files")
    ap.add_argument("--keep-days", type=int, default=14, help="delete backups older than this many days")
    args = ap.parse_args()

    url = os.environ.get("DATABASE_URL", "")
    if not url:
        print("DATABASE_URL is not set — nothing to back up.", file=sys.stderr)
        return 2
    # pg_dump wants a plain postgres:// URL; the app stores the SQLAlchemy form.
    url = url.replace("postgresql+asyncpg://", "postgresql://", 1).replace("postgres://", "postgresql://", 1)
    if shutil.which("pg_dump") is None:
        print("pg_dump not found on PATH — install the PostgreSQL client tools first.", file=sys.stderr)
        return 2

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    final = out_dir / f"sumon_va-{stamp}.sql.gz"
    tmp_sql = out_dir / f".tmp-{stamp}.sql"

    try:
        with open(tmp_sql, "wb") as fh:
            subprocess.run(["pg_dump", "--no-owner", "--no-privileges", url], stdout=fh, check=True)
        with open(tmp_sql, "rb") as src, gzip.open(final, "wb") as dst:
            shutil.copyfileobj(src, dst)
    except subprocess.CalledProcessError as exc:
        print(f"pg_dump failed (exit {exc.returncode}) — no backup written.", file=sys.stderr)
        return 1
    finally:
        tmp_sql.unlink(missing_ok=True)

    cutoff = datetime.now(timezone.utc) - timedelta(days=args.keep_days)
    pruned = 0
    for old in out_dir.glob("sumon_va-*.sql.gz"):
        if old != final and datetime.fromtimestamp(old.stat().st_mtime, tz=timezone.utc) < cutoff:
            old.unlink()
            pruned += 1
    print(f"Backup written: {final} ({final.stat().st_size / 1e6:.1f} MB); pruned {pruned} old file(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
