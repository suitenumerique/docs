"""
Test the configuration of the core application.
"""

from types import SimpleNamespace
from unittest import mock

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
