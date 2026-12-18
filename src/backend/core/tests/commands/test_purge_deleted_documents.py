"""Unit tests for the `purge_deleted_documents` command."""

from io import StringIO
from unittest import mock

from django.core.management import CommandError, call_command

import pytest

from core import factories, models
from core.services.yhub_services import YHubService
from core.tasks.purge import purge_deleted_document
from core.tests.utils.purge import days_ago, make_live

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("purge_cutoffs")]


@pytest.fixture(name="documents")
def documents_fixture():
    """Documents on either side of the purge cutoff, by path."""
    factories.DocumentFactory()
    factories.DocumentFactory(deleted_at=days_ago(36))
    first = factories.DocumentFactory(deleted_at=days_ago(38))
    factories.DocumentFactory(parent=first)
    second = factories.DocumentFactory(deleted_at=days_ago(100))
    third = factories.DocumentFactory(deleted_at=days_ago(40))
    return [first, second, third]


def run_command(*args, **kwargs):
    """Run the command and return what it wrote on its standard output."""
    stdout = StringIO()
    call_command("purge_deleted_documents", *args, stdout=stdout, **kwargs)
    return stdout.getvalue()


def test_commands_purge_deleted_documents(documents):
    """One purge should be queued per document past the cutoff."""
    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command()

    assert mock_delay.call_args_list == [
        mock.call(str(document.id)) for document in documents
    ]
    assert "Queued the purge of 3 document(s), 0 refused." in output


def test_commands_purge_deleted_documents_limit(documents):
    """
    No more purges than the limit should be queued, and the report should say
    that the documents after the limit were not checked.
    """
    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--limit", "2")

    assert mock_delay.call_args_list == [
        mock.call(str(document.id)) for document in documents[:2]
    ]
    assert (
        "Queued the purge of 2 document(s), 0 refused, stopped at the limit." in output
    )


def test_commands_purge_deleted_documents_limit_not_reached(documents):
    """A limit above the number of documents should not mark the report."""
    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--limit", "4")

    assert mock_delay.call_count == len(documents)
    assert output == "Queued the purge of 3 document(s), 0 refused.\n"


def test_commands_purge_deleted_documents_limit_hides_refused(documents):
    """
    A document refused after the limit is not checked: the report should say
    that the run stopped at the limit, and a run without a limit should count
    the refused document.
    """
    first, second, third = documents
    live = factories.DocumentFactory(parent=third)
    make_live(live)

    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--limit", "2")

    assert mock_delay.call_args_list == [
        mock.call(str(first.id)),
        mock.call(str(second.id)),
    ]
    assert output == (
        "Queued the purge of 2 document(s), 0 refused, stopped at the limit.\n"
    )

    with mock.patch.object(purge_deleted_document, "delay"):
        output = run_command()

    assert output == "Queued the purge of 2 document(s), 1 refused.\n"


def test_commands_purge_deleted_documents_refused(documents, caplog):
    """
    A document whose subtree holds a document not past the cutoff should be
    refused with an error log, not queued nor counted in the limit, and the
    documents of its subtree deleted on their own before it queued.
    """
    first, second, third = documents
    live = factories.DocumentFactory(parent=first)
    make_live(live)
    nested = factories.DocumentFactory(parent=first, deleted_at=days_ago(40))

    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--limit", "2")

    assert mock_delay.call_args_list == [
        mock.call(str(nested.id)),
        mock.call(str(second.id)),
    ]
    assert (
        "Queued the purge of 2 document(s), 1 refused, stopped at the limit." in output
    )
    assert (
        f"Refusing to purge document {first.id!s}: its subtree holds documents "
        f"not past the purge cutoff: {live.id!s}"
    ) in caplog.text

    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        run_command()

    assert mock_delay.call_args_list == [
        mock.call(str(document.id)) for document in (nested, second, third)
    ]


@pytest.mark.parametrize("limit", ["0", "-1", "ten", "1.5"])
def test_commands_purge_deleted_documents_limit_invalid(
    documents,  # pylint: disable=unused-argument
    limit,
):
    """A limit that is not a positive integer should be refused."""
    with (
        mock.patch.object(purge_deleted_document, "delay") as mock_delay,
        pytest.raises(CommandError, match="--limit"),
    ):
        run_command("--limit", limit)

    mock_delay.assert_not_called()


def test_commands_purge_deleted_documents_dry_run(documents):
    """A dry run should list the documents to purge and queue nothing."""
    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--dry-run")

    mock_delay.assert_not_called()
    assert output.splitlines() == [
        *(str(document.id) for document in documents),
        "3 document(s) to purge, 0 refused.",
    ]


def test_commands_purge_deleted_documents_dry_run_limit(documents):
    """A dry run stopped by the limit should say so in its report."""
    first, second, _third = documents

    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--dry-run", "--limit", "2")

    mock_delay.assert_not_called()
    assert output.splitlines() == [
        str(first.id),
        str(second.id),
        "2 document(s) to purge, 0 refused, stopped at the limit.",
    ]


def test_commands_purge_deleted_documents_dry_run_refused(documents):
    """
    A dry run should tell apart the documents whose subtree holds a document
    not past the purge cutoff: their purge would be refused.
    """
    first, second, third = documents
    live = factories.DocumentFactory(parent=second)
    make_live(live)
    stderr = StringIO()

    with mock.patch.object(purge_deleted_document, "delay") as mock_delay:
        output = run_command("--dry-run", stderr=stderr)

    mock_delay.assert_not_called()
    assert output.splitlines() == [
        str(first.id),
        str(third.id),
        "2 document(s) to purge, 1 refused.",
    ]
    assert stderr.getvalue() == (
        f"{second.id!s} refused, its subtree holds documents not past the "
        f"purge cutoff: {live.id!s}\n"
    )


def test_commands_purge_deleted_documents_purges(documents):
    """The documents past the cutoff should be gone once the tasks have run."""
    with mock.patch.object(YHubService, "erase_ydoc"):
        run_command()

    assert models.Document.objects.count() == 2
    assert not models.Document.objects.filter(
        pk__in=[document.pk for document in documents]
    ).exists()


def test_commands_purge_deleted_documents_nothing_to_purge():
    """Nothing to purge should be said as such."""
    factories.DocumentFactory()

    assert run_command() == "Queued the purge of 0 document(s), 0 refused.\n"
