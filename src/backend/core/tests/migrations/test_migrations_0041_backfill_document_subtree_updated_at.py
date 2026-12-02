"""Module testing migration 0041_backfill_document_subtree_updated_at."""

from datetime import datetime
from datetime import timezone as tz
from importlib import import_module
from types import SimpleNamespace

from django.db import connection
from django.utils import timezone

import pytest

backfill = import_module(
    "core.migrations.0041_backfill_document_subtree_updated_at"
).backfill_subtree_updated_at

DAY_1 = datetime(2026, 8, 1, 12, 0, 0, tzinfo=tz.utc)
DAY_2 = datetime(2026, 8, 2, 12, 0, 0, tzinfo=tz.utc)
DAY_3 = datetime(2026, 8, 3, 12, 0, 0, tzinfo=tz.utc)
DAY_4 = datetime(2026, 8, 4, 12, 0, 0, tzinfo=tz.utc)

EXPECTED = {
    "root": DAY_3,
    "parent": DAY_3,
    "child": DAY_3,
    "sibling": DAY_1,
    "root_2": DAY_4,
    "child_2": DAY_2,
    "root_3": DAY_2,
    "root_4": DAY_3,
}


@pytest.mark.django_db
def test_backfill_document_subtree_updated_at(migrator):
    """
    Each document gets the latest update date of itself and of its descendants,
    whatever the size of the batches of trees.
    """
    old_state = migrator.apply_initial_migration(
        ("core", "0040_document_subtree_updated_at")
    )
    OldDocument = old_state.apps.get_model("core", "Document")

    def create(path, updated_at):
        document = OldDocument.objects.create(path=path, depth=len(path) // 7)
        # `updated_at` is an auto_now field: written past `save`
        OldDocument.objects.filter(pk=document.pk).update(updated_at=updated_at)
        return document.pk

    documents = {
        # a tree whose deepest document is the latest updated
        "root": create("0000001", DAY_1),
        "parent": create("00000010000001", DAY_2),
        "child": create("000000100000010000001", DAY_3),
        "sibling": create("00000010000002", DAY_1),
        # a tree whose root is the latest updated
        "root_2": create("0000002", DAY_4),
        "child_2": create("00000020000001", DAY_2),
        # trees alone
        "root_3": create("0000003", DAY_2),
        "root_4": create("0000004", DAY_3),
    }

    new_state = migrator.apply_tested_migration(
        ("core", "0041_backfill_document_subtree_updated_at")
    )
    NewDocument = new_state.apps.get_model("core", "Document")

    def subtree_dates():
        dates = dict(NewDocument.objects.values_list("pk", "subtree_updated_at"))
        return {name: dates[pk] for name, pk in documents.items()}

    assert subtree_dates() == EXPECTED

    # Batches of trees cover every tree, whether the last one is full or not
    for batch_size in [1, 2, 3]:
        NewDocument.objects.update(subtree_updated_at=timezone.now())
        # the migration only reads the connection of the schema editor
        schema_editor = SimpleNamespace(connection=connection)
        backfill(new_state.apps, schema_editor, batch_size=batch_size)
        assert subtree_dates() == EXPECTED
