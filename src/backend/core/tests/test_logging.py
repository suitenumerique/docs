"""Tests for the logging configuration."""

import asyncio
import logging
from unittest import mock
from uuid import UUID, uuid4

from django.core.handlers.asgi import ASGIHandler

import pytest
import structlog
from celery.app.log import Logging
from celery.signals import before_task_publish, task_prerun
from rest_framework.test import APIClient

from core import factories
from core.api import viewsets
from core.logs import LogLevelValue, RequestIdMiddleware, asgi_request_id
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


def test_logging_request_in_extra_fields(console_logs, rf):
    """
    A request carried by a log, as by the security logs of Django, should be
    written as its method and path, without the OIDC authorization code.
    """
    request = rf.get("/api/v1.0/callback/?code=secret-code&state=abc")

    logging.getLogger("django.security.SuspiciousOperation").error(
        "state mismatch", extra={"status_code": 400, "request": request}
    )

    assert console_logs == [
        {
            "event": "state mismatch",
            "level": "error",
            "logger": "django.security.SuspiciousOperation",
            "request": "GET /api/v1.0/callback/?code=[redacted]&state=abc",
            "status_code": 400,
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
    """A request should be logged when it ends, its start being at debug level."""
    client.get(
        "/api/v1.0/unknown/", HTTP_X_REQUEST_ID="ingress-42", HTTP_USER_AGENT="Firefox"
    )

    assert console_logs == [
        {
            "event": "request_finished",
            "level": "warning",
            "logger": "django_structlog.middlewares.request",
            "code": 404,
            "duration_ms": mock.ANY,
            "request": "GET /api/v1.0/unknown/",
            "request_id": "ingress-42",
            "user_agent": "Firefox",
            "user_id": None,
        },
    ]
    assert isinstance(console_logs[0]["duration_ms"], int)


def test_logging_request_started(client, console_logs, settings):
    """The start of a request should be logged at the level set for it."""
    settings.DJANGO_STRUCTLOG_STATUS_START_LOG_LEVEL = logging.INFO

    client.get(
        "/api/v1.0/unknown/", HTTP_X_REQUEST_ID="ingress-42", HTTP_USER_AGENT="Firefox"
    )

    # The user is not known yet: authentication runs after
    assert console_logs[0] == {
        "event": "request_started",
        "level": "info",
        "logger": "django_structlog.middlewares.request",
        "request": "GET /api/v1.0/unknown/",
        "request_id": "ingress-42",
        "user_agent": "Firefox",
    }
    assert [line["event"] for line in console_logs] == [
        "request_started",
        "request_finished",
    ]


@pytest.mark.parametrize(
    "name, level",
    [("DEBUG", logging.DEBUG), ("info", logging.INFO), (" Warning ", logging.WARNING)],
)
def test_logging_log_level_value(name, level):
    """A logging level should be read from the environment by its name."""
    assert LogLevelValue(logging.DEBUG).to_python(name) == level


def test_logging_log_level_value_unknown():
    """An unknown logging level should be refused."""
    with pytest.raises(ValueError, match="Cannot interpret logging level 'LOUD'"):
        LogLevelValue(logging.DEBUG).to_python("LOUD")


def test_logging_request_authorization_code(client, console_logs):
    """A request should be logged without the OIDC authorization code of its query string."""
    client.get("/api/v1.0/unknown/?code=secret-code&state=abc")

    assert [line["request"] for line in console_logs] == [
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
        "session_hash": mock.ANY,
        "user_agent": None,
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

    assert [line["ip"] for line in console_logs] == ["203.0.113.7"]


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

    assert [line["ip"] for line in console_logs] == ["203.0.113.7"]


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
        "user_agent": None,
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
        "session_hash": mock.ANY,
        "user_agent": None,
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

    # After the login
    assert console_logs[1:] == [
        {
            "event": "request_failed",
            "level": "error",
            "logger": "django_structlog.middlewares.request",
            "code": 500,
            "exception": mock.ANY,
            "request": "GET /api/v1.0/users/me/",
            "request_id": "ingress-42",
            "session_hash": mock.ANY,
            "user_agent": None,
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


def test_logging_uvicorn_access(console_logs):
    """
    The uvicorn access log should be written as JSON, with the request id and
    without the OIDC authorization code.
    """
    token = asgi_request_id.set("ingress-42")
    try:
        logging.getLogger("uvicorn.access").info(
            '%s - "%s %s HTTP/%s" %d',
            "10.42.0.1:51234",
            "GET",
            "/api/v1.0/callback/?code=secret-code&state=abc",
            "1.1",
            302,
        )
    finally:
        asgi_request_id.reset(token)

    assert console_logs == [
        {
            "event": '10.42.0.1:51234 - "GET /api/v1.0/callback/?code=[redacted]&state=abc '
            'HTTP/1.1" 302',
            "level": "info",
            "logger": "uvicorn.access",
            "request_id": "ingress-42",
        }
    ]


def test_logging_uvicorn_error(console_logs):
    """The uvicorn errors should be written as JSON with the id of their request."""
    token = asgi_request_id.set("ingress-42")
    try:
        logging.getLogger("uvicorn.error").error("Exception in ASGI application")
    finally:
        asgi_request_id.reset(token)

    assert console_logs == [
        {
            "event": "Exception in ASGI application",
            "level": "error",
            "logger": "uvicorn.error",
            "request_id": "ingress-42",
        }
    ]


def run_request_id_middleware(scope):
    """Run a request through RequestIdMiddleware, return the scope and request id it got."""
    seen = {}

    async def app(scope, _receive, _send):
        seen["scope"] = scope
        seen["request_id"] = asgi_request_id.get()

    asyncio.run(RequestIdMiddleware(app)(scope, None, None))
    return seen["scope"], seen["request_id"]


def test_logging_request_id_middleware_header():
    """The request id sent by the reverse proxy should be kept."""
    scope = {"type": "http", "headers": [(b"x-request-id", b"ingress-42")]}

    scope_seen, request_id = run_request_id_middleware(scope)

    assert request_id == "ingress-42"
    assert scope_seen is scope


def test_logging_request_id_middleware_generated():
    """A request without id should get one, in its headers for django-structlog too."""
    scope = {"type": "http", "headers": [(b"host", b"docs.example.com")]}

    scope_seen, request_id = run_request_id_middleware(scope)

    assert str(UUID(request_id)) == request_id
    assert scope_seen["headers"] == [
        (b"host", b"docs.example.com"),
        (b"x-request-id", request_id.encode()),
    ]
    # The scope of the server is left as it was
    assert scope["headers"] == [(b"host", b"docs.example.com")]


def test_logging_request_id_middleware_empty_header():
    """An empty request id should be replaced by a generated one, not joined to it."""
    scope = {"type": "http", "headers": [(b"x-request-id", b""), (b"host", b"docs")]}

    scope_seen, request_id = run_request_id_middleware(scope)

    assert str(UUID(request_id)) == request_id
    assert scope_seen["headers"] == [
        (b"host", b"docs"),
        (b"x-request-id", request_id.encode()),
    ]


def test_logging_request_id_middleware_several_headers():
    """Of several request ids, the first one should be kept, alone."""
    scope = {
        "type": "http",
        "headers": [
            (b"x-request-id", b"a"),
            (b"host", b"docs"),
            (b"x-request-id", b"b"),
        ],
    }

    scope_seen, request_id = run_request_id_middleware(scope)

    assert request_id == "a"
    assert scope_seen["headers"] == [(b"host", b"docs"), (b"x-request-id", b"a")]


def test_logging_request_id_middleware_other_scopes():
    """The lifespan and websocket scopes should be handed over untouched."""
    for scope in ({"type": "lifespan"}, {"type": "websocket", "headers": []}):
        scope_seen, request_id = run_request_id_middleware(scope)

        assert scope_seen is scope
        assert request_id is None


def test_logging_request_id_shared_with_django(console_logs):
    """The request id generated by RequestIdMiddleware should be the one Django logs."""
    # Not get_asgi_application: setting Django up again would replace the log handlers
    application = ASGIHandler()
    messages = []
    bodies = [{"type": "http.request", "body": b"", "more_body": False}]

    async def receive():
        if bodies:
            return bodies.pop()
        # Django then waits for the client to disconnect, until the response is sent
        await asyncio.Event().wait()
        return None

    async def send(message):
        messages.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/api/v1.0/unknown/",
        "raw_path": b"/api/v1.0/unknown/",
        "query_string": b"",
        "root_path": "",
        "headers": [(b"host", b"testserver")],
        "client": ("127.0.0.1", 51234),
        "server": ("testserver", 80),
    }

    async def serve():
        await RequestIdMiddleware(application)(scope, receive, send)
        return asgi_request_id.get()

    request_id = asyncio.run(serve())

    assert messages[0]["status"] == 404
    assert [line["request_id"] for line in console_logs] == [request_id]


def test_logging_uvicorn_color_message(console_logs):
    """The colored copy of the uvicorn messages should not be written."""
    logging.getLogger("uvicorn.error").info(
        "Started server process [%d]",
        12,
        extra={"color_message": "Started server process [\x1b[36m%d\x1b[0m]"},
    )

    assert console_logs == [
        {
            "event": "Started server process [12]",
            "level": "info",
            "logger": "uvicorn.error",
        }
    ]
