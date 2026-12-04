"""Tests for the request logs written by core.middleware.RequestLogMiddleware."""

from unittest import mock

from django.db.utils import OperationalError

import pytest
import structlog
from rest_framework.response import Response

from core import factories
from core.api import viewsets

pytestmark = pytest.mark.django_db


def test_middleware_request_log_database_down(client, console_logs):
    """
    A request whose user cannot be read, the database being down, should be
    answered by Django and logged as failed, without its user.
    """
    client.raise_request_exception = False
    client.force_login(factories.UserFactory())
    console_logs.clear()

    def get_user(_request):
        raise OperationalError("database down")

    with mock.patch("django.contrib.auth.get_user", side_effect=get_user):
        response = client.get("/api/v1.0/users/me/", HTTP_X_REQUEST_ID="ingress-42")

    assert response.status_code == 500
    # Logged again by each middleware reading the user after the view failed
    # (DockerflowMiddleware, AnonymousIdMiddleware): only the first is the view's
    failed = [line for line in console_logs if line["event"] == "request_failed"]
    assert failed[0]["code"] == 500
    assert failed[0]["request_id"] == "ingress-42"
    assert "user_id" not in failed[0]
    assert failed[0]["exception"].endswith("OperationalError: database down")


def get_request_ends(console_logs):
    """Return the event and status code of the lines ending a request."""
    return [
        (line["event"], line["code"])
        for line in console_logs
        if line["event"] in ("request_finished", "request_failed")
    ]


def test_middleware_request_log_cors_preflight(client, console_logs, settings):
    """A CORS preflight, answered by the CORS middleware, should be logged."""
    settings.CORS_ALLOWED_ORIGINS = ["https://docs.example.com"]

    response = client.options(
        "/api/v1.0/users/me/",
        HTTP_ORIGIN="https://docs.example.com",
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET",
    )

    assert response.status_code == 200
    assert get_request_ends(console_logs) == [("request_finished", 200)]


def test_middleware_request_log_append_slash(client, console_logs):
    """
    A request redirected to its url with a slash should be logged with the
    redirect, not with the 404 it replaces.
    """
    response = client.get("/api/v1.0/users/me")

    assert response.status_code == 301
    assert get_request_ends(console_logs) == [("request_finished", 301)]


def test_middleware_request_log_user_during_view(client, console_logs):
    """The logs written by the view should carry the id of the user."""
    user = factories.UserFactory()
    client.force_login(user)
    context = {}

    def get_me(_viewset, request):
        context.update(structlog.contextvars.get_contextvars())
        return Response({"id": str(request.user.pk)})

    with mock.patch.object(viewsets.UserViewSet, "get_me", get_me):
        response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 200
    assert context["user_id"] == str(user.pk)
    assert console_logs[-1]["user_id"] == str(user.pk)
