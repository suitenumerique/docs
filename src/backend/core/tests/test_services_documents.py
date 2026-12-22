"""
Direct unit tests for `core.services.documents.duplicate_document`, the
service extracted from `DocumentViewSet.duplicate`.

These tests call the service directly with plain arguments, bypassing the
API view entirely — the API-level behaviour (permissions, serialization,
posthog, etc.) is already covered by
`core/tests/documents/test_api_documents_duplicate.py` and
`test_api_documents_duplicate_path_collision.py`, which are left unmodified
except for the `YHubService` mock target (now `core.services.documents`
instead of `core.api.viewsets`, since that's where the class moved).
"""

from unittest import mock

from django.db import connection, transaction

import pytest
from rest_framework.exceptions import APIException

from core import factories, models
from core.factories import YDOC_HELLO_WORLD_UPDATE
from core.services.documents import duplicate_document, get_copy_title
from core.services.yhub_services import (
    ServiceUnavailableError as YHubServiceUnavailableError,
)

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True, name="mock_yhub")
def mock_yhub_fixture():
    """The collaboration server holds the content of every document."""
    with mock.patch("core.services.documents.YHubService") as mock_service:
        mock_service.return_value.get_ydoc.return_value = YDOC_HELLO_WORLD_UPDATE
        yield mock_service


def test_duplicate_document_minimal_arguments(mock_yhub):
    """
    Calling the service with only `source_document` and `user` — the defaults
    for `with_descendants`/`with_accesses` must be False, matching the
    previous `@action`'s behaviour for a bare POST.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")],
        title="original document",
        link_reach="public",
        link_role="editor",
    )
    factories.DocumentFactory(parent=document, title="a child")
    factories.UserDocumentAccessFactory(document=document)

    duplicated_document = duplicate_document(source_document=document, user=user)

    assert duplicated_document.title == "original document (copy)"
    assert duplicated_document.duplicated_from == document
    assert duplicated_document.creator == user
    # with_descendants defaults to False: the child is not duplicated
    assert duplicated_document.get_children().count() == 0
    # with_accesses defaults to False: only the caller is owner
    accesses = duplicated_document.accesses
    assert accesses.count() == 1
    assert accesses.get(user=user).role == "owner"
    # the link is not shared either
    assert duplicated_document.link_reach == "restricted"
    # the collaboration server is asked as the caller
    mock_yhub.assert_called_once_with(user=user)
    mock_yhub.return_value.create_ydoc.assert_called_once_with(
        duplicated_document, YDOC_HELLO_WORLD_UPDATE
    )


def test_duplicate_document_with_descendants_true(mock_yhub):
    """
    `with_descendants=True` duplicates the whole subtree when the feature
    flag is on (the default in tests).
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")], title="Root")
    factories.DocumentFactory(parent=root, title="Child 1")
    factories.DocumentFactory(parent=root, title="Child 2")

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=True
    )

    assert duplicated_root.get_children().count() == 2
    assert mock_yhub.return_value.create_ydoc.call_count == 3


def test_duplicate_document_with_descendants_false(mock_yhub):
    """Explicitly passing `with_descendants=False` must not duplicate children."""
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")], title="Root")
    factories.DocumentFactory(parent=root, title="Child")

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=False
    )

    assert duplicated_root.get_children().count() == 0
    mock_yhub.return_value.create_ydoc.assert_called_once()


def test_duplicate_document_with_descendants_honours_feature_flag(settings):
    """
    `with_descendants=True` must still be ignored server-side when
    `DUPLICATE_CHILDREN_FEATURE_ENABLED` is off, exactly as the API-level
    test for the same scenario asserts — this pins the behaviour at the
    service boundary directly.
    """
    settings.DUPLICATE_CHILDREN_FEATURE_ENABLED = False

    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")], title="Root")
    factories.DocumentFactory(parent=root, title="Child")

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=True
    )

    assert duplicated_root.get_children().count() == 0


def test_duplicate_document_with_accesses_true_for_owner():
    """
    `with_accesses=True` duplicates existing accesses when the caller is
    owner or administrator of the source document.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "owner")], title="document with accesses"
    )
    other_access = factories.UserDocumentAccessFactory(document=document)
    team_access = factories.TeamDocumentAccessFactory(document=document)

    duplicated_document = duplicate_document(
        source_document=document, user=user, with_accesses=True
    )

    accesses = duplicated_document.accesses
    assert accesses.count() == 3
    assert accesses.get(user=user).role == "owner"
    assert accesses.get(user=other_access.user).role == other_access.role
    assert accesses.get(team=team_access.team).role == team_access.role


def test_duplicate_document_with_accesses_true_ignored_for_non_privileged():
    """
    `with_accesses=True` is a no-op when the caller is not owner/admin of the
    source document, exactly as the existing `@action` test pins at the API
    level.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        users=[(user, "editor")], title="document with accesses"
    )
    factories.UserDocumentAccessFactory(document=document)

    duplicated_document = duplicate_document(
        source_document=document, user=user, with_accesses=True
    )

    accesses = duplicated_document.accesses
    assert accesses.count() == 1
    assert accesses.get(user=user).role == "owner"


def test_duplicate_document_returns_the_root_duplicate():
    """
    The function returns the duplicate of `source_document` itself, even
    when descendants are duplicated alongside it.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")], title="Root")
    factories.DocumentFactory(parent=root, title="Child")

    result = duplicate_document(source_document=root, user=user, with_descendants=True)

    assert isinstance(result, models.Document)
    assert result.duplicated_from == root
    assert result.is_root()


def test_duplicate_document_rejects_an_outer_atomic_block(mock_yhub):
    """Reject before starting structure replication or contacting YHub."""
    document = factories.DocumentFactory()

    with (
        transaction.atomic(),
        mock.patch(
            "core.services.documents._duplicate_document_structure"
        ) as structure,
        pytest.raises(RuntimeError, match="outside an atomic block"),
    ):
        duplicate_document(source_document=document, user=document.creator)

    structure.assert_not_called()
    mock_yhub.assert_not_called()


def test_duplicate_document_seeds_content_outside_transaction(mock_yhub):
    """
    Calling the service directly (not through the view/atomic request
    wrapper) must still seed content only once the structure-replication
    transaction has been committed.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")], title="doc")

    in_atomic_block = []

    def create_ydoc(_duplicated_document, _update):
        in_atomic_block.append(connection.in_atomic_block)

    mock_yhub.return_value.create_ydoc.side_effect = create_ydoc

    duplicate_document(source_document=document, user=user)

    assert in_atomic_block == [False]


def test_duplicate_document_content_fetch_failure_leaves_no_orphan(mock_yhub):
    """
    A failure fetching the source's content from the collaboration server
    must undo the (already-committed) structural duplication: calling the
    service directly must not leave an orphan document behind.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(users=[(user, "owner")], title="doc")

    def get_ydoc(_source):
        assert not connection.in_atomic_block
        raise YHubServiceUnavailableError("Failed to connect to the yhub service")

    mock_yhub.return_value.get_ydoc.side_effect = get_ydoc

    with pytest.raises(APIException, match="Failed to fetch the document content"):
        duplicate_document(source_document=document, user=user)

    # The committed duplicate has been removed.
    assert models.Document.objects.count() == 1


def test_duplicate_document_descendants_keep_their_data_and_accesses():
    """
    A duplicated descendant keeps its title and its link, remembers its
    source and is created by the caller; with `with_accesses` it gets the
    accesses of its source, but the caller's own.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")], title="Root")
    child = factories.DocumentFactory(
        parent=root, title="Child", link_reach="public", link_role="editor"
    )
    other_access = factories.UserDocumentAccessFactory(document=child, role="editor")
    team_access = factories.TeamDocumentAccessFactory(document=child, role="reader")
    untitled = factories.DocumentFactory(parent=root, title=None)

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=True, with_accesses=True
    )

    duplicated_child = duplicated_root.get_children().get(duplicated_from=child)
    assert duplicated_child.title == "Child"
    assert duplicated_child.creator == user
    assert duplicated_child.link_reach == "public"
    assert duplicated_child.link_role == "editor"
    assert {(a.user_id, a.team, a.role) for a in duplicated_child.accesses.all()} == {
        (other_access.user_id, "", "editor"),
        (None, team_access.team, "reader"),
    }
    assert duplicated_root.get_children().get(duplicated_from=untitled).title is None


@pytest.mark.parametrize(
    "role,is_sibling",
    [
        ("reader", False),
        ("commenter", False),
        ("editor", True),
        ("administrator", True),
    ],
)
def test_duplicate_document_of_a_subdocument_stays_in_place_for_an_editor(
    role, is_sibling
):
    """
    A sub-document is duplicated next to its source for those who can create
    children in its parent; for the others the copy is a new root document
    they own.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, role)])
    child = factories.DocumentFactory(parent=root)

    duplicated = duplicate_document(source_document=child, user=user)

    assert duplicated.is_root() is not is_sibling
    assert (duplicated.get_parent() == root) is is_sibling
    assert duplicated.title == f"{child.title} (copy)"
    assert duplicated.creator == user
    assert duplicated.duplicated_from == child
    assert duplicated.attachments == []
    accesses = list(duplicated.accesses.all())
    if is_sibling:
        assert not accesses
    else:
        assert [(access.user, access.role) for access in accesses] == [(user, "owner")]


def test_duplicate_document_seeds_the_documents_that_have_a_content(mock_yhub):
    """A source with no content seeds nothing and leaves the others seeded."""
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")])
    child = factories.DocumentFactory(parent=root)
    mock_yhub.return_value.get_ydoc.side_effect = [None, YDOC_HELLO_WORLD_UPDATE]

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=True
    )

    duplicated_child = duplicated_root.get_children().get(duplicated_from=child)
    mock_yhub.return_value.create_ydoc.assert_called_once_with(
        duplicated_child, YDOC_HELLO_WORLD_UPDATE
    )


@pytest.mark.parametrize("delete_fails", [False, True])
def test_duplicate_document_content_copy_failure_undoes_the_duplication(
    mock_yhub, mock_delete_service_documents, delete_fails
):
    """
    A failure writing a duplicate's content deletes what was already seeded
    on the collaboration server and leaves no duplicate in the database.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")])
    factories.DocumentFactory(parent=root)
    service = mock_yhub.return_value
    seeded_ids = []
    seed_error = YHubServiceUnavailableError("seeding failed")

    def create_ydoc(duplicate, _update):
        assert not connection.in_atomic_block
        seeded_ids.append(str(duplicate.id))
        if len(seeded_ids) == 2:
            raise seed_error

    service.create_ydoc.side_effect = create_ydoc
    if delete_fails:
        service.delete_ydoc.side_effect = [
            YHubServiceUnavailableError("delete failed"),
            None,
        ]

    with pytest.raises(
        APIException, match="Failed to duplicate the document content"
    ) as error:
        duplicate_document(source_document=root, user=user, with_descendants=True)

    assert error.value.__cause__ is seed_error
    assert models.Document.objects.filter(duplicated_from__isnull=False).count() == 0
    assert service.delete_ydoc.call_count == 2
    if delete_fails:
        mock_delete_service_documents.assert_called_once_with(seeded_ids[:1])
    else:
        mock_delete_service_documents.assert_not_called()


@pytest.mark.parametrize(
    "title,expected",
    [
        ("Title", "Title (copy)"),
        ("a" * 255, "a" * 245 + "... (copy)"),
        ("a" * 249, "a" * 245 + "... (copy)"),
        ("a" * 248, "a" * 248 + " (copy)"),
    ],
)
def test_get_copy_title_keeps_the_copy_marker_within_the_title_length(title, expected):
    """A title too long to take the copy marker is cut, with an ellipsis."""
    assert get_copy_title(title) == expected
    assert len(get_copy_title(title)) <= 255


@pytest.mark.usefixtures("mock_yhub")
def test_duplicate_document_without_accesses_does_not_copy_those_of_descendants():
    """Without `with_accesses`, a descendant gets no access, whoever asks."""
    user = factories.UserFactory()
    root = factories.DocumentFactory(users=[(user, "owner")])
    child = factories.DocumentFactory(parent=root)
    factories.UserDocumentAccessFactory(document=child)

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=True
    )

    duplicated_child = duplicated_root.get_children().get(duplicated_from=child)
    assert duplicated_child.accesses.count() == 0


def test_duplicate_document_starts_without_attachments_until_its_content_says(
    mock_yhub,
):
    """A source with no content gives its duplicate no attachment."""
    user = factories.UserFactory()
    root = factories.DocumentFactory(
        users=[(user, "owner")], attachments=["id/attachments/a.png"]
    )
    child = factories.DocumentFactory(parent=root, attachments=["id/attachments/b.png"])
    mock_yhub.return_value.get_ydoc.return_value = None

    duplicated_root = duplicate_document(
        source_document=root, user=user, with_descendants=True
    )

    assert duplicated_root.attachments == []
    assert duplicated_root.get_children().get(duplicated_from=child).attachments == []
