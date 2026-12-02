"""
Fill the subtree date of the existing documents: the latest `updated_at` of the
document and of its descendants.
"""

from django.db import migrations

# Number of trees handled per statement: each one commits on its own, so that the
# rows of a large table are not all locked until the end of the migration.
BATCH_SIZE = 1000

# The `steplen` of the Document model: the path of the ancestor of a document at
# depth `n` is the first `n * STEPLEN` characters of its path.
STEPLEN = 7

NEXT_BATCH_SQL = """
    SELECT path FROM impress_document
    WHERE depth = 1 AND path >= %s
    ORDER BY path
    OFFSET %s LIMIT 1
"""

# Each document is counted for itself and for each of its ancestors: a single pass
# over the documents of the batch, rather than a scan of each subtree.
BACKFILL_SQL = """
    UPDATE impress_document AS document
    SET subtree_updated_at = subtree.updated_at
    FROM (
        SELECT
            LEFT(descendant.path, step.depth * %(steplen)s) AS path,
            MAX(descendant.updated_at) AS updated_at
        FROM impress_document AS descendant
        CROSS JOIN LATERAL generate_series(1, descendant.depth) AS step(depth)
        WHERE descendant.path >= %(start)s {upper_bound}
        GROUP BY 1
    ) AS subtree
    WHERE document.path = subtree.path
    AND document.subtree_updated_at <> subtree.updated_at
"""


def backfill_subtree_updated_at(apps, schema_editor, batch_size=BATCH_SIZE):
    """Fill `subtree_updated_at` in batches of trees."""
    with schema_editor.connection.cursor() as cursor:
        start = ""
        while True:
            # The first root of the next batch is the upper bound of this one
            cursor.execute(NEXT_BATCH_SQL, [start, batch_size])
            row = cursor.fetchone()
            end = row[0] if row else None

            cursor.execute(
                BACKFILL_SQL.format(
                    upper_bound="AND descendant.path < %(end)s" if end else ""
                ),
                {"steplen": STEPLEN, "start": start, "end": end},
            )

            if end is None:
                break
            start = end


class Migration(migrations.Migration):
    # One transaction per batch, not one for the whole table
    atomic = False

    dependencies = [
        ("core", "0040_document_subtree_updated_at"),
    ]

    operations = [
        migrations.RunPython(
            backfill_subtree_updated_at,
            migrations.RunPython.noop,
            elidable=True,
        ),
    ]
