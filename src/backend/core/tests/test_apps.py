"""
Test the configuration of the core application.
"""

from types import SimpleNamespace
from unittest import mock

from django.apps import apps

import pytest

from core.apps import _collect_installed_app_setting


def test_collect_api_extra_permission_classes_of_the_setting_and_of_the_installed_applications(
    settings,
):
    """
    The extra permission classes are those of the setting and those the
    installed applications declare, each once and in app order.
    """
    settings.API_EXTRA_PERMISSION_CLASSES = ["setting-permission"]
    app_configs = [
        # app1 also declares the value of the setting: it is kept only once.
        SimpleNamespace(
            api_permission_classes=[
                "app1-permission1",
                "app1-permission2",
                "setting-permission",
            ]
        ),
        SimpleNamespace(),
        SimpleNamespace(api_permission_classes=("app2-permission1",)),
    ]

    with mock.patch("core.apps.apps.get_app_configs", return_value=app_configs):
        assert _collect_installed_app_setting(
            "api_permission_classes", "API_EXTRA_PERMISSION_CLASSES"
        ) == [
            "setting-permission",
            "app1-permission1",
            "app1-permission2",
            "app2-permission1",
        ]


def test_collect_frame_ancestors_providers_of_the_setting_and_of_the_installed_applications(
    settings,
):
    """
    The frame ancestors providers are those of the setting and those the
    installed applications declare, each once and in app order.
    """
    settings.EMBEDDING_FRAME_ANCESTORS_PROVIDERS = ["setting-provider"]
    app_configs = [
        # app1 also declares the value of the setting: it is kept only once.
        SimpleNamespace(
            frame_ancestors_providers=[
                "app1-provider1",
                "app1-provider2",
                "setting-provider",
            ]
        ),
        SimpleNamespace(),
        SimpleNamespace(frame_ancestors_providers=("app2-provider1",)),
    ]

    with mock.patch("core.apps.apps.get_app_configs", return_value=app_configs):
        assert _collect_installed_app_setting(
            "frame_ancestors_providers", "EMBEDDING_FRAME_ANCESTORS_PROVIDERS"
        ) == [
            "setting-provider",
            "app1-provider1",
            "app1-provider2",
            "app2-provider1",
        ]


@pytest.mark.parametrize(
    "setting,attribute",
    [
        ("API_EXTRA_PERMISSION_CLASSES", "api_permission_classes"),
        ("EMBEDDING_FRAME_ANCESTORS_PROVIDERS", "frame_ancestors_providers"),
    ],
)
def test_ready_sets_what_the_installed_applications_declare(
    settings, setting, attribute
):
    """
    Once the apps are ready, each setting holds what the installed
    applications declare under their own attribute.
    """
    # ready() sets both: the fixture gives them back afterwards.
    for name in (
        "API_EXTRA_PERMISSION_CLASSES",
        "EMBEDDING_FRAME_ANCESTORS_PROVIDERS",
    ):
        setattr(settings, name, getattr(settings, name))
    app_configs = [SimpleNamespace(**{attribute: ["declared"]})]

    with mock.patch("core.apps.apps.get_app_configs", return_value=app_configs):
        apps.get_app_config("core").ready()

    assert getattr(settings, setting) == ["declared"]


def test_ready_warns_that_the_plugin_system_is_a_draft(settings, caplog):
    """
    Installing a third-party application tells the operator that the plugin
    system is a draft.
    """
    settings.THIRD_PARTY_APPS = ["someapp"]

    with mock.patch("core.apps.apps.get_app_configs", return_value=[]):
        apps.get_app_config("core").ready()

    assert "someapp" in caplog.text
    assert "draft" in caplog.text


def test_ready_does_not_warn_without_third_party_applications(settings, caplog):
    """Without a third-party application, nothing is logged about plugins."""
    settings.THIRD_PARTY_APPS = []

    with mock.patch("core.apps.apps.get_app_configs", return_value=[]):
        apps.get_app_config("core").ready()

    assert "draft" not in caplog.text
