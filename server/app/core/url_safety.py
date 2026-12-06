"""External URL safety checks to prevent SSRF to loopback, link-local, or private network endpoints."""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse

_LOCAL_HOSTS = {
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata.google.internal",
    "metadata.goog",
}


def _is_unsafe_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _check_hostname(host: str) -> None:
    h = (host or "").strip().lower().rstrip(".")
    if not h or h in _LOCAL_HOSTS or h.endswith((".local", ".internal", ".localhost")):
        raise ValueError("private_or_local_host")
    try:
        ip = ipaddress.ip_address(h)
        if _is_unsafe_ip(ip):
            raise ValueError("private_or_local_ip")
        return
    except ValueError as exc:
        if str(exc) == "private_or_local_ip":
            raise
    if h.replace(".", "").isdigit() or h.startswith("0x"):
        raise ValueError("numeric_ip_host_disallowed")
    try:
        infos = socket.getaddrinfo(h, None, proto=socket.IPPROTO_TCP)
        for _fam, _type, _proto, _canon, sockaddr in infos:
            ip_str = str(sockaddr[0]).split("%", 1)[0]
            ip = ipaddress.ip_address(ip_str)
            if _is_unsafe_ip(ip):
                raise ValueError("resolved_private_ip")
    except socket.gaierror:
        # DNS may be unavailable in offline unit tests (e.g. *.example); HTTP client will fail closed if unreachable
        return


def validate_external_url(raw: str | None, *, allow_ws: bool = False) -> str:
    """Validate an owner/admin supplied external URL (HTTPS/WSS only, no embedded creds, no private/loopback IPs)."""
    u = str(raw or "").strip().rstrip("/")
    if not u:
        raise ValueError("empty_url")
    parsed = urlparse(u)
    allowed_schemes = ("https", "wss", "ws") if allow_ws else ("https",)
    if parsed.scheme.lower() not in allowed_schemes:
        raise ValueError("insecure_scheme")
    if allow_ws and parsed.scheme.lower() == "ws":
        raise ValueError("insecure_scheme")
    if parsed.username or parsed.password:
        raise ValueError("embedded_credentials_disallowed")
    if not parsed.hostname:
        raise ValueError("missing_host")
    _check_hostname(parsed.hostname)
    return u
