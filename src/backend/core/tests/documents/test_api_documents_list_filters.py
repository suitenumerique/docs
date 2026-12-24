"""
Tests for Documents API endpoint in impress's core app: list
"""

import operator
import random
from datetime import timedelta
from urllib.parse import urlencode

from django.utils import timezone

import pytest
from faker import Faker
from rest_framework.test import APIClient

from core import factories, models

fake = Faker()
pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    "title_search_field",
    # for integration with indexer search we must have
    # the same filtering behaviour with "q" and "title" parameters
    [
        ("title"),
        ("q"),
    ],
)
def test_api_documents_list_filter_and_access_rights(title_search_field):
    """Filtering on querystring parameters should respect access rights."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    other_user = factories.UserFactory()

    def random_favorited_by():
        return random.choice([[], [user], [other_user]])

    # Documents that should be listed to this user
    listed_documents = [
        factories.DocumentFactory(
            link_reach="public",
            link_traces=[user],
            favorited_by=random_favorited_by(),
            creator=random.choice([user, other_user]),
        ),
        factories.DocumentFactory(
            link_reach="authenticated",
            link_traces=[user],
            favorited_by=random_favorited_by(),
            creator=random.choice([user, other_user]),
        ),
        factories.DocumentFactory(
            link_reach="restricted",
            users=[user],
            favorited_by=random_favorited_by(),
            creator=random.choice([user, other_user]),
        ),
    ]
    listed_ids = [str(doc.id) for doc in listed_documents]
    word_list = [word for doc in listed_documents for word in doc.title.split(" ")]

    # Documents that should not be listed to this user
    factories.DocumentFactory(
        link_reach="public",
        favorited_by=random_favorited_by(),
        creator=random.choice([user, other_user]),
    )
    factories.DocumentFactory(
        link_reach="authenticated",
        favorited_by=random_favorited_by(),
        creator=random.choice([user, other_user]),
    )
    factories.DocumentFactory(
        link_reach="restricted",
        favorited_by=random_favorited_by(),
        creator=random.choice([user, other_user]),
    )
    factories.DocumentFactory(
        link_reach="restricted",
        link_traces=[user],
        favorited_by=random_favorited_by(),
        creator=random.choice([user, other_user]),
    )

    filters = {
        "link_reach": random.choice([None, *models.LinkReachChoices.values]),
        title_search_field: random.choice([None, *word_list]),
        "favorite": random.choice([None, True, False]),
        "creator": random.choice([None, user, other_user]),
        "ordering": random.choice(
            [
                None,
                "created_at",
                "-created_at",
                "is_favorite",
                "-is_favorite",
                "title",
                "-title",
                "updated_at",
                "-updated_at",
                "subtree_updated_at",
                "-subtree_updated_at",
            ]
        ),
    }
    query_params = {key: value for key, value in filters.items() if value is not None}
    querystring = urlencode(query_params)

    response = client.get(f"/api/v1.0/documents/?{querystring:s}")

    assert response.status_code == 200
    results = response.json()["results"]

    # Ensure all documents in results respect expected access rights
    for result in results:
        assert result["id"] in listed_ids


# Filters: ordering


def test_api_documents_list_ordering_default():
    """
    Without sub-documents, documents should be ordered by descending "updated_at"
    by default.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(5, users=[user])

    response = client.get("/api/v1.0/documents/")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 5

    # Check that results are sorted by descending "updated_at" as expected
    for i in range(4):
        assert operator.ge(results[i]["updated_at"], results[i + 1]["updated_at"])


def age_documents(*documents_by_age):
    """
    Give the documents, and their subtrees, update dates in the past: the first
    one is the oldest.
    """
    past = timezone.now() - timedelta(days=1)
    for rank, document in enumerate(documents_by_age):
        models.Document.objects.filter(path__startswith=document.path).update(
            updated_at=past + timedelta(seconds=rank),
            subtree_updated_at=past + timedelta(seconds=rank),
        )


def test_api_documents_list_ordering_default_sub_document_updated():
    """
    A document moves up in the list when one of its sub-documents is updated,
    whatever its depth, without its own update date changing.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    oldest, middle, newest = factories.DocumentFactory.create_batch(3, users=[user])
    child = factories.DocumentFactory(parent=oldest)
    grandchild = factories.DocumentFactory(parent=child)
    age_documents(oldest, middle, newest)

    response = client.get("/api/v1.0/documents/")
    assert [doc["id"] for doc in response.json()["results"]] == [
        str(newest.id),
        str(middle.id),
        str(oldest.id),
    ]

    grandchild.title = "updated"
    grandchild.save()

    response = client.get("/api/v1.0/documents/")

    assert response.status_code == 200
    results = response.json()["results"]
    assert [doc["id"] for doc in results] == [
        str(oldest.id),
        str(newest.id),
        str(middle.id),
    ]
    # the document itself was not updated
    oldest.refresh_from_db()
    assert results[0]["updated_at"] == oldest.updated_at.isoformat().replace(
        "+00:00", "Z"
    )
    assert oldest.updated_at < grandchild.updated_at
    # the list shows the date it is sorted by
    assert results[0][
        "subtree_updated_at"
    ] == grandchild.updated_at.isoformat().replace("+00:00", "Z")


def test_api_documents_list_ordering_default_highest_accessible_document():
    """
    When the highest document a user can access is a sub-document, it moves up
    when one of its own descendants is updated.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    root = factories.DocumentFactory(link_reach="restricted")
    shared = factories.DocumentFactory(parent=root, users=[user])
    grandchild = factories.DocumentFactory(parent=shared)
    other = factories.DocumentFactory(users=[user])
    age_documents(root, other)

    grandchild.title = "updated"
    grandchild.save()

    response = client.get("/api/v1.0/documents/")

    assert response.status_code == 200
    assert [doc["id"] for doc in response.json()["results"]] == [
        str(shared.id),
        str(other.id),
    ]


def test_api_documents_list_ordering_by_subtree_updated_at():
    """The subtree date can be asked for explicitly, in both directions."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    edited, untouched = factories.DocumentFactory.create_batch(2, users=[user])
    child = factories.DocumentFactory(parent=edited)
    # the edited tree is the oldest one, until its sub-document is saved
    age_documents(edited, untouched)
    child.save()

    response = client.get("/api/v1.0/documents/?ordering=subtree_updated_at")
    assert [doc["id"] for doc in response.json()["results"]] == [
        str(untouched.id),
        str(edited.id),
    ]

    response = client.get("/api/v1.0/documents/?ordering=-subtree_updated_at")
    assert [doc["id"] for doc in response.json()["results"]] == [
        str(edited.id),
        str(untouched.id),
    ]


# Filters: unknown field


def test_api_documents_list_filter_unknown_field():
    """
    Trying to filter by an unknown field should raise a 400 error.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory()
    expected_ids = {
        str(document.id)
        for document in factories.DocumentFactory.create_batch(2, users=[user])
    }

    response = client.get("/api/v1.0/documents/?unknown=true")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 2
    assert {result["id"] for result in results} == expected_ids


# Filters: is_creator_me


def test_api_documents_list_filter_is_creator_me_true():
    """
    Authenticated users should be able to filter documents they created.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(3, users=[user], creator=user)
    factories.DocumentFactory.create_batch(2, users=[user])

    response = client.get("/api/v1.0/documents/?is_creator_me=true")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 3

    # Ensure all results are created by the current user
    for result in results:
        assert result["creator"] == str(user.id)


def test_api_documents_list_filter_is_creator_me_false():
    """
    Authenticated users should be able to filter documents created by others.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(3, users=[user], creator=user)
    factories.DocumentFactory.create_batch(2, users=[user])

    response = client.get("/api/v1.0/documents/?is_creator_me=false")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 2

    # Ensure all results are created by other users
    for result in results:
        assert result["creator"] != str(user.id)


def test_api_documents_list_filter_is_creator_me_invalid():
    """Filtering with an invalid `is_creator_me` value should do nothing."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(3, users=[user], creator=user)
    factories.DocumentFactory.create_batch(2, users=[user])

    response = client.get("/api/v1.0/documents/?is_creator_me=invalid")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 5


# Filters: is_favorite


def test_api_documents_list_filter_is_favorite_true():
    """
    Authenticated users should be able to filter documents they marked as favorite.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(3, users=[user], favorited_by=[user])
    factories.DocumentFactory.create_batch(2, users=[user])

    response = client.get("/api/v1.0/documents/?is_favorite=true")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 3

    # Ensure all results are marked as favorite by the current user
    for result in results:
        assert result["is_favorite"] is True


def test_api_documents_list_filter_is_favorite_false():
    """
    Authenticated users should be able to filter documents they didn't mark as favorite.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(3, users=[user], favorited_by=[user])
    factories.DocumentFactory.create_batch(2, users=[user])

    response = client.get("/api/v1.0/documents/?is_favorite=false")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 2

    # Ensure all results are not marked as favorite by the current user
    for result in results:
        assert result["is_favorite"] is False


def test_api_documents_list_filter_is_favorite_invalid():
    """Filtering with an invalid `is_favorite` value should do nothing."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    factories.DocumentFactory.create_batch(3, users=[user], favorited_by=[user])
    factories.DocumentFactory.create_batch(2, users=[user])

    response = client.get("/api/v1.0/documents/?is_favorite=invalid")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == 5


# Filters: title


@pytest.mark.parametrize(
    "query,nb_results",
    [
        ("Project Alpha", 1),  # Exact match
        ("project", 2),  # Partial match (case-insensitive)
        ("Guide", 1),  # Word match within a title
        ("Special", 0),  # No match (nonexistent keyword)
        ("2024", 2),  # Match by numeric keyword
        ("", 5),  # Empty string
    ],
)
def test_api_documents_list_filter_title(query, nb_results):
    """Authenticated users should be able to search documents by their title."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    # Create documents with predefined titles
    titles = [
        "Project Alpha Documentation",
        "Project Beta Overview",
        "User Guide",
        "Financial Report 2024",
        "Annual Review 2024",
    ]
    for title in titles:
        parent = factories.DocumentFactory() if random.choice([True, False]) else None
        factories.DocumentFactory(title=title, users=[user], parent=parent)

    # Perform the search query
    response = client.get(f"/api/v1.0/documents/?title={query:s}")

    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) == nb_results

    # Ensure all results contain the query in their title
    for result in results:
        assert query.lower().strip() in result["title"].lower()
