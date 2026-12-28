"""Tests for DCS access restriction activation."""

from django.test import override_settings

import pytest
from lasuite.labels.models import LabelAuditEvent
from rest_framework.test import APIClient

from core import factories

pytestmark = pytest.mark.django_db

BOTTOM = {"level": "L0", "regions": ["north", "south"], "topics": []}


def _client(user):
    client = APIClient()
    client.force_login(user)
    return client


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_activating_installs_bottom_label_and_restricts_link_sharing(dcs_profile):
    """Adding access restrictions starts with the profile bottom label."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")], link_reach="public")

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": True},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["state"] == "tagged"
    assert response.json()["values"] == BOTTOM
    document.refresh_from_db()
    assert document.label_state == "tagged"
    assert document.link_reach == "restricted"
    event = LabelAuditEvent.objects.get()
    assert event.action == "assign"
    assert event.actor == user
    assert event.reason_code == "labels.act.activated"


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_activating_an_already_classified_document_keeps_the_label(
    dcs_profile, dcs_label
):
    """Activation keeps existing classification data and restricts sharing."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")],
        label=dcs_label.encode(),
        link_reach="authenticated",
    )

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": True},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["values"]["level"] == "L1"
    document.refresh_from_db()
    assert document.link_reach == "restricted"


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_deactivating_clears_the_label_but_does_not_enable_link_sharing(
    dcs_profile, dcs_label
):
    """Removing restrictions clears DCS data and leaves link sharing off."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")],
        label=dcs_label.encode(),
        link_reach="restricted",
    )
    client = _client(user)

    response = client.put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": False},
        format="json",
    )

    assert response.status_code == 200
    assert response.json()["state"] == "provisional"
    document.refresh_from_db()
    assert document.label is None
    assert document.link_reach == "restricted"
    event = LabelAuditEvent.objects.latest("created_at")
    assert event.action == "lower"
    assert event.reason_code == "labels.act.removed"


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="mandatory")
def test_mandatory_policy_refuses_deactivation(dcs_profile, dcs_label):
    """A mandatory group keeps access restrictions active."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")], label=dcs_label.encode()
    )

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": False},
        format="json",
    )

    assert response.status_code == 403
    document.refresh_from_db()
    assert document.label is not None


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_an_editor_cannot_activate_restrictions():
    """Only explicit owners and administrators can activate DCS."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "editor")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": True},
        format="json",
    )

    assert response.status_code == 403


@override_settings(DCS_ENABLED=True)
def test_activation_requires_an_active_profile(db):
    """An enabled instance without a profile cannot activate restrictions."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": True},
        format="json",
    )

    assert response.status_code == 503


@override_settings(DCS_ENABLED=False)
def test_activation_endpoint_is_hidden_when_dcs_is_disabled(dcs_profile):
    """A disabled instance hides the activation endpoint."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/access-restrictions/",
        {"active": True},
        format="json",
    )

    assert response.status_code == 404
