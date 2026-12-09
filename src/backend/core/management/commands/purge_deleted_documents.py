"""
Purge for good the documents deleted long ago.

A soft-deleted document leaves the trashbin after TRASHBIN_CUTOFF_DAYS and is
purged PURGE_GRACE_DAYS later: its subtree, its content on the collaboration
server and the objects no other document lists. This command lists those
documents and queues one Celery task per document, its subtree going with it.

Meant to be run on a schedule: a document whose purge failed is still there and
listed by the next run. A document whose subtree holds a document not past the
cutoff, live or deleted later, is refused with an error log. It is not queued
nor counted in the limit, and the documents of its subtree deleted on their own
beforehand are purged without it. It is refused at every run that reaches it,
until an operator sorts it out or that document reaches the cutoff. A run stops
listing once it has queued its limit, and its report then says so. `--dry-run`
without `--limit` lists them all.
"""

import logging
from argparse import ArgumentTypeError

from django.core.management.base import BaseCommand

from core.models import Document
from core.services.purge_services import log_blockers
from core.tasks.purge import purge_deleted_document

logger = logging.getLogger(__name__)


def positive_int(value):
    """Parse a strictly positive integer: a limit of 0 would purge nothing."""
    try:
        number = int(value)
    except ValueError as error:
        raise ArgumentTypeError(f"{value!r} is not an integer") from error
    if number < 1:
        raise ArgumentTypeError(f"{value!r} is not a positive integer")
    return number


class Command(BaseCommand):
    """Queue the purge of the documents past the purge cutoff."""

    help = __doc__

    def add_arguments(self, parser):
        """Define the arguments of the command."""
        parser.add_argument(
            "--dry-run",
            action="store_true",
            default=False,
            help=(
                "List the documents to purge, and those whose purge would be "
                "refused, queue nothing."
            ),
        )
        parser.add_argument(
            "--limit",
            type=positive_int,
            default=None,
            help=(
                "Queue the purge of this many documents at most, so that a "
                "backlog does not crowd the Celery queue: the next run picks "
                "up the rest."
            ),
        )

    def handle(self, *args, **options):
        """List the documents to purge and queue their purge."""
        # listed before anything is queued: a task run inline would delete
        # rows under the cursor
        document_ids, refused = [], []
        stopped = ""
        for document_id, blocker_ids in Document.objects.iter_purge_roots():
            if blocker_ids:
                refused.append((document_id, blocker_ids))
                continue
            document_ids.append(document_id)
            if len(document_ids) == options["limit"]:
                # the documents after the limit are not checked: say so, as
                # their refusals are missing from the count
                stopped = ", stopped at the limit"
                break

        if options["dry_run"]:
            for document_id in document_ids:
                self.stdout.write(str(document_id))
            for document_id, blocker_ids in refused:
                self.stderr.write(
                    f"{document_id!s} refused, its subtree holds documents not "
                    "past the purge cutoff: "
                    f"{', '.join(str(blocker_id) for blocker_id in blocker_ids)}"
                )
            self.stdout.write(
                f"{len(document_ids)} document(s) to purge, "
                f"{len(refused)} refused{stopped}."
            )
            return

        for document_id, blocker_ids in refused:
            log_blockers(document_id, blocker_ids)
        for document_id in document_ids:
            purge_deleted_document.delay(str(document_id))

        logger.info(
            "Queued the purge of %d document(s), %d refused%s",
            len(document_ids),
            len(refused),
            stopped,
        )
        self.stdout.write(
            f"Queued the purge of {len(document_ids)} document(s), "
            f"{len(refused)} refused{stopped}."
        )
