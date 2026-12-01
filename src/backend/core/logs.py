"""Log formatting of the backend: every log is written as a JSON line with its context."""

import re

import structlog


def drop_celery_task_data(_logger, _method_name, event_dict):
    """Drop the task context that Celery adds to its logs, whose arguments can hold user data."""
    if event_dict["_record"].name.startswith("celery."):
        event_dict.pop("data", None)
    return event_dict


def redact_authorization_code(_logger, _method_name, event_dict):
    """Hide the OIDC authorization code that the identity provider sends to the callback."""
    if isinstance(event_dict.get("request"), str):
        event_dict["request"] = re.sub(
            r"([?&]code=)[^&\s]*", r"\1[redacted]", event_dict["request"]
        )
    return event_dict


JSON_FORMATTER = {
    "()": structlog.stdlib.ProcessorFormatter,
    "foreign_pre_chain": [
        structlog.contextvars.merge_contextvars,
        structlog.stdlib.ExtraAdder(),
        drop_celery_task_data,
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
