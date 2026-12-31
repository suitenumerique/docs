"""Outbound image fetches for the document CORS proxy."""

import ipaddress
import os
import socket
import time
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator

import requests
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.exceptions import NewConnectionError


class MalformedURL(Exception):
    """The supplied URL is invalid."""


class BlockedDestination(Exception):
    """The destination cannot be used."""


class UpstreamFailure(Exception):
    """The upstream request failed."""


class FetchResource:
    """Own the upstream response and its session."""

    def __init__(self, response, session):
        self.response = response
        self.session = session
        self.closed = False

    def close(self):
        """Close both resources once."""
        if not self.closed:
            self.closed = True
            try:
                self.response.close()
            finally:
                self.session.close()

    def __iter__(self):
        try:
            yield from self.response.iter_content(chunk_size=8192)
        finally:
            self.close()


def _validate_record(record, port):
    family, kind, proto, _, address = record
    if family not in (socket.AF_INET, socket.AF_INET6):
        raise ValueError("Invalid address family")
    if kind != socket.SOCK_STREAM or proto not in (0, socket.IPPROTO_TCP):
        raise ValueError("Invalid socket type")
    if not isinstance(address, tuple) or len(address) != (
        2 if family == socket.AF_INET else 4
    ):
        raise ValueError("Invalid socket address")
    if (
        not isinstance(address[0], str)
        or "%" in address[0]
        or not isinstance(address[1], int)
        or isinstance(address[1], bool)
    ):
        raise ValueError("Invalid socket address")
    ip = ipaddress.ip_address(address[0])
    if ip.version != (4 if family == socket.AF_INET else 6):
        raise ValueError("Address family mismatch")
    if address[1] != port:
        raise ValueError("Address port mismatch")
    if family == socket.AF_INET6 and address[2:] != (0, 0):
        raise ValueError("Invalid IPv6 socket details")
    if any(
        (
            ip.is_loopback,
            ip.is_link_local,
            ip.is_private,
            ip.is_multicast,
            ip.is_reserved,
        )
    ):
        raise ValueError(f"Access to {ip} is not allowed")
    return family, address


def _addresses(host, port):
    try:
        try:
            literal = ipaddress.ip_address(host)
        except ValueError:
            literal = None
        if literal is not None:
            family = socket.AF_INET if literal.version == 4 else socket.AF_INET6
            address = (str(literal), port)
            if family == socket.AF_INET6:
                address += (0, 0)
            records = [(family, socket.SOCK_STREAM, 0, "", address)]
        else:
            records = socket.getaddrinfo(
                host, port, socket.AF_UNSPEC, socket.SOCK_STREAM
            )
        result = [_validate_record(record, port) for record in records]
        if not result:
            raise ValueError("No IP addresses found for hostname")
        return result
    except (ValueError, OSError, TypeError) as exc:
        raise BlockedDestination(str(exc)) from exc


class DirectSession(requests.Session):
    """Keep the first response without preparing a redirect."""

    def get_redirect_target(self, resp):
        return None


class PinnedAdapter(HTTPAdapter):
    """Use only the vetted socket addresses for a single origin."""

    def __init__(self, scheme, host, port, addresses):
        self.origin = (scheme, host, port)
        self.addresses = addresses
        self.deadline = None
        super().__init__(max_retries=0)
        adapter = self

        class PinnedConnection(HTTPConnection):
            """Connect through the pinned address list."""

            def _new_conn(self):
                if (self._dns_host, self.port) != (host, port):
                    raise NewConnectionError(self, "Unexpected connection authority")
                if adapter.deadline is None:
                    adapter.deadline = time.monotonic() + 10
                last_error = None
                for family, address in adapter.addresses:
                    remaining = adapter.deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    sock = None
                    try:
                        sock = socket.socket(family, socket.SOCK_STREAM)
                        sock.settimeout(remaining)
                        sock.connect(address)
                        return sock
                    except OSError as exc:
                        last_error = exc
                        if sock is not None:
                            sock.close()
                raise NewConnectionError(self, f"Unable to connect: {last_error}")

        class PinnedHTTPConnection(PinnedConnection):
            """Use a pinned HTTP connection."""

        class PinnedHTTPSConnection(PinnedConnection, HTTPSConnection):
            """Use a pinned HTTPS connection."""

        pool_class = HTTPSConnectionPool if scheme == "https" else HTTPConnectionPool
        self.pool = pool_class(host, port, retries=False)
        self.pool.ConnectionCls = (
            PinnedHTTPSConnection if scheme == "https" else PinnedHTTPConnection
        )

    def get_connection_with_tls_context(self, request, verify, proxies=None, cert=None):
        parsed = urlsplit(request.url)
        try:
            origin = (
                parsed.scheme,
                parsed.hostname,
                parsed.port or (443 if parsed.scheme == "https" else 80),
            )
        except ValueError as exc:
            raise requests.exceptions.InvalidURL(str(exc)) from exc
        if origin != self.origin or proxies or cert:
            raise requests.exceptions.InvalidURL("Unexpected connection authority")
        return self.pool

    def close(self):
        self.pool.close()
        super().close()


def fetch(url, headers):
    """Validate and fetch an external image URL."""
    try:
        URLValidator(schemes=["http", "https"])(url)
        prepared = requests.Request("GET", url, headers=headers).prepare()
        parsed = urlsplit(prepared.url)
        host = parsed.hostname
        port = (
            parsed.port
            if parsed.port is not None
            else (443 if parsed.scheme == "https" else 80)
        )
        if (
            not host
            or "%" in host
            or not port
            or parsed.scheme not in ("http", "https")
        ):
            raise ValueError("Invalid authority")
        if host.endswith(".") and "Host" not in prepared.headers:
            prepared.headers["Host"] = parsed.netloc.rsplit("@", 1)[-1]
    except (ValidationError, ValueError, requests.RequestException) as exc:
        raise MalformedURL(str(exc)) from exc
    addresses = _addresses(host, port)
    session = DirectSession()
    session.trust_env = False
    try:
        adapter = PinnedAdapter(parsed.scheme, host, port, addresses)
        session.mount("http://", adapter)
        session.mount("https://", adapter)
        verify = (
            os.environ.get("REQUESTS_CA_BUNDLE")
            or os.environ.get("CURL_CA_BUNDLE")
            or True
        )
        response = session.send(
            prepared,
            stream=True,
            allow_redirects=False,
            timeout=(10, 10),
            verify=verify,
            proxies={},
        )
        return FetchResource(response, session)
    except (requests.RequestException, OSError) as exc:
        session.close()
        raise UpstreamFailure(str(exc)) from exc
    except Exception:
        session.close()
        raise
