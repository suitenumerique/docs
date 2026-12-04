"""
Test documents accesses /me API.
"""

from datetime import datetime, timedelta
from unittest import mock
from uuid import uuid4

from django.utils import timezone

import pytest
from rest_framework.test import APIClient

from core import choices, enums, factories
from core.tests.conftest import TEAM, USER, VIA

pytestmark = pytest.mark.django_db


def grant_access(via, document, user, mock_user_teams, role="reader"):
    """
    Give `user` an access on `document`, personally or through one of their teams.

    The endpoint reaches an access by `user` or by `team` in one query, so every case
    below is worth running both ways: a filter that works for one is not evidence about
    the other. The teams are set on the mock only for `TEAM` — a `PropertyMock` left
    alone iterates empty, which is what an authenticated user with no team looks like.
    """
    if via == USER:
        return factories.UserDocumentAccessFactory(
            document=document, user=user, role=role
        )

    mock_user_teams.return_value = ["lasuite", "unknown"]
    return factories.TeamDocumentAccessFactory(
        document=document, team="lasuite", role=role
    )


def expected_access(access, user, via):
    """The payload the endpoint serves for an access held by the calling user."""
    return {
        "id": str(access.id),
        "document": {
            "id": str(access.document_id),
            "path": access.document.path,
            "depth": access.document.depth,
        },
        "user": None
        if via == TEAM
        else {
            "full_name": user.full_name,
            "short_name": user.short_name,
            "id": str(user.id),
        },
        "team": "lasuite" if via == TEAM else "",
        "role": access.role,
        "max_ancestors_role": None,
        "max_role": access.role,
        "abilities": access.get_abilities(user),
        "updated_at": access.updated_at.isoformat().replace("+00:00", "Z"),
        "created_at": access.created_at.isoformat().replace("+00:00", "Z"),
        "history_from": access.created_at.isoformat().replace("+00:00", "Z"),
    }


def at(day):
    """
    Run a block on `day`: the dates of accesses and of moves come from
    `timezone.now`. Patched rather than frozen with freezegun, which breaks the lazy
    import of the URLs when a test makes its first request under it.
    """
    return mock.patch(
        "django.utils.timezone.now",
        return_value=datetime.fromisoformat(f"{day}T00:00:00+00:00"),
    )


def move(client, document, target, position=enums.MoveNodePositionChoices.LAST_CHILD):
    """Move `document` through the API, as the user `client` is logged in as."""
    response = client.post(
        f"/api/v1.0/documents/{document.id!s}/move/",
        data={"target_document_id": str(target.id), "position": position},
    )
    assert response.status_code == 200


def history_from(user, document):
    """The `history_from` that `accesses/me/` serves `user` on `document`."""
    client = APIClient()
    client.force_login(user)
    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")
    assert response.status_code == 200
    return response.json()["history_from"]


@pytest.mark.parametrize("link_reach", choices.LinkReachChoices)
def test_api_document_accesses_me_anonymous(link_reach):
    """Anonymous users should not be allowed to fetch document accesses /me."""
    document = factories.DocumentFactory(link_reach=link_reach)
    factories.UserDocumentAccessFactory.create_batch(2, document=document)

    response = APIClient().get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")
    assert response.status_code == 401
    assert response.json() == {
        "detail": "Authentication credentials were not provided."
    }


@pytest.mark.parametrize("link_reach", choices.LinkReachChoices)
def test_api_document_accesses_me_not_existing_access(link_reach):
    """Connected user should not be allowed to fetch an access if not existing."""
    document = factories.DocumentFactory(link_reach=link_reach)
    factories.UserDocumentAccessFactory.create_batch(2, document=document)

    user = factories.UserFactory()

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")
    assert response.status_code == 403
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }


def test_api_document_accesses_me_team_the_user_does_not_belong_to(mock_user_teams):
    """
    A team access is only the caller's if they are in that team. The negative case of the
    `team__in=user.teams` half of the lookup: being in *a* team is not being in this one.
    """
    mock_user_teams.return_value = ["another-team"]

    document = factories.DocumentFactory(link_reach="public", link_role="editor")
    factories.TeamDocumentAccessFactory(document=document, team="lasuite")

    client = APIClient()
    client.force_login(factories.UserFactory())

    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 403
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize("role", choices.RoleChoices)
def test_api_document_accesses_me_direct_access(via, role, mock_user_teams):
    """Connected user with direct access should retrieve their own access."""
    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory.create_batch(2, document=document)

    user = factories.UserFactory()
    access = grant_access(via, document, user, mock_user_teams, role=role)

    client = APIClient()
    client.force_login(user)

    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")
    assert response.status_code == 200
    assert response.json() == expected_access(access, user, via)


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize("role", choices.RoleChoices)
def test_api_document_accesses_me_in_depth(via, role, mock_user_teams):
    """Connected user with access to a root should retrieve it from children documents"""

    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory.create_batch(2, document=document)

    user = factories.UserFactory()
    access = grant_access(via, document, user, mock_user_teams, role=role)

    client = APIClient()
    client.force_login(user)

    child1 = factories.DocumentFactory(parent=document)
    child2 = factories.DocumentFactory(parent=child1)

    response = client.get(f"/api/v1.0/documents/{child2.id!s}/accesses/me/")
    assert response.status_code == 200
    assert response.json() == expected_access(access, user, via)


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize("role", choices.RoleChoices)
def test_api_document_accesses_me_multiple_accesses_in_depth(
    via, role, mock_user_teams
):
    """Connected user with multiple accesses in the same tree should retrieve the older created."""

    document = factories.DocumentFactory()
    factories.UserDocumentAccessFactory.create_batch(2, document=document)

    user = factories.UserFactory()
    access = grant_access(via, document, user, mock_user_teams, role=role)

    client = APIClient()
    client.force_login(user)

    child1 = factories.DocumentFactory(parent=document)
    child2 = factories.DocumentFactory(parent=child1)
    grant_access(via, child2, user, mock_user_teams, role=role)

    response = client.get(f"/api/v1.0/documents/{child2.id!s}/accesses/me/")
    assert response.status_code == 200
    assert response.json() == expected_access(access, user, via)


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_ancestor_access_wins_over_a_recent_stronger_one(
    via, mock_user_teams
):
    """
    The access returned is the earliest one, whatever its role and whatever the document
    it is held on. This is what bounds the history the collaboration server serves — it
    turns `created_at` into `history.from` — so a later access on the document itself must
    not shorten what an earlier one on a parent already gave.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory(link_reach="restricted")
    child = factories.DocumentFactory(parent=parent, link_reach="restricted")

    ten_days_ago = timezone.now() - timedelta(days=10)
    with mock.patch("django.utils.timezone.now", return_value=ten_days_ago):
        parent_access = grant_access(via, parent, user, mock_user_teams, role="reader")
    # granted later, and deliberately the stronger role: recency must not win
    grant_access(via, child, user, mock_user_teams, role="editor")

    response = client.get(f"/api/v1.0/documents/{child.id!s}/accesses/me/")

    assert response.status_code == 200
    assert response.json()["id"] == str(parent_access.id)
    assert response.json()["created_at"] == ten_days_ago.isoformat().replace(
        "+00:00", "Z"
    )


def test_api_document_accesses_me_earliest_of_team_and_user_accesses(mock_user_teams):
    """
    A user holding both a team access and a personal one gets the earliest of the two,
    whichever kind it is — the one axis the `via` parametrization above cannot express,
    because the two halves of the lookup have to be compared against each other.
    """
    mock_user_teams.return_value = ["lasuite"]

    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=parent)

    ten_days_ago = timezone.now() - timedelta(days=10)
    with mock.patch("django.utils.timezone.now", return_value=ten_days_ago):
        team_access = factories.TeamDocumentAccessFactory(
            document=parent, team="lasuite", role="reader"
        )
    factories.UserDocumentAccessFactory(document=child, user=user, role="owner")

    response = client.get(f"/api/v1.0/documents/{child.id!s}/accesses/me/")

    assert response.status_code == 200
    assert response.json()["id"] == str(team_access.id)
    assert response.json()["team"] == "lasuite"


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_ignores_a_descendant_access(via, mock_user_teams):
    """
    An access on a child grants nothing on its parent: the lookup walks up the tree, never
    down. Otherwise a user invited to one page would be handed the history of the whole
    space above it.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory(link_reach="public", link_role="editor")
    child = factories.DocumentFactory(parent=parent)
    grant_access(via, child, user, mock_user_teams, role="owner")

    response = client.get(f"/api/v1.0/documents/{parent.id!s}/accesses/me/")

    assert response.status_code == 403
    assert response.json() == {
        "detail": "You do not have permission to perform this action."
    }


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_ignores_a_sibling_access(via, mock_user_teams):
    """An access on a sibling — a path of the same length — is not an access on this one."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory(link_reach="public", link_role="editor")
    sibling = factories.DocumentFactory(parent=parent)
    document = factories.DocumentFactory(parent=parent)
    grant_access(via, sibling, user, mock_user_teams, role="owner")

    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 403


def test_api_document_accesses_me_unknown_document():
    """An unknown document is a 404, not a 403: there is no access question to answer."""
    client = APIClient()
    client.force_login(factories.UserFactory())

    response = client.get(f"/api/v1.0/documents/{uuid4()!s}/accesses/me/")

    assert response.status_code == 404
    assert response.json() == {"detail": "Not found."}


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_soft_deleted_document(via, mock_user_teams):
    """
    A soft deleted document has no history to bound — `versions_list` is withheld on it
    for the same reason — so its accesses are not served either.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = factories.DocumentFactory()
    grant_access(via, document, user, mock_user_teams, role="owner")
    document.soft_delete()

    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 403


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_deleted_ancestor(via, mock_user_teams):
    """An access held on a deleted ancestor is not an access any more."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory()
    grant_access(via, parent, user, mock_user_teams, role="owner")
    child = factories.DocumentFactory(parent=parent)
    parent.soft_delete()

    response = client.get(f"/api/v1.0/documents/{child.id!s}/accesses/me/")

    assert response.status_code == 403


@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
def test_api_document_accesses_me_method_not_allowed(method):
    """The endpoint only reads: "me" is not a document access id one can write to."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")])

    client = APIClient()
    client.force_login(user)

    response = getattr(client, method)(
        f"/api/v1.0/documents/{document.id!s}/accesses/me/", {}, format="json"
    )

    assert response.status_code == 405


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize(
    "scenario", ["direct", "ancestor", "none", "deleted", "deleted_ancestor"]
)
def test_api_document_accesses_me_agrees_with_the_versions_list_ability(
    via, scenario, mock_user_teams
):
    """
    `versions_list` and this endpoint must answer the same question.

    The collaboration server reads the ability to decide whether to ask for the access at
    all, and turns the access's `created_at` into the start of the history it serves. The
    two are computed from different queries — `has_access_role` from the `user_roles`
    annotation, this one from its own ancestor-aware lookup — so nothing but a test keeps
    them in step. Were they to disagree, a user would be offered a history menu that opens
    on nothing (or, worse, the other way round).
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    parent = factories.DocumentFactory(link_reach="public", link_role="editor")
    document = factories.DocumentFactory(parent=parent)

    if scenario == "direct":
        grant_access(via, document, user, mock_user_teams)
    elif scenario == "ancestor":
        grant_access(via, parent, user, mock_user_teams)
    elif scenario == "deleted":
        grant_access(via, document, user, mock_user_teams, role="owner")
        document.soft_delete()
    elif scenario == "deleted_ancestor":
        grant_access(via, parent, user, mock_user_teams, role="owner")
        parent.soft_delete()

    retrieve = client.get(f"/api/v1.0/documents/{document.id!s}/")
    assert retrieve.status_code == 200
    can_list_versions = retrieve.json()["abilities"]["versions_list"]

    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert can_list_versions is (response.status_code == 200), (
        f"{scenario} via {via}: versions_list={can_list_versions} but /accesses/me/ "
        f"answered {response.status_code}"
    )


# History bound after a move
#
# `history_from` is what the collaboration server turns into the start of the history a
# user may read. An access held on an ancestor must only open the history from the moment
# the document entered that ancestor's subtree, or a document moved into a shared folder
# would show the readers of that folder what it contained while it was private.


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_moved_into_a_shared_folder(via, mock_user_teams):
    """
    A reader of a folder sees the history of a document moved into it from the move
    only, even though their access on the folder is older.
    """
    owner, reader = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        folder_access = grant_access(via, folder, reader, mock_user_teams)
    with at("2026-02-01"):
        document = factories.DocumentFactory(users=[(owner, "owner")])
    with at("2026-03-01"):
        move(owner_client, document, folder)

    client = APIClient()
    client.force_login(reader)
    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 200
    assert response.json()["id"] == str(folder_access.id)
    assert response.json()["created_at"] == "2026-01-01T00:00:00Z"
    assert response.json()["history_from"] == "2026-03-01T00:00:00Z"


@pytest.mark.parametrize("position", enums.MoveNodePositionChoices)
def test_api_document_accesses_me_moved_deep_at_any_position(position):
    """
    Whatever the position, a document moved deep into a folder entered every ancestor
    it lands under: the folder at the top as much as its new direct parent, which is
    the target for a child position and the target's parent for a sibling one.
    """
    owner, top_reader, parent_reader = factories.UserFactory.create_batch(3)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        factories.UserDocumentAccessFactory(
            document=folder, user=top_reader, role="reader"
        )
        sub = factories.DocumentFactory(parent=folder)
        subsub = factories.DocumentFactory(parent=sub)
        target = factories.DocumentFactory(parent=subsub)
        new_parent = target if position.endswith("-child") else subsub
        factories.UserDocumentAccessFactory(
            document=new_parent, user=parent_reader, role="reader"
        )
        document = factories.DocumentFactory(users=[(owner, "owner")])
    with at("2026-03-01"):
        move(owner_client, document, target, position)

    assert history_from(top_reader, document) == "2026-03-01T00:00:00Z"
    assert history_from(parent_reader, document) == "2026-03-01T00:00:00Z"


def test_api_document_accesses_me_moved_access_granted_after_the_move():
    """An access granted on the folder after the move keeps its own, later, date."""
    owner, reader = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        document = factories.DocumentFactory(users=[(owner, "owner")])
    with at("2026-03-01"):
        move(owner_client, document, folder)
    with at("2026-04-01"):
        factories.UserDocumentAccessFactory(document=folder, user=reader, role="reader")

    assert history_from(reader, document) == "2026-04-01T00:00:00Z"


def test_api_document_accesses_me_moved_with_its_parent():
    """
    A document moved along with its parent entered the new tree with it, while it
    stays under its parent since its creation.
    """
    owner, reader, parent_reader = factories.UserFactory.create_batch(3)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        factories.UserDocumentAccessFactory(document=folder, user=reader, role="reader")
    with at("2026-02-01"):
        parent = factories.DocumentFactory(users=[(owner, "owner")])
        document = factories.DocumentFactory(parent=parent)
    with at("2026-03-01"):
        move(owner_client, parent, folder)
    with at("2026-04-01"):
        factories.UserDocumentAccessFactory(
            document=parent, user=parent_reader, role="reader"
        )

    assert history_from(reader, document) == "2026-03-01T00:00:00Z"
    assert history_from(parent_reader, document) == "2026-04-01T00:00:00Z"


def test_api_document_accesses_me_moved_within_the_tree_of_the_access():
    """
    A move that keeps the document under the ancestor holding the access changes
    nothing: the user could read the document all along. A user whose access is on
    the new parent only, on the other hand, sees the history from the move.
    """
    owner, member, reader = factories.UserFactory.create_batch(3)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        root = factories.DocumentFactory(users=[(owner, "owner")])
        factories.UserDocumentAccessFactory(document=root, user=member, role="reader")
        private = factories.DocumentFactory(parent=root)
        shared = factories.DocumentFactory(parent=root)
        factories.UserDocumentAccessFactory(document=shared, user=reader, role="reader")
    with at("2026-02-01"):
        document = factories.DocumentFactory(parent=private)
    with at("2026-03-01"):
        move(owner_client, document, shared)

    assert history_from(member, document) == "2026-01-01T00:00:00Z"
    assert history_from(reader, document) == "2026-03-01T00:00:00Z"


def test_api_document_accesses_me_filed_into_a_folder_that_came_later():
    """
    Filing a page into a folder of the same tree keeps the page's own date in the
    tree, even when that folder entered the tree after the page: the folder's date is
    not the page's.
    """
    owner, member = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        workspace = factories.DocumentFactory(users=[(owner, "owner")])
        factories.UserDocumentAccessFactory(
            document=workspace, user=member, role="reader"
        )
        page = factories.DocumentFactory(parent=workspace)
    with at("2026-02-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
    with at("2026-03-01"):
        move(owner_client, folder, workspace)
    with at("2026-04-01"):
        move(owner_client, page, folder)

    assert history_from(member, page) == "2026-01-01T00:00:00Z"
    assert history_from(owner, page) == "2026-01-01T00:00:00Z"


def test_api_document_accesses_me_entry_kept_when_the_parent_leaves_the_chain():
    """
    The date a document entered a tree survives a later move inside that tree, even
    when the ancestor that brought it there is no longer among its ancestors.
    """
    owner, reader = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        factories.UserDocumentAccessFactory(document=folder, user=reader, role="reader")
        other = factories.DocumentFactory(parent=folder)
    with at("2026-02-01"):
        parent = factories.DocumentFactory(users=[(owner, "owner")])
        document = factories.DocumentFactory(parent=parent)
    with at("2026-03-01"):
        move(owner_client, parent, folder)
    with at("2026-04-01"):
        move(owner_client, document, other)

    assert history_from(reader, document) == "2026-03-01T00:00:00Z"


def test_api_document_accesses_me_parent_moved_out_and_back():
    """
    A document that entered a folder and then left it with its parent enters it again
    when the parent comes back: the time spent outside stays hidden.
    """
    owner, reader = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        root = factories.DocumentFactory(users=[(owner, "owner")])
        folder = factories.DocumentFactory(parent=root)
        factories.UserDocumentAccessFactory(document=folder, user=reader, role="reader")
        parent = factories.DocumentFactory(parent=folder)
        document = factories.DocumentFactory(users=[(owner, "owner")])
    with at("2026-02-01"):
        move(owner_client, document, parent)
    with at("2026-03-01"):
        move(owner_client, parent, root)
    with at("2026-04-01"):
        move(owner_client, parent, folder)

    assert history_from(reader, document) == "2026-04-01T00:00:00Z"


def test_api_document_accesses_me_moved_out_and_back():
    """A document that left a tree and came back entered it again on its return."""
    owner, reader = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        factories.UserDocumentAccessFactory(document=folder, user=reader, role="reader")
        elsewhere = factories.DocumentFactory(users=[(owner, "owner")])
        document = factories.DocumentFactory(parent=folder)
    with at("2026-02-01"):
        move(owner_client, document, elsewhere)
    with at("2026-03-01"):
        move(owner_client, document, folder)

    assert history_from(reader, document) == "2026-03-01T00:00:00Z"


@pytest.mark.parametrize("via", VIA)
def test_api_document_accesses_me_earliest_bound_wins_after_a_move(
    via, mock_user_teams
):
    """
    The access returned is the one opening the earliest history once bounded, not the
    oldest one: a direct access kept through a move inside the tree beats an older
    access on a new ancestor.
    """
    owner, user = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        root = factories.DocumentFactory(users=[(owner, "owner")])
        target = factories.DocumentFactory(parent=root)
        grant_access(via, target, user, mock_user_teams)
        document = factories.DocumentFactory(parent=root)
    with at("2026-02-01"):
        direct_access = grant_access(via, document, user, mock_user_teams)
    with at("2026-03-01"):
        move(owner_client, document, target)

    client = APIClient()
    client.force_login(user)
    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 200
    assert response.json()["id"] == str(direct_access.id)
    assert response.json()["history_from"] == "2026-02-01T00:00:00Z"


def test_api_document_accesses_me_same_bound_returns_the_oldest_access():
    """
    Two ancestor accesses entered by the same move open the same history: the oldest
    access is returned, whatever order the database reads them in.
    """
    owner, user = factories.UserFactory.create_batch(2)
    owner_client = APIClient()
    owner_client.force_login(owner)

    with at("2026-01-01"):
        folder = factories.DocumentFactory(users=[(owner, "owner")])
        sub = factories.DocumentFactory(parent=folder)
        document = factories.DocumentFactory(users=[(owner, "owner")])
    # the newer access is written first, so that the table returns it first
    with at("2026-02-15"):
        factories.UserDocumentAccessFactory(document=sub, user=user, role="reader")
    with at("2026-02-01"):
        older_access = factories.UserDocumentAccessFactory(
            document=folder, user=user, role="reader"
        )
    with at("2026-03-01"):
        move(owner_client, document, sub)

    client = APIClient()
    client.force_login(user)
    response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 200
    assert response.json()["id"] == str(older_access.id)
    assert response.json()["history_from"] == "2026-03-01T00:00:00Z"


@pytest.mark.parametrize("depth", [1, 4])
def test_api_document_accesses_me_num_queries(depth, django_assert_num_queries):
    """
    The bound is read from the document itself: the number of queries does not grow
    with the depth of the document nor with the number of accesses on its ancestors.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document = None
    for _ in range(depth):
        document = factories.DocumentFactory(parent=document)
        factories.UserDocumentAccessFactory(document=document, user=user, role="reader")

    with django_assert_num_queries(4):
        response = client.get(f"/api/v1.0/documents/{document.id!s}/accesses/me/")

    assert response.status_code == 200
