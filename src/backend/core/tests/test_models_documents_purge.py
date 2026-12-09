"""Unit tests for the purge of soft-deleted documents."""

from datetime import timedelta

import pytest

from core import factories, models
from core.tests.utils.purge import days_ago, make_live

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
