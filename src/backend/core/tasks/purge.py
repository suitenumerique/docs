"""Tasks purging for good the documents deleted long ago."""

from logging import getLogger

from core.services.purge_services import (
    PurgeConflictError,
    PurgeStorageError,
    erase_contents,
    purge_document,
)
from core.services.yhub_services import YHubError

from impress.celery_app import app

logger = getLogger(__name__)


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


@app.task(
    bind=True,
    autoretry_for=(YHubError, PurgeStorageError),
    max_retries=5,
    retry_backoff=60,
    retry_backoff_max=3600,
    retry_jitter=False,
)
def erase_documents(self, document_ids, keys):
    """
    Erase for good the content and the objects of documents whose rows are
    already deleted (`delete_subtrees`).

    A failure of the collaboration server or of the object storage is retried
    with a countdown doubling at each attempt, from a minute up to an hour.
    Nothing lists these documents anymore: once the retries are spent, their
    ids and keys are logged as an error, for an operator to erase them.
    """
    try:
        erase_contents(document_ids, keys)
    except YHubError, PurgeStorageError:
        if self.request.retries >= self.max_retries:
            logger.error(
                "Giving up on erasing documents %s and objects %s after %d attempts",
                ", ".join(document_ids),
                ", ".join(keys),
                self.request.retries + 1,
            )
        raise


@app.task(name="core.tasks.documents.delete_service_documents")
def delete_service_documents(document_ids):
    """
    Erase the documents named by the messages of the task that `erase_documents`
    replaces, queued or retried before the upgrade: a worker drops a message
    for a task it does not know. Remove it in the next release.

    These messages carry no keys: the objects under the prefixes of the
    documents are erased, but not the objects they list under other prefixes.
    """
    erase_documents.delay(document_ids, [])
