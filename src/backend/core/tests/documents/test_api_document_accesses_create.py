"""
Test document accesses API endpoints for users in impress's core app.
"""

import random
from unittest import mock

from django.core import mail

import pytest
from rest_framework.test import APIClient

from core import factories, models
from core.api import serializers
from core.tasks.mail import send_invitation_mail
from core.tests.conftest import TEAM, USER, VIA
from core.utils.analytics import PosthogEventName

pytestmark = pytest.mark.django_db


# Create


def test_api_document_accesses_create_anonymous():
    """Anonymous users should not be allowed to create document accesses."""
    document = factories.DocumentFactory()

    other_user = factories.UserFactory()
    response = APIClient().post(
        f"/api/v1.0/documents/{document.id!s}/accesses/",
        {
            "user_id": str(other_user.id),
            "document": str(document.id),
            "role": random.choice(models.RoleChoices.values),
        },
        format="json",
    )

    assert response.status_code == 401
    assert response.json() == {
        "detail": "Authentication credentials were not provided."
    }
    assert models.DocumentAccess.objects.exists() is False


def test_api_document_accesses_create_authenticated_unrelated():
    """
    Authenticated users should not be allowed to create document accesses for a document to
    which they are not related.
    """
    user = factories.UserFactory(with_owned_document=True)

    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    document = factories.DocumentFactory()

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/accesses/",
        {
            "user_id": str(other_user.id),
        },
        format="json",
    )

    assert response.status_code == 403
    assert not models.DocumentAccess.objects.filter(user=other_user).exists()


@pytest.mark.parametrize("role", ["reader", "editor"])
@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_reader_or_editor(
    via, role, mock_user_teams
):
    """Readers or editors of a document should not be allowed to create document accesses."""
    user = factories.UserFactory(with_owned_document=True)

    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role=role)
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role=role
        )

    other_user = factories.UserFactory()

    for new_role in [role[0] for role in models.RoleChoices.choices]:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {
                "user_id": str(other_user.id),
                "role": new_role,
            },
            format="json",
        )

        assert response.status_code == 403

    assert not models.DocumentAccess.objects.filter(user=other_user).exists()


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_administrator_share_to_user(
    via, mock_user_teams
):
    """
    Administrators of a root document should be able to create
    document accesses except for the "owner" role.
    An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory(with_owned_document=True)
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()

    if via == USER:
        factories.UserDocumentAccessFactory(
            document=document, user=user, role="administrator"
        )
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="administrator"
        )

    other_user = factories.UserFactory(language="en-us")
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/accesses/",
        {
            "user_id": str(other_user.id),
            "role": "owner",
        },
        format="json",
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Only owners of a document can assign other users as owners."
    }

    # It should be allowed to create a lower access
    role = random.choice(
        [role[0] for role in models.RoleChoices.choices if role[0] != "owner"]
    )

    assert len(mail.outbox) == 0

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {
                "user_id": str(other_user.id),
                "role": role,
            },
            format="json",
        )

    assert response.status_code == 201
    assert models.DocumentAccess.objects.filter(user=other_user).count() == 1
    new_document_access = models.DocumentAccess.objects.filter(user=other_user).get()

    # The new access creation should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_ACCESS_CREATED,
        user,
        {
            "access_id": str(new_document_access.id),
            "document_id": str(new_document_access.document_id),
            "role": role,
            "created_by": str(user.id),
            "access_user_id": str(new_document_access.user_id),
            "team": None,
        },
    )

    other_user = serializers.UserSerializer(instance=other_user).data
    assert response.json() == {
        "abilities": new_document_access.get_abilities(user),
        "document": {
            "id": str(new_document_access.document_id),
            "depth": new_document_access.document.depth,
            "path": new_document_access.document.path,
        },
        "id": str(new_document_access.id),
        "max_ancestors_role": None,
        "max_role": role,
        "role": role,
        "team": "",
        "user": other_user,
        "updated_at": new_document_access.updated_at.isoformat().replace("+00:00", "Z"),
        "created_at": new_document_access.created_at.isoformat().replace("+00:00", "Z"),
    }
    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    assert email.to == [other_user["email"]]
    email_content = " ".join(email.body.split())
    assert f"{user.full_name} shared a document with you!" in email_content
    assert (
        f"{user.full_name} ({user.email}) invited you with the role &quot;{role}&quot; "
        f"on the following document: {document.title}"
    ) in email_content
    assert "docs/" + str(document.id) + "/" in email_content


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_administrator_share_to_team(
    via, mock_user_teams
):
    """
    Administrators of a root document should be able to create
    document accesses except for the "owner" role.
    An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory(with_owned_document=True)
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()

    if via == USER:
        factories.UserDocumentAccessFactory(
            document=document, user=user, role="administrator"
        )
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="administrator"
        )

    other_user = factories.UserFactory(language="en-us")
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/accesses/",
        {
            "team": "new-team",
            "role": "owner",
        },
        format="json",
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Only owners of a document can assign other users as owners."
    }

    # It should be allowed to create a lower access
    role = random.choice(
        [role[0] for role in models.RoleChoices.choices if role[0] != "owner"]
    )

    assert len(mail.outbox) == 0

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {
                "team": "new-team",
                "role": role,
            },
            format="json",
        )

    assert response.status_code == 201
    assert models.DocumentAccess.objects.filter(team="new-team").count() == 1
    new_document_access = models.DocumentAccess.objects.filter(team="new-team").get()

    # The new team access creation should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_ACCESS_CREATED,
        user,
        {
            "access_id": str(new_document_access.id),
            "document_id": str(new_document_access.document_id),
            "role": role,
            "created_by": str(user.id),
            "access_user_id": None,
            "team": "new-team",
        },
    )

    other_user = serializers.UserSerializer(instance=other_user).data
    assert response.json() == {
        "abilities": new_document_access.get_abilities(user),
        "document": {
            "id": str(new_document_access.document_id),
            "depth": new_document_access.document.depth,
            "path": new_document_access.document.path,
        },
        "id": str(new_document_access.id),
        "max_ancestors_role": None,
        "max_role": role,
        "role": role,
        "team": "new-team",
        "user": None,
        "updated_at": new_document_access.updated_at.isoformat().replace("+00:00", "Z"),
        "created_at": new_document_access.created_at.isoformat().replace("+00:00", "Z"),
    }
    assert len(mail.outbox) == 0


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_owner_share_to_user(
    via, mock_user_teams
):
    """
    Owners of a root document should be able to create document accesses
    whatever the role. An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()

    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role="owner")
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="owner"
        )

    other_user = factories.UserFactory(language="en-us")
    role = random.choice([role[0] for role in models.RoleChoices.choices])

    assert len(mail.outbox) == 0

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {
                "user_id": str(other_user.id),
                "role": role,
            },
            format="json",
        )

    assert response.status_code == 201
    assert models.DocumentAccess.objects.filter(user=other_user).count() == 1
    new_document_access = models.DocumentAccess.objects.filter(user=other_user).get()

    # The new access creation should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_ACCESS_CREATED,
        user,
        {
            "access_id": str(new_document_access.id),
            "document_id": str(new_document_access.document_id),
            "role": role,
            "created_by": str(user.id),
            "access_user_id": str(new_document_access.user_id),
            "team": None,
        },
    )

    other_user = serializers.UserSerializer(instance=other_user).data
    assert response.json() == {
        "abilities": new_document_access.get_abilities(user),
        "document": {
            "id": str(new_document_access.document_id),
            "depth": new_document_access.document.depth,
            "path": new_document_access.document.path,
        },
        "id": str(new_document_access.id),
        "max_ancestors_role": None,
        "max_role": role,
        "role": role,
        "team": "",
        "user": other_user,
        "updated_at": new_document_access.updated_at.isoformat().replace("+00:00", "Z"),
        "created_at": new_document_access.created_at.isoformat().replace("+00:00", "Z"),
    }
    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    assert email.to == [other_user["email"]]
    email_content = " ".join(email.body.split())
    assert f"{user.full_name} shared a document with you!" in email_content
    assert (
        f"{user.full_name} ({user.email}) invited you with the role &quot;{role}&quot; "
        f"on the following document: {document.title}"
    ) in email_content
    assert "docs/" + str(document.id) + "/" in email_content


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_owner_share_to_team(
    via, mock_user_teams
):
    """
    Owners of a root document should be able to create document accesses
    whatever the role. An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()

    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role="owner")
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="owner"
        )

    other_user = factories.UserFactory(language="en-us")
    role = random.choice([role[0] for role in models.RoleChoices.choices])

    assert len(mail.outbox) == 0

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {
                "team": "new-team",
                "role": role,
            },
            format="json",
        )

    assert response.status_code == 201
    assert models.DocumentAccess.objects.filter(team="new-team").count() == 1
    new_document_access = models.DocumentAccess.objects.filter(team="new-team").get()

    # The new team access creation should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_ACCESS_CREATED,
        user,
        {
            "access_id": str(new_document_access.id),
            "document_id": str(new_document_access.document_id),
            "role": role,
            "created_by": str(user.id),
            "access_user_id": None,
            "team": "new-team",
        },
    )

    other_user = serializers.UserSerializer(instance=other_user).data
    assert response.json() == {
        "abilities": new_document_access.get_abilities(user),
        "document": {
            "id": str(new_document_access.document_id),
            "path": new_document_access.document.path,
            "depth": new_document_access.document.depth,
        },
        "id": str(new_document_access.id),
        "max_ancestors_role": None,
        "max_role": role,
        "role": role,
        "team": "new-team",
        "user": None,
        "updated_at": new_document_access.updated_at.isoformat().replace("+00:00", "Z"),
        "created_at": new_document_access.created_at.isoformat().replace("+00:00", "Z"),
    }
    assert len(mail.outbox) == 0


@pytest.mark.parametrize("on_document", [False, True])
@pytest.mark.parametrize("role", ["administrator", "owner"])
@pytest.mark.parametrize("depth", [2, 3])
@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_sub_document(
    via, depth, role, on_document, mock_user_teams
):
    """
    Inside a tree, access comes from the ancestors or the link reach: nobody, not
    even an owner of the root or a privileged user of the sub-document itself, can
    give an access on a sub-document. Nobody is emailed.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    documents = [factories.DocumentFactory()]
    for _i in range(depth - 1):
        documents.append(factories.DocumentFactory(parent=documents[-1]))
    document = documents[-1]

    # The privileged access is held on the root, or directly on the sub-document
    # (an access created before only roots could get one)
    holder = document if on_document else documents[0]
    if via == USER:
        factories.UserDocumentAccessFactory(document=holder, user=user, role=role)
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(document=holder, team="lasuite", role=role)

    other_user = factories.UserFactory()
    for target_role in ["reader", "editor", "administrator", role]:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {"user_id": str(other_user.id), "role": target_role},
            format="json",
        )

        assert response.status_code == 403
        assert response.json() == {
            "detail": "Accesses can only be given on a root document."
        }

    assert not models.DocumentAccess.objects.filter(user=other_user).exists()
    assert len(mail.outbox) == 0


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_email_in_receivers_language(via, mock_user_teams):
    """
    The email sent to the accesses to notify them of the adding, should be in their language.
    """
    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role="owner")
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="owner"
        )

    role = random.choice([role[0] for role in models.RoleChoices.choices])

    assert len(mail.outbox) == 0

    other_users = (
        factories.UserFactory(language="en-us"),
        factories.UserFactory(language="fr-fr"),
    )

    for index, other_user in enumerate(other_users):
        expected_language = other_user.language
        with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
            response = client.post(
                f"/api/v1.0/documents/{document.id!s}/accesses/",
                {
                    "user_id": str(other_user.id),
                    "role": role,
                },
                format="json",
            )

        assert response.status_code == 201
        assert models.DocumentAccess.objects.filter(user=other_user).count() == 1
        new_document_access = models.DocumentAccess.objects.filter(
            user=other_user
        ).get()

        # The new access creation should be tracked in PostHog
        mock_capture.assert_called_once_with(
            PosthogEventName.DOC_ACCESS_CREATED,
            user,
            {
                "access_id": str(new_document_access.id),
                "document_id": str(new_document_access.document_id),
                "role": role,
                "created_by": str(user.id),
                "access_user_id": str(new_document_access.user_id),
                "team": None,
            },
        )

        other_user_data = serializers.UserSerializer(instance=other_user).data
        assert response.json() == {
            "abilities": new_document_access.get_abilities(user),
            "document": {
                "id": str(new_document_access.document_id),
                "path": new_document_access.document.path,
                "depth": new_document_access.document.depth,
            },
            "id": str(new_document_access.id),
            "max_ancestors_role": None,
            "max_role": role,
            "role": role,
            "team": "",
            "user": other_user_data,
            "updated_at": new_document_access.updated_at.isoformat().replace(
                "+00:00", "Z"
            ),
            "created_at": new_document_access.created_at.isoformat().replace(
                "+00:00", "Z"
            ),
        }
        assert len(mail.outbox) == index + 1
        email = mail.outbox[index]
        assert email.to == [other_user_data["email"]]
        email_content = " ".join(email.body.split())
        email_subject = " ".join(email.subject.split())
        if expected_language == "en-us":
            assert (
                f"{user.full_name} shared a document with you: {document.title}".lower()
                in email_subject.lower()
            )
        elif expected_language == "fr-fr":
            assert (
                f"{user.full_name} a partagé un document avec vous : {document.title}".lower()
                in email_subject.lower()
            )
        assert "docs/" + str(document.id) + "/" in email_content.lower()


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_resets_connections(
    via,
    mock_user_teams,
    mock_reset_service_connections,
    capture_service_resets,
):
    """
    Creating an access should have the collaboration server re-check the
    connections: the user's own for a user, everybody's for a team.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)
    document = factories.DocumentFactory(users=[(user, "owner")])

    if via == USER:
        other_user = factories.UserFactory()
        data = {"user_id": str(other_user.id), "role": "editor"}
        expected_user_id = str(other_user.id)
    else:
        mock_user_teams.return_value = ["lasuite"]
        data = {"team": "lasuite", "role": "editor"}
        expected_user_id = None

    with capture_service_resets():
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/", data, format="json"
        )

    assert response.status_code == 201
    mock_reset_service_connections.assert_called_once_with(
        str(document.id), expected_user_id
    )


def test_api_document_accesses_create_queues_the_invitation_email():
    """
    The request should give the invitation email to a worker and not send it. A slow
    SMTP server must not hold the request and its database connection.
    """
    user = factories.UserFactory(language="fr-fr")
    document = factories.DocumentFactory(users=[(user, "owner")])
    other_user = factories.UserFactory(language="de-de")

    client = APIClient()
    client.force_login(user)

    with mock.patch.object(send_invitation_mail, "delay") as mock_delay:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/accesses/",
            {"user_id": str(other_user.id), "role": "editor"},
            format="json",
        )

    assert response.status_code == 201
    mock_delay.assert_called_once_with(
        str(document.id), other_user.email, "editor", str(user.id), "de-de"
    )
    assert len(mail.outbox) == 0
