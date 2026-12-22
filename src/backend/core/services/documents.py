"""Document domain services."""

import logging

from django.conf import settings
from django.db import connection, transaction
from django.utils.translation import gettext_lazy as _

import rest_framework as drf

from core import models
from core.services.yhub_services import YHubError, YHubService
from core.tasks.documents import delete_service_documents
from core.utils.treebeard import create_tree_node_with_retry
from core.utils.yjs import extract_attachments_from_update

logger = logging.getLogger(__name__)


def get_copy_title(title):
    """
    Return the title of a copy of a document titled `title`.

    The title of the copy is marked as a copy at its end. If it then exceeds
    the maximum length of a title, the original title is truncated, with an
    ellipsis, so that the copy marker is kept.
    """
    max_length = models.Document._meta.get_field("title").max_length  # noqa: SLF001
    copy_title = _("{title} (copy)").format(title=title)
    excess = len(copy_title) - max_length
    if excess <= 0:
        return copy_title

    ellipsis = "..."
    kept_length = max(len(title) - excess - len(ellipsis), 0)
    truncated_title = f"{title[:kept_length].rstrip()}{ellipsis}"
    return _("{title} (copy)").format(title=truncated_title)[:max_length]


def _get_duplicate_accesses(source, duplicate, user):
    """
    Return the direct accesses of `source`, users' and teams', copied onto
    `duplicate`, except those of `user`. The accesses inherited from the
    ancestors of `source` are not copied.
    """
    accesses = models.DocumentAccess.objects.filter(document=source)
    return [
        models.DocumentAccess(
            document=duplicate,
            user_id=access.user_id,
            team=access.team,
            role=access.role,
        )
        for access in accesses.exclude(user=user)
    ]


def duplicate_document(
    source_document, user, with_descendants=False, with_accesses=False
):
    """
    Duplicate a document, alongside its descendants when requested, including
    accesses when requested.

    Callers must authorize `user` to duplicate `source_document` before calling
    this service. The service does not check access to the source; for YHub
    calls, `user` is used only for attribution.

    It runs in two phases, as the DRF action must keep its transaction short:

    - a first phase replicates the document structure (and that of its
      descendants when `with_descendants` is true) in a transaction making no
      call to the collaboration server, so holding it open stays cheap and its
      rollback on a failure leaves nothing behind anywhere;
    - a second phase seeds each duplicate with the content of its source, out
      of any transaction, since a call to the collaboration server must never
      be made with a transaction held open. A failure removes the duplicates
      and cleans up their YHub rooms, retrying failed room deletions.

    The `with_descendants` option is only honoured when the
    `DUPLICATE_CHILDREN_FEATURE_ENABLED` setting is on.

    Raise RuntimeError if called inside an atomic block.
    Return the root duplicate of the replication.
    """
    if connection.in_atomic_block:
        raise RuntimeError("Document duplication must run outside an atomic block")

    with_descendants = with_descendants and settings.DUPLICATE_CHILDREN_FEATURE_ENABLED

    # First phase: replicate the structure, in a transaction making no call to
    # the collaboration server. It stays short, and its rollback on a failure
    # leaves nothing behind anywhere.
    with transaction.atomic():
        duplicated_document, duplicates = _duplicate_document_structure(
            document_to_duplicate=source_document,
            user=user,
            with_descendants=with_descendants,
            with_accesses=with_accesses,
        )

    # Second phase: seed each duplicate with the content of its source, out of
    # any transaction. A failure triggers cleanup on both sides.
    _duplicate_documents_content(duplicates, user)

    return duplicated_document


def _duplicate_document_structure(
    document_to_duplicate,
    user,
    with_accesses,
    with_descendants,
    new_parent=None,
):
    """
    Replicate a document, and its descendants when requested, in the database
    only: no call to the collaboration server is made here, so the transaction
    wrapping the replication of a whole tree stays short.

    A duplicate is created without its attachments: which ones its content
    refers to is only known once the content is copied, what
    `_duplicate_documents_content` does next. Return the duplicate along with
    the (source, duplicate) pairs of the whole replication for it, in creation
    order.

    Optionally duplicates accesses if `with_accesses` is set to true,
    replicating sub-documents too if `with_descendants` is set to true, in
    which case `with_accesses` is applied to every replicated document.
    """
    user_role = document_to_duplicate.get_role(user)
    is_owner_or_admin = user_role in models.PRIVILEGED_ROLES

    # Duplicate the document instance
    link_kwargs = (
        {
            "link_reach": document_to_duplicate.link_reach,
            "link_role": document_to_duplicate.link_role,
        }
        if with_accesses
        else {}
    )
    if new_parent is None:
        # Only the top duplicate is marked as a copy, at the end of its title
        # so that a leading emoji, used as the document icon, stays first.
        title = (
            get_copy_title(document_to_duplicate.title)
            if document_to_duplicate.title
            else _("Untitled document (copy)")
        )
    else:
        # Descendants keep their title untouched, untitled ones included
        title = document_to_duplicate.title
    # If parent_duplicate is provided we must add the duplicated document as a child.
    # No retry here: the parent was created by this very transaction, nobody
    # else can add children under it, so its child paths cannot collide
    if new_parent is not None:
        duplicated_document = new_parent.add_child(
            title=title,
            attachments=[],
            duplicated_from=document_to_duplicate,
            creator=user,
            **link_kwargs,
        )

        # Handle access duplication for this child
        if with_accesses and is_owner_or_admin:
            models.DocumentAccess.objects.bulk_create(
                _get_duplicate_accesses(
                    document_to_duplicate, duplicated_document, user
                )
            )

    elif (
        not document_to_duplicate.is_root()
        # A sibling copy lands in the parent of its source: a role on the
        # source says nothing about the right to create in that parent.
        and not document_to_duplicate.get_parent()
        .get_abilities(user)
        .get("children_create")
    ):
        duplicated_document = create_tree_node_with_retry(
            lambda: models.Document.add_root(
                creator=user,
                title=title,
                attachments=[],
                duplicated_from=document_to_duplicate,
                **link_kwargs,
            )
        )
        accesses_to_create = [
            models.DocumentAccess(
                document=duplicated_document,
                user=user,
                role=models.RoleChoices.OWNER,
            )
        ]
        # The copy leaves the tree of its source: the direct accesses of
        # the source are the only ones it can keep.
        if with_accesses and is_owner_or_admin:
            accesses_to_create.extend(
                _get_duplicate_accesses(
                    document_to_duplicate, duplicated_document, user
                )
            )
        models.DocumentAccess.objects.bulk_create(accesses_to_create)
    else:
        # Treebeard computes the path of the new sibling from the current
        # last one: two requests creating a node at the same level at the
        # same time compute the same path, the loser retries with a fresh one
        duplicated_document = create_tree_node_with_retry(
            lambda: document_to_duplicate.add_sibling(
                "last-sibling",
                title=title,
                attachments=[],
                duplicated_from=document_to_duplicate,
                creator=user,
                **link_kwargs,
            )
        )

        # Always add the logged-in user as OWNER for root documents
        if document_to_duplicate.is_root():
            accesses_to_create = [
                models.DocumentAccess(
                    document=duplicated_document,
                    user=user,
                    role=models.RoleChoices.OWNER,
                )
            ]

            # If accesses should be duplicated,
            # add other users' accesses as per original document
            if with_accesses and is_owner_or_admin:
                accesses_to_create.extend(
                    _get_duplicate_accesses(
                        document_to_duplicate, duplicated_document, user
                    )
                )

            # Bulk create all the duplicated accesses
            models.DocumentAccess.objects.bulk_create(accesses_to_create)

    duplicates = [(document_to_duplicate, duplicated_document)]

    if with_descendants:
        for child in document_to_duplicate.get_children().filter(
            ancestors_deleted_at__isnull=True
        ):
            # When duplicating descendants, attach duplicates under the
            # duplicated_document. Indexed rather than unpacked: `_` is the
            # gettext alias in this scope, binding anything to it here makes
            # every `_()` above raise UnboundLocalError.
            children_duplicates = _duplicate_document_structure(
                document_to_duplicate=child,
                user=user,
                with_accesses=with_accesses,
                with_descendants=with_descendants,
                new_parent=duplicated_document,
            )[1]
            duplicates += children_duplicates

    return duplicated_document, duplicates


def _duplicate_documents_content(duplicates, user):
    """
    Seed each duplicated document with the content of its source.

    `duplicates` holds the (source, duplicate) pairs of a duplication in
    creation order, the duplicate of the root first. It runs once the
    transaction that created the duplicates is committed, so no call to the
    collaboration server is ever made with a transaction held open.

    A failure undoes the whole duplication: what was seeded on the
    collaboration server is deleted, with failed deletions queued for retry,
    and the duplicates are removed from the database.
    """
    service = YHubService(user=user)
    seeded = []
    try:
        for source, duplicated in duplicates:
            try:
                update = service.get_ydoc(source)
            except YHubError as err:
                logger.error(
                    "could not fetch the content of document %s with error: %s",
                    source.id,
                    err,
                )
                raise drf.exceptions.APIException(
                    "Failed to fetch the document content"
                ) from err

            if not update:
                continue

            seeded.append(duplicated)
            try:
                service.create_ydoc(duplicated, update)
            except YHubError as err:
                # 409 included: the duplicate was created moments ago with
                # a fresh id, content on the collaboration server for it
                # is not a state this flow can reach — a 409 says content
                # exists, nothing about it being the source's, and a 201
                # served on top of unknown content would be a lie.
                # Whatever it is, it undoes the duplication.
                logger.error(
                    "could not copy the content into document %s with error: %s",
                    duplicated.id,
                    err,
                )
                raise drf.exceptions.APIException(
                    "Failed to duplicate the document content"
                ) from err

            # The attachments the content refers to are the ones the
            # duplicate allows a cross-access to
            extracted_attachments = set(extract_attachments_from_update(update))
            duplicated.attachments = list(
                extracted_attachments & set(source.attachments)
            )

        models.Document.objects.bulk_update(seeded, ["attachments"])
    except Exception:
        # a saga must compensate on any failure, expected or not: whatever
        # escapes the seeding of a subtree undoes the whole duplication
        _compensate_duplication(service, seeded, duplicates[0][1])
        raise


def _compensate_duplication(service, seeded, duplicated_root):
    """
    Undo a failed duplication.

    Try to delete the seeded rooms before removing the duplicate documents.
    Queue failed room deletions for retry by ID after database cleanup.
    """
    failed_room_ids = []
    for document in seeded:
        try:
            service.delete_ydoc(document)
        except YHubError:
            failed_room_ids.append(str(document.id))
            logger.exception(
                "could not delete the content of duplicated document %s "
                "from the collaboration server",
                document.id,
            )

    duplicated_root.delete()

    if failed_room_ids:
        try:
            delete_service_documents.delay(failed_room_ids)
        except Exception:  # pylint: disable=broad-exception-caught
            logger.exception(
                "Could not queue deletion of YHub rooms %s", failed_room_ids
            )
