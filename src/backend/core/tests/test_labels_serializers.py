"""Tests for generic document label payloads and abilities."""

from django.test import override_settings

import pytest
from rest_framework.test import APIClient

from core import factories
from core.api.serializers import DocumentSerializer, ListDocumentSerializer

pytestmark = pytest.mark.django_db


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_list_serializer_carries_the_generic_label(dcs_profile, dcs_label):
    """A list row renders the stored generic label without another endpoint."""
    document = factories.DocumentFactory(label=dcs_label.encode())

    payload = ListDocumentSerializer(document).data

    assert payload["label"] == {
        "state": "tagged",
        "stale": False,
        "values": {
            "level": "L1",
            "regions": ["north"],
            "topics": ["alpha"],
        },
        "profile_code": dcs_profile.code,
        "profile_version": dcs_profile.version,
    }


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_detail_serializer_carries_the_generic_label(dcs_profile, dcs_label):
    """The detail serializer uses the same payload shape."""
    document = factories.DocumentFactory(label=dcs_label.encode())

    payload = DocumentSerializer(document).data

    assert payload["label"]["values"]["level"] == "L1"
    assert payload["label"]["profile_code"] == dcs_profile.code


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_unclassified_document_returns_a_provisional_payload(dcs_profile):
    """An unstamped document returns a useful provisional payload."""
    document = factories.DocumentFactory()

    payload = ListDocumentSerializer(document).data

    assert payload["label"] == {
        "state": "provisional",
        "stale": False,
        "values": None,
        "profile_code": "",
        "profile_version": 0,
    }


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_a_profile_version_change_marks_the_document_stale(
    dcs_label, update_dcs_profile
):
    """A version bump marks an existing label stale without crashing."""
    document = factories.DocumentFactory(label=dcs_label.encode())
    update_dcs_profile(version=2)

    payload = DocumentSerializer(document).data

    assert payload["label"]["stale"] is True


@override_settings(DCS_ENABLED=False)
def test_disabled_dcs_omits_the_label_field(dcs_profile, dcs_label):
    """A disabled instance does not advertise a label payload."""
    document = factories.DocumentFactory(label=dcs_label.encode())

    assert "label" not in ListDocumentSerializer(document).data
    assert "label" not in DocumentSerializer(document).data


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_document_api_exposes_label_and_abilities(dcs_profile, dcs_label):
    """The API carries the label and the generic write abilities."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")], label=dcs_label.encode()
    )
    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id}/")

    assert response.status_code == 200
    payload = response.json()
    assert payload["label"]["values"]["level"] == "L1"
    assert payload["abilities"]["label_update"] is True
    assert payload["abilities"]["label_clear"] is True


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_generic_update_cannot_write_the_label(dcs_profile, dcs_label):
    """The generic PATCH endpoint ignores label fields."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    client = APIClient()
    client.force_login(user)

    response = client.patch(
        f"/api/v1.0/documents/{document.id}/",
        {"title": "renamed", "label": dcs_label.encode()},
        format="json",
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.title == "renamed"
    assert document.label is None


@override_settings(DCS_ENABLED=False)
def test_disabled_dcs_omits_the_label_from_the_api(dcs_profile, dcs_label):
    """The API hides the label when the instance switch is off."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")], label=dcs_label.encode()
    )
    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id}/")

    assert response.status_code == 200
    assert "label" not in response.json()
