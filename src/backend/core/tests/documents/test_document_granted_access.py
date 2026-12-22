"""
Tests of the access a request grants (``User.grant_access``).

An application that grants access from outside Docs grants it to the user
of a request. These tests check that core honours it like an access on the
document: in ``get_role`` and the abilities, in ``readable_per_se``, and in
the document tree, which starts at that document. Without one, nothing
changes.
"""

import pytest
from rest_framework.test import APIClient

from core import factories, models

pytestmark = pytest.mark.django_db


def test_grant_access():
    """A user has no granted access until one is granted to it."""
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    assert user.get_granted_access() is None

    user.grant_access(document, models.RoleChoices.READER)

    assert user.get_granted_access() == models.GrantedAccess(
        document=document, role=models.RoleChoices.READER
    )


def test_api_users_me_returns_the_granted_access():
    """The user of a request granting it an access gets the document and role."""
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    user.grant_access(document, models.RoleChoices.READER)
    client = APIClient()
    client.force_authenticate(user)

    response = client.get("/api/v1.0/users/me/")

    assert response.status_code == 200
    assert response.json()["granted_access"] == {
        "document": str(document.pk),
        "role": "reader",
    }


def test_get_role_applies_to_the_document_and_its_descendants():
    """
    The granted role applies to the document and below, not above nor
    beside it.
    """
    parent = factories.DocumentFactory(link_reach="restricted")
    document = factories.DocumentFactory(parent=parent, link_reach="restricted")
    child = factories.DocumentFactory(parent=document, link_reach="restricted")
    sibling = factories.DocumentFactory(parent=parent, link_reach="restricted")
    user = factories.UserFactory()

    user.grant_access(document, models.RoleChoices.EDITOR)

    assert document.get_role(user) == models.RoleChoices.EDITOR
    assert child.get_role(user) == models.RoleChoices.EDITOR
    assert parent.get_role(user) is None
    assert sibling.get_role(user) is None


def test_get_role_granted_never_lowers_the_stored_role():
    """A granted role lower than a stored one does not lower it."""
    access = factories.UserDocumentAccessFactory(role=models.RoleChoices.OWNER)

    access.user.grant_access(access.document, models.RoleChoices.READER)

    assert access.document.get_role(access.user) == models.RoleChoices.OWNER
    annotated = models.Document.objects.annotate_user_roles(access.user).get(
        pk=access.document.pk
    )
    assert annotated.user_roles == [models.RoleChoices.OWNER]
    assert annotated.get_role(access.user) == models.RoleChoices.OWNER


def test_abilities_follow_the_granted_role():
    """The abilities, which the API checks, honour the granted role."""
    document = factories.DocumentFactory(link_reach="restricted")
    user = factories.UserFactory()

    user.grant_access(document, models.RoleChoices.READER)
    abilities = document.get_abilities(user)

    assert abilities["retrieve"] is True
    assert abilities["update"] is False
    assert abilities["media_auth"] is True


def test_readable_per_se_includes_the_granted_branch():
    """
    ``readable_per_se`` returns the granted document and its descendants,
    in SQL, besides what the user reads otherwise, and nothing else that is
    restricted.
    """
    parent = factories.DocumentFactory(link_reach="restricted")
    document = factories.DocumentFactory(parent=parent, link_reach="restricted")
    child = factories.DocumentFactory(parent=document, link_reach="restricted")
    factories.DocumentFactory(link_reach="restricted")
    user = factories.UserFactory()
    document_with_access = factories.DocumentFactory(
        users=[(user, "reader")], link_reach="restricted"
    )

    user.grant_access(document, models.RoleChoices.READER)

    readable = set(
        models.Document.objects.readable_per_se(user).values_list("pk", flat=True)
    )

    assert readable == {document.pk, child.pk, document_with_access.pk}


def test_tree_starts_at_the_granted_document():
    """
    A user whose only access is the granted one gets the tree from the
    granted document down; the parent above it never appears.
    """
    parent = factories.DocumentFactory(link_reach="public", link_role="editor")
    document = factories.DocumentFactory(parent=parent, link_reach="restricted")
    child = factories.DocumentFactory(parent=document, link_reach="restricted")
    user = factories.UserFactory()
    user.grant_access(document, models.RoleChoices.READER)
    client = APIClient()
    client.force_authenticate(user)

    response = client.get(f"/api/v1.0/documents/{child.pk}/tree/")

    assert response.status_code == 200
    content = response.json()
    assert content["id"] == str(document.pk)
    assert [c["id"] for c in content["children"]] == [str(child.pk)]
    assert str(parent.pk) not in str(content)
    for node in (content, content["children"][0]):
        assert node["computed_link_reach"] == "public"
        assert node["computed_link_role"] == "editor"


def test_tree_hides_what_is_above_the_granted_document_even_when_readable():
    """
    The request is about the granted document: a parent the user can
    read through a stored access is not shown above it.
    """
    parent = factories.DocumentFactory(link_reach="restricted")
    document = factories.DocumentFactory(parent=parent, link_reach="restricted")
    user = factories.UserFactory()
    factories.UserDocumentAccessFactory(document=parent, user=user, role="owner")
    user.grant_access(document, models.RoleChoices.READER)
    client = APIClient()
    client.force_authenticate(user)

    response = client.get(f"/api/v1.0/documents/{document.pk}/tree/")

    assert response.status_code == 200
    assert response.json()["id"] == str(document.pk)


@pytest.mark.parametrize("deleted", [False, True])
def test_tree_outside_the_granted_document_is_denied(deleted):
    """
    The request is about the granted document: the tree of a document
    outside of it is denied, even to a user who reads it through a stored
    access.
    """
    granted_document = factories.DocumentFactory(link_reach="restricted")
    other = factories.DocumentFactory(link_reach="restricted")
    user = factories.UserFactory()
    factories.UserDocumentAccessFactory(document=other, user=user, role="owner")
    if deleted:
        other.soft_delete()
    user.grant_access(granted_document, models.RoleChoices.READER)
    client = APIClient()
    client.force_authenticate(user)

    response = client.get(f"/api/v1.0/documents/{other.pk}/tree/")

    assert response.status_code == 403


@pytest.mark.parametrize(
    "role,ai",
    [
        ("reader", False),
        ("commenter", False),
        ("editor", True),
        ("administrator", True),
    ],
)
def test_ai_abilities_of_a_granted_role_when_ai_needs_an_access(settings, role, ai):
    """
    With the AI reserved to those who have an access, the role a request
    grants counts as one: those who can edit get the AI, the others do not.
    """
    settings.AI_ALLOW_REACH_FROM = "restricted"
    document = factories.DocumentFactory(link_reach="restricted")
    user = factories.UserFactory()

    user.grant_access(document, role)
    abilities = document.get_abilities(user)

    assert abilities["ai_transform"] is ai
    assert abilities["ai_translate"] is ai
    assert abilities["ai_proxy"] is ai


def test_abilities_of_a_granted_role_stop_with_the_document(settings):
    """
    A deleted document gives the user it is granted to the abilities of a
    stored access of the same role, the AI ones included.
    """
    settings.AI_ALLOW_REACH_FROM = "restricted"
    document = factories.DocumentFactory(link_reach="restricted")
    stored = factories.UserDocumentAccessFactory(document=document, role="editor")
    document.soft_delete()
    document.refresh_from_db()
    user = factories.UserFactory()

    user.grant_access(document, "editor")

    assert document.get_abilities(user) == document.get_abilities(stored.user)
    assert document.get_abilities(user)["ai_transform"] is False


@pytest.mark.parametrize("stored_access", [False, True])
def test_history_for_a_granted_reader_requires_a_stored_access(stored_access):
    """A request grant alone supplies no access date for history."""
    parent = factories.DocumentFactory(link_reach="restricted")
    child = factories.DocumentFactory(parent=parent, link_reach="restricted")
    user = factories.UserFactory()
    user.grant_access(parent, "reader")
    if stored_access:
        factories.UserDocumentAccessFactory(document=parent, user=user, role="reader")

    client = APIClient()
    client.force_authenticate(user)
    url = f"/api/v1.0/documents/{child.pk}/"
    document = client.get(url)
    access = client.get(f"{url}accesses/me/")

    assert document.status_code == 200
    assert document.json()["abilities"]["versions_list"] is stored_access
    assert access.status_code == (200 if stored_access else 403)
    if stored_access:
        assert access.json()["created_at"]


@pytest.mark.parametrize("inherited", [False, True])
def test_granted_admin_access_permissions(inherited):
    """A granted admin can manage non-owner accesses in list and detail."""
    parent = factories.DocumentFactory(link_reach="restricted")
    document = factories.DocumentFactory(parent=parent) if inherited else parent
    editor = factories.UserDocumentAccessFactory(document=document, role="editor")
    owner = factories.UserDocumentAccessFactory(document=document, role="owner")
    user = factories.UserFactory()
    user.grant_access(parent, "administrator")

    client = APIClient()
    client.force_authenticate(user)
    url = f"/api/v1.0/documents/{document.pk}/accesses/"
    response = client.get(url)
    assert response.status_code == 200
    accesses = {access["id"]: access["abilities"] for access in response.json()}

    for access, can_manage in ((editor, True), (owner, False)):
        detail = client.get(f"{url}{access.pk}/")
        assert detail.status_code == 200
        abilities = detail.json()["abilities"]
        assert abilities == accesses[str(access.pk)]
        assert abilities["destroy"] is can_manage
        assert abilities["partial_update"] is can_manage
        assert "owner" not in abilities["set_role_to"]
