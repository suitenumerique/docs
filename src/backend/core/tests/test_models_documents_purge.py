"""Unit tests for the purge of soft-deleted documents."""

from datetime import timedelta
from uuid import uuid4

from django.db import transaction

import pytest

from core import factories, models
from core.tests.utils.purge import days_ago, make_live, soft_delete

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("purge_cutoffs")]


def test_models_documents_get_purge_cutoff():
    """The grace period starts at the trashbin cutoff."""
    expected = days_ago(37)
    assert abs(models.get_purge_cutoff() - expected) < timedelta(seconds=5)


def test_models_documents_iter_purge_roots():
    """
    Only the documents deleted before the purge cutoff are listed, the top of
    each subtree only: a descendant goes with its ancestor, whether it was
    deleted with it or on its own beforehand.
    """
    factories.DocumentFactory()  # live
    factories.DocumentFactory(deleted_at=days_ago(1))  # in the trashbin
    factories.DocumentFactory(deleted_at=days_ago(36))  # in the grace period

    purgeable = factories.DocumentFactory(deleted_at=days_ago(38))
    child = factories.DocumentFactory(parent=purgeable)
    factories.DocumentFactory(parent=child)
    # deleted on its own before its ancestor
    factories.DocumentFactory(parent=purgeable, deleted_at=days_ago(40))

    # deleted on its own under a live document
    live_parent = factories.DocumentFactory()
    purgeable_child = factories.DocumentFactory(
        parent=live_parent, deleted_at=days_ago(38)
    )
    factories.DocumentFactory(parent=live_parent)

    # deleted on its own, long ago, under a document still in the trashbin
    trashed_parent = factories.DocumentFactory(deleted_at=days_ago(2))
    old_child = factories.DocumentFactory(
        parent=trashed_parent, deleted_at=days_ago(50)
    )

    assert dict(models.Document.objects.iter_purge_roots()) == {
        purgeable.id: [],
        purgeable_child.id: [],
        old_child.id: [],
    }


def test_models_documents_iter_purge_roots_refused():
    """
    A document whose subtree holds documents not past the purge cutoff should
    be listed with them, and those of its subtree deleted on their own before
    it listed too: their own purge may go ahead.
    """
    refused = factories.DocumentFactory(deleted_at=days_ago(38))
    live = factories.DocumentFactory(parent=refused)
    make_live(live)
    # deleted after its ancestor, still in the trashbin
    trashed = factories.DocumentFactory(parent=refused, deleted_at=days_ago(2))
    # deleted on its own before its ancestor
    nested = factories.DocumentFactory(parent=refused, deleted_at=days_ago(40))
    factories.DocumentFactory(parent=nested)
    # deleted after its ancestor, past the purge cutoff too
    other = factories.DocumentFactory(deleted_at=days_ago(60))
    factories.DocumentFactory(parent=other, deleted_at=days_ago(40))

    assert list(models.Document.objects.iter_purge_roots()) == [
        (refused.id, [live.id, trashed.id]),
        (nested.id, []),
        (other.id, []),
    ]


def test_models_documents_delete_subtrees():
    """
    The rows of the documents and of their whole subtree should be deleted,
    whatever their deletion state, with their parent's `numchild` lowered for
    those counted in it. The ids deleted and the keys listed out of their
    prefixes should be returned, for `erase_contents` to erase them.
    """
    parent = factories.DocumentFactory()
    kept = factories.DocumentFactory(parent=parent)
    live_root = factories.DocumentFactory(parent=parent)
    live_child = factories.DocumentFactory(parent=live_root)
    deleted_root = factories.DocumentFactory(parent=parent)
    deleted_child = factories.DocumentFactory(parent=deleted_root)
    soft_delete(deleted_root, days=2)
    top = factories.DocumentFactory()
    top_child = factories.DocumentFactory(parent=top)
    # deleted on its own, under a document deleted with the others
    deleted_grand_child = factories.DocumentFactory(parent=top_child)
    soft_delete(deleted_grand_child, days=50)

    from_elsewhere = f"{uuid4()!s}/attachments/{uuid4()!s}.png"
    models.Document.objects.filter(pk=live_child.pk).update(
        attachments=[f"{live_child.id!s}/attachments/{uuid4()!s}.png", from_elsewhere]
    )
    copied_from_kept = f"{kept.id!s}/attachments/{uuid4()!s}.png"
    models.Document.objects.filter(pk=deleted_child.pk).update(
        attachments=[copied_from_kept]
    )
    parent.refresh_from_db()
    assert parent.numchild == 2

    with transaction.atomic():
        document_ids, keys = models.Document.objects.filter(
            pk__in=[live_root.pk, deleted_root.pk, top.pk, top_child.pk]
        ).delete_subtrees()

    erased = [
        live_root,
        live_child,
        deleted_root,
        deleted_child,
        top,
        top_child,
        deleted_grand_child,
    ]
    assert sorted(document_ids) == sorted(str(document.id) for document in erased)
    assert keys == sorted([from_elsewhere, copied_from_kept])
    assert not models.Document.objects.filter(
        pk__in=[document.pk for document in erased]
    ).exists()
    parent.refresh_from_db()
    # the deleted root was taken out of the count when it was deleted
    assert parent.numchild == 1
    assert list(parent.get_children()) == [kept]


def test_models_documents_delete_subtrees_siblings():
    """Each live child deleted should be taken out of its parent's `numchild`."""
    parent = factories.DocumentFactory()
    first, second, third = factories.DocumentFactory.create_batch(3, parent=parent)

    with transaction.atomic():
        models.Document.objects.filter(pk__in=[first.pk, second.pk]).delete_subtrees()

    parent.refresh_from_db()
    assert parent.numchild == 1
    assert list(parent.get_children()) == [third]


def test_models_documents_delete_subtrees_under_deleted_parent():
    """
    A child deleted with its parent, not on its own, still counts in the
    parent's `numchild`, and should be taken out of it.
    """
    parent = factories.DocumentFactory()
    child, kept = factories.DocumentFactory.create_batch(2, parent=parent)
    soft_delete(parent, days=2)

    with transaction.atomic():
        models.Document.objects.filter(pk=child.pk).delete_subtrees()

    parent.refresh_from_db()
    assert parent.numchild == 1
    assert list(parent.get_children()) == [kept]


def test_models_documents_delete_subtrees_stale_count():
    """A `numchild` already 0 should stay 0, failing no deletion."""
    parent = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=parent)
    models.Document.objects.filter(pk=parent.pk).update(numchild=0)

    with transaction.atomic():
        document_ids, _keys = models.Document.objects.filter(
            pk=child.pk
        ).delete_subtrees()

    assert document_ids == [str(child.id)]
    parent.refresh_from_db()
    assert parent.numchild == 0


def test_models_documents_delete_subtrees_nothing():
    """No document given, nothing to delete nor to erase."""
    factories.DocumentFactory()

    with transaction.atomic():
        result = models.Document.objects.none().delete_subtrees()

    assert result == ([], [])
    assert models.Document.objects.count() == 1
