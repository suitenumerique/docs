"""Test API for document ask for access."""
# pylint: disable=too-many-lines

import uuid
from unittest import mock

from django.core import mail
from django.db import IntegrityError
from django.db.models.query import QuerySet

import pytest
from kombu.exceptions import OperationalError
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from core.api.serializers import UserSerializer
from core.choices import PRIVILEGED_ROLES
from core.factories import (
    DocumentAskForAccessFactory,
    DocumentFactory,
    UserDocumentAccessFactory,
    UserFactory,
)
from core.models import DocumentAccess, DocumentAskForAccess, RoleChoices
from core.tasks.mail import send_ask_for_access_mail

pytestmark = pytest.mark.django_db

## Create


def test_api_documents_ask_for_access_create_anonymous():
    """Anonymous users should not be able to create a document ask for access."""
    document = DocumentFactory()

    client = APIClient()
    response = client.post(f"/api/v1.0/documents/{document.id}/ask-for-access/")

    assert response.status_code == 401


def test_api_documents_ask_for_access_create_invalid_document_id():
    """Invalid document ID should return a 404 error."""
    user = UserFactory()

    client = APIClient()
    client.force_login(user)
    response = client.post(f"/api/v1.0/documents/{uuid.uuid4()}/ask-for-access/")

    assert response.status_code == 404


def test_api_documents_ask_for_access_create_authenticated():
    """
    Authenticated users should be able to create a document ask for access.
    An email should be sent to document owners and admins to notify them.
    """
    owner_user = UserFactory(language="en-us")
    admin_user = UserFactory(language="en-us")
    document = DocumentFactory(
        users=[
            (owner_user, RoleChoices.OWNER),
            (admin_user, RoleChoices.ADMIN),
        ]
    )

    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    assert len(mail.outbox) == 0

    response = client.post(f"/api/v1.0/documents/{document.id}/ask-for-access/")
    assert response.status_code == 201

    assert DocumentAskForAccess.objects.filter(
        document=document,
        user=user,
        role=RoleChoices.READER,
    ).exists()

    # Verify emails were sent to both owner and admin
    assert len(mail.outbox) == 2

    # Check that emails were sent to the right recipients
    email_recipients = [email.to[0] for email in mail.outbox]
    assert owner_user.email in email_recipients
    assert admin_user.email in email_recipients

    # Check email content for both users
    for email in mail.outbox:
        email_content = " ".join(email.body.split())
        email_subject = " ".join(email.subject.split())

        # Check that the requesting user's name is in the email
        user_name = user.full_name or user.email
        assert user_name.lower() in email_content.lower()

        # Check that the subject mentions access request
        assert "access" in email_subject.lower()

        # Check that the document title is mentioned if it exists
        if document.title:
            assert document.title.lower() in email_subject.lower()


def test_api_documents_ask_for_access_create_broker_unavailable():
    """
    When the broker refuses the email task, the request should still succeed.
    The request for access exists already.
    """
    document = DocumentFactory(users=[(UserFactory(), RoleChoices.OWNER)])
    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    with mock.patch.object(
        send_ask_for_access_mail,
        "delay",
        side_effect=OperationalError("Connection refused"),
    ):
        response = client.post(f"/api/v1.0/documents/{document.id}/ask-for-access/")

    assert response.status_code == 201
    assert DocumentAskForAccess.objects.filter(document=document, user=user).exists()
    assert len(mail.outbox) == 0


def test_api_documents_ask_for_access_create_authenticated_sub_document():
    """
    Authenticated users should be able to create a document ask for access from a
    sub-document: the request is attached to the top parent document and the
    owners/admins of the top parent are notified by email.
    """
    owner_user = UserFactory(language="en-us")
    admin_user = UserFactory(language="en-us")
    parent = DocumentFactory(
        users=[
            (owner_user, RoleChoices.OWNER),
            (admin_user, RoleChoices.ADMIN),
        ]
    )
    child = DocumentFactory(parent=parent)

    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    assert len(mail.outbox) == 0

    response = client.post(f"/api/v1.0/documents/{child.id}/ask-for-access/")
    assert response.status_code == 201

    assert DocumentAskForAccess.objects.filter(
        document=parent,
        user=user,
        role=RoleChoices.READER,
    ).exists()
    assert not DocumentAskForAccess.objects.filter(document=child).exists()

    # Emails are sent to the owners/admins of the top parent document
    assert len(mail.outbox) == 2
    email_recipients = [email.to[0] for email in mail.outbox]
    assert owner_user.email in email_recipients
    assert admin_user.email in email_recipients


def test_api_documents_ask_for_access_create_authenticated_grandchild_document():
    """
    Asking for access from a grandchild document attaches the request to the top
    parent document.
    """
    parent = DocumentFactory()
    child = DocumentFactory(parent=parent)
    grandchild = DocumentFactory(parent=child)

    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{grandchild.id}/ask-for-access/",
        data={"role": RoleChoices.EDITOR},
    )
    assert response.status_code == 201

    assert DocumentAskForAccess.objects.filter(
        document=parent,
        user=user,
        role=RoleChoices.EDITOR,
    ).exists()


def test_api_documents_ask_for_access_create_sub_document_with_role_on_sub_document_only():
    """
    A user with a role on a sub-document but no access on the top parent should be able
    to ask for access to the top parent from the sub-document.
    """
    parent = DocumentFactory()
    child = DocumentFactory(parent=parent)
    user = UserFactory()
    UserDocumentAccessFactory(document=child, user=user, role=RoleChoices.EDITOR)

    client = APIClient()
    client.force_login(user)

    response = client.post(f"/api/v1.0/documents/{child.id}/ask-for-access/")
    assert response.status_code == 201

    assert DocumentAskForAccess.objects.filter(
        document=parent,
        user=user,
        role=RoleChoices.READER,
    ).exists()


@pytest.mark.parametrize("role", PRIVILEGED_ROLES)
def test_api_documents_ask_for_access_create_sub_document_privileged_on_root(role):
    """
    Users with privileged access on the top parent should not be able to ask for access,
    even when the request is made from a sub-document.
    """
    user = UserFactory()
    parent = DocumentFactory(users=[(user, role)])
    child = DocumentFactory(parent=parent)

    client = APIClient()
    client.force_login(user)

    response = client.post(f"/api/v1.0/documents/{child.id}/ask-for-access/")
    assert response.status_code == 400
    assert response.json() == {
        "detail": "You already have privileged access to this document."
    }


def test_api_documents_ask_for_access_create_sub_document_already_asked_on_root():
    """
    A user who already asked for access to the top parent cannot ask again from another
    sub-document of the same tree.
    """
    user = UserFactory()
    parent = DocumentFactory()
    child = DocumentFactory(parent=parent)
    DocumentAskForAccessFactory(document=parent, user=user, role=RoleChoices.READER)

    client = APIClient()
    client.force_login(user)

    response = client.post(f"/api/v1.0/documents/{child.id}/ask-for-access/")
    assert response.status_code == 400
    assert response.json() == {"detail": "You already ask to access to this document."}


@pytest.mark.parametrize(
    "role", [role for role in RoleChoices if role != RoleChoices.OWNER]
)
def test_api_documents_ask_for_access_create_authenticated_specific_role(role):
    """
    Authenticated users should be able to create a document ask for access with a specific role.
    """
    document = DocumentFactory()
    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/",
        data={"role": role},
    )
    assert response.status_code == 201

    assert DocumentAskForAccess.objects.filter(
        document=document,
        user=user,
        role=role,
    ).exists()


def test_api_documents_ask_for_access_create_authenticated_owner_role():
    """
    Authenticated users should not be able to create a document ask for access with the owner role.
    """
    document = DocumentFactory()
    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/",
        data={"role": RoleChoices.OWNER},
    )
    assert response.status_code == 400
    assert response.json() == {"role": ['"owner" is not a valid choice.']}


def test_api_documents_ask_for_access_create_authenticated_already_has_access():
    """Authenticated users with existing access can ask for access with a different role."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.READER)])

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/",
        data={"role": RoleChoices.EDITOR},
    )
    assert response.status_code == 201

    assert DocumentAskForAccess.objects.filter(
        document=document,
        user=user,
        role=RoleChoices.EDITOR,
    ).exists()


@pytest.mark.parametrize(
    "current_role, requested_role",
    [
        (RoleChoices.READER, RoleChoices.READER),
        (RoleChoices.COMMENTER, RoleChoices.READER),
        (RoleChoices.EDITOR, RoleChoices.EDITOR),
        (RoleChoices.EDITOR, RoleChoices.COMMENTER),
    ],
)
def test_api_documents_ask_for_access_create_authenticated_role_already_held(
    current_role, requested_role
):
    """
    Asking for the role a user already has, or a lower one, is refused: such a request
    could never be approved, since accepting a request never lowers a role.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, current_role)])

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/",
        data={"role": requested_role},
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "You already have this role or a higher one."}
    assert not DocumentAskForAccess.objects.filter(user=user).exists()


def test_api_documents_ask_for_access_create_authenticated_already_has_ask_for_access():
    """
    Authenticated users with existing ask for access can not ask for a new access on this document.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.READER)])
    DocumentAskForAccessFactory(document=document, user=user, role=RoleChoices.READER)

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/",
        data={"role": RoleChoices.EDITOR},
    )
    assert response.status_code == 400
    assert response.json() == {"detail": "You already ask to access to this document."}


def test_api_documents_ask_for_access_create_concurrent_duplicate_returns_400():
    """
    If a duplicate ask for access is inserted concurrently, the unique (user, document)
    constraint fires during the create: the API must answer 400, not 500, and send
    no email.
    """
    user = UserFactory()
    document = DocumentFactory()
    # The row already exists, as if a concurrent request had created it first
    DocumentAskForAccessFactory(document=document, user=user, role=RoleChoices.READER)

    client = APIClient()
    client.force_login(user)

    # Simulate the race inside get_or_create: the initial lookup misses, the insert
    # hits the unique constraint, the retry lookup finds the concurrent row
    racing_queryset = DocumentAskForAccess.objects.get_queryset()
    real_get = racing_queryset.get
    get_calls = []

    def flaky_get(*args, **kwargs):
        get_calls.append(1)
        if len(get_calls) == 1:
            raise DocumentAskForAccess.DoesNotExist
        return real_get(*args, **kwargs)

    racing_queryset.get = flaky_get
    racing_queryset.create = mock.Mock(
        side_effect=IntegrityError(
            "duplicate key value violates unique constraint "
            "'unique_document_ask_for_access_user'"
        )
    )

    with mock.patch.object(
        DocumentAskForAccess.objects, "get_queryset", return_value=racing_queryset
    ):
        response = client.post(f"/api/v1.0/documents/{document.id}/ask-for-access/")

    # The race path was exercised: lookup missed, insert hit the constraint,
    # retry lookup found the concurrent row
    assert racing_queryset.create.call_count == 1
    assert len(get_calls) == 2
    assert response.status_code == 400
    assert response.json() == {"detail": "You already ask to access to this document."}
    assert len(mail.outbox) == 0


@pytest.mark.parametrize("role", PRIVILEGED_ROLES)
def test_api_documents_ask_for_access_create_authenticated_already_has_privileged_access(
    role,
):
    """
    Authenticated users with privileged access (owner or admin) should not be able to
    create a document ask for access.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])

    client = APIClient()
    client.force_login(user)

    response = client.post(f"/api/v1.0/documents/{document.id}/ask-for-access/")
    assert response.status_code == 400
    assert response.json() == {
        "detail": "You already have privileged access to this document."
    }


## List


def test_api_documents_ask_for_access_list_anonymous():
    """Anonymous users should not be able to list document ask for access."""
    document = DocumentFactory()
    DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    client = APIClient()
    response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")

    assert response.status_code == 401


def test_api_documents_ask_for_access_list_authenticated():
    """Authenticated users should be able to list document ask for access."""
    document = DocumentFactory()
    DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(UserFactory())

    response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")
    assert response.status_code == 200
    assert response.json() == {
        "count": 0,
        "next": None,
        "previous": None,
        "results": [],
    }


def test_api_documents_ask_for_access_list_authenticated_sub_document():
    """
    Listing ask for access from a sub-document returns the requests of the top parent
    document: a non-privileged user only sees their own requests.
    """
    parent = DocumentFactory()
    child = DocumentFactory(parent=parent)
    DocumentAskForAccessFactory.create_batch(
        3, document=parent, role=RoleChoices.READER
    )

    user = UserFactory()
    own_request = DocumentAskForAccessFactory(
        document=parent, user=user, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{child.id}/ask-for-access/")
    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 1
    assert len(body["results"]) == 1
    assert body["results"][0]["id"] == str(own_request.id)
    assert body["results"][0]["document"] == str(parent.id)


def test_api_documents_ask_for_access_list_authenticated_own_request():
    """Authenticated users should be able to list their own document ask for access."""
    document = DocumentFactory()
    DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    user = UserFactory()
    user_data = UserSerializer(instance=user).data

    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=user, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")
    assert response.status_code == 200
    assert response.json() == {
        "count": 1,
        "next": None,
        "previous": None,
        "results": [
            {
                "id": str(document_ask_for_access.id),
                "document": str(document.id),
                "user": user_data,
                "role": RoleChoices.READER,
                "created_at": document_ask_for_access.created_at.isoformat().replace(
                    "+00:00", "Z"
                ),
                "abilities": {
                    "accept": False,
                    "destroy": False,
                    "update": False,
                    "partial_update": False,
                    "retrieve": False,
                    "set_role_to": [],
                },
            }
        ],
    }


def test_api_documents_ask_for_access_list_authenticated_other_document():
    """Authenticated users should not be able to list document ask for access of other documents."""
    document = DocumentFactory()
    DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(UserFactory())

    other_document = DocumentFactory()
    DocumentAskForAccessFactory.create_batch(
        3, document=other_document, role=RoleChoices.READER
    )

    response = client.get(f"/api/v1.0/documents/{other_document.id}/ask-for-access/")
    assert response.status_code == 200
    assert response.json() == {
        "count": 0,
        "next": None,
        "previous": None,
        "results": [],
    }


@pytest.mark.parametrize("role", [RoleChoices.READER, RoleChoices.EDITOR])
def test_api_documents_ask_for_access_list_non_owner_or_admin(role):
    """Non owner or admin users should not be able to list document ask for access."""

    user = UserFactory()

    document = DocumentFactory(users=[(user, role)])
    DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")
    assert response.status_code == 200
    assert response.json() == {
        "count": 0,
        "next": None,
        "previous": None,
        "results": [],
    }


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_list_owner_or_admin(role):
    """Owner or admin users should be able to list document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_accesses = DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")
    assert response.status_code == 200

    expected_set_role_to = [
        RoleChoices.READER,
        RoleChoices.COMMENTER,
        RoleChoices.EDITOR,
        RoleChoices.ADMIN,
    ]
    if role == RoleChoices.OWNER:
        expected_set_role_to.append(RoleChoices.OWNER)

    assert response.json() == {
        "count": 3,
        "next": None,
        "previous": None,
        "results": [
            {
                "id": str(document_ask_for_access.id),
                "document": str(document.id),
                "user": UserSerializer(instance=document_ask_for_access.user).data,
                "role": RoleChoices.READER,
                "created_at": document_ask_for_access.created_at.isoformat().replace(
                    "+00:00", "Z"
                ),
                "abilities": {
                    "accept": True,
                    "destroy": True,
                    "update": True,
                    "partial_update": True,
                    "retrieve": True,
                    "set_role_to": expected_set_role_to,
                },
            }
            for document_ask_for_access in document_ask_for_accesses
        ],
    }


@pytest.mark.parametrize(
    "accepter_role, requester_role, expected",
    [
        (RoleChoices.OWNER, None, list(RoleChoices)),
        (RoleChoices.OWNER, RoleChoices.EDITOR, [RoleChoices.ADMIN, RoleChoices.OWNER]),
        (
            RoleChoices.ADMIN,
            RoleChoices.READER,
            [RoleChoices.COMMENTER, RoleChoices.EDITOR, RoleChoices.ADMIN],
        ),
        (RoleChoices.ADMIN, RoleChoices.ADMIN, []),
        (RoleChoices.ADMIN, RoleChoices.OWNER, []),
    ],
)
def test_api_documents_ask_for_access_list_set_role_to_above_requester_role(
    accepter_role, requester_role, expected
):
    """
    The roles offered to approve a request are above the role the requester already
    holds, up to the accepter's: accepting a request never lowers a role.
    """
    user = UserFactory()
    requester = UserFactory()
    document = DocumentFactory(users=[(user, accepter_role)])
    # The access first: given after the request, it would delete it
    if requester_role:
        UserDocumentAccessFactory(
            document=document, user=requester, role=requester_role
        )
    DocumentAskForAccessFactory(document=document, user=requester)

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")

    assert response.status_code == 200
    assert response.json()["results"][0]["abilities"]["set_role_to"] == expected


def test_api_documents_ask_for_access_set_role_to_ignores_annotated_roles():
    """
    The roles annotated on a document are the ones of the current user: they must not
    be taken for the requester's.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.OWNER)])
    requester_access = UserDocumentAccessFactory(
        document=document, role=RoleChoices.EDITOR
    )
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=requester_access.user
    )
    document_ask_for_access.document.user_roles = [RoleChoices.OWNER]

    assert document_ask_for_access.get_abilities(user)["set_role_to"] == [
        RoleChoices.ADMIN,
        RoleChoices.OWNER,
    ]


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_list_admin_sub_document(role):
    """
    Owners/admins of the top parent should list all its ask for access requests when
    querying from a sub-document.
    """
    user = UserFactory()
    parent = DocumentFactory(users=[(user, role)])
    child = DocumentFactory(parent=parent)
    DocumentAskForAccessFactory.create_batch(
        3, document=parent, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{child.id}/ask-for-access/")
    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 3
    assert all(result["document"] == str(parent.id) for result in body["results"])


## Retrieve


def test_api_documents_ask_for_access_retrieve_anonymous():
    """Anonymous users should not be able to retrieve document ask for access."""
    document = DocumentFactory()
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    response = client.get(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 401


def test_api_documents_ask_for_access_retrieve_authenticated():
    """Authenticated users should not be able to retrieve document ask for access."""
    document = DocumentFactory()
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(UserFactory())

    response = client.get(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 404


@pytest.mark.parametrize("role", [RoleChoices.READER, RoleChoices.EDITOR])
def test_api_documents_ask_for_access_retrieve_authenticated_non_owner_or_admin(role):
    """Non owner or admin users should not be able to retrieve document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 404


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_retrieve_owner_or_admin(role):
    """Owner or admin users should be able to retrieve document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )
    user_data = UserSerializer(instance=document_ask_for_access.user).data

    client = APIClient()
    client.force_login(user)

    response = client.get(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 200
    expected_set_role_to = [
        RoleChoices.READER,
        RoleChoices.COMMENTER,
        RoleChoices.EDITOR,
        RoleChoices.ADMIN,
    ]
    if role == RoleChoices.OWNER:
        expected_set_role_to.append(RoleChoices.OWNER)
    assert response.json() == {
        "id": str(document_ask_for_access.id),
        "document": str(document.id),
        "user": user_data,
        "role": RoleChoices.READER,
        "created_at": document_ask_for_access.created_at.isoformat().replace(
            "+00:00", "Z"
        ),
        "abilities": {
            "accept": True,
            "destroy": True,
            "update": True,
            "partial_update": True,
            "retrieve": True,
            "set_role_to": expected_set_role_to,
        },
    }


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_retrieve_sub_document(role):
    """
    Owners/admins of the top parent should be able to retrieve its ask for access
    requests from a sub-document URL.
    """
    user = UserFactory()
    parent = DocumentFactory(users=[(user, role)])
    child = DocumentFactory(parent=parent)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=parent, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.get(
        f"/api/v1.0/documents/{child.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 200
    assert response.json()["document"] == str(parent.id)


## Delete


def test_api_documents_ask_for_access_delete_anonymous():
    """Anonymous users should not be able to delete document ask for access."""
    document = DocumentFactory()
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    response = client.delete(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 401


def test_api_documents_ask_for_access_delete_authenticated():
    """Authenticated users should not be able to delete document ask for access."""
    document = DocumentFactory()
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(UserFactory())

    response = client.delete(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 404


@pytest.mark.parametrize("role", [RoleChoices.READER, RoleChoices.EDITOR])
def test_api_documents_ask_for_access_delete_authenticated_non_owner_or_admin(role):
    """Non owner or admin users should not be able to delete document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.delete(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 404


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_delete_owner_or_admin(role):
    """Owner or admin users should be able to delete document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.delete(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 204
    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_delete_sub_document(role):
    """
    Owners/admins of the top parent should be able to delete its ask for access
    requests from a sub-document URL.
    """
    user = UserFactory()
    parent = DocumentFactory(users=[(user, role)])
    child = DocumentFactory(parent=parent)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=parent, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.delete(
        f"/api/v1.0/documents/{child.id}/ask-for-access/{document_ask_for_access.id}/"
    )
    assert response.status_code == 204
    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()


## Accept


def test_api_documents_ask_for_access_accept_anonymous():
    """Anonymous users should not be able to accept document ask for access."""
    document = DocumentFactory()
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/"
    )
    assert response.status_code == 401


def test_api_documents_ask_for_access_accept_authenticated():
    """Authenticated users should not be able to accept document ask for access."""
    document = DocumentFactory()
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(UserFactory())
    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/"
    )
    assert response.status_code == 404


@pytest.mark.parametrize("role", [RoleChoices.READER, RoleChoices.EDITOR])
def test_api_documents_ask_for_access_accept_authenticated_non_owner_or_admin(role):
    """Non owner or admin users should not be able to accept document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/"
    )
    assert response.status_code == 404


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_accept_owner_or_admin(role):
    """Owner or admin users should be able to accept document ask for access."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/"
    )
    assert response.status_code == 204

    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()
    assert DocumentAccess.objects.filter(
        document=document, user=document_ask_for_access.user, role=RoleChoices.READER
    ).exists()


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_accept_authenticated_specific_role(role):
    """
    Owner or admin users should be able to accept document ask for access with a specific role.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": RoleChoices.EDITOR},
    )
    assert response.status_code == 204

    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()
    assert DocumentAccess.objects.filter(
        document=document, user=document_ask_for_access.user, role=RoleChoices.EDITOR
    ).exists()


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_accept_authenticated_owner_or_admin_update_access(
    role,
):
    """
    Owner or admin users should be able to accept document ask for access and update the access.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_access = UserDocumentAccessFactory(
        document=document, role=RoleChoices.READER
    )
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=document_access.user, role=RoleChoices.EDITOR
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": RoleChoices.EDITOR},
    )
    assert response.status_code == 204

    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()
    document_access.refresh_from_db()
    assert document_access.role == RoleChoices.EDITOR


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
# pylint: disable=line-too-long
def test_api_documents_ask_for_access_accept_authenticated_owner_or_admin_update_access_with_specific_role(
    role,
):
    """
    Owner or admin users should be able to accept document ask for access and update the access
    with a specific role.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, role)])
    document_access = UserDocumentAccessFactory(
        document=document, role=RoleChoices.READER
    )
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=document_access.user, role=RoleChoices.EDITOR
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": RoleChoices.ADMIN},
    )
    assert response.status_code == 204

    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()
    document_access.refresh_from_db()
    assert document_access.role == RoleChoices.ADMIN


def test_api_documents_ask_for_access_accept_admin_cannot_accept_owner_role():
    """
    Admin users should not be able to accept document ask for access with the owner role.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.ADMIN)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": RoleChoices.OWNER},
    )
    assert response.status_code == 400
    assert response.json() == {
        "detail": "You cannot accept a role higher than your own."
    }


def test_api_documents_ask_for_access_accept_owner_can_accept_owner_role():
    """
    Owner users should be able to accept document ask for access with the owner role.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.OWNER)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": RoleChoices.OWNER},
    )
    assert response.status_code == 204

    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()


def test_api_documents_ask_for_access_accept_admin_cannot_demote_owner():
    """
    A request can outlive its reason: the user asked for access, was then made owner
    directly. An admin accepting that old request must not demote the owner, a change
    the accesses API refuses them.
    """
    admin = UserFactory()
    document = DocumentFactory(users=[(admin, RoleChoices.ADMIN)])
    owner_access = UserDocumentAccessFactory(document=document, role=RoleChoices.OWNER)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=owner_access.user, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(admin)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": RoleChoices.READER},
    )

    assert response.status_code == 400
    assert response.json() == {
        "detail": "This user already has this role or a higher one on this document."
    }
    owner_access.refresh_from_db()
    assert owner_access.role == RoleChoices.OWNER
    assert DocumentAskForAccess.objects.filter(id=document_ask_for_access.id).exists()


@pytest.mark.parametrize("accepter_role", [RoleChoices.OWNER, RoleChoices.ADMIN])
@pytest.mark.parametrize(
    "current_role, target_role",
    [
        (RoleChoices.OWNER, RoleChoices.ADMIN),
        (RoleChoices.ADMIN, RoleChoices.ADMIN),
        (RoleChoices.ADMIN, RoleChoices.EDITOR),
        (RoleChoices.EDITOR, RoleChoices.EDITOR),
        (RoleChoices.EDITOR, RoleChoices.READER),
        (RoleChoices.COMMENTER, RoleChoices.READER),
        (RoleChoices.READER, RoleChoices.READER),
    ],
)
def test_api_documents_ask_for_access_accept_never_lowers_a_role(
    accepter_role, current_role, target_role
):
    """
    Accepting a request at the role the user already has, or a lower one, is refused
    and leaves the access and the request as they are: lowering a role is done on the
    access itself.
    """
    user = UserFactory()
    document = DocumentFactory(users=[(user, accepter_role)])
    document_access = UserDocumentAccessFactory(document=document, role=current_role)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=document_access.user, role=RoleChoices.EDITOR
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/",
        data={"role": target_role},
    )

    assert response.status_code == 400
    assert response.json() == {
        "detail": "This user already has this role or a higher one on this document."
    }
    document_access.refresh_from_db()
    assert document_access.role == current_role
    assert DocumentAskForAccess.objects.filter(id=document_ask_for_access.id).exists()


def test_api_documents_ask_for_access_accept_owner_cannot_demote_another_owner():
    """An owner accepting an old request of another owner does not demote them either."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.OWNER)])
    owner_access = UserDocumentAccessFactory(document=document, role=RoleChoices.OWNER)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, user=owner_access.user, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)
    url = (
        f"/api/v1.0/documents/{document.id}/ask-for-access/"
        f"{document_ask_for_access.id}/accept/"
    )

    for role in [RoleChoices.READER, RoleChoices.OWNER]:
        response = client.post(url, data={"role": role})
        assert response.status_code == 400

    owner_access.refresh_from_db()
    assert owner_access.role == RoleChoices.OWNER


def accept_with_concurrent_grant(document_ask_for_access, role):
    """
    Accept a request as if an access was given to its user right after the lookup of
    their access: the lookup misses the access, which the creation then runs into.
    """
    first = QuerySet.first
    calls = []

    def first_missing_once(queryset):
        calls.append(queryset)
        return None if len(calls) == 1 else first(queryset)

    with mock.patch.object(
        QuerySet, "first", autospec=True, side_effect=first_missing_once
    ):
        document_ask_for_access.accept(role=role)


def test_api_documents_ask_for_access_accept_concurrent_lower_grant():
    """An access given meanwhile at a lower role is raised to the role accepted."""
    access = UserDocumentAccessFactory(role=RoleChoices.READER)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=access.document, user=access.user, role=RoleChoices.EDITOR
    )

    accept_with_concurrent_grant(document_ask_for_access, RoleChoices.EDITOR)

    access.refresh_from_db()
    assert access.role == RoleChoices.EDITOR
    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()


def test_api_documents_ask_for_access_accept_concurrent_higher_grant():
    """An access given meanwhile at a higher role is not lowered: the accept is refused."""
    access = UserDocumentAccessFactory(role=RoleChoices.OWNER)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=access.document, user=access.user, role=RoleChoices.READER
    )

    with pytest.raises(ValidationError):
        accept_with_concurrent_grant(document_ask_for_access, RoleChoices.READER)

    access.refresh_from_db()
    assert access.role == RoleChoices.OWNER
    assert DocumentAskForAccess.objects.filter(id=document_ask_for_access.id).exists()


@pytest.mark.parametrize("role", [RoleChoices.OWNER, RoleChoices.ADMIN])
def test_api_documents_ask_for_access_accept_sub_document(role):
    """
    Owners/admins of the top parent should be able to accept its ask for access from a
    sub-document URL: the access is created on the top parent document.
    """
    user = UserFactory()
    parent = DocumentFactory(users=[(user, role)])
    child = DocumentFactory(parent=parent)
    document_ask_for_access = DocumentAskForAccessFactory(
        document=parent, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    response = client.post(
        f"/api/v1.0/documents/{child.id}/ask-for-access/{document_ask_for_access.id}/accept/"
    )
    assert response.status_code == 204

    assert not DocumentAskForAccess.objects.filter(
        id=document_ask_for_access.id
    ).exists()
    assert DocumentAccess.objects.filter(
        document=parent,
        user=document_ask_for_access.user,
        role=RoleChoices.READER,
    ).exists()


def test_api_document_ask_for_access_throttling(settings):
    """Test api document ask for access throttling."""
    current_rate = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"][
        "document_ask_for_access"
    ]
    settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["document_ask_for_access"] = (
        "2/minute"
    )
    document = DocumentFactory()
    DocumentAskForAccessFactory.create_batch(
        3, document=document, role=RoleChoices.READER
    )

    user = UserFactory()

    client = APIClient()
    client.force_login(user)

    for _i in range(2):
        response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")
        assert response.status_code == 200
    with mock.patch("core.api.throttling.capture_message") as mock_capture_message:
        response = client.get(f"/api/v1.0/documents/{document.id}/ask-for-access/")
        assert response.status_code == 429
        mock_capture_message.assert_called_once_with(
            "Rate limit exceeded for scope document_ask_for_access", "warning"
        )
    settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]["document_ask_for_access"] = (
        current_rate
    )


def test_api_documents_ask_for_access_accept_resets_connections(
    mock_reset_service_connections, capture_service_resets
):
    """Accepting a request creates or changes an access: the user is re-checked."""
    user = UserFactory()
    document = DocumentFactory(users=[(user, RoleChoices.OWNER)])
    document_ask_for_access = DocumentAskForAccessFactory(
        document=document, role=RoleChoices.READER
    )

    client = APIClient()
    client.force_login(user)

    with capture_service_resets():
        response = client.post(
            f"/api/v1.0/documents/{document.id}/ask-for-access/{document_ask_for_access.id}/accept/"
        )

    assert response.status_code == 204
    mock_reset_service_connections.assert_called_once_with(
        str(document.id), str(document_ask_for_access.user_id)
    )
