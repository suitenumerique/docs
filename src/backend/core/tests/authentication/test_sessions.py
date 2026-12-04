"""Tests for the logs following the authentication sessions."""

from django.conf import settings as django_settings
from django.contrib import auth
from django.contrib.sessions.backends.cache import SessionStore
from django.test import RequestFactory

import pytest
from rest_framework.test import APIClient

from core import factories
from core.authentication.sessions import hash_session_key

pytestmark = pytest.mark.django_db


def get_lines(console_logs, event):
    """Return the log lines of an event."""
    return [line for line in console_logs if line["event"] == event]


def logged_in_client(user):
    """Return an API client logged in as the user, and its session key."""
    client = APIClient()
    client.force_login(user)
    return client, client.cookies[django_settings.SESSION_COOKIE_NAME].value


def test_sessions_hash_session_key():
    """The hash of a session key should be short and stable."""
    assert hash_session_key("abc") == "ba7816bf8f01"


def test_sessions_request_session_hash(console_logs):
    """The logs of a request should carry the hash of its session cookie."""
    client, session_key = logged_in_client(factories.UserFactory())

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 200
    request_lines = [line for line in console_logs if "request_id" in line]
    assert {line["session_hash"] for line in request_lines} == {
        hash_session_key(session_key)
    }
    assert session_key not in str(console_logs)


def test_sessions_request_without_cookie(console_logs):
    """A request without session cookie should be logged without session hash."""
    APIClient().get("/api/v1.0/users/me/")

    assert all("session_hash" not in line for line in console_logs)
    assert get_lines(console_logs, "session_lost") == []


def test_sessions_lost_not_found(console_logs):
    """A session cookie unknown to the session store should be logged as lost."""
    client = APIClient()
    client.cookies[django_settings.SESSION_COOKIE_NAME] = "x" * 32

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 401
    # Logged once, though the user is read by several middlewares and the view
    [line] = get_lines(console_logs, "session_lost")
    assert line == {
        "event": "session_lost",
        "level": "info",
        "logger": "core.authentication.sessions",
        "reason": "session_not_found",
        "request_id": line["request_id"],
        "session_hash": hash_session_key("x" * 32),
    }


def test_sessions_lost_auth_hash_mismatch(console_logs):
    """A session whose user changed password should be logged as lost, with the user."""
    user = factories.UserFactory()
    client, _session_key = logged_in_client(user)
    user.set_password("changed")
    user.save()

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 401
    [line] = get_lines(console_logs, "session_lost")
    assert line["level"] == "warning"
    assert line["reason"] == "auth_hash_mismatch"
    assert line["user_id"] == str(user.pk)


def test_sessions_lost_user_unavailable(console_logs):
    """A session whose user was deactivated should be logged as lost, with the user."""
    user = factories.UserFactory()
    client, _session_key = logged_in_client(user)
    user.is_active = False
    user.save()

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 401
    [line] = get_lines(console_logs, "session_lost")
    assert line["level"] == "warning"
    assert line["reason"] == "user_unavailable"
    assert line["user_id"] == str(user.pk)


def test_sessions_anonymous_session_not_lost(console_logs):
    """An anonymous session, e.g. holding a pending login, should not be logged as lost."""
    session = SessionStore()
    session["oidc_states"] = {"state": {}}
    session.create()
    client = APIClient()
    client.cookies[django_settings.SESSION_COOKIE_NAME] = session.session_key

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 401
    assert get_lines(console_logs, "session_lost") == []


def test_sessions_user_logged_in(console_logs):
    """A login should be logged with the session it opens."""
    user = factories.UserFactory()

    _client, session_key = logged_in_client(user)

    assert get_lines(console_logs, "user_logged_in") == [
        {
            "event": "user_logged_in",
            "level": "info",
            "logger": "core.authentication",
            "new_session_hash": hash_session_key(session_key),
            "silent": False,
            "user_id": str(user.pk),
        }
    ]


def test_sessions_user_logged_in_over_another_user(console_logs):
    """A login over the session of another user should be logged with its new session."""
    client, first_session_key = logged_in_client(factories.UserFactory())
    user = factories.UserFactory()

    client.force_login(user)

    session_key = client.cookies[django_settings.SESSION_COOKIE_NAME].value
    assert session_key != first_session_key
    [_first, line] = get_lines(console_logs, "user_logged_in")
    assert line["user_id"] == str(user.pk)
    assert line["new_session_hash"] == hash_session_key(session_key)


def test_sessions_user_logged_out(console_logs, settings):
    """A logout should be logged with its path."""
    settings.OIDC_OP_LOGOUT_ENDPOINT = None
    user = factories.UserFactory()
    client, session_key = logged_in_client(user)

    client.get("/api/v1.0/logout/")

    [line] = get_lines(console_logs, "user_logged_out")
    assert line == {
        "event": "user_logged_out",
        "level": "info",
        "logger": "core.authentication",
        "path": "/api/v1.0/logout/",
        "request_id": line["request_id"],
        "session_hash": hash_session_key(session_key),
        "user_id": str(user.pk),
    }


def test_sessions_user_logged_out_by_callback_error(console_logs):
    """
    An OIDC callback carrying an error logs out the user it finds logged in:
    the logout should be logged with the error.
    """
    user = factories.UserFactory()
    client, _session_key = logged_in_client(user)

    client.get("/api/v1.0/callback/?error=access_denied&state=abc")

    [line] = get_lines(console_logs, "user_logged_out")
    assert line["path"] == "/api/v1.0/callback/"
    assert line["error"] == "access_denied"
    assert line["user_id"] == str(user.pk)
    assert client.get("/api/v1.0/users/me/").status_code == 401


def test_sessions_user_login_failed(console_logs):
    """A failed login should be logged without its credentials."""
    request = RequestFactory().get("/api/v1.0/callback/")

    assert auth.authenticate(request, username="nobody", password="secret") is None

    assert get_lines(console_logs, "user_login_failed") == [
        {
            "event": "user_login_failed",
            "level": "warning",
            "logger": "core.authentication",
            "path": "/api/v1.0/callback/",
        }
    ]
    assert "secret" not in str(console_logs)
