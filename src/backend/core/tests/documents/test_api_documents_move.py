"""
Test moving documents within the document tree via an detail action API endpoint.
"""
# pylint: disable=too-many-lines

from unittest import mock
from uuid import uuid4

from django.utils import timezone

import pytest
from rest_framework.test import APIClient

from core import enums, factories, models
from core.api import serializers
from core.utils.analytics import PosthogEventName

pytestmark = pytest.mark.django_db


def test_api_documents_move_anonymous_user():
    """Anonymous users should not be able to move documents."""
    document = factories.DocumentFactory()
    target = factories.DocumentFactory()

    response = APIClient().post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id)},
    )

    assert response.status_code == 401
    assert response.json() == {
        "detail": "Authentication credentials were not provided."
    }


@pytest.mark.parametrize("role", [None, "reader", "editor"])
def test_api_documents_move_authenticated_document_no_permission(role):
    """
    Authenticated users should not be able to move documents with insufficient
    permissions on the origin document.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()
    target = factories.UserDocumentAccessFactory(user=user, role="owner").document

    if role:
        factories.UserDocumentAccessFactory(document=document, user=user, role=role)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id)},
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }


def test_api_documents_move_invalid_target_string():
    """Test for moving a document to an invalid target as a random string."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.UserDocumentAccessFactory(user=user, role="owner").document

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": "non-existent-id"},
    )

    assert response.status_code == 400
    assert response.json() == {"target_document_id": ["Must be a valid UUID."]}


def test_api_documents_move_invalid_target_uuid():
    """Test for moving a document to an invalid target that looks like a UUID."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.UserDocumentAccessFactory(user=user, role="owner").document

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(uuid4())},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Target parent document does not exist."
    }


def test_api_documents_move_invalid_position():
    """Test moving a document to an invalid position."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.UserDocumentAccessFactory(user=user, role="owner").document
    target = factories.UserDocumentAccessFactory(user=user, role="owner").document

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={
            "target_document_id": str(target.id),
            "position": "invalid-position",
        },
    )

    assert response.status_code == 400
    assert response.json() == {
        "position": ['"invalid-position" is not a valid choice.']
    }


@pytest.mark.parametrize("position", enums.MoveNodePositionChoices.values)
@pytest.mark.parametrize("target_parent_role", models.RoleChoices.values)
@pytest.mark.parametrize("target_role", models.RoleChoices.values)
@pytest.mark.parametrize("document_role", ["administrator", "owner"])
def test_api_documents_move_authenticated_target_roles_mocked(
    document_role, target_role, target_parent_role, position
):
    """
    Only authenticated users with sufficient permissions on the target document (or its
    parent depending on the position chosen), should be allowed to move documents.
    The target being in another tree, only an owner of the document may move it there.
    """

    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    power_roles = ["administrator", "owner"]

    document = factories.DocumentFactory(users=[(user, document_role)])
    children = factories.DocumentFactory.create_batch(3, parent=document)

    target_parent = factories.DocumentFactory(users=[(user, target_parent_role)])
    sibling1, target, sibling2 = factories.DocumentFactory.create_batch(
        3, parent=target_parent
    )
    models.DocumentAccess.objects.create(document=target, user=user, role=target_role)
    target_children = factories.DocumentFactory.create_batch(2, parent=target)

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": position},
        )

    document.refresh_from_db()

    can_move_to_target = (
        position in ["first-child", "last-child"]
        and (target_role in power_roles or target_parent_role in power_roles)
    ) or (
        position in ["first-sibling", "last-sibling", "left", "right"]
        and target_parent_role in power_roles
    )
    if can_move_to_target and document_role == "administrator":
        assert response.status_code == 403
        assert response.json() == {
            "detail": "Only an owner can move a document out of its tree."
        }
        assert document.is_root() is True
        mock_capture.assert_not_called()
    elif can_move_to_target:
        assert response.status_code == 200
        assert response.json() == {"message": "Document moved successfully."}

        # The move should be tracked in PostHog
        mock_capture.assert_called_once_with(
            PosthogEventName.DOC_MOVED,
            user,
            {"position": position, "targeted_document_id": str(target.id)},
            document=document,
        )

        match position:
            case "first-child":
                assert list(target.get_children()) == [document, *target_children]
            case "last-child":
                assert list(target.get_children()) == [*target_children, document]
            case "first-sibling":
                assert list(target.get_siblings()) == [
                    document,
                    sibling1,
                    target,
                    sibling2,
                ]
            case "last-sibling":
                assert list(target.get_siblings()) == [
                    sibling1,
                    target,
                    sibling2,
                    document,
                ]
            case "left":
                assert list(target.get_siblings()) == [
                    sibling1,
                    document,
                    target,
                    sibling2,
                ]
            case "right":
                assert list(target.get_siblings()) == [
                    sibling1,
                    target,
                    document,
                    sibling2,
                ]
            case _:
                raise ValueError(f"Invalid position: {position}")

        # Verify that the document's children have also been moved
        assert list(document.get_children()) == children
    else:
        assert response.status_code == 400
        assert (
            "You do not have permission to move documents"
            in response.json()["target_document_id"]
        )
        assert document.is_root() is True

        # No event should be tracked when the move is not permitted
        mock_capture.assert_not_called()


def test_api_documents_move_authenticated_no_owner_user_and_team():
    """
    Moving a document with no owner to the root of the tree should automatically declare
    the owner of the previous root of the document as owner of the document itself.
    """
    user = factories.UserFactory()
    parent_owner = factories.UserFactory()
    client = APIClient()
    client.force_login(parent_owner)

    parent = factories.DocumentFactory(
        users=[(parent_owner, "owner")], teams=[("lasuite", "owner")]
    )
    # A document with no owner
    document = factories.DocumentFactory(parent=parent, users=[(user, "administrator")])
    child = factories.DocumentFactory(parent=document)
    target = factories.DocumentFactory()

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": "first-sibling"},
        )

    assert response.status_code == 200
    assert response.json() == {"message": "Document moved successfully."}
    assert list(target.get_siblings()) == [document, parent, target]

    # The move should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_MOVED,
        parent_owner,
        {"position": "first-sibling", "targeted_document_id": str(target.id)},
        document=document,
    )

    document.refresh_from_db()
    assert list(document.get_children()) == [child]

    # The direct administrator access of the other user was wiped
    assert document.accesses.count() == 2
    assert document.accesses.get(user__isnull=False, role="owner").user == parent_owner
    assert document.accesses.get(user__isnull=True, role="owner").team == "lasuite"


def test_api_documents_move_authenticated_no_owner_same_user():
    """
    Moving a document should not fail if the user moving a document with no owner was
    at the same time owner of the previous root and has a role on the document being moved.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory(
        users=[(user, "owner")], teams=[("lasuite", "owner")]
    )
    # A document with no owner
    document = factories.DocumentFactory(parent=parent, users=[(user, "reader")])
    child = factories.DocumentFactory(parent=document)
    target = factories.DocumentFactory()

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": "first-sibling"},
        )

    assert response.status_code == 200
    assert response.json() == {"message": "Document moved successfully."}
    assert list(target.get_siblings()) == [document, parent, target]

    # The move should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_MOVED,
        user,
        {"position": "first-sibling", "targeted_document_id": str(target.id)},
        document=document,
    )

    document.refresh_from_db()
    assert list(document.get_children()) == [child]
    assert document.accesses.count() == 2
    assert document.accesses.get(user__isnull=False, role="owner").user == user
    assert document.accesses.get(user__isnull=True, role="owner").team == "lasuite"


def test_api_documents_move_authenticated_no_owner_same_team():
    """
    Moving a document should not fail if the team that is owner of the document root was
    already declared on the document with a different role.
    """
    user = factories.UserFactory()
    parent_owner = factories.UserFactory()
    client = APIClient()
    client.force_login(parent_owner)

    parent = factories.DocumentFactory(
        users=[(parent_owner, "owner")], teams=[("lasuite", "owner")]
    )
    # A document with no owner but same team
    document = factories.DocumentFactory(
        parent=parent, users=[(user, "administrator")], teams=[("lasuite", "reader")]
    )
    child = factories.DocumentFactory(parent=document)
    target = factories.DocumentFactory()

    with mock.patch("core.api.viewsets.posthog_capture") as mock_capture:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": "first-sibling"},
        )

    assert response.status_code == 200
    assert response.json() == {"message": "Document moved successfully."}
    assert list(target.get_siblings()) == [document, parent, target]

    # The move should be tracked in PostHog
    mock_capture.assert_called_once_with(
        PosthogEventName.DOC_MOVED,
        parent_owner,
        {"position": "first-sibling", "targeted_document_id": str(target.id)},
        document=document,
    )

    document.refresh_from_db()
    assert list(document.get_children()) == [child]

    # The direct administrator access of the user was wiped by the promotion to root;
    # the owners of the previous root are re-added, the "lasuite" team as owner.
    assert document.accesses.count() == 2
    assert document.accesses.get(user__isnull=False, role="owner").user == parent_owner
    assert document.accesses.get(user__isnull=True, role="owner").team == "lasuite"


def test_api_documents_move_authenticated_deleted_document():
    """
    It should not be possible to move a deleted document or its descendants, even
    for an owner.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(
        users=[(user, "owner")], deleted_at=timezone.now()
    )
    child = factories.DocumentFactory(parent=document, users=[(user, "owner")])

    target = factories.DocumentFactory(users=[(user, "owner")])

    # Try moving the deleted document
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id)},
    )
    assert response.status_code == 403
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }

    # Verify that the document has not moved
    document.refresh_from_db()
    assert document.is_root() is True

    # Try moving the child of the deleted document
    response = client.post(
        f"/api/v1.0/documents/{child.id!s}/move/",
        data={"target_document_id": str(target.id)},
    )
    assert response.status_code == 403
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }

    # Verify that the child has not moved
    child.refresh_from_db()
    assert child.is_child_of(document) is True


@pytest.mark.parametrize(
    "position",
    enums.MoveNodePositionChoices.values,
)
def test_api_documents_move_authenticated_deleted_target_as_child(position):
    """
    It should not be possible to move a document as a child of a deleted target
    even for a owner.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])

    target = factories.DocumentFactory(
        users=[(user, "owner")], deleted_at=timezone.now()
    )
    child = factories.DocumentFactory(parent=target, users=[(user, "owner")])

    # Try moving the document to the deleted target
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Target parent document does not exist."
    }

    # Verify that the document has not moved
    document.refresh_from_db()
    assert document.is_root() is True

    # Try moving the document to the child of the deleted target
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(child.id), "position": position},
    )
    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Target parent document does not exist."
    }

    # Verify that the document has not moved
    document.refresh_from_db()
    assert document.is_root() is True


@pytest.mark.parametrize(
    "position",
    ["first-sibling", "last-sibling", "left", "right"],
)
def test_api_documents_move_authenticated_deleted_target_as_sibling(position):
    """
    It should not be possible to move a document as a sibling of a deleted target document
    if the user has no rights on its parent.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])

    target_parent = factories.DocumentFactory(
        users=[(user, "owner")], deleted_at=timezone.now()
    )
    target = factories.DocumentFactory(users=[(user, "owner")], parent=target_parent)

    # Try moving the document as a sibling of the target
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Target parent document does not exist."
    }

    # Verify that the document has not moved
    document.refresh_from_db()
    assert document.is_root() is True


@pytest.mark.parametrize("position", enums.MoveNodePositionChoices.values)
def test_api_documents_move_to_descendant(position):
    """
    Moving a document to one of its descendants should return a validation error.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    # Create a hierarchy: parent -> child -> grandchild
    parent = factories.DocumentFactory(users=[(user, "owner")])
    child = factories.DocumentFactory(parent=parent, users=[(user, "owner")])
    grandchild = factories.DocumentFactory(parent=child, users=[(user, "owner")])

    # Try moving parent to child (descendant)
    response = client.post(
        f"/api/v1.0/documents/{parent.id!s}/move/",
        data={"target_document_id": str(child.id), "position": position},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Cannot move a document to its own descendant."
    }

    # Try moving parent to grandchild
    response = client.post(
        f"/api/v1.0/documents/{parent.id!s}/move/",
        data={"target_document_id": str(grandchild.id), "position": position},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Cannot move a document to its own descendant."
    }

    # Try moving child to grandchild (still descendant)
    response = client.post(
        f"/api/v1.0/documents/{child.id!s}/move/",
        data={"target_document_id": str(grandchild.id), "position": position},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Cannot move a document to its own descendant."
    }

    # Ensure documents have not moved
    parent.refresh_from_db()
    child.refresh_from_db()
    grandchild.refresh_from_db()
    assert parent.is_root() is True
    assert child.is_child_of(parent) is True
    assert grandchild.is_child_of(child) is True


@pytest.mark.parametrize(
    "position",
    [
        enums.MoveNodePositionChoices.FIRST_CHILD,
        enums.MoveNodePositionChoices.LAST_CHILD,
    ],
)
def test_api_documents_move_to_self(position):
    """
    Moving a document to itself should return a validation error.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])

    # Try moving document to itself
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(document.id), "position": position},
    )

    assert response.status_code == 400
    assert response.json() == {
        "target_document_id": "Cannot move a document to its own descendant."
    }

    # Ensure document has not moved
    document.refresh_from_db()
    assert document.is_root() is True


def test_api_documents_move_root_deletes_accesses_and_invitations():
    """
    Moving a root document should automatically delete all its direct accesses and
    invitations so it inherits the target's permissions.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)
    factories.InvitationFactory(document=document)

    target = factories.DocumentFactory(users=[(user, "owner")])

    assert document.is_root()
    assert document.accesses.count() == 2
    assert document.invitations.count() == 2

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": "first-child"},
    )

    assert response.status_code == 200
    assert response.json() == {"message": "Document moved successfully."}

    document.refresh_from_db()
    assert document.is_child_of(target)
    assert document.accesses.count() == 0
    assert document.invitations.count() == 0


def test_api_documents_move_cross_tree_deletes_accesses_and_invitations():
    """
    Moving a non-root document to a different tree should delete its direct accesses
    and invitations because it is leaving its current permission scope.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    source_root = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(
        parent=source_root, users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)

    target_root = factories.DocumentFactory(users=[(user, "owner")])
    target = factories.DocumentFactory(parent=target_root, users=[(user, "owner")])

    assert not document.is_root()
    assert document.get_root() != target.get_root()
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": "first-child"},
    )

    assert response.status_code == 200
    assert response.json() == {"message": "Document moved successfully."}

    document.refresh_from_db()
    assert document.is_child_of(target)
    assert document.accesses.count() == 0
    assert document.invitations.count() == 0


def test_api_documents_move_same_tree_keeps_accesses_and_invitations():
    """
    Moving a non-root document within the same tree should preserve its direct
    accesses and invitations since it stays in the same permission scope.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(
        parent=root, users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)
    target = factories.DocumentFactory(parent=root, users=[(user, "owner")])

    assert not document.is_root()
    assert document.get_root() == target.get_root()
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": "first-child"},
    )

    assert response.status_code == 200
    assert response.json() == {"message": "Document moved successfully."}

    document.refresh_from_db()
    assert document.is_child_of(target)
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1


@pytest.mark.parametrize("position", ["first-sibling", "last-sibling", "left", "right"])
def test_api_documents_move_sub_document_to_root_deletes_accesses_and_invitations(
    position,
):
    """
    Moving a sub-document to root level (as a sibling of a root document) changes its
    permission scope. Its direct accesses and invitations must be deleted.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    parent = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(
        parent=parent, users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)

    # target is a root document; moving as its sibling promotes document to root level
    target = factories.DocumentFactory(users=[(user, "owner")])

    assert not document.is_root()
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.is_root()
    # Direct accesses and invitations are wiped; the backend then ensures at least one
    # owner exists by inheriting the owner(s) from the previous root.
    assert document.accesses.count() == 1
    assert document.accesses.filter(role="owner").exists()
    assert document.invitations.count() == 0


@pytest.mark.parametrize("position", ["first-sibling", "last-sibling", "left", "right"])
def test_api_documents_move_sub_document_as_sibling_of_its_own_root_deletes_accesses(
    position,
):
    """
    Moving a sub-document as a sibling of its current root promotes it to a
    new root. Even though before the move both share the same root, the document is
    leaving its permission scope and its direct accesses/invitations must be deleted.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(
        parent=root, users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)

    assert not document.is_root()
    assert document.get_root() == root
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(root.id), "position": position},
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.is_root()
    # Original accesses wiped; owner re-inherited from previous root ensures non-orphaned.
    assert document.accesses.count() == 1
    assert document.accesses.filter(role="owner").exists()
    assert document.invitations.count() == 0


@pytest.mark.parametrize("position", ["first-sibling", "last-sibling", "left", "right"])
def test_api_documents_move_root_as_sibling_of_root_preserves_owner(position):
    """
    Moving a root document as sibling of another root, the owners
    collected from the previous root (which is the document itself) must survive the
    pre-move access deletion, so the document keeps at least one owner afterwards.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)

    target = factories.DocumentFactory(users=[(user, "owner")])

    assert document.is_root()
    assert target.is_root()

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.is_root()
    # The original editor access and invitation are wiped; the previous root owner
    # is re-added so the document still has at least one owner.
    assert document.accesses.count() == 1
    assert document.accesses.get(role="owner").user == user
    assert document.invitations.count() == 0


@pytest.mark.parametrize(
    "position,target_is_root",
    [
        ("first-child", True),
        ("last-child", True),
        ("first-sibling", True),
        ("last-sibling", True),
        ("left", True),
        ("right", True),
        ("first-child", False),
        ("last-child", False),
        ("first-sibling", False),
        ("last-sibling", False),
        ("left", False),
        ("right", False),
    ],
)
def test_api_documents_move_administrator_cannot_take_over_a_root(
    position, target_is_root, mock_reset_service_connections, capture_service_resets
):
    """
    An administrator of a root document must not be able to move it out of its tree,
    whatever the position: into a tree of their own, they would be left as its only
    owner, and as a sibling of another root, its accesses would be wiped.
    """
    owner, administrator, editor = factories.UserFactory.create_batch(3)
    client = APIClient()
    client.force_login(administrator)

    document = factories.DocumentFactory(
        users=[(owner, "owner"), (administrator, "administrator"), (editor, "editor")]
    )
    factories.InvitationFactory(document=document)

    own_root = factories.DocumentFactory(users=[(administrator, "owner")])
    own_child = factories.DocumentFactory(parent=own_root)
    target = own_root if target_is_root else own_child
    assert document.get_abilities(administrator)["move_to_another_tree"] is False

    with (
        mock.patch("core.api.viewsets.posthog_capture") as mock_capture,
        capture_service_resets(),
    ):
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": position},
        )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Only an owner can move a document out of its tree."
    }

    document.refresh_from_db()
    assert document.is_root()
    assert set(document.accesses.values_list("user", "role")) == {
        (owner.id, "owner"),
        (administrator.id, "administrator"),
        (editor.id, "editor"),
    }
    assert document.invitations.count() == 1
    mock_capture.assert_not_called()
    mock_reset_service_connections.assert_not_called()


@pytest.mark.parametrize("access_on", ["root", "middle", "document"])
@pytest.mark.parametrize("position", ["first-sibling", "last-sibling", "left", "right"])
def test_api_documents_move_administrator_cannot_promote_a_sub_document_to_root(
    position, access_on
):
    """
    An administrator must not be able to promote a sub-document to root, as "Move to
    my docs" does: only the owners of the root would keep it, and everyone else who
    has access to it through its tree would lose it, owners of a middle document
    included.
    """
    owner, middle_owner, editor, administrator = factories.UserFactory.create_batch(4)
    client = APIClient()
    client.force_login(administrator)

    root = factories.DocumentFactory(users=[(owner, "owner"), (editor, "editor")])
    middle = factories.DocumentFactory(parent=root, users=[(middle_owner, "owner")])
    document = factories.DocumentFactory(parent=middle)
    factories.UserDocumentAccessFactory(
        document={"root": root, "middle": middle, "document": document}[access_on],
        user=administrator,
        role="administrator",
    )

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(root.id), "position": position},
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Only an owner can move a document out of its tree."
    }
    document = models.Document.objects.get(pk=document.pk)
    assert document.is_child_of(middle)
    assert document.get_role(owner) == "owner"
    assert document.get_role(middle_owner) == "owner"
    assert document.get_role(editor) == "editor"


@pytest.mark.parametrize("access_on", ["root", "document"])
@pytest.mark.parametrize("position", enums.MoveNodePositionChoices.values)
def test_api_documents_move_administrator_cannot_take_a_sub_document_to_another_tree(
    position, access_on
):
    """
    An administrator of a sub-document, directly or through an ancestor, must not be
    able to move it into another tree, away from the owners of its current tree.
    """
    owner, administrator = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(administrator)

    root = factories.DocumentFactory(users=[(owner, "owner")])
    document = factories.DocumentFactory(parent=root)
    factories.UserDocumentAccessFactory(
        document=root if access_on == "root" else document,
        user=administrator,
        role="administrator",
    )

    own_root = factories.DocumentFactory(users=[(administrator, "owner")])
    target = factories.DocumentFactory(parent=own_root)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Only an owner can move a document out of its tree."
    }
    document.refresh_from_db()
    assert document.is_child_of(root)


def test_api_documents_move_inherited_owner_can_move_to_another_tree():
    """
    Being owner through an ancestor is enough to move a document into another tree,
    even with a lower direct role on the document itself.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(parent=root, users=[(user, "administrator")])
    target = factories.DocumentFactory(users=[(user, "administrator")])
    assert document.get_abilities(user)["move_to_another_tree"] is True

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": "last-child"},
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.is_child_of(target)


@pytest.mark.parametrize("position", enums.MoveNodePositionChoices.values)
def test_api_documents_move_administrator_can_move_within_the_same_tree(position):
    """
    An administrator who is not an owner can still reorganize documents within their
    tree: the owners of the tree keep their access, and so do direct accesses.
    """
    owner, administrator, editor = factories.UserFactory.create_batch(3)
    client = APIClient()
    client.force_login(administrator)

    root = factories.DocumentFactory(
        users=[(owner, "owner"), (administrator, "administrator")]
    )
    parent = factories.DocumentFactory(parent=root)
    document = factories.DocumentFactory(parent=root, users=[(editor, "editor")])
    target = factories.DocumentFactory(parent=parent)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 200
    document.refresh_from_db()
    assert document.get_root() == root
    assert list(document.accesses.values_list("user", "role")) == [
        (editor.id, "editor")
    ]


def test_api_documents_move_scope_change_deletion_is_atomic(monkeypatch):
    """
    When accesses/invitations are to be deleted (root or cross-tree move), both
    deletions and the tree move are atomic: if the move fails, deletions roll back.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner"), (other_user, "editor")]
    )
    factories.InvitationFactory(document=document)
    target = factories.DocumentFactory(users=[(user, "owner")])

    assert document.is_root()
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1

    # Force Document.move to fail *after* the deletion block has already run,
    # so we actually exercise the rollback path rather than bailing out earlier.
    def failing_move(self, *args, **kwargs):
        raise RuntimeError("Simulated move failure for atomicity test")

    monkeypatch.setattr(models.Document, "move", failing_move)

    with pytest.raises(RuntimeError, match="Simulated move failure"):
        client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": "first-sibling"},
        )

    # Accesses and invitations must still exist due to transaction rollback
    document.refresh_from_db()
    assert document.accesses.count() == 2
    assert document.invitations.count() == 1


def test_api_documents_move_resets_connections_of_the_moved_document(
    mock_reset_service_connections, capture_service_resets
):
    """
    A moved document inherits the accesses of other ancestors: every
    connection of its subtree should be re-checked. The direct accesses it
    loses with its scope are each reported as well, and coalesced into that
    one reset of everybody.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])
    other_access = factories.UserDocumentAccessFactory(document=document)
    target = factories.DocumentFactory(users=[(user, "owner")])

    with capture_service_resets():
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={
                "target_document_id": str(target.id),
                "position": enums.MoveNodePositionChoices.LAST_CHILD,
            },
        )

    assert response.status_code == 200
    assert not models.DocumentAccess.objects.filter(pk=other_access.pk).exists()
    mock_reset_service_connections.assert_called_once_with(str(document.id), None)


def test_api_documents_move_resets_connections_when_the_scope_is_kept(
    mock_reset_service_connections, capture_service_resets
):
    """
    Moving within the same tree touches no direct access, the ancestors change
    all the same: the subtree is re-checked.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(user, "owner")])
    document, sibling = factories.DocumentFactory.create_batch(2, parent=root)

    with capture_service_resets():
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={
                "target_document_id": str(sibling.id),
                "position": enums.MoveNodePositionChoices.LAST_CHILD,
            },
        )

    assert response.status_code == 200
    mock_reset_service_connections.assert_called_once_with(str(document.id), None)


def test_api_documents_move_resets_nothing_when_refused(
    mock_reset_service_connections, capture_service_resets
):
    """A refused move changes nothing, and reports nothing."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])
    child = factories.DocumentFactory(parent=document)

    with capture_service_resets():
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={
                "target_document_id": str(child.id),
                "position": enums.MoveNodePositionChoices.LAST_CHILD,
            },
        )

    assert response.status_code == 400
    mock_reset_service_connections.assert_not_called()


def test_api_documents_move_wipes_the_accesses_of_the_whole_subtree():
    """
    A document changing scope inherits the accesses of its new tree, and so do its
    descendants: their direct accesses and invitations are deleted with its own.
    """
    user, other = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])
    child = factories.DocumentFactory(parent=document, users=[(other, "owner")])
    grandchild = factories.DocumentFactory(parent=child, teams=[("team", "editor")])
    factories.InvitationFactory(document=child)
    factories.InvitationFactory(document=grandchild)

    outsider = factories.DocumentFactory(users=[(other, "owner")])
    factories.InvitationFactory(document=outsider)
    target = factories.DocumentFactory(users=[(user, "owner")])

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": "last-child"},
    )

    assert response.status_code == 200
    assert not models.DocumentAccess.objects.filter(
        document__in=[document, child, grandchild]
    ).exists()
    assert not models.Invitation.objects.filter(
        document__in=[document, child, grandchild]
    ).exists()
    # Documents outside of the subtree are left alone
    assert outsider.accesses.count() == 1
    assert outsider.invitations.count() == 1


def test_api_documents_move_into_a_tree_drops_the_owners_of_its_sub_documents():
    """
    An administrator of a tree moves in one of their documents, whose sub-document
    makes them its owner through a direct access. The access is deleted with the
    move: they cannot take the sub-document, and what the owner of the tree wrote in
    it since, out of the tree.
    """
    tree_owner, administrator = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(administrator)

    tree = factories.DocumentFactory(
        users=[(tree_owner, "owner"), (administrator, "administrator")]
    )
    own_document = factories.DocumentFactory(users=[(administrator, "owner")])
    # A legacy direct access: none can be created on a sub-document anymore
    sub_document = factories.DocumentFactory(
        parent=own_document, users=[(administrator, "owner")]
    )
    own_root = factories.DocumentFactory(users=[(administrator, "owner")])

    response = client.post(
        f"/api/v1.0/documents/{own_document.id!s}/move/",
        data={"target_document_id": str(tree.id), "position": "last-child"},
    )

    assert response.status_code == 200
    assert not sub_document.accesses.exists()
    sub_document = models.Document.objects.get(pk=sub_document.pk)
    assert sub_document.get_role(administrator) == "administrator"
    assert sub_document.get_abilities(administrator)["move_to_another_tree"] is False

    for target, position in [
        (own_root, "last-child"),
        (own_root, "last-sibling"),
        (tree, "last-sibling"),
    ]:
        response = client.post(
            f"/api/v1.0/documents/{sub_document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": position},
        )

        assert response.status_code == 403
        assert response.json() == {
            "detail": "Only an owner can move a document out of its tree."
        }

    sub_document = models.Document.objects.get(pk=sub_document.pk)
    assert sub_document.get_root() == tree
    assert sub_document.get_role(tree_owner) == "owner"


@pytest.mark.parametrize("role_on_root", [None, "reader", "editor"])
def test_api_documents_move_administrator_cannot_take_a_page_from_another_branch(
    role_on_root,
):
    """
    An administrator of a page only, and owner of another branch of the same tree,
    must not be able to move the page into their branch: the people sharing the
    branch the page comes from would lose it, and the administrator would become its
    owner. Whether they can read the whole tree or not does not matter.
    """
    tree_owner, collaborator, user = factories.UserFactory.create_batch(3)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(tree_owner, "owner")])
    if role_on_root:
        factories.UserDocumentAccessFactory(document=root, user=user, role=role_on_root)
    # Legacy direct accesses on sub-documents
    branch = factories.DocumentFactory(parent=root, users=[(collaborator, "editor")])
    page = factories.DocumentFactory(parent=branch, users=[(user, "administrator")])
    own_branch = factories.DocumentFactory(parent=root, users=[(user, "owner")])
    own_page = factories.DocumentFactory(parent=own_branch)

    for target, position in [
        (own_branch, "last-child"),
        (own_page, "right"),
    ]:
        response = client.post(
            f"/api/v1.0/documents/{page.id!s}/move/",
            data={"target_document_id": str(target.id), "position": position},
        )

        assert response.status_code == 403
        assert response.json() == {
            "detail": "You do not have permission to move this document "
            "out of its branch."
        }

    page = models.Document.objects.get(pk=page.pk)
    assert page.is_child_of(branch)
    assert page.get_role(collaborator) == "editor"
    assert page.get_role(user) == "administrator"


def test_api_documents_move_administrator_cannot_become_owner():
    """
    An administrator of a document must not become its owner by moving it under a
    document they own, even when they could take it out of its branch.
    """
    owner, user = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(owner, "owner")])
    # Legacy direct accesses on sub-documents
    branch = factories.DocumentFactory(parent=root, users=[(user, "administrator")])
    document = factories.DocumentFactory(parent=branch)
    sibling = factories.DocumentFactory(parent=branch, users=[(user, "owner")])
    own_branch = factories.DocumentFactory(parent=root, users=[(user, "owner")])

    for target in [own_branch, sibling]:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": "last-child"},
        )

        assert response.status_code == 403
        assert response.json() == {
            "detail": "Only an owner can move a document under a document they own."
        }

    document = models.Document.objects.get(pk=document.pk)
    assert document.is_child_of(branch)
    assert document.get_role(user) == "administrator"


@pytest.mark.parametrize("position", enums.MoveNodePositionChoices.values)
def test_api_documents_move_administrator_of_the_branch_left(position):
    """
    An administrator of the top of the branch a document leaves, and of its new
    parent, can move it within its tree.
    """
    owner, user, editor = factories.UserFactory.create_batch(3)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(owner, "owner")])
    # Legacy direct accesses on sub-documents
    branch = factories.DocumentFactory(parent=root, users=[(user, "administrator")])
    middle = factories.DocumentFactory(parent=branch, users=[(editor, "editor")])
    document = factories.DocumentFactory(parent=middle)
    other_branch = factories.DocumentFactory(
        parent=root, users=[(user, "administrator")]
    )
    target = factories.DocumentFactory(parent=other_branch)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 200
    document = models.Document.objects.get(pk=document.pk)
    assert document.get_root() == root
    assert document.get_role(user) == "administrator"
    assert document.get_role(editor) is None


@pytest.mark.parametrize("position", enums.MoveNodePositionChoices.values)
def test_api_documents_move_within_the_branch_needs_no_access_above(position):
    """
    A document moved under its old parent or one of its descendants leaves no branch:
    an administrator of the old parent needs no access above it.
    """
    owner, user = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(owner, "owner")])
    # A legacy direct access on a sub-document
    parent = factories.DocumentFactory(parent=root, users=[(user, "administrator")])
    document, sibling = factories.DocumentFactory.create_batch(2, parent=parent)
    target = factories.DocumentFactory(parent=sibling)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )

    assert response.status_code == 200
    document = models.Document.objects.get(pk=document.pk)
    assert document.path.startswith(sibling.path)


def test_api_documents_move_legacy_owner_of_a_sub_document():
    """
    The owner of a sub-document through a legacy direct access, with no role on the
    root, still organizes its branch but cannot take it out of the tree.
    """
    owner, user = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(owner, "owner")])
    document = factories.DocumentFactory(parent=root, users=[(user, "owner")])
    child1, child2 = factories.DocumentFactory.create_batch(2, parent=document)
    own_root = factories.DocumentFactory(users=[(user, "owner")])

    document = models.Document.objects.annotate_user_roles(user).get(pk=document.pk)
    abilities = document.get_abilities(user)
    assert abilities["move"] is True
    assert abilities["move_to_another_tree"] is False

    response = client.post(
        f"/api/v1.0/documents/{child2.id!s}/move/",
        data={"target_document_id": str(child1.id), "position": "last-child"},
    )
    assert response.status_code == 200

    for target, position in [
        (own_root, "last-child"),
        (own_root, "right"),
        (root, "right"),
    ]:
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": position},
        )

        assert response.status_code == 403
        assert response.json() == {
            "detail": "Only an owner can move a document out of its tree."
        }

    document = models.Document.objects.get(pk=document.pk)
    assert document.is_child_of(root)
    assert document.accesses.get().user == user


def test_api_documents_move_invalidates_the_nb_accesses_of_the_subtree():
    """
    A document moved within its tree inherits the accesses of its new ancestors:
    the number of accesses cached for it and its descendants must be recomputed.
    """
    user, editor = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(user, "owner")])
    document = factories.DocumentFactory(parent=root)
    child = factories.DocumentFactory(parent=document)
    target = factories.DocumentFactory(parent=root, users=[(editor, "editor")])
    assert document.nb_accesses_ancestors == 1
    assert child.nb_accesses_ancestors == 1

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": "last-child"},
    )

    assert response.status_code == 200
    assert models.Document.objects.get(pk=document.pk).nb_accesses_ancestors == 2
    assert models.Document.objects.get(pk=child.pk).nb_accesses_ancestors == 2


def test_api_documents_move_num_queries(django_assert_num_queries):
    """
    The checks of a move within its tree, with a branch left, do not grow with the
    size of the tree.
    """
    owner, user = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(owner, "owner")])
    branch = factories.DocumentFactory(parent=root, users=[(user, "administrator")])
    document = factories.DocumentFactory(parent=branch)
    factories.DocumentFactory.create_batch(3, parent=document)
    other_branch = factories.DocumentFactory(
        parent=root, users=[(user, "administrator")]
    )
    target = factories.DocumentFactory(parent=other_branch)

    with django_assert_num_queries(19):
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={"target_document_id": str(target.id), "position": "last-child"},
        )

    assert response.status_code == 200


def test_api_documents_move_records_nothing_when_refused():
    """A move refused for being into a descendant records no ancestor entered."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory(users=[(user, "owner")])
    child = factories.DocumentFactory(parent=document)

    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={
            "target_document_id": str(child.id),
            "position": enums.MoveNodePositionChoices.LAST_CHILD,
        },
    )

    assert response.status_code == 400
    for node in (document, child):
        node.refresh_from_db()
        assert node.ancestors_entered_at is None


def test_api_documents_move_answers_409_after_a_concurrent_move():
    """
    A move of the document committed while the request runs makes the request work
    on a stale path: it answers 409 and changes nothing. The test runs the concurrent
    move in the transaction of the request, so the 409 rolls it back too.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(user, "owner")])
    first = factories.DocumentFactory(parent=root)
    second = factories.DocumentFactory(parent=root)
    document = factories.DocumentFactory(parent=root)

    is_valid = serializers.MoveDocumentSerializer.is_valid

    def is_valid_after_a_concurrent_move(self, *args, **kwargs):
        models.Document.objects.get(pk=document.pk).move(first, pos="last-child")
        return is_valid(self, *args, **kwargs)

    with mock.patch.object(
        serializers.MoveDocumentSerializer, "is_valid", is_valid_after_a_concurrent_move
    ):
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={
                "target_document_id": str(second.id),
                "position": enums.MoveNodePositionChoices.LAST_CHILD,
            },
        )

    assert response.status_code == 409
    assert response.json() == {
        "target_document_id": (
            "Another request moved the document or the target. Try again."
        )
    }
    assert not models.Document.objects.filter(
        path__startswith=second.path, depth__gt=second.depth
    ).exists()


def test_api_documents_move_409_rolls_back_the_deleted_accesses():
    """
    A move out of the tree deletes the accesses of the subtree before the move of
    treebeard. After a concurrent move, the stale path can belong to another
    document: the 409 rolls back the deletion of its accesses. The test runs the
    concurrent moves in the transaction of the request, so the 409 rolls them back
    too.
    """
    user, other_user = factories.UserFactory.create_batch(2)
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(users=[(user, "owner")])
    first = factories.DocumentFactory(parent=root)
    holder = factories.DocumentFactory(parent=root)
    document = factories.DocumentFactory(parent=root)
    # A legacy direct access: none can be created on a sub-document anymore
    other = factories.DocumentFactory(parent=holder, users=[(other_user, "editor")])
    target = factories.DocumentFactory(users=[(user, "owner")])

    is_valid = serializers.MoveDocumentSerializer.is_valid

    def is_valid_after_concurrent_moves(self, *args, **kwargs):
        models.Document.objects.get(pk=document.pk).move(first, pos="last-child")
        models.Document.objects.get(pk=other.pk).move(
            models.Document.objects.get(pk=root.pk), pos="last-child"
        )
        return is_valid(self, *args, **kwargs)

    with mock.patch.object(
        serializers.MoveDocumentSerializer, "is_valid", is_valid_after_concurrent_moves
    ):
        response = client.post(
            f"/api/v1.0/documents/{document.id!s}/move/",
            data={
                "target_document_id": str(target.id),
                "position": enums.MoveNodePositionChoices.LAST_CHILD,
            },
        )

    assert response.status_code == 409
    assert models.DocumentAccess.objects.filter(
        document=other, user=other_user, role="editor"
    ).exists()
    assert models.Document.objects.filter(path__startswith=target.path).count() == 1
