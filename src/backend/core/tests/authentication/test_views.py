"""Tests for the authentication views."""

from unittest import mock

from django.test import Client

import pytest

from core import models
from core.authentication.backends import OIDCAuthenticationBackend
from core.factories import UserFactory

pytestmark = pytest.mark.django_db


def get_token(backend, payload):  # pylint: disable=unused-argument
    """Exchange the code for tokens, as the identity provider would."""
    # pylint: disable-next=protected-access
    backend._token_info = {"id_token": "id-token", "access_token": "access-token"}
    return backend._token_info  # pylint: disable=protected-access


@pytest.fixture(name="identity_provider")
def fixture_identity_provider():
    """The identity provider accepts the code and returns the user info."""
    with (
        mock.patch.object(OIDCAuthenticationBackend, "get_token", get_token),
        mock.patch.object(
            OIDCAuthenticationBackend,
            "verify_token",
            return_value={"iss": "https://idp.example.com"},
        ),
        mock.patch.object(
            OIDCAuthenticationBackend,
            "get_userinfo",
            return_value={"sub": "123", "email": "agent@example.com"},
        ),
    ):
        yield


@pytest.fixture(name="entitlements")
def fixture_entitlements():
    """The entitlements backend, refusing by default."""
    with mock.patch(
        "core.authentication.backends.get_entitlements_backend"
    ) as get_backend:
        get_backend.return_value.can_access.return_value = {"result": False}
        yield get_backend.return_value


def callback(client, silent=False, next_url=None):
    """Come back from the identity provider."""
    session = client.session
    session["oidc_states"] = {"state": {"nonce": "nonce", "code_verifier": None}}
    if silent:
        session["silent"] = True
    if next_url:
        session["oidc_login_next"] = next_url
    session.save()
    return client.get("/api/v1.0/callback/", {"code": "code", "state": "state"})


@pytest.mark.usefixtures("identity_provider", "entitlements")
def test_callback_not_entitled(settings):
    """A refused login goes back to the frontend with the reason, and leaves no user."""
    settings.LOGIN_REDIRECT_URL_FAILURE = "https://docs.example.com/"
    client = Client()

    with mock.patch("core.authentication.backends.posthog_capture") as capture:
        response = callback(client)

    assert response.status_code == 302
    assert response["Location"] == (
        "https://docs.example.com/?auth_error=user_cannot_access_app"
    )
    assert models.User.objects.exists() is False
    capture.assert_not_called()
    assert client.get("/api/v1.0/users/me/").status_code == 401


@pytest.mark.usefixtures("identity_provider", "entitlements")
def test_callback_not_entitled_silent_login():
    """A refused silent login goes back to the page the user was on."""
    client = Client()

    response = callback(
        client, silent=True, next_url="https://docs.example.com/docs/abc/?a=b#top"
    )

    assert response.status_code == 302
    assert response["Location"] == (
        "https://docs.example.com/docs/abc/?a=b&auth_error=user_cannot_access_app#top"
    )


@pytest.mark.usefixtures("identity_provider", "entitlements")
def test_callback_not_entitled_logs_out(settings):
    """A session opened before does not outlive a refused login."""
    settings.LOGIN_REDIRECT_URL_FAILURE = "https://docs.example.com/"
    client = Client()
    client.force_login(UserFactory(sub="123", email="agent@example.com"))

    callback(client)

    assert client.get("/api/v1.0/users/me/").status_code == 401


@pytest.mark.usefixtures("identity_provider")
def test_callback_entitled(entitlements, settings):
    """An entitled user logs in."""
    settings.LOGIN_REDIRECT_URL = "https://docs.example.com/"
    entitlements.can_access.return_value = {"result": True}
    client = Client()

    response = callback(client)

    assert response.status_code == 302
    assert response["Location"] == "https://docs.example.com/"
    assert client.get("/api/v1.0/users/me/").status_code == 200
