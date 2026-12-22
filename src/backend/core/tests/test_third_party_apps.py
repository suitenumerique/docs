"""
Test the installation of the third-party applications (THIRD_PARTY_APPS):
in the configuration, then their routes under the API.
"""

import importlib.metadata
import sys
from importlib import reload
from types import ModuleType
from unittest import mock

from django.urls import clear_url_caches, path, reverse

import pytest
from configurations import values
from rest_framework.test import APIClient

from impress import urls
from impress.settings import (
    Base,
    Build,
    entry_point_third_party_apps,
    install_third_party_app,
)


def _module(name, **attributes):
    """Return a module named ``name`` holding ``attributes``."""
    module = ModuleType(name)
    module.__dict__.update(attributes)
    return module


def test_install_third_party_app_adds_it_and_lets_it_configure_itself():
    """
    The application is added to INSTALLED_APPS and, by its name, to the
    features, once; its ``conf`` module configures the configuration, an
    application without one is only added.
    """
    configure = mock.Mock()
    configuration = type(
        "Configuration", (), {"INSTALLED_APPS": ["core"], "FEATURES": []}
    )
    modules = {
        "configured": _module("configured"),
        "configured.conf": _module("configured.conf", configure=configure),
        "plain": _module("plain"),
    }

    with mock.patch.dict(sys.modules, modules):
        install_third_party_app(configuration, "configured")
        install_third_party_app(configuration, "configured")
        install_third_party_app(configuration, "plain")

    assert configuration.INSTALLED_APPS == ["core", "configured", "plain"]
    assert configuration.FEATURES == ["configured", "plain"]
    configure.assert_called_with(configuration)


def test_third_party_app_settings_are_resolved(monkeypatch):
    """Resolve a plugin's environment-backed setting after its setup hook."""

    class PluginConfiguration(Base):
        """Isolated configuration for this test."""

        INSTALLED_APPS = ["core"]
        FEATURES = []
        THIRD_PARTY_APPS = ["configured"]

    def configure(configuration):
        configuration.PLUGIN_ENABLED = values.BooleanValue(
            True, environ_name="PLUGIN_ENABLED", environ_prefix=None
        )

    monkeypatch.setenv("PLUGIN_ENABLED", "false")
    modules = {
        "configured": _module("configured"),
        "configured.conf": _module("configured.conf", configure=configure),
    }
    with mock.patch.dict(sys.modules, modules):
        PluginConfiguration.setup()

    assert vars(PluginConfiguration)["PLUGIN_ENABLED"] is False


@pytest.fixture(name="reload_urls")
def reload_urls_fixture(settings):
    """Rebuild the routes of the project, and restore them afterwards."""
    third_party_apps = settings.THIRD_PARTY_APPS

    def _reload():
        reload(urls)
        clear_url_caches()

    yield _reload
    settings.THIRD_PARTY_APPS = third_party_apps
    _reload()


@pytest.mark.parametrize("app_attributes", [{}, {"app_name": "custom"}])
def test_third_party_app_routes_are_mounted_under_the_api(
    settings, reload_urls, app_attributes
):
    """
    The ``urls`` module of a third-party application is mounted at
    /api/v1.0/<app>/, for example /api/v1.0/my_app/.
    """
    modules = {
        "someapp": _module("someapp"),
        "someapp.urls": _module(
            "someapp.urls",
            urlpatterns=[path("ping/", lambda request: _no_content(), name="ping")],
            **app_attributes,
        ),
    }
    settings.THIRD_PARTY_APPS = ["someapp"]

    with mock.patch.dict(sys.modules, modules):
        with mock.patch(
            "importlib.util.find_spec", side_effect=lambda name: name in modules
        ):
            reload_urls()
        url = reverse("someapp:ping")
        assert url == "/api/v1.0/someapp/ping/"
        response = APIClient().get(url)

    assert response.status_code == 204


def _advertised(apps):
    """
    Return a fake ``entry_points`` advertising ``apps`` for the
    ``docs.third_party_apps`` group and delegating the other groups.
    """
    real_entry_points = importlib.metadata.entry_points

    class EntryPoint:
        """An entry point carrying only the value the discovery reads."""

        def __init__(self, value):
            self.value = value

    def entry_points(*, group=None):
        if group == "docs.third_party_apps":
            return [EntryPoint(value) for value in apps]
        return real_entry_points(group=group)

    return entry_points


def test_entry_point_third_party_apps_empty_without_advertised_apps(monkeypatch):
    """No package advertises an application: the discovery is empty."""
    monkeypatch.setattr(importlib.metadata, "entry_points", _advertised([]))

    assert entry_point_third_party_apps() == []


def test_entry_point_third_party_apps_returns_advertised_apps_sorted(monkeypatch):
    """
    The applications packages advertise come back in a deterministic sorted
    order, whatever the order in which the packages advertised them.
    """
    monkeypatch.setattr(
        importlib.metadata,
        "entry_points",
        _advertised(["zeta", "alpha", "beta"]),
    )

    assert entry_point_third_party_apps() == ["alpha", "beta", "zeta"]


def test_third_party_apps_entry_point_default_overridden_by_the_env(monkeypatch):
    """
    The THIRD_PARTY_APPS env var replaces the whole entry-point default.
    """
    monkeypatch.setattr(
        importlib.metadata,
        "entry_points",
        _advertised(["zeta", "alpha"]),
    )

    # Base resolves THIRD_PARTY_APPS once, at import, so the value a test
    # sees is the one set when Django started; resolve the same declaration
    # directly to exercise the env override over the entry-point default.
    def resolve():
        return values.ListValue(
            entry_point_third_party_apps(),
            environ_name="THIRD_PARTY_APPS",
            environ_prefix=None,
        )

    monkeypatch.setenv("THIRD_PARTY_APPS", "my_app,another")
    assert resolve() == ["my_app", "another"]

    monkeypatch.delenv("THIRD_PARTY_APPS")
    assert resolve() == ["alpha", "zeta"]

    # The build never installs an application whatever the entry points advertise.
    assert not Build.THIRD_PARTY_APPS


def _no_content():
    """Answer an empty response."""
    # pylint: disable-next=import-outside-toplevel
    from django.http import HttpResponse  # noqa: PLC0415

    return HttpResponse(status=204)
