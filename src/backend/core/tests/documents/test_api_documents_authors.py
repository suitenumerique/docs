"""
Tests for Documents API endpoint in impress's core app: authors
"""

from datetime import UTC, datetime
from unittest import mock

import pytest
from rest_framework.test import APIClient

from core import factories, models
from core.services.yhub_services import (
    MAX_SAFE_INTEGER,
    APIError,
    ServiceUnavailableError,
    YHubService,
)

pytestmark = pytest.mark.django_db


def light(user):
    """The fields the endpoint returns for a user."""
    return {
        "id": str(user.id),
        "full_name": user.full_name,
        "short_name": user.short_name,
    }


# 2026-05-17 10:00 UTC, when the history of the tests starts by default
ACCESS_DATE = datetime(2026, 5, 17, 10, tzinfo=UTC)
ACCESS_MS = int(ACCESS_DATE.timestamp() * 1000)


def grant_access_at(document, user, role="reader"):
    """Give `user` an access on `document`, created at ACCESS_DATE."""
    access = factories.UserDocumentAccessFactory(
        document=document, user=user, role=role
    )
    # `created_at` is set on creation, whatever the factory is given
    models.DocumentAccess.objects.filter(pk=access.pk).update(created_at=ACCESS_DATE)


def get_authors(client, document, query="from=0&to=9999999999999"):
    """Ask the authors endpoint of a document."""
    return client.get(f"/api/v1.0/documents/{document.id!s}/authors/?{query}")


@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_anonymous(mock_get_authors):
    """Anonymous users can't see the history, so can't see its authors."""
    document = factories.DocumentFactory(link_reach="public", link_role="editor")

    response = get_authors(APIClient(), document)

    assert response.status_code == 401
    mock_get_authors.assert_not_called()


@pytest.mark.parametrize("reach", ["authenticated", "public"])
@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_link_editor(mock_get_authors, reach):
    """
    A link-reach editor is not a member: like the history, its authors are out
    of reach.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(link_reach=reach, link_role="editor")

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document)

    assert response.status_code == 403
    mock_get_authors.assert_not_called()


@pytest.mark.parametrize(
    "role", ["reader", "commenter", "editor", "administrator", "owner"]
)
@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_members(
    mock_get_authors, role, django_assert_num_queries
):
    """
    A member gets the users the history is attributed to, members or not,
    without the ids that are no users.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    grant_access_at(document, user, role)
    member = factories.UserDocumentAccessFactory(document=document).user
    link_editor = factories.UserFactory()
    # a member who never edited is no author
    factories.UserDocumentAccessFactory(document=document)
    mock_get_authors.return_value = {
        str(member.id),
        str(link_editor.id),
        "anonymous",
        "system",
        # a user deleted since
        "00000000-0000-0000-0000-000000000000",
    }

    client = APIClient()
    client.force_login(user)

    # the user, the document, the oldest access of the user and the authors
    with django_assert_num_queries(4):
        response = get_authors(client, document)

    assert response.status_code == 200
    assert response.json() == [
        light(author) for author in sorted([member, link_editor], key=lambda u: u.id)
    ]
    # what came before the access of the user is not theirs to know
    mock_get_authors.assert_called_once_with(document, ACCESS_MS, 9999999999999)


@mock.patch.object(models.Document, "get_first_access", return_value=None)
@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_access_gone(mock_get_authors, _mock_first_access):
    """
    An access removed between the check of the abilities and the read of the
    oldest access leaves no history to bound: refused, not a server error.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory(document=document, user=user)

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document)

    assert response.status_code == 403
    mock_get_authors.assert_not_called()


@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_collaboration_server_down(mock_get_authors):
    """A failure of the collaboration server is reported, not taken as no author."""
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory(document=document, user=user)
    mock_get_authors.side_effect = APIError("down", status_code=502)

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document)

    assert response.status_code == 500
    assert response.json() == {"detail": "Failed to fetch the document authors"}


@pytest.mark.parametrize(
    "error",
    [ServiceUnavailableError("unreachable"), APIError("busy", status_code=503)],
)
@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_collaboration_server_unavailable(
    mock_get_authors, error
):
    """An unreachable or saturated collaboration server is worth retrying: 503."""
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory(document=document, user=user)
    mock_get_authors.side_effect = error

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document)

    assert response.status_code == 503
    assert response.json() == {"detail": "Failed to fetch the document authors"}


@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_restricted_without_access(mock_get_authors):
    """An authenticated user without access to a restricted document gets a 403."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(link_reach="restricted")

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document)

    assert response.status_code == 403
    mock_get_authors.assert_not_called()


@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_soft_deleted(mock_get_authors):
    """
    A document under a soft deleted ancestor is gone for a member who is not
    its owner.
    """
    user = factories.UserFactory()
    parent = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=parent)
    grant_access_at(document, user, "editor")
    parent.soft_delete()

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document)

    assert response.status_code == 404
    mock_get_authors.assert_not_called()


@pytest.mark.parametrize(
    "query",
    [
        "",
        "to=10",
        "from=10",
        "from=x&to=10",
        "from=-1&to=10",
        f"from=0&to={MAX_SAFE_INTEGER + 1}",
        f"from=0&to={'9' * 400}",
    ],
)
@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_window_required(mock_get_authors, query):
    """The window of history is required, in milliseconds."""
    user = factories.UserFactory()
    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory(document=document, user=user)

    client = APIClient()
    client.force_login(user)

    response = get_authors(client, document, query)

    assert response.status_code == 400
    mock_get_authors.assert_not_called()


@mock.patch.object(YHubService, "get_authors")
def test_api_documents_authors_window_inside_the_history(mock_get_authors):
    """
    A window inside the history of the user is asked as is, one entirely
    before their access is not asked at all.
    """
    user = factories.UserFactory()
    parent = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=parent)
    # the oldest access counts, on an ancestor included
    grant_access_at(parent, user)
    factories.UserDocumentAccessFactory(document=document, user=user)
    mock_get_authors.return_value = set()

    client = APIClient()
    client.force_login(user)

    window = f"from={ACCESS_MS + 10}&to={ACCESS_MS + 20}"
    assert get_authors(client, document, window).status_code == 200
    mock_get_authors.assert_called_once_with(document, ACCESS_MS + 10, ACCESS_MS + 20)

    mock_get_authors.reset_mock()
    response = get_authors(client, document, f"from=0&to={ACCESS_MS - 1}")
    assert response.status_code == 200
    assert response.json() == []
    mock_get_authors.assert_not_called()
