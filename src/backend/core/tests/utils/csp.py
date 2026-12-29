"""Browser policies recorded with Django 5.2 and django-csp."""

import os

from django.conf import settings
from django.test import Client, override_settings

from impress.settings import Base, Production

DENY_ALL = {
    name: ["'none'"]
    for name in (
        "base-uri",
        "child-src",
        "connect-src",
        "default-src",
        "font-src",
        "form-action",
        "frame-ancestors",
        "frame-src",
        "img-src",
        "manifest-src",
        "media-src",
        "object-src",
        "prefetch-src",
        "script-src",
        "style-src",
        "worker-src",
    )
}


def assert_csp(response, expected):
    """Keep absent directives distinct from explicit restrictions and fallback sources."""
    if expected is None:
        assert "Content-Security-Policy" not in response
        return

    actual = {}
    for directive in response["Content-Security-Policy"].split(";"):
        name, *sources = directive.split()
        assert name not in actual
        assert sources.count("data:") <= 1
        # Browsers ignore 'none' when the directive also lists other sources.
        actual[name] = set(sources) - {"'none'"} if len(sources) > 1 else set(sources)
    assert actual == {
        name: set() if sources is True else set(sources)
        for name, sources in expected.items()
        if sources is not False
    }, response.wsgi_request.path


@override_settings(
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
)
def check_csp_environment():
    """Check CSP in a fresh Django process without a Redis service."""
    development = os.environ["DJANGO_CONFIGURATION"] == "Development"
    assert settings.DEBUG is development
    prefixes = (
        ["/api/v1.0/config/", "/other"]
        if "CONTENT_SECURITY_POLICY_EXCLUDE_URL_PREFIXES" in os.environ
        else ["/admin"]
    )
    assert Base.CONTENT_SECURITY_POLICY_EXCLUDE_URL_PREFIXES == prefixes
    assert Production.CONTENT_SECURITY_POLICY_EXCLUDE_URL_PREFIXES == prefixes
    if development:
        prefixes.extend(["/api/v1.0/swagger", "/api/v1.0/redoc", "/silk"])
    expected = DENY_ALL
    if os.environ.get("CONTENT_SECURITY_POLICY_DIRECTIVES") == "{}":
        expected = {}
    elif "CONTENT_SECURITY_POLICY_DIRECTIVES" in os.environ:
        expected = {
            "img-src": ["'self'", "https://images.example"],
            "base-uri": ["'none'"],
            "object-src": True,
            "font-src": True,
            "upgrade-insecure-requests": True,
            "block-all-mixed-content": False,
            "sandbox": True,
            "frame-ancestors": False,
            "form-action": False,
        }
    assert settings.CONTENT_SECURITY_POLICY_EXCLUDE_URL_PREFIXES == prefixes
    assert settings.SECURE_CSP == expected

    policy = {"default-src": ["'self'"], **expected}
    client = Client()
    redirect = client.get("/admin", secure=True)
    assert redirect.status_code == 301
    assert_csp(redirect, None)
    for path, status in (
        ("/admin/", 302),
        ("/api/v1.0/configuration/", 404),
        ("/api/v1.0/authenticate/", 302),
        ("/other/page", 404),
        ("/api/v1.0/config/", 200),
        ("/api/v1.0/swagger/", 200 if development else 404),
        ("/api/v1.0/redoc/", 200 if development else 404),
        ("/silk/", 404),
    ):
        response = client.get(path, secure=True)
        assert response.status_code == status, path
        excluded = path.startswith(tuple(prefixes)) or (
            development and response.status_code == 404
        )
        assert_csp(response, None if excluded else policy)
        if not development:
            assert (
                response["Strict-Transport-Security"]
                == "max-age=60; includeSubDomains; preload"
            )

    if not development:
        assert client.get("/api/v1.0/config/").status_code == 301
        login = Client().get("/api/v1.0/authenticate/", secure=True)
        assert login.status_code == 302
        cookie = login.cookies["docs_sessionid"]
        assert cookie["secure"] is True
        assert cookie["httponly"] is True
        assert cookie["samesite"] == "Lax"
        assert cookie["path"] == "/"
        assert cookie["max-age"] == 43200
