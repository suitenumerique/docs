"""Tests for the request logs written by core.middleware.RequestLogMiddleware."""

from unittest import mock

from django.db.utils import OperationalError

import pytest

from core import factories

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
