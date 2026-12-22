"""
Test the sessions of the pages embedded in another application
(``core.embedding``): the hand-off code, its exchange, the partitioned-cookie
probe, the partitioning of the session cookies and the framing origins.
"""

from unittest import mock

from django.core.cache import cache
from django.http import HttpResponse
from django.test import RequestFactory
from django.urls import reverse

import pytest
from rest_framework.test import APIClient

from core import embedding, factories
from core.middleware import EmbeddedSessionCookieMiddleware

pytestmark = pytest.mark.django_db

SESSION_URL = "/api/v1.0/embedded/session/"


def _request(session=None):
    """Return a request holding ``session``."""
    request = RequestFactory().get("/")
    request.session = session or {}
    return request


def test_handoff_codes_are_opaque_single_use_and_short_lived():
    """
    A code is random and URL-safe, gives its payload once, then nothing, and
    lives for two minutes; an unknown code gives nothing.
    """
    user = factories.UserFactory()

    with mock.patch.object(cache, "set", wraps=cache.set) as cache_set:
        code = embedding.create_handoff(user, {"key": "value"})

    assert len(code) >= 40
    assert cache_set.call_args.args[2] == embedding.HANDOFF_TTL == 120
    assert embedding.exchange_handoff(code) == {
        "user_id": str(user.pk),
        "session_data": {"key": "value"},
    }
    assert embedding.exchange_handoff(code) is None
    assert embedding.exchange_handoff("unknown") is None


def test_handoff_session_opens_a_first_party_session(settings):
    """
    The exchange logs the user of the code in, restores its session data and
    sets the CSRF cookie, without any authentication of its own; the code is
    then used up.
    """
    user = factories.UserFactory()
    code = embedding.create_handoff(user, {"context": {"a": 1}})
    client = APIClient()

    response = client.post(SESSION_URL, {"code": code}, format="json")

    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert client.session["_auth_user_id"] == str(user.pk)
    assert client.session["context"] == {"a": 1}
    assert settings.CSRF_COOKIE_NAME in response.cookies
    assert client.post(SESSION_URL, {"code": code}, format="json").status_code == 400


def test_handoff_replaces_existing_session_for_same_user():
    """An empty hand-off payload must not keep the existing session's data."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)
    session = client.session
    embedding.embed_session(session, ["https://example.com"])
    session["old_context"] = True
    session.save()
    code = embedding.create_handoff(user, {})

    response = client.post(SESSION_URL, {"code": code}, format="json")

    assert response.status_code == 200
    assert client.session["_auth_user_id"] == str(user.pk)
    assert embedding.EMBEDDED_SESSION_KEY not in client.session
    assert "old_context" not in client.session


def test_handoff_session_refuses_an_inactive_user():
    """A user deactivated since the code was issued gets no session."""
    user = factories.UserFactory(is_active=False)
    code = embedding.create_handoff(user, {})
    client = APIClient()

    response = client.post(SESSION_URL, {"code": code}, format="json")

    assert response.status_code == 400
    assert response.json() == {"error": "invalid_code"}
    assert "_auth_user_id" not in client.session


def test_handoff_session_is_usable_on_the_next_request():
    """The session the exchange opens authenticates the calls that follow."""
    user = factories.UserFactory()
    code = embedding.create_handoff(user, {})
    client = APIClient()
    client.post(SESSION_URL, {"code": code}, format="json")

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 200
    assert response.json()["id"] == str(user.pk)


@pytest.mark.parametrize("site", ["cross-site", "same-site"])
def test_handoff_session_refuses_what_another_site_can_send(site):
    """
    Another site cannot log the browser in with its own code (login CSRF): a
    request the browser marks as sent by another site, and a plain form, are
    refused, and the code stays usable.
    """
    code = embedding.create_handoff(factories.UserFactory(), {})
    client = APIClient()

    response = client.post(
        SESSION_URL, {"code": code}, format="json", HTTP_SEC_FETCH_SITE=site
    )
    assert response.status_code == 403
    assert response.json() == {"error": "cross_site_request"}
    assert client.post(SESSION_URL, {"code": code}).status_code == 415

    response = client.post(SESSION_URL, {"code": code}, format="json")
    assert response.status_code == 200


@pytest.mark.parametrize("site", ["same-origin", "none"])
def test_handoff_session_accepts_what_the_browser_sends_itself(site):
    """
    A request the browser marks as same-origin, or as user-initiated (a
    typed address), is not login CSRF and opens the session.
    """
    code = embedding.create_handoff(factories.UserFactory(), {})

    response = APIClient().post(
        SESSION_URL, {"code": code}, format="json", HTTP_SEC_FETCH_SITE=site
    )

    assert response.status_code == 200


@pytest.mark.parametrize(
    "data,error",
    [
        ({}, "missing_code"),
        ({"code": ""}, "missing_code"),
        ({"code": "unknown"}, "invalid_code"),
    ],
)
def test_handoff_session_refuses_a_missing_or_unknown_code(data, error):
    """A missing, empty or unknown code opens no session."""
    response = APIClient().post(SESSION_URL, data, format="json")

    assert response.status_code == 400
    assert response.json() == {"error": error}


def test_handoff_session_refuses_a_code_of_a_deleted_user():
    """The code of a user deleted meanwhile opens no session."""
    user = factories.UserFactory()
    code = embedding.create_handoff(user, {})
    user.delete()

    response = APIClient().post(SESSION_URL, {"code": code}, format="json")

    assert response.status_code == 400
    assert response.json() == {"error": "invalid_code"}


def test_handoff_session_is_rate_limited(settings):
    """The exchange is limited per client address."""
    settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["embedded_session"] = "2/minute"
    cache.clear()
    client = APIClient()

    for _ in range(2):
        response = client.post(SESSION_URL, {"code": "x"}, format="json")
        assert response.status_code == 400

    response = client.post(SESSION_URL, {"code": "x"}, format="json")
    assert response.status_code == 429
    cache.clear()


def test_cookie_probe_reports_whether_the_partitioned_cookie_came_back():
    """
    ``step=set`` sets a partitioned probe cookie, ``step=check`` reports
    whether it came back; another step is refused.
    """
    client = APIClient()
    url = reverse("embedded-cookie-probe")

    assert client.get(url, {"step": "check"}).json() == {"ok": False}

    response = client.get(url, {"step": "set"})
    assert response.json() == {"ok": True}
    cookie = response.cookies["embedded_cookie_probe"]
    assert cookie["max-age"] == 60
    assert cookie["httponly"]
    assert (cookie["samesite"], cookie["secure"], cookie["partitioned"]) == (
        "None",
        True,
        True,
    )
    assert client.get(url, {"step": "check"}).json() == {"ok": True}
    other = client.get(url, {"step": "other"})
    assert other.status_code == 400
    assert other.json() == {"error": "invalid_step"}


def test_embedded_session_cookies_are_partitioned(settings):
    """
    The session and CSRF cookies of an embedded session are partitioned,
    the other cookies and the cookies of other sessions are left untouched.
    """
    middleware = EmbeddedSessionCookieMiddleware(lambda request: None)
    session = {}
    embedding.embed_session(session, ["https://host.example.org"])

    for request, partitioned in ((_request(session), True), (_request(), False)):
        response = HttpResponse()
        for name in (settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME, "other"):
            response.set_cookie(name, "value", samesite="Lax")

        middleware.process_response(request, response)

        for name in (settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME):
            assert bool(response.cookies[name]["partitioned"]) is partitioned
            assert (response.cookies[name]["samesite"] == "None") is partitioned
            assert bool(response.cookies[name]["secure"]) is partitioned
        assert not response.cookies["other"]["partitioned"]


def test_a_missing_cookie_does_not_stop_the_others_being_partitioned(settings):
    """An embedded response that sets the CSRF cookie only still partitions it."""
    embedded_response = HttpResponse()
    embedded_response.set_cookie(settings.CSRF_COOKIE_NAME, "value", samesite="Lax")

    embedding.partition_cookies(embedded_response)

    assert embedded_response.cookies[settings.CSRF_COOKIE_NAME]["partitioned"]


def test_frame_ancestors_of_an_embedded_session_or_of_the_providers(settings):
    """
    An embedded session is framed by the origins it was embedded with; a
    request without one by those of the providers, each once; nothing may
    frame it without any.
    """
    session = {}
    embedding.embed_session(session, ["https://host.example.org"])
    requests = []

    def provider(origins):
        def answer(request):
            requests.append(request)
            return origins

        return answer

    providers = {
        "first": provider(["https://a.example.org", "https://b.example.org"]),
        "second": provider(["https://b.example.org"]),
    }

    with mock.patch("core.embedding.import_string", side_effect=providers.get):
        settings.EMBEDDING_FRAME_ANCESTORS_PROVIDERS = []
        assert embedding.frame_ancestors(_request()) == ["'none'"]

        settings.EMBEDDING_FRAME_ANCESTORS_PROVIDERS = ["first", "second"]
        assert embedding.frame_ancestors(_request()) == [
            "https://a.example.org",
            "https://b.example.org",
        ]
        request = _request()
        embedding.frame_ancestors(request)
        assert requests[-2:] == [request, request]
        assert embedding.frame_ancestors(_request(session)) == [
            "https://host.example.org"
        ]


def test_embed_session_stores_a_valid_language_only(settings):
    """
    A language that is one of the settings codes is stored in the marker;
    an unknown or missing one is not, keeping the frame_ancestors list.
    """
    valid_code = settings.LANGUAGES[0][0]
    for value in (valid_code, "unknown-code", None):
        session = {}
        embedding.embed_session(session, ["https://host.example.org"], language=value)

        if value == valid_code:
            assert session[embedding.EMBEDDED_SESSION_KEY] == {
                "frame_ancestors": ["https://host.example.org"],
                "language": valid_code,
            }
        else:
            assert session[embedding.EMBEDDED_SESSION_KEY] == {
                "frame_ancestors": ["https://host.example.org"]
            }


def test_embed_session_language_of_an_embedded_session(settings):
    """
    The stored language comes back from an embedded session only: a session
    embedded without one, and a plain session, give ``None``.
    """
    valid_code = settings.LANGUAGES[0][0]
    with_language = {}
    without_language = {}
    embedding.embed_session(with_language, ["a"], language=valid_code)
    embedding.embed_session(without_language, ["a"])

    assert embedding.embedded_language(with_language) == valid_code
    assert embedding.embedded_language(without_language) is None
    assert embedding.embedded_language({}) is None


def test_frame_ancestors_view_answers_the_frontend_server(client):
    """The frontend server gets the origins, in a 204."""
    session = client.session
    embedding.embed_session(session, ["https://host.example.org"])
    session.save()

    response = client.get(reverse("embedded-frame-ancestors"))

    assert response.status_code == 204
    assert response["X-Frame-Ancestors"] == "https://host.example.org"


def test_frame_ancestors_view_lists_every_origin_in_one_header(client):
    """Several origins are one space-separated source list, as CSP reads it."""
    session = client.session
    embedding.embed_session(session, ["https://a.example.org", "https://b.example.org"])
    session.save()

    response = client.get(reverse("embedded-frame-ancestors"))

    assert (
        response["X-Frame-Ancestors"] == "https://a.example.org https://b.example.org"
    )


def test_a_request_without_a_session_is_framed_by_the_providers_and_left_alone(
    settings,
):
    """
    A request no session middleware handled has no session: it is framed
    by the providers, and its response cookies are left untouched.
    """
    request = RequestFactory().get("/")
    settings.EMBEDDING_FRAME_ANCESTORS_PROVIDERS = ["provider"]

    with mock.patch(
        "core.embedding.import_string",
        return_value=lambda _request: ["https://a.example.org"],
    ):
        assert embedding.frame_ancestors(request) == ["https://a.example.org"]

    response = HttpResponse()
    response.set_cookie(settings.SESSION_COOKIE_NAME, "value", samesite="Lax")
    EmbeddedSessionCookieMiddleware(lambda _request: None).process_response(
        request, response
    )
    assert not response.cookies[settings.SESSION_COOKIE_NAME]["partitioned"]
