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


@pytest.mark.parametrize("depth", [1, 2, 3])
@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_administrator_share_to_user(
    via, depth, mock_user_teams
):
    """
    Administrators of a document (direct or by heritage) should be able to create
    document accesses except for the "owner" role.
    An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory(with_owned_document=True)
    client = APIClient()
    client.force_login(user)

    documents = []
    for i in range(depth):
        parent = documents[i - 1] if i > 0 else None
        documents.append(factories.DocumentFactory(parent=parent))

    if via == USER:
        factories.UserDocumentAccessFactory(
            document=documents[0], user=user, role="administrator"
        )
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=documents[0], team="lasuite", role="administrator"
        )

    other_user = factories.UserFactory(language="en-us")
    document = documents[-1]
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


@pytest.mark.parametrize("depth", [1, 2, 3])
@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_administrator_share_to_team(
    via, depth, mock_user_teams
):
    """
    Administrators of a document (direct or by heritage) should be able to create
    document accesses except for the "owner" role.
    An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory(with_owned_document=True)
    client = APIClient()
    client.force_login(user)

    documents = []
    for i in range(depth):
        parent = documents[i - 1] if i > 0 else None
        documents.append(factories.DocumentFactory(parent=parent))

    if via == USER:
        factories.UserDocumentAccessFactory(
            document=documents[0], user=user, role="administrator"
        )
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=documents[0], team="lasuite", role="administrator"
        )

    other_user = factories.UserFactory(language="en-us")
    document = documents[-1]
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


@pytest.mark.parametrize("depth", [1, 2, 3])
@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_owner_share_to_user(
    via, depth, mock_user_teams
):
    """
    Owners of a document (direct or by heritage) should be able to create document accesses
    whatever the role. An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)

    documents = []
    for i in range(depth):
        parent = documents[i - 1] if i > 0 else None
        documents.append(factories.DocumentFactory(parent=parent))

    if via == USER:
        factories.UserDocumentAccessFactory(
            document=documents[0], user=user, role="owner"
        )
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=documents[0], team="lasuite", role="owner"
        )

    other_user = factories.UserFactory(language="en-us")
    document = documents[-1]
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


@pytest.mark.parametrize("depth", [1, 2, 3])
@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_create_authenticated_owner_share_to_team(
    via, depth, mock_user_teams
):
    """
    Owners of a document (direct or by heritage) should be able to create document accesses
    whatever the role. An email should be sent to the accesses to notify them of the adding.
    """
    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)

    documents = []
    for i in range(depth):
        parent = documents[i - 1] if i > 0 else None
        documents.append(factories.DocumentFactory(parent=parent))

    if via == USER:
        factories.UserDocumentAccessFactory(
            document=documents[0], user=user, role="owner"
        )
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=documents[0], team="lasuite", role="owner"
        )

    other_user = factories.UserFactory(language="en-us")
    document = documents[-1]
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


def test_api_document_accesses_create_user_without_email():
    """
    A user without email (created by an integration that does not know it) can
    be given an access: the access is created and no email is sent.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])
    other_user = factories.UserFactory(email=None)
    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/accesses/",
        {"user_id": str(other_user.id), "role": "reader"},
        format="json",
    )

    assert response.status_code == 201
    assert response.json()["user"]["email"] is None
    assert models.DocumentAccess.objects.filter(
        document=document, user=other_user, role="reader"
    ).exists()
    assert len(mail.outbox) == 0
