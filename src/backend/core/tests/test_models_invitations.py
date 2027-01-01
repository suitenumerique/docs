"""
Unit tests for the Invitation model
"""

import random
from datetime import timedelta
from unittest import mock

from django.contrib.auth.models import AnonymousUser
from django.core import exceptions
from django.utils import timezone

import pytest
from faker import Faker
from freezegun import freeze_time
from rest_framework import exceptions as drf_exceptions

from core import factories, models
from core.tests.conftest import TEAM, USER, VIA

pytestmark = pytest.mark.django_db


fake = Faker()


def test_models_invitations_email_no_empty_mail():
    """The "email" field should not be empty."""
    with pytest.raises(exceptions.ValidationError, match="This field cannot be blank"):
        factories.InvitationFactory(email="")


def test_models_invitations_email_no_null_mail():
    """The "email" field is required."""
    with pytest.raises(exceptions.ValidationError, match="This field cannot be null"):
        factories.InvitationFactory(email=None)


def test_models_invitations_document_required():
    """The "document" field is required."""
    with pytest.raises(exceptions.ValidationError, match="This field cannot be null"):
        factories.InvitationFactory(document=None)


def test_models_invitations_document_should_be_document_instance():
    """The "document" field should be a document instance."""
    with pytest.raises(
        ValueError, match='Invitation.document" must be a "Document" instance'
    ):
        factories.InvitationFactory(document="ee")


def test_models_invitations_role_required():
    """The "role" field is required."""
    with pytest.raises(exceptions.ValidationError, match="This field cannot be blank"):
        factories.InvitationFactory(role="")


def test_models_invitations_role_among_choices():
    """The "role" field should be a valid choice."""
    with pytest.raises(
        exceptions.ValidationError, match="Value 'boss' is not a valid choice"
    ):
        factories.InvitationFactory(role="boss")


def test_models_invitations_email_normalized_on_save():
    """The email of an invitation should be normalized when saved."""
    invitation = factories.InvitationFactory(email=" Guest@Example.COM ")
    invitation.refresh_from_db()
    assert invitation.email == "guest@example.com"


def test_models_invitations_clean_email_case_insensitive_already_registered():
    """Inviting an existing user's email with a different ASCII case should be rejected."""
    factories.UserFactory(email="alice.smith@corp.test")

    with pytest.raises(
        drf_exceptions.ValidationError,
        match="already associated to a registered user",
    ):
        factories.InvitationFactory(email="ALICE.SMITH@CORP.TEST")


def test_models_invitations_clean_non_ascii_email_allowed():
    """Inviting an email differing from an existing user's by a non-ASCII letter works."""
    factories.UserFactory(email="alice.smith@corp.test")

    invitation = factories.InvitationFactory(email="alıce.smith@corp.test")
    assert invitation.email == "alıce.smith@corp.test"


def test_models_invitations_is_expired():
    """
    The 'is_expired' property should return False until validity duration
    is exceeded and True afterwards.
    """
    expired_invitation = factories.InvitationFactory()
    assert expired_invitation.is_expired is False

    not_late = timezone.now() + timedelta(seconds=604799)
    with mock.patch("django.utils.timezone.now", return_value=not_late):
        assert expired_invitation.is_expired is False

    too_late = timezone.now() + timedelta(seconds=604800)  # 7 days
    with mock.patch("django.utils.timezone.now", return_value=too_late):
        assert expired_invitation.is_expired is True


def test_models_invitations_new_user_convert_invitations_to_accesses():
    """
    Upon creating a new user, invitations linked to the email
    should be converted to accesses and then deleted.
    """
    # Two invitations to the same mail but to different documents
    invitation_to_document1 = factories.InvitationFactory()
    invitation_to_document2 = factories.InvitationFactory(
        email=invitation_to_document1.email
    )

    other_invitation = factories.InvitationFactory(
        document=invitation_to_document2.document
    )  # another person invited to document2

    new_user = factories.UserFactory(email=invitation_to_document1.email)

    # The invitation regarding
    assert models.DocumentAccess.objects.filter(
        document=invitation_to_document1.document, user=new_user
    ).exists()
    assert models.DocumentAccess.objects.filter(
        document=invitation_to_document2.document, user=new_user
    ).exists()
    assert not models.Invitation.objects.filter(
        document=invitation_to_document1.document, email=invitation_to_document1.email
    ).exists()  # invitation "consumed"
    assert not models.Invitation.objects.filter(
        document=invitation_to_document2.document, email=invitation_to_document2.email
    ).exists()  # invitation "consumed"
    assert models.Invitation.objects.filter(
        document=invitation_to_document2.document, email=other_invitation.email
    ).exists()  # the other invitation remains


def test_models_invitations_new_user_filter_expired_invitations():
    """
    Upon creating a new identity, valid invitations should be converted into accesses
    and expired invitations should remain unchanged.
    """
    document = factories.DocumentFactory()
    with freeze_time("2020-01-01"):
        expired_invitation = factories.InvitationFactory(document=document)
    user_email = expired_invitation.email
    valid_invitation = factories.InvitationFactory(email=user_email)

    new_user = factories.UserFactory(email=user_email)

    # valid invitation should have granted access to the related document
    assert models.DocumentAccess.objects.filter(
        document=valid_invitation.document, user=new_user
    ).exists()
    assert not models.Invitation.objects.filter(
        document=valid_invitation.document, email=user_email
    ).exists()

    # expired invitation should not have been consumed
    assert not models.DocumentAccess.objects.filter(
        document=expired_invitation.document, user=new_user
    ).exists()
    assert models.Invitation.objects.filter(
        document=expired_invitation.document, email=user_email
    ).exists()


@pytest.mark.parametrize("num_invitations, num_queries", [(0, 3), (1, 7), (20, 7)])
def test_models_invitations_new_userd_user_creation_constant_num_queries(
    django_assert_num_queries, num_invitations, num_queries
):
    """
    The number of queries executed during user creation should not be proportional
    to the number of invitations being processed.
    """
    user_email = fake.email()

    if num_invitations != 0:
        factories.InvitationFactory.create_batch(num_invitations, email=user_email)

    # with no invitation, we skip an "if", resulting in 8 requests
    # otherwise, we should have 11 queries with any number of invitations
    with django_assert_num_queries(num_queries):
        models.User.objects.create(email=user_email, password="!")


# get_abilities


def test_models_document_invitations_get_abilities_anonymous():
    """Check abilities returned for an anonymous user."""
    access = factories.InvitationFactory()
    abilities = access.get_abilities(AnonymousUser())
    assert abilities == {
        "destroy": False,
        "retrieve": False,
        "partial_update": False,
        "update": False,
        "set_role_to": [],
    }


def test_models_document_invitations_get_abilities_authenticated():
    """Check abilities returned for an authenticated user."""
    access = factories.InvitationFactory()
    user = factories.UserFactory()
    abilities = access.get_abilities(user)
    assert abilities == {
        "destroy": False,
        "retrieve": False,
        "partial_update": False,
        "update": False,
        "set_role_to": [],
    }


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize("role", ["administrator", "owner"])
def test_models_document_invitations_get_abilities_privileged_member(
    role, via, mock_user_teams
):
    """Check abilities for a document member with a privileged role."""

    user = factories.UserFactory()
    document = factories.DocumentFactory()
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role=role)
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role=role
        )

    factories.UserDocumentAccessFactory(document=document)  # another one

    invitation = factories.InvitationFactory(
        document=document,
        role=random.choice(
            [r for r in models.RoleChoices.values if r != models.RoleChoices.OWNER]
        ),
    )
    abilities = invitation.get_abilities(user)

    assert abilities == {
        "destroy": True,
        "retrieve": True,
        "partial_update": True,
        "update": True,
        "set_role_to": [
            r
            for r in models.RoleChoices.values
            if role == "owner" or r != models.RoleChoices.OWNER
        ],
    }


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize("role", ["administrator", "owner"])
def test_models_document_invitations_get_abilities_owner_invitation(
    role, via, mock_user_teams
):
    """Only owners can update or delete an owner invitation."""

    user = factories.UserFactory()
    document = factories.DocumentFactory()
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role=role)
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role=role
        )

    invitation = factories.InvitationFactory(document=document, role="owner")
    abilities = invitation.get_abilities(user)

    is_owner = role == "owner"
    assert abilities == {
        "destroy": is_owner,
        "retrieve": True,
        "partial_update": is_owner,
        "update": is_owner,
        "set_role_to": models.RoleChoices.values if is_owner else [],
    }


@pytest.mark.parametrize(
    "ancestor_role, direct_role, expected",
    [
        # The highest role counts, wherever it comes from
        ("owner", "administrator", "owner"),
        ("owner", None, "owner"),
        ("administrator", None, "administrator"),
        ("administrator", "owner", "owner"),
        ("editor", None, None),
        (None, "administrator", "administrator"),
    ],
)
@pytest.mark.parametrize("invitation_role", ["owner", "editor"])
def test_models_document_invitations_get_abilities_ancestors(
    ancestor_role, direct_role, expected, invitation_role
):
    """
    The role of the user on the ancestors of the document counts. The invitation
    is on a sub-document: its role can only be lowered.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=root)
    document = factories.DocumentFactory(parent=parent)
    if ancestor_role:
        factories.UserDocumentAccessFactory(
            document=root, user=user, role=ancestor_role
        )
    if direct_role:
        factories.UserDocumentAccessFactory(
            document=document, user=user, role=direct_role
        )

    invitation = factories.InvitationFactory(document=document, role=invitation_role)
    abilities = invitation.get_abilities(user)

    can_manage = expected == "owner" or (
        expected == "administrator" and invitation_role != "owner"
    )
    set_role_to = []
    if can_manage:
        set_role_to = [
            r
            for r in models.RoleChoices.values
            if models.RoleChoices.get_priority(r)
            <= models.RoleChoices.get_priority(invitation_role)
        ]
    assert abilities == {
        "destroy": can_manage,
        "retrieve": expected is not None,
        "partial_update": can_manage,
        "update": can_manage,
        "set_role_to": set_role_to,
    }


@pytest.mark.parametrize("via", VIA)
def test_models_document_invitations_get_abilities_reader(via, mock_user_teams):
    """Check abilities for a document reader with 'reader' role."""

    user = factories.UserFactory()
    document = factories.DocumentFactory()
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role="reader")
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="reader"
        )

    invitation = factories.InvitationFactory(document=document)
    abilities = invitation.get_abilities(user)

    assert abilities == {
        "destroy": False,
        "retrieve": False,
        "partial_update": False,
        "update": False,
        "set_role_to": [],
    }


@pytest.mark.parametrize("via", VIA)
def test_models_document_invitations_get_abilities_editor(via, mock_user_teams):
    """Check abilities for a document editor with 'editor' role."""

    user = factories.UserFactory()
    document = factories.DocumentFactory()
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role="editor")
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="editor"
        )

    invitation = factories.InvitationFactory(document=document)
    abilities = invitation.get_abilities(user)

    assert abilities == {
        "destroy": False,
        "retrieve": False,
        "partial_update": False,
        "update": False,
        "set_role_to": [],
    }


def test_models_invitations_factory_unique_email():
    """InvitationFactory should generate unique emails that cannot collide with Faker."""
    invitations = factories.InvitationFactory.create_batch(3)
    emails = [invitation.email for invitation in invitations]
    assert len(set(emails)) == 3
    assert all(email.endswith("@invitation.example.com") for email in emails)
