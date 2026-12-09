"""
Unit tests for the User model
"""

import os
import tempfile

from django.conf import settings
from django.core.mail import get_connection

import pytest

from impress.settings import Base, Production


def test_session_cookie_name_matches_yhub_contract():
    """
    The yhub collaboration server (`src/yhub-server/src/config.ts`) hardcodes
    the same session cookie name to decide whether a caller may hold a session
    at all: a caller whose cookies carry no `docs_sessionid` is resolved to
    anonymous there without calling `users/me`. Renaming the cookie on the
    backend side alone would silently degrade every signed-in user to
    anonymous, so the contract is pinned on both ends.
    """

    assert settings.SESSION_COOKIE_NAME == "docs_sessionid"


def test_invalid_settings_oidc_email_configuration():
    """
    The OIDC_FALLBACK_TO_EMAIL_FOR_IDENTIFICATION and OIDC_ALLOW_DUPLICATE_EMAILS settings
    should not be both set to True simultaneously.
    """

    class TestSettings(Base):
        """Fake test settings."""

        OIDC_FALLBACK_TO_EMAIL_FOR_IDENTIFICATION = True
        OIDC_ALLOW_DUPLICATE_EMAILS = True

    # The validation is performed during post_setup
    with pytest.raises(ValueError) as excinfo:
        TestSettings().post_setup()

    # Check the exception message
    assert str(excinfo.value) == (
        "Both OIDC_FALLBACK_TO_EMAIL_FOR_IDENTIFICATION and "
        "OIDC_ALLOW_DUPLICATE_EMAILS cannot be set to True simultaneously. "
    )


def test_settings_yhub_reset_connections_batch_size_zero():
    """A batch of zero documents would reset nothing and is refused."""

    class TestSettings(Base):
        """Fake test settings."""

        YHUB_RESET_CONNECTIONS_BATCH_SIZE = 0

    with pytest.raises(ValueError) as excinfo:
        TestSettings().post_setup()

    assert str(excinfo.value) == "YHUB_RESET_CONNECTIONS_BATCH_SIZE must be at least 1."


def test_settings_purge_grace_days_zero():
    """
    No grace period would let a purge race a restore at the trashbin cutoff,
    and is refused.
    """

    class TestSettings(Base):
        """Fake test settings."""

        PURGE_GRACE_DAYS = 0

    with pytest.raises(ValueError) as excinfo:
        TestSettings().post_setup()

    assert str(excinfo.value) == "PURGE_GRACE_DAYS must be at least 1."


def test_settings_trashbin_cutoff_days_negative():
    """
    A negative trashbin period would put the purge cutoff ahead, and purge the
    documents deleted a moment ago: it is refused.
    """

    class TestSettings(Base):
        """Fake test settings."""

        TRASHBIN_CUTOFF_DAYS = -1

    with pytest.raises(ValueError) as excinfo:
        TestSettings().post_setup()

    assert str(excinfo.value) == "TRASHBIN_CUTOFF_DAYS must be at least 0."


def test_settings_api_anonymous_address_throttle_factor_zero():
    """A factor of zero would refuse every anonymous request and is refused."""

    class TestSettings(Base):
        """Fake test settings."""

        API_ANONYMOUS_ADDRESS_THROTTLE_FACTOR = 0

    with pytest.raises(ValueError) as excinfo:
        TestSettings().post_setup()

    assert (
        str(excinfo.value)
        == "API_ANONYMOUS_ADDRESS_THROTTLE_FACTOR must be at least 1."
    )


def test_settings_collaboration_http_fallback_sync_interval_too_low():
    """A polling interval under 5 seconds would flood the backend and is refused."""

    class TestSettings(Base):
        """Fake test settings."""

        COLLABORATION_HTTP_FALLBACK_SYNC_INTERVAL = 4999

    with pytest.raises(ValueError) as excinfo:
        TestSettings().post_setup()

    assert str(excinfo.value) == (
        "COLLABORATION_HTTP_FALLBACK_SYNC_INTERVAL must be at least 5000 "
        "(milliseconds)."
    )


def test_settings_collaboration_http_fallback_sync_interval_minimum():
    """The minimum polling interval itself is accepted."""

    class TestSettings(Base):
        """Fake test settings."""

        COLLABORATION_HTTP_FALLBACK_SYNC_INTERVAL = 5000

    TestSettings.post_setup()


def test_settings_psycopg_pool_not_enabled():
    """
    Test that not changing DB_PSYCOPG_POOL_ENABLED should not configure psycopg in the DATABASES
    settings.
    """

    class TestSettings(Base):
        """Fake test settings without enabling psycopg"""

    TestSettings.post_setup()

    assert TestSettings.DATABASES["default"].get("OPTIONS") == {}


def test_settings_psycopg_pool_enabled(monkeypatch):
    """
    Test when DB_PSYCOPG_POOL_ENABLED is set to True, the psycopg pool options should be present
    in the DATABASES OPTIONS.
    """

    monkeypatch.setenv("DB_PSYCOPG_POOL_ENABLED", "True")

    class TestSettings(Base):
        """Fake test settings without enabling psycopg"""

    TestSettings.post_setup()

    assert TestSettings.DATABASES["default"].get("OPTIONS") == {
        "pool": {
            "min_size": 4,
            "max_size": None,
            "timeout": 3,
        }
    }


def test_settings_celery_task_routes_default():
    """Without configuration, every task goes to the default queue."""

    class TestSettings(Base):
        """Fake test settings."""

    TestSettings.setup()

    assert TestSettings.CELERY_TASK_ROUTES == {}


def test_settings_celery_task_routes_from_environment(monkeypatch):
    """DJANGO_CELERY_TASK_ROUTES sends tasks to dedicated queues."""

    monkeypatch.setenv(
        "DJANGO_CELERY_TASK_ROUTES",
        "{'core.tasks.mail.*': {'queue': 'mail'}, "
        "'lasuite.malware_detection.tasks.*': {'queue': 'malware_detection'}}",
    )

    class TestSettings(Base):
        """Fake test settings."""

    TestSettings.setup()

    assert TestSettings.CELERY_TASK_ROUTES == {
        "core.tasks.mail.*": {"queue": "mail"},
        "lasuite.malware_detection.tasks.*": {"queue": "malware_detection"},
    }


PROMETHEUS_AUTH_MIDDLEWARE = "core.middleware.PrometheusAuthMiddleware"
PROMETHEUS_BEFORE_MIDDLEWARE = "django_prometheus.middleware.PrometheusBeforeMiddleware"
PROMETHEUS_AFTER_MIDDLEWARE = "django_prometheus.middleware.PrometheusAfterMiddleware"


def _prometheus_settings(**attributes):
    """
    Build fake settings enabling the metrics.

    post_setup edits the lists and the database in place, which is the only way for Django
    to see the change: copies keep it away from the settings the other tests run with.
    """
    return type(
        "TestSettings",
        (Base,),
        {
            "PROMETHEUS_METRICS_ENABLED": True,
            "PROMETHEUS_API_KEY": "a-key",
            "INSTALLED_APPS": list(Base.INSTALLED_APPS),
            "MIDDLEWARE": list(Base.MIDDLEWARE),
            "SECURE_REDIRECT_EXEMPT": list(Production.SECURE_REDIRECT_EXEMPT),
            "DATABASES": {"default": {"ENGINE": "django.db.backends.postgresql"}},
            **attributes,
        },
    )


def test_settings_prometheus_metrics_not_enabled(monkeypatch):
    """django-prometheus should be absent from the settings unless it is asked for."""
    monkeypatch.delenv("PROMETHEUS_MULTIPROC_DIR", raising=False)

    class TestSettings(Base):
        """Fake test settings without enabling the metrics."""

    TestSettings.post_setup()

    assert "django_prometheus" not in TestSettings.INSTALLED_APPS
    assert PROMETHEUS_AUTH_MIDDLEWARE not in TestSettings.MIDDLEWARE
    assert PROMETHEUS_BEFORE_MIDDLEWARE not in TestSettings.MIDDLEWARE
    assert PROMETHEUS_AFTER_MIDDLEWARE not in TestSettings.MIDDLEWARE
    assert "PROMETHEUS_MULTIPROC_DIR" not in os.environ


@pytest.mark.parametrize("api_key", [None, ""])
def test_settings_prometheus_metrics_enabled_requires_api_key(
    monkeypatch, tmp_path, api_key
):
    """Enabling the metrics without a key should be refused: they would be public."""
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", str(tmp_path))
    test_settings = _prometheus_settings(PROMETHEUS_API_KEY=api_key)

    with pytest.raises(ValueError) as excinfo:
        test_settings.post_setup()

    assert str(excinfo.value) == (
        "PROMETHEUS_METRICS_ENABLED requires PROMETHEUS_API_KEY to be set."
    )
    assert PROMETHEUS_BEFORE_MIDDLEWARE not in test_settings.MIDDLEWARE


def test_settings_prometheus_metrics_enabled(monkeypatch, tmp_path):
    """
    Enabling the metrics should create the directory and hand it to prometheus_client,
    install the application, wrap the middlewares and instrument the database.
    """
    multiproc_dir = tmp_path / "prometheus"
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", "overwritten-below")
    test_settings = _prometheus_settings(PROMETHEUS_MULTIPROC_DIR=str(multiproc_dir))
    installed_apps = test_settings.INSTALLED_APPS
    middleware = test_settings.MIDDLEWARE
    default_database = test_settings.DATABASES["default"]

    test_settings.post_setup()

    assert multiproc_dir.is_dir()
    assert multiproc_dir.stat().st_mode & 0o777 == 0o700
    assert os.environ["PROMETHEUS_MULTIPROC_DIR"] == str(multiproc_dir)

    # the very objects Django was handed before post_setup ran
    assert test_settings.INSTALLED_APPS is installed_apps
    assert test_settings.MIDDLEWARE is middleware
    assert test_settings.DATABASES["default"] is default_database

    assert installed_apps[-1] == "django_prometheus"
    # the authentication first: a refused scrape must not reach anything else
    assert middleware[0] == PROMETHEUS_AUTH_MIDDLEWARE
    assert middleware[1] == PROMETHEUS_BEFORE_MIDDLEWARE
    assert middleware[-1] == PROMETHEUS_AFTER_MIDDLEWARE
    assert middleware[2:-1] == Base.MIDDLEWARE
    assert default_database["ENGINE"] == "django_prometheus.db.backends.postgresql"

    # running it again must not wrap the middlewares a second time
    test_settings.post_setup()
    assert installed_apps.count("django_prometheus") == 1
    assert middleware.count(PROMETHEUS_AUTH_MIDDLEWARE) == 1
    assert middleware.count(PROMETHEUS_BEFORE_MIDDLEWARE) == 1
    assert middleware.count(PROMETHEUS_AFTER_MIDDLEWARE) == 1


@pytest.mark.parametrize("exempt", [False, True])
def test_settings_prometheus_metrics_ssl_redirect_exempt(monkeypatch, tmp_path, exempt):
    """
    /metrics should leave the redirect to https only when asked to, for a scraper that
    reaches the process past the proxy terminating TLS, and the probes should stay.
    """
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", str(tmp_path))
    test_settings = _prometheus_settings(PROMETHEUS_METRICS_SSL_REDIRECT_EXEMPT=exempt)
    exemptions = test_settings.SECURE_REDIRECT_EXEMPT

    test_settings.post_setup()
    # twice: the pattern must not be added a second time
    test_settings.post_setup()

    # the very object Django was handed before post_setup ran
    assert test_settings.SECURE_REDIRECT_EXEMPT is exemptions
    expected = ["^__lbheartbeat__", "^__heartbeat__"]
    assert exemptions == expected + (["^metrics$"] if exempt else [])


def test_settings_prometheus_multiproc_dir_default(monkeypatch, tmp_path):
    """
    Without a directory, a fixed one should be used: every uvicorn worker computes it on
    its own and they have to agree.
    """
    # set then unset, so that what post_setup writes to the environment is undone
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", "unset-below")
    monkeypatch.delenv("PROMETHEUS_MULTIPROC_DIR")
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    expected = tmp_path / f"impress-prometheus-{os.getuid()}"

    _prometheus_settings().post_setup()
    assert os.environ["PROMETHEUS_MULTIPROC_DIR"] == str(expected)
    assert expected.is_dir()

    _prometheus_settings().post_setup()
    assert os.environ["PROMETHEUS_MULTIPROC_DIR"] == str(expected)


def test_settings_prometheus_multiproc_dir_must_not_be_a_link(monkeypatch, tmp_path):
    """A link planted in a shared temporary directory should not be followed."""
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", "unset-below")
    monkeypatch.delenv("PROMETHEUS_MULTIPROC_DIR")
    target = tmp_path / "elsewhere"
    target.mkdir()
    link = tmp_path / "link"
    link.symlink_to(target, target_is_directory=True)

    with pytest.raises(ValueError, match="must be a directory owned by the user"):
        _prometheus_settings(PROMETHEUS_MULTIPROC_DIR=str(link)).post_setup()

    assert "PROMETHEUS_MULTIPROC_DIR" not in os.environ


def test_settings_prometheus_db_metrics_can_be_disabled(monkeypatch, tmp_path):
    """The database engine should be left alone when its metrics are not wanted."""
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", "overwritten-below")
    test_settings = _prometheus_settings(
        PROMETHEUS_MULTIPROC_DIR=str(tmp_path), PROMETHEUS_DB_METRICS_ENABLED=False
    )

    test_settings.post_setup()

    assert (
        test_settings.DATABASES["default"]["ENGINE"] == "django.db.backends.postgresql"
    )


def test_settings_email_timeout():
    """The SMTP connection should stop waiting for a server that does not answer."""
    connection = get_connection("django.core.mail.backends.smtp.EmailBackend")

    assert connection.timeout == settings.EMAIL_TIMEOUT == 10
