"""Log formatting of the backend: every log is written as a JSON line with its context."""

import contextvars
import logging
import re
import uuid

import structlog
from configurations import values

# Not a structlog context variable: django-structlog clears those when the view
# returns, before uvicorn has sent the response and written its access log
asgi_request_id = contextvars.ContextVar("asgi_request_id", default=None)


class RequestIdMiddleware:
    """
    ASGI middleware giving every HTTP request an X-Request-ID, kept for the logs
    that uvicorn writes about it.

    The id comes from the reverse proxy when it sends one. Otherwise it is
    generated here and added to the request headers, so that django-structlog
    logs the same id as uvicorn.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            sent_ids = [
                value for name, value in scope["headers"] if name == b"x-request-id"
            ]
            # The first one sent, as uvicorn keeps it, unless empty
            request_id = next(
                (value.decode("latin-1") for value in sent_ids if value),
                None,
            ) or str(uuid.uuid4())
            if sent_ids != [request_id.encode("latin-1")]:
                # Exactly one header: Django would join several with commas
                scope = {
                    **scope,
                    "headers": [
                        *(
                            (name, value)
                            for name, value in scope["headers"]
                            if name != b"x-request-id"
                        ),
                        (b"x-request-id", request_id.encode("latin-1")),
                    ],
                }
            # Never reset: uvicorn runs each request in a context of its own,
            # and logs its errors after the application has returned
            asgi_request_id.set(request_id)
        return await self.app(scope, receive, send)


def add_asgi_request_id(_logger, _method_name, event_dict):
    """Add the id of the request being served, to the logs that do not carry it."""
    request_id = asgi_request_id.get()
    if request_id:
        event_dict.setdefault("request_id", request_id)
    return event_dict


def drop_celery_task_data(_logger, _method_name, event_dict):
    """Drop the task context that Celery adds to its logs, whose arguments can hold user data."""
    if event_dict["_record"].name.startswith("celery."):
        event_dict.pop("data", None)
    return event_dict


def drop_uvicorn_color_message(_logger, _method_name, event_dict):
    """Drop the copy of its message that uvicorn adds with terminal colors."""
    event_dict.pop("color_message", None)
    return event_dict


def redact_authorization_code(_logger, _method_name, event_dict):
    """Hide the OIDC authorization code that the identity provider sends to the callback."""
    # "request" for django-structlog, "event" for the uvicorn access log
    for key in ("request", "event"):
        if isinstance(event_dict.get(key), str):
            event_dict[key] = re.sub(
                r"([?&]code=)[^&\s]*", r"\1[redacted]", event_dict[key]
            )
    return event_dict


def render_requests(_logger, _method_name, event_dict):
    """
    Write a request that a log carries in its extra fields, as Django's
    security logs do, as its method and path: the redaction then applies to it.
    """
    for key, value in event_dict.items():
        if hasattr(value, "get_full_path") and hasattr(value, "method"):
            event_dict[key] = f"{value.method} {value.get_full_path()}"
    return event_dict


JSON_FORMATTER = {
    "()": structlog.stdlib.ProcessorFormatter,
    "foreign_pre_chain": [
        structlog.contextvars.merge_contextvars,
        add_asgi_request_id,
        structlog.stdlib.ExtraAdder(),
        render_requests,
        drop_celery_task_data,
        drop_uvicorn_color_message,
        redact_authorization_code,
        structlog.stdlib.add_logger_name,
        structlog.stdlib.add_log_level,
        structlog.processors.TimeStamper(fmt="iso", utc=True),
    ],
    "processors": [
        structlog.stdlib.ProcessorFormatter.remove_processors_meta,
        structlog.processors.format_exc_info,
        structlog.processors.JSONRenderer(default=str),
    ],
}

# Lines readable in a terminal, for the development environment
CONSOLE_FORMATTER = {
    **JSON_FORMATTER,
    "processors": [
        structlog.stdlib.ProcessorFormatter.remove_processors_meta,
        structlog.dev.ConsoleRenderer(),
    ],
}


class LogLevelValue(values.Value):
    """A logging level, named in the environment ("INFO") and given as its number."""

    def to_python(self, value):
        level = logging.getLevelNamesMapping().get(value.strip().upper())
        if level is None:
            raise ValueError(f"Cannot interpret logging level {value!r}")
        return level


def configure_structlog():
    """
    Hand the structlog events to the standard loggers, so that the LOGGING
    formatter writes them like any other log.
    """
    structlog.configure(
        processors=[structlog.stdlib.render_to_log_args_and_kwargs],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )
