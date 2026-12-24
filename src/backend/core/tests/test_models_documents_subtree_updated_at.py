"""
Unit tests for the subtree date of the Document model: the latest update of the
document or of one of its descendants.

The dates are aged with queryset updates rather than with freeze_time: saving a
document under freeze_time can be the first thing to import pydantic in a test
worker, which then keeps the fake datetime class and fails every later request.
"""

from datetime import datetime
from datetime import timezone as tz

import pytest

from core import factories, models

pytestmark = pytest.mark.django_db

PAST = datetime(2026, 8, 1, 12, 0, 0, tzinfo=tz.utc)
LATER = datetime(2026, 8, 2, 12, 0, 0, tzinfo=tz.utc)


def age(*documents, when=PAST):
    """Set the dates of the documents back in the past, in database and in memory."""
    models.Document.objects.filter(pk__in=[d.pk for d in documents]).update(
        updated_at=when, subtree_updated_at=when
    )
    refresh(*documents)


def refresh(*documents):
    """Reload the dates of the documents from the database."""
    for document in documents:
        document.refresh_from_db(fields=["updated_at", "subtree_updated_at"])


def test_models_documents_subtree_updated_at_root():
    """A document without descendants carries its own update date."""
    document = factories.DocumentFactory()

    assert document.subtree_updated_at == document.updated_at
    refresh(document)
    assert document.subtree_updated_at == document.updated_at

    age(document)
    document.title = "new title"
    document.save()

    assert document.updated_at > PAST
    assert document.subtree_updated_at == document.updated_at
    refresh(document)
    assert document.subtree_updated_at == document.updated_at


def test_models_documents_subtree_updated_at_root_queries(django_assert_num_queries):
    """Saving a root costs a single extra query, for its subtree date."""
    document = factories.DocumentFactory()
    document.title = "new title"

    # full_clean (creator, unique path, check constraint in a savepoint: 5),
    # update, subtree date
    with django_assert_num_queries(7):
        document.save()


def test_models_documents_subtree_updated_at_new_child():
    """Creating a sub-document is an update of the subtree of all its ancestors."""
    root = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=root)
    other_root = factories.DocumentFactory()
    sibling = factories.DocumentFactory(parent=root)
    age(root, parent, other_root, sibling)

    child = factories.DocumentFactory(parent=parent)

    refresh(root, parent, child, other_root, sibling)
    assert child.subtree_updated_at == child.updated_at > PAST
    assert parent.subtree_updated_at == root.subtree_updated_at == child.updated_at
    # the ancestors themselves did not change
    assert parent.updated_at == root.updated_at == PAST
    # documents outside the line of ancestors are left alone
    assert sibling.subtree_updated_at == other_root.subtree_updated_at == PAST


def test_models_documents_subtree_updated_at_descendant_saved():
    """Saving a descendant raises the subtree date of its ancestors."""
    root = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=root)
    child = factories.DocumentFactory(parent=parent)
    age(root, parent, child)

    child.title = "new title"
    child.save(update_fields=["title", "updated_at"])

    refresh(root, parent, child)
    assert child.subtree_updated_at == child.updated_at > PAST
    assert parent.subtree_updated_at == root.subtree_updated_at == child.updated_at
    assert parent.updated_at == root.updated_at == PAST


def test_models_documents_subtree_updated_at_partial_save_without_updated_at():
    """A save that does not write `updated_at` leaves the subtree dates alone."""
    root = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=root)
    age(root, child)

    child.title = "new title"
    child.save(update_fields=["title"])

    refresh(root, child)
    assert child.subtree_updated_at == child.updated_at == PAST
    assert root.subtree_updated_at == PAST


def test_models_documents_subtree_updated_at_never_goes_back():
    """A date older than the subtree date of an ancestor does not replace it."""
    root = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=root)
    age(child)
    age(root, when=LATER)

    child.propagate_subtree_updated_at(PAST + (LATER - PAST) / 2)

    refresh(root, child)
    assert root.subtree_updated_at == LATER
    assert child.subtree_updated_at == PAST + (LATER - PAST) / 2


def test_models_documents_subtree_updated_at_soft_delete():
    """Sending a sub-document to the trash is an update of its ancestors' subtree."""
    root = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=root)
    child = factories.DocumentFactory(parent=parent)
    age(root, parent, child)

    parent.soft_delete()

    refresh(root, parent, child)
    assert parent.subtree_updated_at == parent.updated_at > PAST
    assert child.subtree_updated_at == child.updated_at == parent.updated_at
    assert root.subtree_updated_at == parent.updated_at
    assert root.updated_at == PAST


def test_models_documents_subtree_updated_at_move():
    """
    A moved document brings its subtree date to its new ancestors. The former
    ones keep theirs: it is the date of their last activity.
    """
    old_root = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=old_root)
    new_root = factories.DocumentFactory()
    new_parent = factories.DocumentFactory(parent=new_root)
    age(new_root, new_parent)
    age(old_root, document, when=LATER)

    document.move(new_parent, pos="last-child")

    refresh(old_root, new_root, new_parent, document)
    # the instance follows the move
    assert document.path.startswith(new_parent.path)
    assert document.subtree_updated_at == LATER
    assert new_parent.subtree_updated_at == new_root.subtree_updated_at == LATER
    assert new_parent.updated_at == new_root.updated_at == PAST
    assert old_root.subtree_updated_at == LATER


def test_models_documents_subtree_updated_at_move_older_subtree():
    """Moving a document with an older subtree date does not move the target back."""
    old_root = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=old_root)
    new_root = factories.DocumentFactory()
    age(old_root, document)
    age(new_root, when=LATER)

    document.move(new_root, pos="last-child")

    refresh(new_root)
    assert new_root.subtree_updated_at == LATER


def test_models_documents_subtree_updated_at_deferred(django_assert_num_queries):
    """
    Propagating from an instance that did not load the subtree date does not
    load it: a single query, whatever the depth.
    """
    root = factories.DocumentFactory()
    parent = factories.DocumentFactory(parent=root)
    child = factories.DocumentFactory(parent=parent)
    age(root, parent, child)

    document = models.Document.objects.only("path").get(pk=child.pk)
    with django_assert_num_queries(1):
        document.propagate_subtree_updated_at(LATER)

    assert "subtree_updated_at" in document.get_deferred_fields()
    refresh(root, parent, child)
    assert root.subtree_updated_at == parent.subtree_updated_at == LATER
    assert child.subtree_updated_at == LATER
