"""Tests for the logging configuration."""

import logging
from unittest import mock
from uuid import uuid4

import pytest
import structlog
from celery.app.log import Logging
from celery.signals import before_task_publish, task_prerun
from rest_framework.test import APIClient

from core import factories
from core.api import viewsets
from core.tasks.mail import send_mention_notification_mail

from impress.celery_app import app as celery_app

pytestmark = pytest.mark.django_db


def test_logging_core_logger(console_logs):
    """Logs of the core application should be written to the console, once."""
    logging.getLogger("core.api").warning("document creation refused")

    assert console_logs == [
        {"event": "document creation refused", "level": "warning", "logger": "core.api"}
    ]


def test_logging_structlog_event(console_logs):
    """A structlog event should be written with its fields and positional arguments."""
    structlog.get_logger("core.api").warning(
        "document %s creation refused", "x", reason="quota"
    )

    assert console_logs == [
        {
            "event": "document x creation refused",
            "level": "warning",
            "logger": "core.api",
            "reason": "quota",
        }
    ]


def test_logging_extra_fields(console_logs):
    """The extra fields of a log should be written as text."""
    document_id = uuid4()

    logging.getLogger("core.api").warning(
        "document creation refused", extra={"document_id": document_id}
    )

    assert console_logs == [
        {
            "event": "document creation refused",
            "level": "warning",
            "logger": "core.api",
            "document_id": str(document_id),
        }
    ]


def test_logging_request(client, console_logs):
    """A request should be logged when it starts and ends."""
    client.get("/api/v1.0/unknown/", HTTP_X_REQUEST_ID="ingress-42")

    assert console_logs == [
        {
            "event": "request_started",
            "level": "info",
            "logger": "django_structlog.middlewares.request",
            "request": "GET /api/v1.0/unknown/",
            "request_id": "ingress-42",
            "user_agent": None,
            "user_id": None,
        },
        {
            "event": "request_finished",
            "level": "warning",
            "logger": "django_structlog.middlewares.request",
            "code": 404,
            "duration_ms": mock.ANY,
            "request": "GET /api/v1.0/unknown/",
            "request_id": "ingress-42",
            "user_id": None,
        },
    ]
    assert isinstance(console_logs[1]["duration_ms"], int)


def test_logging_request_authorization_code(client, console_logs):
    """A request should be logged without the OIDC authorization code of its query string."""
    client.get("/api/v1.0/unknown/?code=secret-code&state=abc")

    assert [line["request"] for line in console_logs] == [
        "GET /api/v1.0/unknown/?code=[redacted]&state=abc",
        "GET /api/v1.0/unknown/?code=[redacted]&state=abc",
    ]
    assert "secret-code" not in str(console_logs)


def test_logging_request_user(client, console_logs):
    """A request should be logged with the id of its user."""
    user = factories.UserFactory()
    client.force_login(user)

    client.get("/api/v1.0/users/me/", HTTP_X_REQUEST_ID="ingress-42")

    assert console_logs[-1] == {
        "event": "request_finished",
        "level": "info",
        "logger": "django_structlog.middlewares.request",
        "code": 200,
        "duration_ms": mock.ANY,
        "request": "GET /api/v1.0/users/me/",
        "request_id": "ingress-42",
        "user_id": str(user.pk),
    }


def test_logging_request_user_not_from_session(console_logs):
    """
    Logging the user of a view without authentication should not make its
    response vary on the cookie, so that shared caches can keep it.
    """
    client = APIClient()
    client.force_login(factories.UserFactory())

    response = client.get("/api/v1.0/config/")

    assert "cookie" not in response.get("Vary", "").lower()
    assert console_logs[-1]["user_id"] is None


def test_logging_request_user_from_session(console_logs):
    """A response that depends on the user of the session should still vary on the cookie."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.get("/api/v1.0/users/me/")

    assert "cookie" in response["Vary"].lower()
    assert console_logs[-1]["user_id"] == str(user.pk)


def test_logging_request_ip_disabled_by_default(client, console_logs):
    """The IP address of a request should not be logged by default."""
    client.get("/api/v1.0/unknown/", REMOTE_ADDR="203.0.113.7")

    assert all("ip" not in line for line in console_logs)


def test_logging_request_ip_enabled(client, console_logs, settings):
    """The IP address of a request should be logged when enabled."""
    settings.DJANGO_STRUCTLOG_IP_LOGGING_ENABLED = True

    client.get("/api/v1.0/unknown/", REMOTE_ADDR="203.0.113.7")

    assert [line["ip"] for line in console_logs] == ["203.0.113.7", "203.0.113.7"]


def test_logging_request_ip_behind_proxy(client, console_logs, settings):
    """
    Behind a proxy writing the client address in X-Forwarded-For, the logged IP
    should be that address, whatever the client put in front of it.
    """
    settings.DJANGO_STRUCTLOG_IP_LOGGING_ENABLED = True
    settings.IPWARE_META_PROXY_COUNT = 0
    settings.IPWARE_STRICT = False

    client.get(
        "/api/v1.0/unknown/",
        REMOTE_ADDR="10.42.3.4",
        HTTP_X_FORWARDED_FOR="198.51.100.66, 192.0.2.9, 203.0.113.7",
    )

    assert [line["ip"] for line in console_logs] == ["203.0.113.7", "203.0.113.7"]


def test_logging_request_api_error_anonymous(console_logs):
    """A request refused for lack of authentication should be logged with its error code."""
    APIClient().get("/api/v1.0/users/me/")

    assert console_logs[-1] == {
        "event": "request_finished",
        "level": "warning",
        "logger": "django_structlog.middlewares.request",
        "code": 401,
        "duration_ms": mock.ANY,
        "error_codes": ["not_authenticated"],
        "request": "GET /api/v1.0/users/me/",
        "request_id": mock.ANY,
        "user_id": None,
    }


def test_logging_request_api_error_validation(console_logs):
    """An invalid request should be logged with the codes of its errors, not their messages."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.patch(
        f"/api/v1.0/users/{user.pk}/", {"language": "not-a-language"}, format="json"
    )

    assert response.status_code == 400
    assert console_logs[-1] == {
        "event": "request_finished",
        "level": "warning",
        "logger": "django_structlog.middlewares.request",
        "code": 400,
        "duration_ms": mock.ANY,
        "error_codes": ["invalid_choice"],
        "request": f"PATCH /api/v1.0/users/{user.pk}/",
        "request_id": mock.ANY,
        "user_id": str(user.pk),
    }
    assert "not-a-language" not in str(console_logs)


def test_logging_request_exception(client, console_logs):
    """A request that raises should be logged with its traceback."""
    client.raise_request_exception = False
    user = factories.UserFactory()
    client.force_login(user)

    with mock.patch.object(
        viewsets.UserViewSet,
        "serializer_class",
        mock.Mock(side_effect=ValueError("unknown user")),
    ):
        client.get("/api/v1.0/users/me/", HTTP_X_REQUEST_ID="ingress-42")

    assert console_logs[1:] == [
        {
            "event": "request_failed",
            "level": "error",
            "logger": "django_structlog.middlewares.request",
            "code": 500,
            "exception": mock.ANY,
            "request": "GET /api/v1.0/users/me/",
            "request_id": "ingress-42",
            "user_id": str(user.pk),
        },
    ]
    assert console_logs[1]["exception"].endswith("\nValueError: unknown user")


def test_logging_heartbeat(client, console_logs):
    """A heartbeat should not be logged."""
    client.get("/__lbheartbeat__/")

    assert console_logs == []


def test_logging_exception(console_logs):
    """An exception should be logged with its traceback."""
    try:
        raise ValueError("unknown document")
    except ValueError:
        logging.getLogger("core.api").exception("document creation failed")

    assert console_logs == [
        {
            "event": "document creation failed",
            "level": "error",
            "logger": "core.api",
            "exception": mock.ANY,
        }
    ]
    assert console_logs[0]["exception"].startswith("Traceback ")
    assert console_logs[0]["exception"].endswith("\nValueError: unknown document")


def test_logging_celery_worker(console_logs):
    """Celery workers should write the logs to the console."""
    root = logging.getLogger()
    with (
        mock.patch.object(root, "handlers", list(root.handlers)),
        mock.patch.object(Logging, "_setup", False),
    ):
        celery_app.log.setup_logging_subsystem(loglevel="INFO")
        logging.getLogger("celery.app.trace").info("Task succeeded")

    assert console_logs == [
        {"event": "Task succeeded", "level": "info", "logger": "celery.app.trace"}
    ]


def test_logging_celery_task_arguments(console_logs):
    """Celery logs should be written without the arguments of the tasks."""
    context = {
        "id": "task-1",
        "name": "core.tasks.mail.send_mention_notification_mail",
        "args": "['secret']",
    }

    logging.getLogger("celery.worker.strategy").info(
        "Task %(name)s[%(id)s] received", context, extra={"data": context}
    )

    assert console_logs == [
        {
            "event": "Task core.tasks.mail.send_mention_notification_mail[task-1] received",
            "level": "info",
            "logger": "celery.worker.strategy",
        }
    ]


def test_logging_celery_task(console_logs):
    """Logs of a task should carry the request id of the request that sent it."""
    task = send_mention_notification_mail
    # Start the steps of a worker, which hold its signal receivers
    _worker_steps = [step(mock.Mock()) for step in celery_app.steps["worker"]]
    headers = {}
    structlog.contextvars.bind_contextvars(request_id="ingress-42")
    before_task_publish.send(sender=task.name, headers=headers, body=None)

    # The worker runs the task in another process, with the message headers
    structlog.contextvars.clear_contextvars()
    task.push_request(**headers)
    try:
        task_prerun.send(sender=task, task_id="task-1", task=task, args=(), kwargs={})
        logging.getLogger("core.tasks.mail").info("Sending the mention notification")
    finally:
        task.pop_request()

    assert console_logs == [
        {
            "event": "task_started",
            "level": "info",
            "logger": "django_structlog.celery.receivers",
            "request_id": "ingress-42",
            "task": task.name,
            "task_id": "task-1",
        },
        {
            "event": "Sending the mention notification",
            "level": "info",
            "logger": "core.tasks.mail",
            "request_id": "ingress-42",
            "task_id": "task-1",
        },
    ]
