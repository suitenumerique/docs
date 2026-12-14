"""
Test the extra permission classes third-party applications add to the API
through the API_EXTRA_PERMISSION_CLASSES setting.
"""

from django.test import override_settings

import pytest
from rest_framework.permissions import BasePermission
from rest_framework.test import APIClient

from core import factories

pytestmark = pytest.mark.django_db


class AllowAll(BasePermission):
    """An extra permission that allows every request."""

    def has_permission(self, request, view):
        return True


class DenyAll(BasePermission):
    """An extra permission that refuses every request."""

    def has_permission(self, request, view):
        return False


def test_api_extra_permission_classes_can_only_restrict():
    """
    An extra permission class is checked on top of the viewset's own: it can
    refuse a request the viewset allows, but never allow one it refuses.
    """
    user = factories.UserFactory()
    owned = factories.UserDocumentAccessFactory(user=user, role="owner").document
    other = factories.DocumentFactory(link_reach="restricted")
    client = APIClient()
    client.force_login(user)

    with override_settings(
        API_EXTRA_PERMISSION_CLASSES=[f"{__name__}.AllowAll"],
    ):
        assert client.get(f"/api/v1.0/documents/{owned.id!s}/").status_code == 200
        assert client.get(f"/api/v1.0/documents/{other.id!s}/").status_code == 403

    with override_settings(
        API_EXTRA_PERMISSION_CLASSES=[f"{__name__}.DenyAll"],
    ):
        assert client.get(f"/api/v1.0/documents/{owned.id!s}/").status_code == 403
