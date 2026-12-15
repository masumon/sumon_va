"""Sign-in brute-force guard used by the phone's sign-in routes (routes/inbox.py).

Moved here from the old, never-mounted `routes/auth.py` (F-22 cleanup, 2026-12-15) so the
dead website-era login/2FA routes could be deleted without touching the live phone sign-in.
In-memory per-IP tracker — fine for the single-worker free-tier server.
"""
from collections import defaultdict, deque
from time import time

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.admin_security import next_failure_state
from app.models.models import AdminUser

_MAX_FAILURES = 5
_LOCKOUT_SECONDS = 300  # 5 minutes

_login_failures: dict[str, deque] = defaultdict(lambda: deque(maxlen=_MAX_FAILURES))


def _client_ip(request: Request) -> str:
    # One source of truth (Cloudflare-aware) for login lockouts and rate limits.
    from app.core.rate_limit import client_ip

    return client_ip(request)


def _is_locked(ip: str) -> bool:
    now = time()
    recent = [t for t in _login_failures[ip] if now - t < _LOCKOUT_SECONDS]
    _login_failures[ip] = deque(recent, maxlen=_MAX_FAILURES)
    return len(recent) >= _MAX_FAILURES


def _record_failure(ip: str) -> None:
    _login_failures[ip].append(time())


def _clear_failures(ip: str) -> None:
    _login_failures.pop(ip, None)


async def _register_account_failure(db: AsyncSession, user: AdminUser) -> None:
    """Count a failed sign-in on the account itself; lock it after repeated failures."""
    user.failed_login_count, user.locked_until = next_failure_state(user.failed_login_count)
    await db.commit()
