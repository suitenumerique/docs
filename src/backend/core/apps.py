"""Impress Core application"""

import logging

from django.apps import AppConfig, apps
from django.conf import settings
from django.utils.translation import gettext_lazy as _

logger = logging.getLogger(__name__)


def _collect_installed_app_setting(attr_name, setting_name):
    """
    Return the values of an AppConfig attribute across the installed
    applications merged with the current value of a setting.

    Each value appears once, in ``INSTALLED_APPS`` order. An application that
    does not declare the attribute contributes nothing.
    """
    values = list(getattr(settings, setting_name))
    for app_config in apps.get_app_configs():
        for value in getattr(app_config, attr_name, ()):
            if value not in values:
                values.append(value)
    return values


class CoreConfig(AppConfig):
    """Configuration class for the impress core app."""

    name = "core"
    app_label = "core"
    verbose_name = _("Impress core application")

    def ready(self):
        """
        Import signals when the app is ready, wire the measurements driven
        by Django's own signals (a no-op unless the metrics are enabled), and
        collect the API permission classes and the frame ancestors providers
        the installed applications declare.
        """
        # pylint: disable=import-outside-toplevel, unused-import
        from . import instrumentation, signals  # noqa: PLC0415

        instrumentation.connect_signals()
        if settings.THIRD_PARTY_APPS:
            logger.warning(
                "Third-party applications are installed (%s): the plugin system is "
                "a draft, its API can change or disappear without notice "
                "(documentation/third-party-apps.md).",
                ", ".join(settings.THIRD_PARTY_APPS),
            )
        settings.API_EXTRA_PERMISSION_CLASSES = _collect_installed_app_setting(
            "api_permission_classes", "API_EXTRA_PERMISSION_CLASSES"
        )
        settings.EMBEDDING_FRAME_ANCESTORS_PROVIDERS = _collect_installed_app_setting(
            "frame_ancestors_providers", "EMBEDDING_FRAME_ANCESTORS_PROVIDERS"
        )
