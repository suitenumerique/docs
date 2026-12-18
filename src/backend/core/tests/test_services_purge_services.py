"""Tests for the purge for good of the documents deleted long ago."""

from unittest import mock
from uuid import uuid4

from django.core.files.storage import default_storage

import pytest
from botocore.exceptions import ClientError

from core import factories, models
from core.services import purge_services
from core.services.yhub_services import APIError, YHubService
from core.tests.utils.purge import days_ago, make_live, soft_delete

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("purge_cutoffs")]


@pytest.fixture(name="erase_ydoc")
def erase_ydoc_fixture():
    """Fake the erasure of the documents on the collaboration server."""
    with mock.patch.object(YHubService, "erase_ydoc") as erase_ydoc:
        yield erase_ydoc


def put_object(key, versions=1):
    """Write an object in the media bucket, as many times as versions asked."""
    for version in range(versions):
        default_storage.connection.meta.client.put_object(
            Bucket=default_storage.bucket_name, Key=key, Body=f"v{version}".encode()
        )


def object_versions(key):
    """Return the versions and delete markers stored for exactly this key."""
    response = default_storage.connection.meta.client.list_object_versions(
        Bucket=default_storage.bucket_name, Prefix=key
    )
    return [
        version
        for version in (
            *response.get("Versions", []),
            *response.get("DeleteMarkers", []),
        )
        if version["Key"] == key
    ]


def attachment_key(document):
    """Return a fresh attachment key under the prefix of a document."""
    return f"{document.id!s}/attachments/{uuid4()!s}.png"


def test_services_purge_document_subtree(erase_ydoc):
    """
    The document and its whole subtree should be erased on the collaboration
    server, then deleted with what cascades from them.
    """
    other = factories.DocumentFactory()
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    child = factories.DocumentFactory(parent=document, users=[factories.UserFactory()])
    grandchild = factories.DocumentFactory(parent=child)
    # deleted on its own before its ancestor
    deleted_child = factories.DocumentFactory(parent=document, deleted_at=days_ago(40))
    factories.UserDocumentAccessFactory(document=document)

    assert purge_services.purge_document(document.id) == 4

    assert [call.args for call in erase_ydoc.call_args_list] == [
        (doc.id,) for doc in (document, child, grandchild, deleted_child)
    ]
    assert list(models.Document.objects.all()) == [other]
    assert not models.DocumentAccess.objects.filter(
        document_id__in=[document.id, child.id]
    ).exists()


def test_services_purge_document_parent_drifted(
    erase_ydoc,  # pylint: disable=unused-argument
):
    """
    A parent still counting its purged child, as soft deletions before 2.5.0
    left it, should accept a new child.
    """
    parent = factories.DocumentFactory()
    document = factories.DocumentFactory(parent=parent, deleted_at=days_ago(38))
    models.Document.objects.filter(pk=parent.pk).update(numchild=1)

    purge_services.purge_document(document.id)

    parent.refresh_from_db()
    new = parent.add_child(instance=models.Document(title="new"))
    assert new.get_parent() == parent


@pytest.mark.parametrize(
    "deleted_at",
    [None, days_ago(1), days_ago(36)],
    ids=["live", "in the trashbin", "in the grace period"],
)
def test_services_purge_document_not_due(erase_ydoc, deleted_at):
    """A document that is not past the purge cutoff should be left alone."""
    document = factories.DocumentFactory(deleted_at=deleted_at)

    assert purge_services.purge_document(document.id) == 0

    erase_ydoc.assert_not_called()
    assert models.Document.objects.filter(pk=document.pk).exists()


def test_services_purge_document_missing(erase_ydoc):
    """A document purged already should be nothing to do."""
    assert purge_services.purge_document(uuid4()) == 0

    erase_ydoc.assert_not_called()


def test_services_purge_document_collaboration_server_fails(erase_ydoc):
    """
    If the collaboration server cannot erase a document, nothing should be
    deleted: the next purge lists the document again.
    """
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    child = factories.DocumentFactory(parent=document)
    erase_ydoc.side_effect = [None, APIError("unavailable", status_code=503)]

    with pytest.raises(APIError):
        purge_services.purge_document(document.id)

    assert models.Document.objects.filter(pk__in=[document.pk, child.pk]).count() == 2


def test_services_purge_document_refused_live_descendant(erase_ydoc, caplog):
    """
    A subtree holding a live document should be refused, and nothing erased nor
    deleted: the soft deletion missed it, it was never in the trashbin.
    """
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    child = factories.DocumentFactory(parent=document)
    live = factories.DocumentFactory(parent=document)
    # under a deleted document of the subtree
    deep_live = factories.DocumentFactory(parent=child)
    make_live(live)
    make_live(deep_live)

    assert purge_services.purge_document(document.id) == 0

    erase_ydoc.assert_not_called()
    assert models.Document.objects.count() == 4
    assert (
        f"Refusing to purge document {document.id!s}: its subtree holds documents "
        f"not past the purge cutoff: {deep_live.id!s}, {live.id!s}"
    ) in caplog.text
    assert [record.levelname for record in caplog.records] == ["ERROR"]


def test_services_purge_document_refused_deleted_later(erase_ydoc):
    """
    A subtree holding a document deleted after it should be refused while that
    one has time left in the trashbin or the grace period, and purged with it
    once that one is past the cutoff too.
    """
    document = factories.DocumentFactory(deleted_at=days_ago(60))
    child = factories.DocumentFactory(parent=document, deleted_at=days_ago(36))

    assert purge_services.purge_document(document.id) == 0

    erase_ydoc.assert_not_called()
    assert models.Document.objects.count() == 2

    deleted_at = days_ago(38)
    models.Document.objects.filter(pk=child.pk).update(
        deleted_at=deleted_at, ancestors_deleted_at=deleted_at
    )

    assert purge_services.purge_document(document.id) == 2


def test_services_purge_document_subtree_grows(erase_ydoc):
    """
    A document appearing in the subtree while it is erased should stop the
    purge before anything is deleted, for a retry.
    """
    document = factories.DocumentFactory(deleted_at=days_ago(38))

    def add_child(_document_id):
        if not erase_ydoc.call_args_list[1:]:
            factories.DocumentFactory(parent=document)

    erase_ydoc.side_effect = add_child

    with pytest.raises(purge_services.PurgeConflictError):
        purge_services.purge_document(document.id)

    assert models.Document.objects.count() == 2


def test_services_purge_document_siblings_reordered(erase_ydoc):
    """
    Reordering the siblings while the subtree is erased shifts its path: the
    documents now at the old path should be left alone.
    """
    parent = factories.DocumentFactory()
    first = factories.DocumentFactory(parent=parent)
    first_child = factories.DocumentFactory(parent=first)
    document = factories.DocumentFactory(parent=parent)
    factories.DocumentFactory(parent=document)
    last = factories.DocumentFactory(parent=parent)
    soft_delete(document, days=38)

    def move_last_first(_document_id):
        if not erase_ydoc.call_args_list[1:]:
            models.Document.objects.get(pk=last.pk).move(
                models.Document.objects.get(pk=parent.pk), pos="first-child"
            )

    erase_ydoc.side_effect = move_last_first

    assert purge_services.purge_document(document.id) == 2

    assert set(models.Document.objects.values_list("pk", flat=True)) == {
        parent.pk,
        first.pk,
        first_child.pk,
        last.pk,
    }


@pytest.mark.parametrize("sibling_due", [False, True], ids=["live", "due"])
def test_services_purge_document_path_shifted_before_read(erase_ydoc, sibling_due):
    """
    A reorder of the siblings between the reads of the document and of its
    subtree should stop the purge before anything is erased: the path read
    first names a sibling by then.
    """
    parent = factories.DocumentFactory()
    first = factories.DocumentFactory(parent=parent)
    factories.DocumentFactory(parent=first)
    document = factories.DocumentFactory(parent=parent)
    last = factories.DocumentFactory(parent=parent)
    soft_delete(document, days=38)
    if sibling_due:
        soft_delete(first, days=40)

    get_due = purge_services._get_due  # pylint: disable=protected-access

    def get_due_then_reorder(queryset, document_id):
        found = get_due(queryset, document_id)
        models.Document.objects.get(pk=last.pk).move(
            models.Document.objects.get(pk=parent.pk), pos="first-child"
        )
        return found

    with (
        mock.patch.object(purge_services, "_get_due", get_due_then_reorder),
        pytest.raises(purge_services.PurgeConflictError),
    ):
        purge_services.purge_document(document.id)

    erase_ydoc.assert_not_called()
    assert models.Document.objects.count() == 5


@pytest.mark.parametrize("insert", ["add_child", "first-child", "last-child"], ids=str)
def test_services_purge_document_parent_read_before(
    erase_ydoc,  # pylint: disable=unused-argument
    insert,
):
    """
    A parent read before the purge of its last child, as a request creating a
    child reads it before converting a file, should still take a new child.
    """
    parent = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=parent)
    soft_delete(child, days=38)
    read_before = models.Document.objects.get(pk=parent.pk)

    assert purge_services.purge_document(child.id) == 1

    if insert == "add_child":
        new = read_before.add_child(instance=models.Document(title="new"))
    else:
        new = factories.DocumentFactory()
        new.move(read_before, pos=insert)
        new.refresh_from_db()
    assert new.get_parent() == parent


@pytest.mark.parametrize("insert", ["add_child", "first-child", "last-child"], ids=str)
def test_services_purge_document_parent_with_child_in_trashbin(insert):
    """
    A parent whose only child is in the trashbin has no live child left, but
    that child keeps its path: a new child should be placed next to it.
    """
    parent = factories.DocumentFactory()
    child = factories.DocumentFactory(parent=parent)
    child.soft_delete()
    parent.refresh_from_db()
    assert parent.numchild == 0

    if insert == "add_child":
        new = parent.add_child(instance=models.Document(title="new"))
    else:
        new = factories.DocumentFactory()
        new.move(parent, pos=insert)
        new.refresh_from_db()

    # a first child shifts the paths of its siblings
    child.refresh_from_db()
    assert new.get_parent() == child.get_parent() == parent
    assert new.path != child.path
    assert models.Document.objects.filter(path__startswith=parent.path).count() == 3
    assert child.deleted_at is not None


def test_services_purge_document_parent_left_stale(
    erase_ydoc,  # pylint: disable=unused-argument
):
    """
    A parent whose counts were left saying it has deleted children, the purge
    stopping before it recounts them, should still take a new child.
    """
    parent = factories.DocumentFactory()
    models.Document.objects.filter(pk=parent.pk).update(has_deleted_children=True)
    parent.refresh_from_db()

    new = parent.add_child(instance=models.Document(title="new"))

    assert new.get_parent() == parent


def test_services_purge_document_gone_meanwhile(erase_ydoc):
    """A document purged by another run meanwhile should be nothing to do."""
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    erase_ydoc.side_effect = lambda _id: models.Document.objects.filter(
        pk=document.pk
    ).delete()

    assert purge_services.purge_document(document.id) == 0


def test_services_purge_document_objects(
    erase_ydoc,  # pylint: disable=unused-argument
):
    """
    Every version of the objects of the purged documents should be deleted,
    unless a remaining document lists them in its attachments.
    """
    live = factories.DocumentFactory()
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    child = factories.DocumentFactory(parent=document)

    unused = attachment_key(document)
    child_unused = attachment_key(child)
    duplicated = attachment_key(document)
    copied_from_live = attachment_key(live)
    # listed by a document outside the subtree, past the purge cutoff too
    shared_with_due = attachment_key(document)
    # listed by documents that can still be restored, or recovered by hand
    shared_with_trashbin = attachment_key(document)
    shared_with_grace = attachment_key(document)
    from_elsewhere = f"{uuid4()!s}/attachments/{uuid4()!s}.png"
    # not listed by anyone, but outside the subtree
    extends_from_elsewhere = f"{from_elsewhere}.bak"
    # under the prefix of the document, listed by no document
    orphan = attachment_key(document)
    # deleted before the purge: only versions and a delete marker are left
    deleted_before = attachment_key(document)
    for key in (
        unused,
        child_unused,
        duplicated,
        copied_from_live,
        shared_with_due,
        shared_with_trashbin,
        shared_with_grace,
        from_elsewhere,
        deleted_before,
        extends_from_elsewhere,
        orphan,
        document.file_key,
    ):
        put_object(key, versions=2)
    default_storage.connection.meta.client.delete_object(
        Bucket=default_storage.bucket_name, Key=deleted_before
    )
    assert len(object_versions(deleted_before)) == 3

    models.Document.objects.filter(pk=document.pk).update(
        attachments=[
            unused,
            duplicated,
            copied_from_live,
            shared_with_due,
            shared_with_trashbin,
            shared_with_grace,
            from_elsewhere,
        ]
    )
    models.Document.objects.filter(pk=child.pk).update(attachments=[child_unused])
    models.Document.objects.filter(pk=live.pk).update(attachments=[copied_from_live])
    duplicate = factories.DocumentFactory(
        duplicated_from=document, attachments=[duplicated]
    )
    factories.DocumentFactory(deleted_at=days_ago(40), attachments=[shared_with_due])
    factories.DocumentFactory(
        deleted_at=days_ago(2), attachments=[shared_with_trashbin]
    )
    factories.DocumentFactory(deleted_at=days_ago(36), attachments=[shared_with_grace])

    purge_services.purge_document(document.id)

    for key in (
        unused,
        child_unused,
        shared_with_due,
        from_elsewhere,
        orphan,
        deleted_before,
        document.file_key,
    ):
        assert object_versions(key) == [], key
    for key in (
        duplicated,
        copied_from_live,
        shared_with_trashbin,
        shared_with_grace,
        extends_from_elsewhere,
    ):
        assert len(object_versions(key)) == 2, key

    duplicate.refresh_from_db()
    assert duplicate.duplicated_from is None


def test_services_purge_document_objects_in_batches(
    erase_ydoc,  # pylint: disable=unused-argument
):
    """
    Objects past one batch should all be looked up and deleted, a batch at a
    time, those a remaining document lists kept.
    """
    live = factories.DocumentFactory()
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    keys = [attachment_key(document) for _ in range(3)]
    for key in keys:
        put_object(key, versions=2)
    models.Document.objects.filter(pk=live.pk).update(attachments=[keys[2]])
    s3_client = mock.Mock(wraps=purge_services.get_s3_client())

    with (
        mock.patch.object(purge_services, "BATCH_SIZE", 2),
        mock.patch.object(purge_services, "get_s3_client", return_value=s3_client),
    ):
        purge_services.purge_document(document.id)

    for key in keys[:2]:
        assert object_versions(key) == [], key
    assert len(object_versions(keys[2])) == 2
    # 4 versions to delete, 2 per call
    assert s3_client.delete_objects.call_count == 2


def s3_error(operation):
    """Return the error the object storage answers when it is unavailable."""
    return ClientError({"Error": {"Code": "500", "Message": "unavailable"}}, operation)


@pytest.mark.parametrize("failing", ["list", "delete"])
def test_services_purge_document_object_storage_fails(erase_ydoc, failing):
    """
    A failure of the object storage should keep the documents for a retry:
    once they are gone, nothing would list their objects anymore.
    """
    document = factories.DocumentFactory(deleted_at=days_ago(38))
    s3_client = mock.Mock()
    paginate = s3_client.get_paginator.return_value.paginate
    if failing == "list":
        paginate.side_effect = s3_error("ListObjectVersions")
    else:
        paginate.return_value = [
            {"Versions": [{"Key": f"{document.id!s}/file", "VersionId": "v1"}]}
        ]
        s3_client.delete_objects.side_effect = s3_error("DeleteObjects")

    with (
        mock.patch.object(purge_services, "get_s3_client", return_value=s3_client),
        pytest.raises(purge_services.PurgeStorageError),
    ):
        purge_services.purge_document(document.id)

    erase_ydoc.assert_called_once_with(document.id)
    assert models.Document.objects.filter(pk=document.pk).exists()


def test_services_purge_objects_delete_errors(caplog):
    """
    The objects the storage could not delete should be logged one by one, and
    the purge failed.
    """
    key = f"{uuid4()!s}/attachments/{uuid4()!s}.png"
    s3_client = mock.Mock()
    s3_client.get_paginator.return_value.paginate.return_value = [
        {"Versions": [{"Key": key, "VersionId": "v1"}]}
    ]
    s3_client.delete_objects.return_value = {
        "Errors": [{"Key": key, "VersionId": "v1", "Message": "Access Denied"}]
    }

    with (
        mock.patch.object(purge_services, "get_s3_client", return_value=s3_client),
        pytest.raises(
            purge_services.PurgeStorageError, match="Failed to delete 1 object"
        ),
    ):
        purge_services.purge_objects({key}, [])

    assert f"Failed to delete object {key} (version v1): Access Denied" in caplog.text


def test_services_erase_contents(erase_ydoc):
    """
    The documents should be erased on the collaboration server by id, then
    the objects under their prefix and the keys given, unless a remaining
    document lists them.
    """
    first_id, second_id = str(uuid4()), str(uuid4())
    live = factories.DocumentFactory()
    under_first = f"{first_id}/attachments/{uuid4()!s}.png"
    legacy_content = f"{second_id}/file"
    from_elsewhere = f"{uuid4()!s}/attachments/{uuid4()!s}.png"
    listed_by_live = f"{first_id}/attachments/{uuid4()!s}.png"
    not_given = attachment_key(live)
    for key in (under_first, legacy_content, from_elsewhere, listed_by_live, not_given):
        put_object(key, versions=2)
    models.Document.objects.filter(pk=live.pk).update(attachments=[listed_by_live])

    purge_services.erase_contents([first_id, second_id], [from_elsewhere])

    assert erase_ydoc.call_args_list == [mock.call(first_id), mock.call(second_id)]
    for key in (under_first, legacy_content, from_elsewhere):
        assert object_versions(key) == [], key
    for key in (listed_by_live, not_given):
        assert len(object_versions(key)) == 2, key


def test_services_erase_contents_collaboration_server_fails(erase_ydoc):
    """A failure of the collaboration server should leave the objects alone."""
    document_id = str(uuid4())
    key = f"{document_id}/attachments/{uuid4()!s}.png"
    put_object(key)
    erase_ydoc.side_effect = APIError("yhub is down")

    with pytest.raises(APIError):
        purge_services.erase_contents([document_id], [])

    assert len(object_versions(key)) == 1
