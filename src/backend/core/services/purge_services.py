"""Purge for good of the documents deleted long ago."""

import logging
from itertools import batched

from django.core.files.storage import default_storage
from django.db import models, transaction

from botocore.exceptions import BotoCoreError, ClientError

from core.models import Document, blocks_purge, get_purge_cutoff
from core.services.yhub_services import YHubService
from core.utils.s3 import get_s3_client

logger = logging.getLogger(__name__)

# what one `DeleteObjects` call accepts, and what one query looks up
BATCH_SIZE = 1000


class PurgeConflictError(Exception):
    """The subtree changed while it was being purged: no row was deleted."""


class PurgeStorageError(Exception):
    """The object storage failed: the documents are kept for a retry."""


def _get_subtree(document):
    """
    Return the subtree of a document, itself included, each document flagged
    `blocking` as `blocks_purge` says.

    By path, not `get_descendants()`, which trusts the `numchild` in memory.
    """
    return Document.objects.filter(path__startswith=document.path).annotate(
        blocking=models.ExpressionWrapper(
            blocks_purge(), output_field=models.BooleanField()
        )
    )


def _get_due(queryset, document_id):
    """Return the document if it is past the purge cutoff, None otherwise."""
    document = queryset.filter(
        pk=document_id, deleted_at__lt=get_purge_cutoff()
    ).first()
    if document is None:
        logger.info("Document %s is not to be purged, skipping", document_id)
    return document


def purge_document(document_id):
    """
    Delete for good a document past the purge cutoff, with its whole subtree:
    its content on the collaboration server, then its objects, then its rows.

    A subtree holding a document not past the cutoff (`blocks_purge`) is refused
    with an error log. A `YHubError`, `PurgeStorageError` or `PurgeConflictError`
    leaves the rows for a retry, every step being safe to run twice; the objects
    go before the rows, as nothing would list them afterwards.

    Return the number of documents deleted, 0 when there is nothing to do.
    """
    document = _get_due(Document.objects, document_id)
    if document is None:
        return 0

    erased_ids, keys, blockers = [], set(), []
    for row_id, attachments, blocking in (
        _get_subtree(document)
        .order_by("path")
        .values_list("id", "attachments", "blocking")
    ):
        erased_ids.append(row_id)
        keys.update(attachments or [])
        if blocking:
            blockers.append(row_id)
    # a reorder of the siblings between the two reads moves another subtree
    # to the path read first
    if not erased_ids or erased_ids[0] != document.id:
        raise PurgeConflictError(
            f"The path of document {document_id} changed while it was read"
        )
    if blockers:
        log_blockers(document_id, blockers)
        return 0

    erase_contents(erased_ids, keys)

    with transaction.atomic():
        document = _get_due(Document.objects.select_for_update(), document_id)
        if document is None:
            return 0
        # the paths are read again, as they shift when a sibling is reordered:
        # a document added to the subtree meanwhile would be left behind,
        # without its parent
        subtree_ids = set(
            _get_subtree(document).select_for_update().values_list("id", flat=True)
        )
        if subtree_ids != set(erased_ids):
            raise PurgeConflictError(
                f"The subtree of document {document_id} changed while it was "
                "being erased"
            )
        # by id, as a path may now name another document; and Django's own
        # delete, as treebeard's would lower the parent's `numchild` once more,
        # which counts the live children only
        _total, deleted_by_model = models.QuerySet.delete(
            Document.objects.filter(pk__in=erased_ids)
        )

    deleted = deleted_by_model.get("core.Document", 0)
    logger.info("Purged document %s and its %d descendant(s)", document_id, deleted - 1)
    return deleted


def erase_contents(document_ids, keys):
    """
    Erase for good the content of documents on the collaboration server, then
    their objects: those under their prefix and the given keys
    (`purge_objects`). Every step is safe to run twice.
    """
    service = YHubService()
    for document_id in document_ids:
        service.erase_ydoc(document_id)

    purge_objects(keys, prefixes=[f"{document_id!s}/" for document_id in document_ids])


def log_blockers(document_id, blockers):
    """Report a subtree that cannot be purged, for an operator to sort out."""
    logger.error(
        "Refusing to purge document %s: its subtree holds documents not past "
        "the purge cutoff: %s",
        document_id,
        ", ".join(str(blocker) for blocker in blockers),
    )


def _get_listed_keys(keys):
    """
    Return those of the keys that the attachments of a document not past the
    purge cutoff (`blocks_purge`) list.

    A document past it keeps no object, whether it is purged now, by a task
    running alongside or later: kept for it, an object shared by two documents
    purged at once would be left with nothing listing it.
    """
    listed = set()
    for batch in batched(keys, BATCH_SIZE, strict=False):
        listed.update(
            Document.objects.filter(blocks_purge(), attachments__overlap=list(batch))
            .annotate(key=models.Func(models.F("attachments"), function="unnest"))
            .values_list("key", flat=True)
        )
    return listed & set(keys)


def purge_objects(keys, prefixes):
    """
    Delete every version of the given objects, and of the objects under the
    given prefixes, that no document lists in its attachments, those past the
    purge cutoff aside (`_get_listed_keys`). Raise `PurgeStorageError` if any is
    left.

    The media bucket is versioned: a plain delete would only hide an object
    behind a delete marker.
    """
    s3_client = get_s3_client()
    bucket_name = default_storage.bucket_name

    versions = []
    try:
        paginator = s3_client.get_paginator("list_object_versions")
        lookups = [(prefix, False) for prefix in prefixes]
        lookups += [
            (key, True)
            for key in keys
            if not any(key.startswith(prefix) for prefix in prefixes)
        ]
        for prefix, exact in lookups:
            for page in paginator.paginate(Bucket=bucket_name, Prefix=prefix):
                versions.extend(
                    {"Key": version["Key"], "VersionId": version["VersionId"]}
                    for version in (
                        *page.get("Versions", []),
                        *page.get("DeleteMarkers", []),
                    )
                    # a key is a prefix of the keys that extend it
                    if not exact or version["Key"] == prefix
                )
    except (BotoCoreError, ClientError) as error:
        raise PurgeStorageError("Failed to list the objects to purge") from error

    listed = _get_listed_keys({version["Key"] for version in versions})
    versions = [version for version in versions if version["Key"] not in listed]

    failed = 0
    for batch in batched(versions, BATCH_SIZE, strict=False):
        try:
            response = s3_client.delete_objects(
                Bucket=bucket_name, Delete={"Objects": list(batch), "Quiet": True}
            )
        except (BotoCoreError, ClientError) as error:
            raise PurgeStorageError("Failed to delete the objects to purge") from error
        for error in response.get("Errors", []):
            failed += 1
            logger.warning(
                "Failed to delete object %s (version %s): %s",
                error.get("Key"),
                error.get("VersionId"),
                error.get("Message"),
            )
    if failed:
        raise PurgeStorageError(f"Failed to delete {failed} object version(s)")
