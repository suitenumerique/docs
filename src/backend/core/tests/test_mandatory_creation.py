"""Tests for mandatory DCS behavior on document creation."""

from django.test import override_settings

import pytest
from lasuite.labels.models import LabelAuditEvent
from rest_framework.test import APIClient

from core import factories, models
from core.checks import check_mandatory_dcs_profile

pytestmark = pytest.mark.django_db


@override_settings(
    DCS_ENABLED=True, DCS_DEFAULT_POLICY="mandatory", DCS_GROUP_POLICIES={}
)
def test_mandatory_policy_labels_and_restricts_new_documents(dcs_profile):
    """A mandatory user creates a document with the bottom label."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.post(
        "/api/v1.0/documents/", {"title": "mandatory"}, format="json"
    )

    assert response.status_code == 201
    document = models.Document.objects.get(title="mandatory")
    assert document.label_state == "tagged"
    assert document.link_reach == "restricted"
    event = LabelAuditEvent.objects.get()
    assert event.action == "assign"
    assert event.actor == user
    assert event.object_id == str(document.id)


@override_settings(
    DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional", DCS_GROUP_POLICIES={}
)
def test_optional_policy_leaves_new_documents_unclassified(dcs_profile):
    """An optional user chooses whether to add restrictions."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.post("/api/v1.0/documents/", {"title": "optional"}, format="json")

    assert response.status_code == 201
    document = models.Document.objects.get(title="optional")
    assert document.label is None
    assert document.label_state == "provisional"
    assert LabelAuditEvent.objects.count() == 0


@override_settings(DCS_ENABLED=False)
def test_disabled_dcs_leaves_new_documents_unclassified(dcs_profile):
    """The instance kill switch does not run mandatory creation behavior."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.post("/api/v1.0/documents/", {"title": "disabled"}, format="json")

    assert response.status_code == 201
    document = models.Document.objects.get(title="disabled")
    assert document.label is None


@override_settings(
    DCS_ENABLED=True, DCS_DEFAULT_POLICY="mandatory", DCS_GROUP_POLICIES={}
)
def test_mandatory_group_is_detected_by_the_system_check(dcs_profile):
    """An active profile satisfies the mandatory DCS check."""
    assert check_mandatory_dcs_profile() == []


@override_settings(
    DCS_ENABLED=True, DCS_DEFAULT_POLICY="mandatory", DCS_GROUP_POLICIES={}
)
def test_the_check_warns_without_an_active_profile(db):
    """Mandatory DCS without a profile is a deployment warning."""
    messages = check_mandatory_dcs_profile()

    assert [message.id for message in messages] == ["core.dcs.W001"]


@override_settings(DCS_ENABLED=False)
def test_the_check_is_silent_when_dcs_is_disabled(db):
    """A disabled instance must still boot without a profile."""
    assert check_mandatory_dcs_profile() == []
