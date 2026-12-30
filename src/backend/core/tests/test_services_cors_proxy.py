"""Tests for the document image proxy service."""

import io
import socket
import ssl
from unittest.mock import Mock

import pytest

from core.services import cors_proxy
from core.services.cors_proxy import FetchResource


@pytest.mark.parametrize("mode", ["never_started", "complete", "partial", "error"])
def test_fetch_resource_closes_response_and_session(mode):
    """Test fetch resource closes response and session."""
    response = Mock()
    session = Mock()

    def chunks():
        """Chunks."""
        yield b"image"
        if mode == "error":
            raise OSError("read failed")
        yield b"data"

    response.iter_content.return_value = chunks()
    resource = FetchResource(response, session)
    content = iter(resource)
    if mode == "complete":
        assert b"".join(content) == b"imagedata"
    elif mode == "partial":
        assert next(content) == b"image"
        content.close()
    elif mode == "error":
        with pytest.raises(OSError, match="read failed"):
            list(content)
    resource.close()
    resource.close()
    response.close.assert_called_once_with()
    session.close.assert_called_once_with()


@pytest.mark.parametrize(
    "case",
    [
        (
            "https://EXAMPLE.com:8443/image",
            "example.com",
            8443,
            "example.com:8443",
            "8.8.8.8",
            socket.AF_INET,
            False,
        ),
        (
            "https://bücher.example/image",
            "xn--bcher-kva.example",
            443,
            "xn--bcher-kva.example",
            "8.8.8.8",
            socket.AF_INET,
            False,
        ),
        (
            "http://example.com.:8080/image",
            "example.com.",
            8080,
            "example.com.:8080",
            "8.8.8.8",
            socket.AF_INET,
            False,
        ),
        (
            "https://example.com.:8443/image",
            "example.com.",
            8443,
            "example.com.:8443",
            "8.8.8.8",
            socket.AF_INET,
            False,
        ),
        (
            "https://[2606:4700:4700::1111]:8443/image",
            "2606:4700:4700::1111",
            8443,
            "[2606:4700:4700::1111]:8443",
            "2606:4700:4700::1111",
            socket.AF_INET6,
            True,
        ),
    ],
)
def test_pinned_transport_uses_checked_address_and_origin(monkeypatch, case):
    """Test pinned transport uses checked address and origin."""
    url, hostname, port, host_header, address, family, is_literal = case
    attempts = []
    sent = []
    tls = []
    lookups = []

    class FakeSocket:
        """FakeSocket."""

        def __init__(self, family, kind):
            """init  ."""
            assert kind == socket.SOCK_STREAM
            self.family = family
            _ = kind

        def settimeout(self, value):
            """Settimeout."""
            assert 0 < value <= 10

        def connect(self, address):
            """Connect."""
            attempts.append((self.family, address))

        def sendall(self, data):
            """Sendall."""
            sent.append(data)

        def makefile(self, *args, **kwargs):
            """Makefile."""
            return io.BytesIO(
                b"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 5\r\n\r\nimage"
            )

        def close(self):
            """Close."""

    def resolve(host, port, family, kind):
        """Resolve."""
        lookups.append((host, port, family, kind))
        return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", port))]

    def wrap(**kwargs):
        """Wrap."""
        tls.append(kwargs)
        return (kwargs["sock"], True)

    monkeypatch.setattr(cors_proxy.socket, "getaddrinfo", resolve)
    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    monkeypatch.setattr("urllib3.connection._ssl_wrap_socket_and_match_hostname", wrap)
    resource = cors_proxy.fetch(url, {})
    assert b"".join(resource) == b"image"
    assert lookups == (
        [] if is_literal else [(hostname, port, socket.AF_UNSPEC, socket.SOCK_STREAM)]
    )
    assert attempts == [
        (family, (address, port, 0, 0) if is_literal else (address, port))
    ]
    assert f"Host: {host_header}\r\n".encode() in b"".join(sent)
    if url.startswith("https:"):
        assert tls[0]["server_hostname"] == hostname.rstrip(".")
        assert tls[0]["cert_reqs"] == "CERT_REQUIRED"
    else:
        assert not tls


@pytest.mark.parametrize(
    "records",
    [
        [],
        [(2, 1, 0, "", ("8.8.8.8", 443)), (2, 1, 0, "", ("127.0.0.1", 443))],
        [(2, 1, 0, "", ("::1", 443))],
        [(10, 1, 0, "", ("2606:4700:4700::1111", 443, 0, 1))],
        [(2, 1, 0, "", ("8.8.8.8", 80))],
        [(10, 1, 0, "", ("2606:4700:4700::1111%eth0", 443, 0, 0))],
        [(2, 1, 0, "", (134744072, 443))],
    ],
)
def test_invalid_records_never_dial(monkeypatch, records):
    """Test invalid records never dial."""
    monkeypatch.setattr(cors_proxy.socket, "getaddrinfo", lambda *args: records)
    dial = Mock(side_effect=AssertionError("unexpected dial"))
    monkeypatch.setattr(cors_proxy.socket, "socket", dial)
    with pytest.raises(cors_proxy.BlockedDestination):
        cors_proxy.fetch("https://example.com/image", {})
    dial.assert_not_called()


def test_fallback_uses_shared_budget_and_closes_failed_socket(monkeypatch):
    """Test fallback uses shared budget and closes failed socket."""
    now = [0.0]
    sockets = []

    class FakeSocket:
        """FakeSocket."""

        def __init__(self, family, kind):
            """init  ."""
            self.closed = False
            self.timeout = None
            _ = family, kind
            sockets.append(self)

        def settimeout(self, value):
            """Settimeout."""
            self.timeout = value

        def connect(self, address):
            """Connect."""
            _ = address
            now[0] += 6
            raise OSError("unreachable")

        def close(self):
            """Close."""
            self.closed = True

    monkeypatch.setattr(cors_proxy.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    addresses = [(socket.AF_INET, ("8.8.8.8", 443))] * 3
    adapter = cors_proxy.PinnedAdapter("https", "example.com", 443, addresses)
    new_conn = "_new_conn"
    connection = getattr(adapter.pool, new_conn)()
    with pytest.raises(Exception, match="Unable to connect"):
        getattr(connection, new_conn)()
    assert [sock.timeout for sock in sockets] == [10, 4]
    assert all(sock.closed for sock in sockets)
    adapter.close()


@pytest.mark.parametrize(
    "requests_ca,curl_ca,expected",
    [
        ("/first", "/second", "/first"),
        ("", "/second", "/second"),
        ("/first", "", "/first"),
        ("", "", True),
    ],
)
def test_ca_selection_and_direct_session(monkeypatch, requests_ca, curl_ca, expected):
    """Test ca selection and direct session."""
    monkeypatch.setenv("REQUESTS_CA_BUNDLE", requests_ca)
    monkeypatch.setenv("CURL_CA_BUNDLE", curl_ca)
    monkeypatch.setenv("HTTPS_PROXY", "http://proxy.example:1234")
    monkeypatch.setattr(cors_proxy, "_addresses", lambda *args: [])
    response = Mock()
    send = Mock(return_value=response)
    monkeypatch.setattr(cors_proxy.requests.Session, "send", send)
    resource = cors_proxy.fetch("https://example.com/image", {})
    assert send.call_args.kwargs["verify"] == expected
    assert send.call_args.kwargs["proxies"] == {}
    assert "Authorization" not in send.call_args.args[0].headers
    assert resource.session.trust_env is False
    resource.close()


def test_reconnect_remains_pinned_and_falls_back(monkeypatch):
    """Test reconnect remains pinned and falls back."""
    attempts = []
    lookups = Mock(
        return_value=[
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 80)),
            (
                socket.AF_INET6,
                socket.SOCK_STREAM,
                0,
                "",
                ("2606:4700:4700::1111", 80, 0, 0),
            ),
        ]
    )

    class FakeSocket:
        """FakeSocket."""

        def __init__(self, family, kind):
            """init  ."""
            self.family = family
            _ = kind

        def settimeout(self, value):
            """Settimeout."""

        def connect(self, address):
            """Connect."""
            attempts.append((self.family, address))
            if self.family == socket.AF_INET:
                raise OSError("unreachable")

        def close(self):
            """Close."""

    monkeypatch.setattr(cors_proxy.socket, "getaddrinfo", lookups)
    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    resolve_addresses = "_addresses"
    addresses = getattr(cors_proxy, resolve_addresses)("example.com", 80)
    adapter = cors_proxy.PinnedAdapter("http", "example.com", 80, addresses)
    new_conn = "_new_conn"
    connection = getattr(adapter.pool, new_conn)()
    getattr(connection, new_conn)().close()
    getattr(connection, new_conn)().close()
    assert (
        attempts
        == [
            (socket.AF_INET, ("8.8.8.8", 80)),
            (socket.AF_INET6, ("2606:4700:4700::1111", 80, 0, 0)),
        ]
        * 2
    )
    lookups.assert_called_once()
    adapter.close()


def test_tls_failure_does_not_try_another_address(monkeypatch):
    """Test tls failure does not try another address."""
    attempts = []
    monkeypatch.setattr(
        cors_proxy.socket,
        "getaddrinfo",
        lambda *args: [
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 443)),
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("1.1.1.1", 443)),
        ],
    )

    class FakeSocket:
        """FakeSocket."""

        def __init__(self, family, kind):
            """init  ."""

        def settimeout(self, value):
            """Settimeout."""

        def connect(self, address):
            """Connect."""
            attempts.append(address)

        def close(self):
            """Close."""

    def fail_tls(**kwargs):
        """Fail tls."""
        raise ssl.SSLCertVerificationError("bad certificate")

    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    monkeypatch.setattr(
        "urllib3.connection._ssl_wrap_socket_and_match_hostname", fail_tls
    )
    with pytest.raises(cors_proxy.UpstreamFailure):
        cors_proxy.fetch("https://example.com/image", {})
    assert attempts == [("8.8.8.8", 443)]


def test_authority_mismatch_rejected():
    """Test authority mismatch rejected."""
    adapter = cors_proxy.PinnedAdapter("https", "example.com", 443, [])
    for url in (
        "https://other.example/image",
        "http://example.com/image",
        "https://example.com:444/image",
    ):
        request = cors_proxy.requests.Request("GET", url).prepare()
        with pytest.raises(cors_proxy.requests.exceptions.InvalidURL):
            adapter.get_connection_with_tls_context(request, True)
    adapter.close()


def test_dotted_authority_mismatch_never_dials(monkeypatch):
    """Reject a connection whose original DNS host does not match the origin."""
    dial = Mock(side_effect=AssertionError("unexpected dial"))
    monkeypatch.setattr(cors_proxy.socket, "socket", dial)
    adapter = cors_proxy.PinnedAdapter("http", "example.com.", 80, [])
    request = cors_proxy.requests.Request("GET", "http://example.com/image").prepare()
    with pytest.raises(cors_proxy.requests.exceptions.InvalidURL):
        adapter.get_connection_with_tls_context(request, True)
    new_conn = "_new_conn"
    connection = getattr(adapter.pool, new_conn)()
    connection.host = "example.com"
    with pytest.raises(Exception, match="Unexpected connection authority"):
        getattr(connection, new_conn)()
    dial.assert_not_called()
    adapter.close()


def test_invalid_ca_bundle_does_not_dial_or_fallback(monkeypatch, tmp_path):
    """Test invalid ca bundle does not dial or fallback."""
    monkeypatch.setenv("REQUESTS_CA_BUNDLE", str(tmp_path / "missing"))
    monkeypatch.setattr(
        cors_proxy.socket,
        "getaddrinfo",
        lambda *args: [
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 443)),
        ],
    )
    dial = Mock(side_effect=AssertionError("unexpected dial"))
    monkeypatch.setattr(cors_proxy.socket, "socket", dial)
    with pytest.raises(cors_proxy.UpstreamFailure):
        cors_proxy.fetch("https://example.com/image", {})
    dial.assert_not_called()


@pytest.mark.parametrize("content_type", ["image/png", "text/html"])
def test_redirect_first_response_is_not_consumed_or_followed(monkeypatch, content_type):
    """Test redirect first response is not consumed or followed."""
    attempts = []

    class FakeSocket:
        """FakeSocket."""

        def __init__(self, family, kind):
            """init  ."""

        def settimeout(self, value):
            """Settimeout."""

        def connect(self, address):
            """Connect."""
            attempts.append(address)

        def sendall(self, data):
            """Sendall."""

        def makefile(self, *args, **kwargs):
            """Makefile."""
            return io.BytesIO(
                (
                    "HTTP/1.1 302 Found\r\nLocation: http://other.example/\r\n"
                    f"Content-Type: {content_type}\r\nContent-Length: 5\r\n\r\nimage"
                ).encode()
            )

        def close(self):
            """Close."""

    monkeypatch.setattr(
        cors_proxy.socket,
        "getaddrinfo",
        lambda *args: [
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 80)),
        ],
    )
    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    resource = cors_proxy.fetch("http://example.com/image", {})
    assert resource.response.status_code == 302
    assert resource.response.headers["Location"] == "http://other.example/"
    assert vars(resource.response)["_content"] is False
    assert b"".join(resource) == b"image"
    assert attempts == [("8.8.8.8", 80)]


def test_netrc_and_proxy_environment_do_not_affect_transport(monkeypatch, tmp_path):
    """Test netrc and proxy environment do not affect transport."""
    netrc = tmp_path / ".netrc"
    netrc.write_text("machine example.com login secret password secret\n")
    netrc.chmod(0o600)
    monkeypatch.setenv("NETRC", str(netrc))
    monkeypatch.setenv("HTTP_PROXY", "http://proxy.example:1234")
    monkeypatch.setenv("HTTPS_PROXY", "http://proxy.example:1234")
    monkeypatch.setenv("ALL_PROXY", "http://proxy.example:1234")
    sent = []
    attempts = []

    class FakeSocket:
        """FakeSocket."""

        def __init__(self, family, kind):
            """init  ."""

        def settimeout(self, value):
            """Settimeout."""

        def connect(self, address):
            """Connect."""
            attempts.append(address)

        def sendall(self, data):
            """Sendall."""
            sent.append(data)

        def makefile(self, *args, **kwargs):
            """Makefile."""
            return io.BytesIO(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")

        def close(self):
            """Close."""

    monkeypatch.setattr(
        cors_proxy.socket,
        "getaddrinfo",
        lambda *args: [
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 80)),
        ],
    )
    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    resource = cors_proxy.fetch("http://example.com/image", {})
    resource.close()
    assert attempts == [("8.8.8.8", 80)]
    assert b"Authorization:" not in b"".join(sent)
    assert b"GET /image HTTP/1.1" in b"".join(sent)


def test_pool_reconnect_uses_pinned_transport(monkeypatch):
    """Reconnect through the pool without resolving the origin again."""
    attempts = []
    lookup = Mock(
        return_value=[
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 80)),
        ]
    )

    class FakeSocket:
        """Provide a closed HTTP connection."""

        def __init__(self, family, kind):
            assert (family, kind) == (socket.AF_INET, socket.SOCK_STREAM)

        def settimeout(self, value):
            """Accept the connect timeout."""
            assert value > 0

        def connect(self, address):
            """Record the numeric address."""
            attempts.append(address)

        def sendall(self, data):
            """Accept the request."""
            assert b"Host: example.com" in data

        def makefile(self, *args, **kwargs):
            """Return a response that forces a reconnect."""
            return io.BytesIO(
                b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 1\r\n\r\nx"
            )

        def close(self):
            """Close the fake socket."""

    monkeypatch.setattr(cors_proxy.socket, "getaddrinfo", lookup)
    monkeypatch.setattr(cors_proxy.socket, "socket", FakeSocket)
    resource = cors_proxy.fetch("http://example.com/image", {})
    assert b"".join(resource.response.iter_content()) == b"x"
    request = cors_proxy.requests.Request("GET", "http://example.com/image").prepare()
    second = resource.session.send(
        request, stream=True, allow_redirects=False, timeout=(10, 10), proxies={}
    )
    assert b"".join(second.iter_content()) == b"x"
    second.close()
    resource.close()
    assert attempts == [("8.8.8.8", 80)] * 2
    lookup.assert_called_once()
