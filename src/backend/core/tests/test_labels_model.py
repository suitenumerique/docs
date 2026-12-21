"""Tests for the Document label fields and abilities."""

from django.test import override_settings

import pytest

from core import factories, models

pytestmark = pytest.mark.django_db


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_a_document_is_provisional_until_stamped(dcs_profile):
    """An unstamped document keeps the provisional state."""
    document = factories.DocumentFactory(title="untouched")

    assert document.label is None
    assert document.label_state == "provisional"
    assert document.label_profile_code == ""
    assert document.label_atoms == []


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_setting_a_label_derives_the_label_columns(dcs_profile, dcs_label):
    """The PR4 mixin derives every column from the generic label."""
    document = factories.DocumentFactory(title="report")

    document.set_label(dcs_label)

    document.refresh_from_db()
    assert document.label_state == "tagged"
    assert document.label_profile_code == dcs_profile.code
    assert document.label_profile_version == dcs_profile.version
    assert document.label_primary_rank == 1
    assert document.label_atoms == [
        "level:L0",
        "level:L1",
        "regions:south",
        "topics:alpha",
    ]


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_clearing_a_label_resets_the_columns(dcs_profile, dcs_label):
    """Clearing returns the document to the provisional state."""
    document = factories.DocumentFactory(title="report", label=dcs_label.encode())

    document.set_label(None)

    document.refresh_from_db()
    assert document.label is None
    assert document.label_state == "provisional"
    assert document.label_primary_rank is None
    assert document.label_atoms == []


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_the_document_manager_keeps_the_label_helpers(dcs_profile, dcs_label):
    """Docs keeps DocumentManager and still gets the label queryset helpers."""
    document = factories.DocumentFactory(title="report", label=dcs_label.encode())

    assert list(models.Document.objects.at_least(dcs_label)) == [document]
    assert models.Document.objects.provisional().count() == 0


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
@pytest.mark.parametrize("role", ["owner", "administrator"])
def test_owner_and_administrator_can_write_and_clear_labels(role):
    """Explicit owners and administrators own the label."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, role)])

    abilities = document.get_abilities(user)

    assert abilities["label_update"] is True
    assert abilities["label_clear"] is True


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
@pytest.mark.parametrize("role", ["editor", "reader", "commenter"])
def test_other_roles_cannot_write_labels(role):
    """Editing a document is not authority over its label."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, role)])

    abilities = document.get_abilities(user)

    assert abilities["label_update"] is False
    assert abilities["label_clear"] is False


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="mandatory")
def test_mandatory_policy_refuses_clearing_but_allows_updates():
    """Mandatory policy keeps a label on the document."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    abilities = document.get_abilities(user)

    assert abilities["label_update"] is True
    assert abilities["label_clear"] is False


@override_settings(DCS_ENABLED=False)
def test_disabled_dcs_removes_label_abilities():
    """The instance kill switch removes every label ability."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    abilities = document.get_abilities(user)

    assert abilities["label_update"] is False
    assert abilities["label_clear"] is False


def test_the_document_has_the_queue_index():
    """The partial index is declared by the application, not the mixin."""
    indexes = {index.name for index in models.Document._meta.indexes}

    assert "impress_doc_provisional" in indexes
