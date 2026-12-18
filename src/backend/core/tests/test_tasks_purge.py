"""Tests for the `purge_deleted_document` and `erase_documents` Celery tasks."""

from unittest import mock

import pytest
from celery.exceptions import Retry

from core import factories, models
from core.services.purge_services import PurgeConflictError, PurgeStorageError
from core.services.yhub_services import ServiceUnavailableError, YHubService
from core.tasks.purge import (
    delete_service_documents,
    erase_documents,
    purge_deleted_document,
)
from core.tests.utils.purge import days_ago

pytestmark = pytest.mark.django_db


@pytest.mark.usefixtures("purge_cutoffs")
def test_purge_deleted_document():
    """The task should purge a document past the purge cutoff."""
    document = factories.DocumentFactory(deleted_at=days_ago(38))

    with mock.patch.object(YHubService, "erase_ydoc") as erase_ydoc:
        result = purge_deleted_document.apply(args=[document.id])

    assert result.successful()
    erase_ydoc.assert_called_once_with(document.id)
    assert not models.Document.objects.filter(pk=document.pk).exists()


@pytest.mark.parametrize(
    "error",
    [
        ServiceUnavailableError("yhub is down"),
        PurgeConflictError("the subtree changed"),
        PurgeStorageError("the object storage is down"),
    ],
    ids=["collaboration server", "subtree changed", "object storage"],
)
@pytest.mark.parametrize(
    ("retries", "countdown"), [(0, 60), (3, 480), (10, 3600)], ids=str
)
@mock.patch("core.tasks.purge.purge_document")
def test_purge_deleted_document_retries(mock_purge, error, retries, countdown):
    """
    A failure of the collaboration server or of the object storage, or a
    subtree changing while it is erased, should be retried later, each attempt
    waiting twice as long as the one before, up to an hour.
    """
    mock_purge.side_effect = error

    with mock.patch.object(
        purge_deleted_document, "retry", side_effect=Retry()
    ) as mock_retry:
        purge_deleted_document.apply(args=["document-id"], retries=retries)

    mock_retry.assert_called_once_with(exc=error, countdown=countdown)


@mock.patch("core.tasks.purge.purge_document")
def test_purge_deleted_document_gives_up_after_the_retries(mock_purge):
    """Once the retries are spent, the task fails, the document left as it is."""
    error = ServiceUnavailableError("yhub is down")
    mock_purge.side_effect = error

    result = purge_deleted_document.apply(args=["document-id"], retries=5)

    assert result.failed()
    assert result.result is error


@mock.patch("core.tasks.purge.purge_document")
def test_purge_deleted_document_no_retry_when_done(mock_purge):
    """Nothing to retry when the purge went through."""
    with mock.patch.object(purge_deleted_document, "retry") as mock_retry:
        result = purge_deleted_document.apply(args=["document-id"])

    assert result.successful()
    mock_purge.assert_called_once_with("document-id")
    mock_retry.assert_not_called()


@mock.patch("core.tasks.purge.erase_contents")
def test_erase_documents(mock_erase):
    """The task should erase the content and the objects of the documents."""
    with mock.patch.object(erase_documents, "retry") as mock_retry:
        result = erase_documents.apply(args=[["first-id", "second-id"], ["key"]])

    assert result.successful()
    mock_erase.assert_called_once_with(["first-id", "second-id"], ["key"])
    mock_retry.assert_not_called()


@pytest.mark.parametrize(
    "error",
    [
        ServiceUnavailableError("yhub is down"),
        PurgeStorageError("the object storage is down"),
    ],
    ids=["collaboration server", "object storage"],
)
@pytest.mark.parametrize(
    ("retries", "countdown"), [(0, 60), (3, 480), (4, 960)], ids=str
)
@mock.patch("core.tasks.purge.erase_contents")
def test_erase_documents_retries(mock_erase, error, retries, countdown, caplog):
    """
    A failure of the collaboration server or of the object storage should be
    retried later, each attempt waiting twice as long as the one before.
    """
    mock_erase.side_effect = error

    with mock.patch.object(erase_documents, "retry", side_effect=Retry()) as mock_retry:
        erase_documents.apply(args=[["document-id"], []], retries=retries)

    mock_retry.assert_called_once_with(exc=error, countdown=countdown)
    assert "Giving up" not in caplog.text


@mock.patch("core.tasks.purge.erase_contents")
def test_erase_documents_gives_up_after_the_retries(mock_erase, caplog):
    """
    Once the retries are spent, the task fails and logs the ids and the keys:
    nothing else holds them.
    """
    error = ServiceUnavailableError("yhub is down")
    mock_erase.side_effect = error

    result = erase_documents.apply(
        args=[["first-id", "second-id"], ["first-key", "second-key"]], retries=5
    )

    assert result.failed()
    assert result.result is error
    assert (
        "Giving up on erasing documents first-id, second-id and objects "
        "first-key, second-key after 6 attempts"
    ) in caplog.text


def test_delete_service_documents_queued_before_the_upgrade(mock_erase_documents):
    """
    A message of the task replaced by `erase_documents` should still be taken,
    under its old name, and erase the documents it names.
    """
    assert delete_service_documents.name == (
        "core.tasks.documents.delete_service_documents"
    )

    result = delete_service_documents.apply(args=[["first-id", "second-id"]])

    assert result.successful()
    mock_erase_documents.assert_called_once_with(["first-id", "second-id"], [])
