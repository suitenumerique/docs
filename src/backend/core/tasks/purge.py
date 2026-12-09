"""Tasks purging for good the documents deleted long ago."""

from core.services.purge_services import (
    PurgeConflictError,
    PurgeStorageError,
    purge_document,
)
from core.services.yhub_services import YHubError

from impress.celery_app import app


@app.task(
    autoretry_for=(YHubError, PurgeConflictError, PurgeStorageError),
    max_retries=5,
    retry_backoff=60,
    retry_backoff_max=3600,
    retry_jitter=False,
)
def purge_deleted_document(document_id):
    """
    Purge for good a document past the purge cutoff, with its subtree.

    A failure of the collaboration server or of the object storage, or a
    subtree changing while it is erased, deletes no row: it is retried with a
    countdown doubling at each attempt, from a minute up to an hour. Once the
    retries are spent the task fails and the document is left as it is: the
    next run of `purge_deleted_documents` lists it again.
    """
    purge_document(document_id)
