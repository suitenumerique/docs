"""Tests for the generic document label write endpoint."""

from django.test import override_settings

import pytest
from lasuite.labels.models import LabelAuditEvent
from rest_framework.test import APIClient

from core import factories

pytestmark = pytest.mark.django_db

BOTTOM = {"level": "L0", "regions": ["north", "south"], "topics": []}
TARGET = {"level": "L1", "regions": ["north"], "topics": ["alpha"]}


def _client(user):
    client = APIClient()
    client.force_login(user)
    return client


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_an_owner_can_set_a_generic_label(dcs_profile):
    """The owner can write a full label for any active profile."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.label_state == "tagged"
    assert document.label_profile_code == dcs_profile.code
    assert response.json()["values"] == TARGET


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
@pytest.mark.parametrize("role", ["owner", "administrator"])
def test_owner_and_administrator_can_write(dcs_profile, role):
    """Both explicit roles can set the label."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, role)])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    assert response.status_code == 200


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
@pytest.mark.parametrize("role", ["editor", "reader", "commenter"])
def test_other_roles_cannot_write(role):
    """Editing a document is not authority over its label."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, role)])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    assert response.status_code == 403


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_a_link_editor_cannot_write():
    """A link role may read the label but never write it."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(link_reach="public", link_role="editor")

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    assert response.status_code == 403


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_invalid_dimensions_are_validation_errors(dcs_profile):
    """A value or dimension outside the active profile is a 400."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    client = _client(user)

    unknown = client.put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": {**TARGET, "level": "L9"}},
        format="json",
    )
    missing = client.put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": {"level": "L1"}},
        format="json",
    )
    not_mapping = client.put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": ["L1"]},
        format="json",
    )

    assert unknown.status_code == 400
    assert missing.status_code == 400
    assert not_mapping.status_code == 400


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_an_owner_can_clear_a_label(dcs_profile):
    """Clearing writes null and resets the label state."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    client = _client(user)
    assert (
        client.put(
            f"/api/v1.0/documents/{document.id}/label/",
            {"values": TARGET},
            format="json",
        ).status_code
        == 200
    )

    response = client.put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": None},
        format="json",
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.label is None
    assert document.label_state == "provisional"


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="mandatory")
def test_mandatory_policy_refuses_clear(dcs_profile):
    """A mandatory policy keeps at least the bottom label."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    client = _client(user)
    client.put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    response = client.put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": None},
        format="json",
    )

    assert response.status_code == 403
    document.refresh_from_db()
    assert document.label is not None


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_a_label_above_the_ceiling_is_refused(dcs_profile, update_dcs_profile):
    """The profile ceiling limits what the instance can store."""
    update_dcs_profile(ceiling="L1")
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": {**TARGET, "level": "L2"}},
        format="json",
    )

    assert response.status_code == 403
    document.refresh_from_db()
    assert document.label is None


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_a_write_records_the_journal_and_request_id(dcs_profile):
    """The endpoint writes an audit event and keeps the request id."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET, "justification": "Initial classification."},
        format="json",
        HTTP_X_REQUEST_ID="req-42",
    )

    assert response.status_code == 200
    event = LabelAuditEvent.objects.get()
    assert event.action == "assign"
    assert event.actor == user
    assert event.object_id == str(document.id)
    assert event.profile_code == dcs_profile.code
    assert event.request_id == "req-42"
    assert event.justification == "Initial classification."


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_repeating_the_same_label_does_not_add_a_second_event(dcs_profile):
    """An unchanged write is idempotent."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    client = _client(user)
    url = f"/api/v1.0/documents/{document.id}/label/"

    assert client.put(url, {"values": TARGET}, format="json").status_code == 200
    assert client.put(url, {"values": TARGET}, format="json").status_code == 200
    assert LabelAuditEvent.objects.count() == 1


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_the_endpoint_returns_503_without_an_active_profile(db):
    """An enabled instance without a profile cannot validate a write."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    assert response.status_code == 503


@override_settings(DCS_ENABLED=False)
def test_the_label_endpoint_is_hidden_when_dcs_is_disabled(dcs_profile):
    """A disabled instance hides the write endpoint."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    response = _client(user).put(
        f"/api/v1.0/documents/{document.id}/label/",
        {"values": TARGET},
        format="json",
    )

    assert response.status_code == 404
