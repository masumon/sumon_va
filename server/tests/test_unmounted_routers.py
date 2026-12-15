"""Audit S1 (2026-12-06), F-22 cleanup (2026-12-15): the dead website login routes are deleted; the live
sign-in lockout helpers now live in app/core/login_guard.py.

Original note — the two routers that were never mounted, and the live helpers inside one of them.

`routes/auth.py` and `routes/passkeys.py` are NOT mounted (nothing includes them in
`app/main.py` / `app/api/v1/router.py`), so their routes answer 404 in production. But
`routes/inbox.py` — a live router — imports the login-lockout helpers from `auth.py`.
These tests pin both halves of that trap:

1. the helpers inbox.py borrows really work (lock after 5 failures, clear on success);
2. the unmounted routers stay unmounted, while the live routes stay mounted.
"""
import itertools

from app.core import login_guard as auth_routes

_ip_counter = itertools.count(1)


def _fresh_ip() -> str:
    return f"198.51.100.{next(_ip_counter)}"  # TEST-NET-2, unique per test: the failure table is module-global


def test_lockout_helpers_borrowed_by_inbox_work():
    ip = _fresh_ip()
    assert auth_routes._is_locked(ip) is False
    for _ in range(auth_routes._MAX_FAILURES - 1):
        auth_routes._record_failure(ip)
    assert auth_routes._is_locked(ip) is False  # one short of the limit: still open
    auth_routes._record_failure(ip)
    assert auth_routes._is_locked(ip) is True  # limit reached: locked
    auth_routes._clear_failures(ip)
    assert auth_routes._is_locked(ip) is False  # a successful sign-in clears the slate


def test_client_ip_helper_uses_the_peer_when_no_proxy_headers():
    class _Client:
        host = "203.0.113.7"

    class _Req:
        headers: dict = {}
        client = _Client()

    assert auth_routes._client_ip(_Req()) == "203.0.113.7"


def test_unmounted_routers_stay_unmounted_and_live_routes_stay():
    from app.main import app

    paths = {r.path for r in app.routes}
    # The dormant routers (would-be mount points) must not appear:
    assert "/api/v1/auth/login" not in paths
    assert not any(p.startswith("/api/v1/passkeys") for p in paths)
    assert not any(p.startswith("/api/v1/auth/") for p in paths)
    # …while the live surface the phone actually uses is untouched:
    assert "/health" in paths
    assert "/api/v1/admin/inbox/channels" in paths
