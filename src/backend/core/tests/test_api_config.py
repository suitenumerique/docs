"""
Test config API endpoints in the Impress core app.
"""

import json
from unittest.mock import patch

from django.test import override_settings

import pytest
from rest_framework.status import (
    HTTP_200_OK,
)
from rest_framework.test import APIClient
from rest_framework.throttling import SimpleRateThrottle

from core import factories

pytestmark = pytest.mark.django_db


@override_settings(
    AI_BOT={"name": "Test Bot", "color": "#000000"},
    AI_FEATURE_ENABLED=False,
    AI_FEATURE_BLOCKNOTE_ENABLED=False,
    AI_FEATURE_LEGACY_ENABLED=False,
    API_USERS_SEARCH_QUERY_MIN_LENGTH=6,
    COLLABORATION_HTTP_FALLBACK_AWARENESS_ENABLED=False,
    COLLABORATION_HTTP_FALLBACK_JSON_ENABLED=True,
    COLLABORATION_HTTP_FALLBACK_SYNC_INTERVAL=30000,
    COLLABORATION_LOCAL_DOC_RETENTION_DAYS=15,
    COLLABORATION_VERSION_GRANULARITY_MS=45000,
    COLLABORATION_WS_URL="http://testcollab/",
    COLLABORATION_WS_INACTIVITY_TIMEOUT=300,
    CONVERSION_UPLOAD_ENABLED=False,
    DUPLICATE_CHILDREN_FEATURE_ENABLED=False,
    FRONTEND_CSS_URL="http://testcss/",
    FRONTEND_JS_URL="http://testjs/",
    FRONTEND_REPOSITORY_URL="http://testrepository/",
    FRONTEND_THEME="test-theme",
    MEDIA_BASE_URL="http://testserver/",
    POSTHOG_CAPTURE_PAGEVIEW=False,
    POSTHOG_KEY="132456",
    POSTHOG_HOST="https://eu.i.posthog-test.com",
    RELEASE="1.0.0",
    SENTRY_DSN="https://sentry.test/123",
    THEME_CUSTOMIZATION_FILE_PATH="",
)
@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config(is_authenticated):
    """Anonymous users should be allowed to get the configuration."""
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    response = client.get("/api/v1.0/config/")
    assert response.status_code == HTTP_200_OK
    assert response.json() == {
        "AI_BOT": {"name": "Test Bot", "color": "#000000"},
        "AI_FEATURE_ENABLED": False,
        "AI_FEATURE_BLOCKNOTE_ENABLED": False,
        "AI_FEATURE_LEGACY_ENABLED": False,
        "API_USERS_SEARCH_QUERY_MIN_LENGTH": 6,
        "COLLABORATION_HTTP_FALLBACK_AWARENESS_ENABLED": False,
        "COLLABORATION_HTTP_FALLBACK_JSON_ENABLED": True,
        "COLLABORATION_HTTP_FALLBACK_SYNC_INTERVAL": 30000,
        "COLLABORATION_LOCAL_DOC_RETENTION_DAYS": 15,
        "COLLABORATION_VERSION_GRANULARITY_MS": 45000,
        "COLLABORATION_WS_URL": "http://testcollab/",
        "COLLABORATION_WS_INACTIVITY_TIMEOUT": 300,
        "CONVERSION_FILE_EXTENSIONS_ALLOWED": [".docx", ".md"],
        "CONVERSION_FILE_MAX_SIZE": 20971520,
        "CONVERSION_UPLOAD_ENABLED": False,
        "DOCUMENT_IMAGE_MAX_SIZE": 10485760,
        "DUPLICATE_CHILDREN_FEATURE_ENABLED": False,
        "ENVIRONMENT": "test",
        "FRONTEND_CSS_URL": "http://testcss/",
        "FRONTEND_HOMEPAGE_FEATURE_ENABLED": True,
        "FRONTEND_JS_URL": "http://testjs/",
        "FRONTEND_REPOSITORY_URL": "http://testrepository/",
        "FRONTEND_SILENT_LOGIN_ENABLED": False,
        "FRONTEND_THEME": "test-theme",
        "LANGUAGES": [
            ["en-us", "English"],
            ["fr-fr", "Français"],
            ["de-de", "Deutsch"],
            ["nl-nl", "Nederlands"],
            ["es-es", "Español"],
        ],
        "LANGUAGE_CODE": "en-us",
        "MEDIA_BASE_URL": "http://testserver/",
        "POSTHOG_CAPTURE_PAGEVIEW": False,
        "POSTHOG_KEY": "132456",
        "POSTHOG_HOST": "https://eu.i.posthog-test.com",
        "REACTIONS_MAX_PER_COMMENT": 15,
        "RELEASE_VERSION": "1.0.0",
        "SENTRY_DSN": "https://sentry.test/123",
        "TRASHBIN_CUTOFF_DAYS": 30,
        "theme_customization": {},
    }
    policy_list = sorted(response.headers["Content-Security-Policy"].split("; "))
    assert policy_list == [
        "base-uri 'none'",
        "child-src 'none'",
        "connect-src 'none'",
        "default-src 'none'",
        "font-src 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
        "frame-src 'none'",
        "img-src 'none'",
        "manifest-src 'none'",
        "media-src 'none'",
        "object-src 'none'",
        "prefetch-src 'none'",
        "script-src 'none'",
        "style-src 'none'",
        "worker-src 'none'",
    ]


@override_settings(
    THEME_CUSTOMIZATION_FILE_PATH="/not/existing/file.json",
)
@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config_with_invalid_theme_customization_file(is_authenticated):
    """Anonymous users should be allowed to get the configuration."""
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    response = client.get("/api/v1.0/config/")
    assert response.status_code == HTTP_200_OK
    content = response.json()
    assert content["theme_customization"] == {}


@override_settings(
    THEME_CUSTOMIZATION_FILE_PATH="/configuration/theme/invalid.json",
)
@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config_with_invalid_json_theme_customization_file(is_authenticated, fs):
    """Anonymous users should be allowed to get the configuration."""
    fs.create_file(
        "/configuration/theme/invalid.json",
        contents="invalid json",
    )
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    response = client.get("/api/v1.0/config/")
    assert response.status_code == HTTP_200_OK
    content = response.json()
    assert content["theme_customization"] == {}


@override_settings(
    THEME_CUSTOMIZATION_FILE_PATH="/configuration/theme/default.json",
)
@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config_with_theme_customization(is_authenticated, fs):
    """Anonymous users should be allowed to get the configuration."""
    fs.create_file(
        "/configuration/theme/default.json",
        contents=json.dumps(
            {
                "colors": {
                    "primary": "#000000",
                    "secondary": "#000000",
                },
            }
        ),
    )
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    response = client.get("/api/v1.0/config/")
    assert response.status_code == HTTP_200_OK
    content = response.json()
    assert content["theme_customization"] == {
        "colors": {
            "primary": "#000000",
            "secondary": "#000000",
        },
    }


@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config_with_original_theme_customization(is_authenticated, settings):
    """Anonymous users should be allowed to get the configuration."""
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    response = client.get("/api/v1.0/config/")
    assert response.status_code == HTTP_200_OK
    content = response.json()

    with open(settings.THEME_CUSTOMIZATION_FILE_PATH, "r", encoding="utf-8") as f:
        theme_customization = json.load(f)

    assert content["theme_customization"] == theme_customization


@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config_not_throttled(is_authenticated):
    """
    The configuration is the same for every visitor, so it is not throttled:
    it is served even when every rate throttle refuses the request.
    """
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    with (
        patch.object(SimpleRateThrottle, "allow_request", return_value=False),
        patch.object(SimpleRateThrottle, "wait", return_value=None),
    ):
        response = client.get("/api/v1.0/config/")

    assert response.status_code == HTTP_200_OK


@pytest.mark.parametrize("is_authenticated", [False, True])
def test_api_config_cacheable(is_authenticated, settings):
    """
    The configuration can be kept by browsers and shared caches: it says so,
    does not vary on the cookies and sets none.
    """
    settings.API_CONFIG_CACHE_MAX_AGE = 120
    client = APIClient()

    if is_authenticated:
        user = factories.UserFactory()
        client.force_login(user)

    response = client.get("/api/v1.0/config/")

    assert response.status_code == HTTP_200_OK
    assert response["Cache-Control"] == "public, max-age=120"
    assert "cookie" not in response.get("Vary", "").lower()
    assert not response.cookies


def test_api_config_cache_max_age_default(settings):
    """By default the configuration can be kept for 5 minutes."""
    assert settings.API_CONFIG_CACHE_MAX_AGE == 300


def test_api_config_posthog_capture_pageview_default(settings):
    """Pageviews are sent unless an instance turns them off."""
    assert settings.POSTHOG_CAPTURE_PAGEVIEW is True


def test_api_config_language_independent(settings):
    """
    The configuration is shared by caches that ignore the cookies: it must be
    the same whatever the language cookie, so the AI bot has no translated
    default name.
    """
    client = APIClient()
    default = client.get("/api/v1.0/config/")

    client.cookies[settings.LANGUAGE_COOKIE_NAME] = "fr-fr"
    french = client.get("/api/v1.0/config/")

    assert default.status_code == HTTP_200_OK
    assert default.json()["AI_BOT"] == {"name": None, "color": "#8bc6ff"}
    assert french.json() == default.json()
