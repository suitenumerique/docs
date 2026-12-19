"""Test for the document favorite_list endpoint."""

import operator
from datetime import timedelta

from django.utils import timezone

import pytest
from rest_framework.test import APIClient

from core import factories, models

pytestmark = pytest.mark.django_db


def test_api_document_favorite_list_anonymous():
    """Anonymous users should receive a 401 error."""
    client = APIClient()

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 401


def test_api_document_favorite_list_authenticated_no_favorite():
    """Authenticated users should receive an empty list."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 200
    assert response.json() == {
        "count": 0,
        "next": None,
        "previous": None,
        "results": [],
    }


def test_api_document_favorite_list_authenticated_with_favorite():
    """Authenticated users with a favorite should receive the favorite."""

    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    # If the user doesn't have access to this document (e.g the user had access
    # and this access was removed), it should not be in the favorite list anymore.
    factories.DocumentFactory(favorited_by=[user])

    document = factories.UserDocumentAccessFactory(
        user=user, role=models.RoleChoices.READER, document__favorited_by=[user]
    ).document

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 200
    assert response.json() == {
        "count": 1,
        "next": None,
        "previous": None,
        "results": [
            {
                "abilities": document.get_abilities(user),
                "ancestors_link_reach": None,
                "ancestors_link_role": None,
                "computed_link_reach": document.computed_link_reach,
                "computed_link_role": document.computed_link_role,
                "created_at": document.created_at.isoformat().replace("+00:00", "Z"),
                "creator": str(document.creator.id),
                "deleted_at": None,
                "depth": document.depth,
                "excerpt": document.excerpt,
                "id": str(document.id),
                "is_favorite": True,
                "link_reach": document.link_reach,
                "link_role": document.link_role,
                "nb_accesses_ancestors": 1,
                "nb_accesses_direct": 1,
                "numchild": document.numchild,
                "path": document.path,
                "title": document.title,
                "subtree_updated_at": document.subtree_updated_at.isoformat().replace(
                    "+00:00", "Z"
                ),
                "updated_at": document.updated_at.isoformat().replace("+00:00", "Z"),
                "user_role": "reader",
            }
        ],
    }


def test_api_document_favorite_list_with_favorite_children():
    """Authenticated users should receive their favorite documents, including children."""

    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(creator=user, users=[user])
    children = factories.DocumentFactory.create_batch(
        2, parent=root, favorited_by=[user]
    )

    access = factories.UserDocumentAccessFactory(
        user=user, role=models.RoleChoices.READER, document__favorited_by=[user]
    )

    other_root = factories.DocumentFactory(creator=user, users=[user])
    factories.DocumentFactory.create_batch(2, parent=other_root)

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 200
    assert response.json()["count"] == 3

    content = response.json()["results"]

    assert content[0]["id"] == str(access.document.id)
    assert content[1]["id"] == str(children[1].id)
    assert content[2]["id"] == str(children[0].id)


def test_api_document_favorite_list_sorted_by_subtree_updated_at():
    """
    Authenticated users should receive their favorite documents including children
    sorted by the last update of the document or of one of its descendants.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(creator=user, users=[user])
    children = factories.DocumentFactory.create_batch(
        2, parent=root, favorited_by=[user]
    )

    access = factories.UserDocumentAccessFactory(
        user=user, role=models.RoleChoices.READER, document__favorited_by=[user]
    )

    other_root = factories.DocumentFactory(creator=user, users=[user])
    factories.DocumentFactory.create_batch(2, parent=other_root)

    now = timezone.now()

    models.Document.objects.filter(pk=children[0].pk).update(
        subtree_updated_at=now + timedelta(seconds=2)
    )
    models.Document.objects.filter(pk=children[1].pk).update(
        subtree_updated_at=now + timedelta(seconds=3)
    )

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 200
    assert response.json()["count"] == 3

    content = response.json()["results"]

    assert content[0]["id"] == str(children[1].id)
    assert content[1]["id"] == str(children[0].id)
    assert content[2]["id"] == str(access.document.id)


@pytest.mark.parametrize(
    "parameter",
    [
        "created_at",
        "-created_at",
        "title",
        "-title",
        "updated_at",
        "-updated_at",
    ],
)
def test_api_documents_favorite_list_ordering_by_fields(parameter):
    """It should be possible to order by several fields"""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(5, users=[user], favorited_by=[user])

    is_descending = parameter.startswith("-")
    field = parameter.lstrip("-")
    querystring = f"?ordering={parameter}"

    response = client.get(f"/api/v1.0/documents/favorites/{querystring:s}")
    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 5

    # Check that results are sorted by the field in querystring as expected
    compare = operator.ge if is_descending else operator.le
    for i in range(4):
        assert compare(results[i][field], results[i + 1][field])


def test_api_documents_favorite_list_invalid_ordering_should_do_nothing():
    """Using an invalid ordering value should keep the default -updated_at ordering."""

    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    documents = factories.DocumentFactory.create_batch(
        3, users=[user], favorited_by=[user]
    )

    now = timezone.now()

    models.Document.objects.filter(pk=documents[0].pk).update(
        subtree_updated_at=now + timedelta(seconds=2)
    )
    models.Document.objects.filter(pk=documents[1].pk).update(
        subtree_updated_at=now + timedelta(seconds=3)
    )

    response = client.get("/api/v1.0/documents/favorites/?ordering=foo")

    assert response.status_code == 200
    assert response.json()["count"] == 3

    content = response.json()["results"]

    assert content[0]["id"] == str(documents[1].id)
    assert content[1]["id"] == str(documents[0].id)
    assert content[2]["id"] == str(documents[2].id)


def test_api_document_favorite_list_sub_document_updated():
    """A favorite document moves up when one of its sub-documents is updated."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    edited, untouched = factories.DocumentFactory.create_batch(
        2, users=[user], favorited_by=[user]
    )
    child = factories.DocumentFactory(parent=edited)
    # the edited tree is the oldest one, until its sub-document is saved
    past = timezone.now() - timedelta(days=1)
    models.Document.objects.update(updated_at=past, subtree_updated_at=past)
    models.Document.objects.filter(pk=untouched.pk).update(
        updated_at=past + timedelta(seconds=1),
        subtree_updated_at=past + timedelta(seconds=1),
    )

    child.save()

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 200
    assert [doc["id"] for doc in response.json()["results"]] == [
        str(edited.id),
        str(untouched.id),
    ]


def test_api_document_favorite_list_with_deleted_child():
    """
    Authenticated users should not see deleted documents in their favorite list.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(creator=user, users=[user], favorited_by=[user])
    child1, child2 = factories.DocumentFactory.create_batch(
        2, parent=root, favorited_by=[user]
    )

    child1.delete()

    response = client.get("/api/v1.0/documents/favorites/")

    assert response.status_code == 200
    assert response.json()["count"] == 2

    content = response.json()["results"]

    assert content[0]["id"] == str(root.id)
    assert content[1]["id"] == str(child2.id)
