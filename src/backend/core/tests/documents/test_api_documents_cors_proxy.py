"""Test on the CORS proxy API for documents."""

import socket
import unittest.mock
from copy import deepcopy

import pytest
import responses
from requests.exceptions import RequestException
from rest_framework.test import APIClient

from core import factories
from core.tests.utils.csp import DENY_ALL, assert_csp

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    "directives, proxy_images",
    [
        (DENY_ALL, ["data:"]),
        (
            {"img-src": ["'self'", "https://images.example"]},
            ["'self'", "https://images.example", "data:"],
        ),
        (
            {"img-src": ["data:", "https://images.example"]},
            ["data:", "https://images.example"],
        ),
        ({"default-src": ["'none'"]}, ["data:"]),
        ({"default-src": ["https://assets.example"]}, ["data:"]),
        ({"base-uri": ["'none'"]}, ["data:"]),
        ({}, ["data:"]),
        ({"img-src": True}, ["data:"]),
        ({"default-src": None}, ["data:"]),
    ],
)
@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_policy(
    mock_getaddrinfo, settings, directives, proxy_images
):
    """Only responses returned by the proxy add data images, even on an error."""
    settings.SECURE_CSP = deepcopy(directives)
    ordinary = {"default-src": ["'self'"], **directives}
    if ordinary["default-src"] is None:
        del ordinary["default-src"]
    proxy = {**ordinary, "img-src": proxy_images}
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/logo-gouv.png"
    responses.get(
        url_to_fetch, body=b"image-data", status=200, content_type="image/png"
    )
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 200
    assert response.headers["Content-Type"] == "image/png"
    assert response.headers["Content-Disposition"] == "attachment;"
    assert b"".join(response.streaming_content) == b"image-data"
    assert_csp(response, proxy)
    assert_csp(client.get("/api/v1.0/config/"), ordinary or None)

    failed = client.get(f"/api/v1.0/documents/{document.id!s}/cors-proxy/")
    assert failed.status_code == 400
    assert failed.json() == {"detail": "Missing 'url' query parameter"}
    assert_csp(failed, proxy)
    assert_csp(client.get("/api/v1.0/config/"), ordinary or None)


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_url_with_surrounding_whitespace(mock_getaddrinfo):
    """
    URLs with leading or trailing whitespace must still be proxied successfully,
    otherwise images whose `src` has stray whitespace are missing from the PDF export.
    """
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/logo-gouv.png"
    responses.get(
        url_to_fetch, body=b"image-data", status=200, content_type="image/png"
    )
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url=   {url_to_fetch}   "
    )
    assert response.status_code == 200
    assert response.headers["Content-Type"] == "image/png"
    assert b"".join(response.streaming_content) == b"image-data"


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_anonymous_document_not_public(mock_getaddrinfo):
    """Test the CORS proxy API for documents with an anonymous user and a non-public document."""
    document = factories.DocumentFactory(link_reach="authenticated")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/logo-gouv.png"
    responses.get(url_to_fetch, body=b"", status=200, content_type="image/png")
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 401
    assert_csp(response, DENY_ALL)
    assert response.json() == {
        "detail": "Authentication credentials were not provided."
    }


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_authenticated_user_accessing_protected_doc(
    mock_getaddrinfo,
):
    """
    Test the CORS proxy API for documents with an authenticated user accessing a protected
    document.
    """
    document = factories.DocumentFactory(link_reach="authenticated")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)
    url_to_fetch = "https://external-url.com/assets/logo-gouv.png"
    responses.get(
        url_to_fetch, body=b"image-data", status=200, content_type="image/png"
    )
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 200
    assert response.headers["Content-Type"] == "image/png"
    assert response.headers["Content-Disposition"] == "attachment;"
    assert_csp(response, {**DENY_ALL, "img-src": ["data:"]})
    assert b"".join(response.streaming_content) == b"image-data"


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_authenticated_not_accessing_restricted_doc(
    mock_getaddrinfo,
):
    """
    Test the CORS proxy API for documents with an authenticated user not accessing a restricted
    document.
    """
    document = factories.DocumentFactory(link_reach="restricted")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)
    url_to_fetch = "https://external-url.com/assets/logo-gouv.png"
    responses.get(url_to_fetch, body=b"", status=200, content_type="image/png")
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 403
    assert_csp(response, DENY_ALL)
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_unsupported_media_type(mock_getaddrinfo):
    """Test the CORS proxy API for documents with an unsupported media type."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/index.html"
    responses.get(url_to_fetch, body=b"", status=200, content_type="text/html")
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid URL used."}


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_redirect(mock_getaddrinfo):
    """Test the CORS proxy API for documents with a redirect."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/index.html"
    responses.get(
        url_to_fetch,
        body=b"",
        status=302,
        headers={"Location": "https://external-url.com/other/assets/index.html"},
    )
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid URL used."}


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_url_not_returning_200(mock_getaddrinfo):
    """Test the CORS proxy API for documents with a URL that does not return 200."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/index.html"
    responses.get(url_to_fetch, body=b"", status=404)
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid URL used."}


@pytest.mark.parametrize(
    "url_to_fetch",
    [
        "ftp://external-url.com/assets/index.html",
        "ftps://external-url.com/assets/index.html",
        "invalid-url.com",
        "ssh://external-url.com/assets/index.html",
    ],
)
def test_api_docs_cors_proxy_invalid_url(url_to_fetch):
    """Test the CORS proxy API for documents with an invalid URL."""
    document = factories.DocumentFactory(link_reach="public")

    client = APIClient()
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "['Enter a valid URL.']"}


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_request_failed(mock_getaddrinfo):
    """Test the CORS proxy API for documents with a request failed."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a public IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://external-url.com/assets/index.html"
    responses.get(url_to_fetch, body=RequestException("Connection refused"))
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid URL used."}


@pytest.mark.parametrize(
    "url_to_fetch",
    [
        "http://localhost/image.png",
        "https://localhost/image.png",
        "http://127.0.0.1/image.png",
        "https://127.0.0.1/image.png",
        "http://0.0.0.0/image.png",
        "https://0.0.0.0/image.png",
        "http://[::1]/image.png",
        "https://[::1]/image.png",
        "http://[0:0:0:0:0:0:0:1]/image.png",
        "https://[0:0:0:0:0:0:0:1]/image.png",
    ],
)
def test_api_docs_cors_proxy_blocks_localhost(url_to_fetch):
    """Test that the CORS proxy API blocks localhost variations."""
    document = factories.DocumentFactory(link_reach="public")

    client = APIClient()
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."


@pytest.mark.parametrize(
    "url_to_fetch",
    [
        "http://10.0.0.1/image.png",
        "https://10.0.0.1/image.png",
        "http://172.16.0.1/image.png",
        "https://172.16.0.1/image.png",
        "http://192.168.1.1/image.png",
        "https://192.168.1.1/image.png",
        "http://10.255.255.255/image.png",
        "https://10.255.255.255/image.png",
        "http://172.31.255.255/image.png",
        "https://172.31.255.255/image.png",
        "http://192.168.255.255/image.png",
        "https://192.168.255.255/image.png",
    ],
)
def test_api_docs_cors_proxy_blocks_private_ips(url_to_fetch):
    """Test that the CORS proxy API blocks private IP addresses."""
    document = factories.DocumentFactory(link_reach="public")

    client = APIClient()
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."


@pytest.mark.parametrize(
    "url_to_fetch",
    [
        "http://169.254.1.1/image.png",
        "https://169.254.1.1/image.png",
        "http://169.254.255.255/image.png",
        "https://169.254.255.255/image.png",
    ],
)
def test_api_docs_cors_proxy_blocks_link_local(url_to_fetch):
    """Test that the CORS proxy API blocks link-local addresses."""
    document = factories.DocumentFactory(link_reach="public")

    client = APIClient()
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_blocks_dns_rebinding_to_private_ip(mock_getaddrinfo):
    """Test that the CORS proxy API blocks DNS rebinding attacks to private IPs."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return a private IP address
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("192.168.1.1", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://malicious-domain.com/image.png"
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."
    mock_getaddrinfo.assert_called_once()


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
@responses.activate
def test_api_docs_cors_proxy_blocks_dns_rebinding_to_localhost(mock_getaddrinfo):
    """Test that the CORS proxy API blocks DNS rebinding attacks to localhost."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return localhost
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("127.0.0.1", 0))
    ]

    client = APIClient()
    url_to_fetch = "https://malicious-domain.com/image.png"
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."
    mock_getaddrinfo.assert_called_once()


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
def test_api_docs_cors_proxy_handles_dns_resolution_failure(mock_getaddrinfo):
    """Test that the CORS proxy API handles DNS resolution failures gracefully."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to fail
    mock_getaddrinfo.side_effect = socket.gaierror("Name or service not known")

    client = APIClient()
    url_to_fetch = "https://nonexistent-domain-12345.com/image.png"
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."
    mock_getaddrinfo.assert_called_once()


@unittest.mock.patch("core.services.cors_proxy.socket.getaddrinfo")
def test_api_docs_cors_proxy_blocks_multiple_resolved_ips_if_any_private(
    mock_getaddrinfo,
):
    """Test that the CORS proxy API blocks if any resolved IP is private."""
    document = factories.DocumentFactory(link_reach="public")

    # Mock DNS resolution to return both public and private IPs
    mock_getaddrinfo.return_value = [
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("8.8.8.8", 0)),
        (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("192.168.1.1", 0)),
    ]

    client = APIClient()
    url_to_fetch = "https://example.com/image.png"
    response = client.get(
        f"/api/v1.0/documents/{document.id!s}/cors-proxy/?url={url_to_fetch}"
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid URL used."
    mock_getaddrinfo.assert_called_once()
