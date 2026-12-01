"""
Unit tests for the UserReconciliationCsvImport model
"""

import uuid
from pathlib import Path
from unittest import mock

from django.core import mail
from django.core.cache import cache
from django.core.files.base import ContentFile

import pytest

from core import factories, models
from core.admin import process_reconciliation
from core.tasks.user_reconciliation import user_reconciliation_csv_import_job
from core.utils.users import get_users_sharing_documents_with_cache_key

pytestmark = pytest.mark.django_db


@pytest.fixture(name="import_example_csv_basic")
def fixture_import_example_csv_basic():
    """
    Import an example CSV file for user reconciliation
    and return the created import object.
    """
    # Create users referenced in the CSV
    for i in range(40, 50):
        factories.UserFactory(email=f"user.test{i}@example.com")

    example_csv_path = Path(__file__).parent / "data/example_reconciliation_basic.csv"
    with open(example_csv_path, "rb") as f:
        csv_file = ContentFile(f.read(), name="example_reconciliation_basic.csv")
    csv_import = models.UserReconciliationCsvImport(file=csv_file)
    csv_import.save()

    return csv_import


@pytest.fixture(name="import_example_csv_grist_form")
def fixture_import_example_csv_grist_form():
    """
    Import an example CSV file for user reconciliation
    and return the created import object.
    """
    # Create users referenced in the CSV
    for i in range(10, 40):
        factories.UserFactory(email=f"user.test{i}@example.com")

    example_csv_path = (
        Path(__file__).parent / "data/example_reconciliation_grist_form.csv"
    )
    with open(example_csv_path, "rb") as f:
        csv_file = ContentFile(f.read(), name="example_reconciliation_grist_form.csv")
    csv_import = models.UserReconciliationCsvImport(file=csv_file)
    csv_import.save()

    return csv_import


def test_user_reconciliation_csv_import_entry_is_created(import_example_csv_basic):
    """Test that a UserReconciliationCsvImport entry is created correctly."""
    assert import_example_csv_basic.status == "pending"
    assert import_example_csv_basic.file.name.endswith(
        "example_reconciliation_basic.csv"
    )


def test_user_reconciliation_csv_import_entry_is_created_grist_form(
    import_example_csv_grist_form,
):
    """Test that a UserReconciliationCsvImport entry is created correctly."""
    assert import_example_csv_grist_form.status == "pending"
    assert import_example_csv_grist_form.file.name.endswith(
        "example_reconciliation_grist_form.csv"
    )


def test_incorrect_csv_format_handling():
    """Test that an incorrectly formatted CSV file is handled gracefully."""
    example_csv_path = (
        Path(__file__).parent / "data/example_reconciliation_missing_column.csv"
    )
    with open(example_csv_path, "rb") as f:
        csv_file = ContentFile(
            f.read(), name="example_reconciliation_missing_column.csv"
        )
    csv_import = models.UserReconciliationCsvImport(file=csv_file)
    csv_import.save()

    assert csv_import.status == "pending"

    user_reconciliation_csv_import_job(csv_import.id)
    csv_import.refresh_from_db()

    assert (
        "CSV is missing mandatory columns: active_email, inactive_email, id"
        in csv_import.logs
    )
    assert csv_import.status == "error"


def test_incorrect_email_format_handling():
    """Test that an incorrectly formatted CSV file is handled gracefully."""
    example_csv_path = Path(__file__).parent / "data/example_reconciliation_error.csv"
    with open(example_csv_path, "rb") as f:
        csv_file = ContentFile(f.read(), name="example_reconciliation_error.csv")
    csv_import = models.UserReconciliationCsvImport(file=csv_file)
    csv_import.save()

    assert csv_import.status == "pending"

    user_reconciliation_csv_import_job(csv_import.id)
    csv_import.refresh_from_db()

    assert "Invalid inactive email address on row 40" in csv_import.logs
    assert csv_import.status == "done"

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 1

    # pylint: disable-next=no-member
    email = mail.outbox[0]

    assert email.to == ["user.test40@example.com"]
    email_content = " ".join(email.body.split())

    assert "Reconciliation of your Docs accounts not completed" in email_content


def test_user_reconciliation_csv_import_same_address():
    """Emails only differing by ASCII case are logged and trigger an error email."""
    csv_import = models.UserReconciliationCsvImport.objects.create(
        file=ContentFile(
            b"active_email,inactive_email,active_email_checked,inactive_email_checked,id\n"
            b"User@example.com,user@example.com,1,1,41\n",
            name="same_address.csv",
        )
    )
    user_reconciliation_csv_import_job(csv_import.id)
    csv_import.refresh_from_db()

    assert csv_import.status == "done"
    assert "set as both active and inactive email" in csv_import.logs
    assert models.UserReconciliation.objects.count() == 0

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 1
    # pylint: disable-next=no-member
    assert mail.outbox[0].to == ["User@example.com"]


def test_user_reconciliation_save_same_address_sets_error():
    """Saving fails into error status when both emails are the same address."""
    user = factories.UserFactory(email="user@example.com")

    reconciliation = models.UserReconciliation.objects.create(
        active_email="User@example.com", inactive_email="user@example.com"
    )

    assert reconciliation.status == "error"
    assert "are the same address" in reconciliation.logs
    user.refresh_from_db()
    assert user.is_active is True
    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0


def test_user_reconciliation_save_non_ascii_email_not_matched():
    """An email differing from a user's by a non-ASCII letter matches no user."""
    factories.UserFactory(email="active@example.com")
    factories.UserFactory(email="inactive@example.com")

    reconciliation = models.UserReconciliation.objects.create(
        active_email="actıve@example.com", inactive_email="Inactive@example.com"
    )

    assert reconciliation.status == "error"
    assert reconciliation.active_user is None
    assert reconciliation.inactive_user.email == "inactive@example.com"


def test_incorrect_csv_data_handling_grist_form():
    """Test that a CSV file with incorrect data is handled gracefully."""
    example_csv_path = (
        Path(__file__).parent / "data/example_reconciliation_grist_form_error.csv"
    )
    with open(example_csv_path, "rb") as f:
        csv_file = ContentFile(
            f.read(), name="example_reconciliation_grist_form_error.csv"
        )
    csv_import = models.UserReconciliationCsvImport(file=csv_file)
    csv_import.save()

    assert csv_import.status == "pending"

    user_reconciliation_csv_import_job(csv_import.id)
    csv_import.refresh_from_db()

    assert (
        "user.test20@example.com set as both active and inactive email"
        in csv_import.logs
    )
    assert csv_import.status == "done"


def test_job_creates_reconciliation_entries(import_example_csv_basic):
    """Test that the CSV import job creates UserReconciliation entries."""
    assert import_example_csv_basic.status == "pending"
    user_reconciliation_csv_import_job(import_example_csv_basic.id)

    # Verify the job status changed
    import_example_csv_basic.refresh_from_db()
    assert import_example_csv_basic.status == "done"
    assert "Import completed successfully." in import_example_csv_basic.logs
    assert "6 rows processed." in import_example_csv_basic.logs
    assert "5 reconciliation entries created." in import_example_csv_basic.logs

    # Verify reconciliation entries were created
    reconciliations = models.UserReconciliation.objects.all()
    assert reconciliations.count() == 5


def test_job_does_not_create_duplicated_reconciliation_entries(
    import_example_csv_basic,
):
    """Test that the CSV import job doesn't create UserReconciliation entries
    for source unique IDs that have already been processed."""

    _already_created_entry = models.UserReconciliation.objects.create(
        active_email="user.test40@example.com",
        inactive_email="user.test41@example.com",
        active_email_checked=0,
        inactive_email_checked=0,
        status="pending",
        source_unique_id=1,
    )

    assert import_example_csv_basic.status == "pending"
    user_reconciliation_csv_import_job(import_example_csv_basic.id)

    # Verify the job status changed
    import_example_csv_basic.refresh_from_db()
    assert import_example_csv_basic.status == "done"
    assert "Import completed successfully." in import_example_csv_basic.logs
    assert "6 rows processed." in import_example_csv_basic.logs
    assert "4 reconciliation entries created." in import_example_csv_basic.logs
    assert "1 rows were already processed." in import_example_csv_basic.logs

    # Verify the correct number of reconciliation entries were created
    reconciliations = models.UserReconciliation.objects.all()
    assert reconciliations.count() == 5


def test_job_creates_reconciliation_entries_grist_form(import_example_csv_grist_form):
    """Test that the CSV import job creates UserReconciliation entries."""
    assert import_example_csv_grist_form.status == "pending"
    user_reconciliation_csv_import_job(import_example_csv_grist_form.id)

    # Verify the job status changed
    import_example_csv_grist_form.refresh_from_db()
    assert "Import completed successfully" in import_example_csv_grist_form.logs
    assert import_example_csv_grist_form.status == "done"

    # Verify reconciliation entries were created
    reconciliations = models.UserReconciliation.objects.all()
    assert reconciliations.count() == 9


def test_csv_import_reconciliation_data_is_correct(import_example_csv_basic):
    """Test that the data in created UserReconciliation entries matches the CSV."""
    user_reconciliation_csv_import_job(import_example_csv_basic.id)

    reconciliations = models.UserReconciliation.objects.order_by("created_at")
    first_entry = reconciliations.first()

    assert first_entry.active_email == "user.test40@example.com"
    assert first_entry.inactive_email == "user.test41@example.com"
    assert first_entry.active_email_checked is False
    assert first_entry.inactive_email_checked is False

    for rec in reconciliations:
        assert rec.status == "ready"


@pytest.fixture(name="user_reconciliation_users_and_docs")
def fixture_user_reconciliation_users_and_docs():
    """Fixture to create two users with overlapping document accesses
    for reconciliation tests."""
    user_1 = factories.UserFactory(email="user.test1@example.com")
    user_2 = factories.UserFactory(email="user.test2@example.com")

    # Create 10 distinct document accesses for each user
    userdocs_u1 = [
        factories.UserDocumentAccessFactory(user=user_1, role="editor")
        for _ in range(10)
    ]
    userdocs_u2 = [
        factories.UserDocumentAccessFactory(user=user_2, role="editor")
        for _ in range(10)
    ]

    # Make the first 3 documents of each list shared with the other user
    # with a lower role
    for ud in userdocs_u1[0:3]:
        factories.UserDocumentAccessFactory(
            user=user_2, document=ud.document, role="reader"
        )

    for ud in userdocs_u2[0:3]:
        factories.UserDocumentAccessFactory(
            user=user_1, document=ud.document, role="reader"
        )

    # Make the next 3 documents of each list shared with the other user
    # with a higher role
    for ud in userdocs_u1[3:6]:
        factories.UserDocumentAccessFactory(
            user=user_2, document=ud.document, role="owner"
        )

    for ud in userdocs_u2[3:6]:
        factories.UserDocumentAccessFactory(
            user=user_1, document=ud.document, role="owner"
        )

    return (user_1, user_2, userdocs_u1, userdocs_u2)


def test_user_reconciliation_is_created(user_reconciliation_users_and_docs):
    """Test that a UserReconciliation entry can be created and saved."""
    user_1, user_2, _userdocs_u1, _userdocs_u2 = user_reconciliation_users_and_docs
    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_email_checked=False,
        inactive_email_checked=True,
        active_email_confirmation_id=uuid.uuid4(),
        inactive_email_confirmation_id=uuid.uuid4(),
        status="pending",
    )

    rec.save()
    assert rec.status == "ready"


def test_user_reconciliation_verification_emails_are_sent(
    user_reconciliation_users_and_docs,
):
    """Test that both UserReconciliation verification emails are sent."""
    user_1, user_2, _userdocs_u1, _userdocs_u2 = user_reconciliation_users_and_docs
    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_email_checked=False,
        inactive_email_checked=False,
        active_email_confirmation_id=uuid.uuid4(),
        inactive_email_confirmation_id=uuid.uuid4(),
        status="pending",
    )

    rec.save()

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 2

    # pylint: disable-next=no-member
    email_1 = mail.outbox[0]

    assert email_1.to == [user_1.email]
    email_1_content = " ".join(email_1.body.split())

    assert (
        "You have requested a reconciliation of your user accounts on Docs."
        in email_1_content
    )
    active_email_confirmation_id = rec.active_email_confirmation_id
    inactive_email_confirmation_id = rec.inactive_email_confirmation_id
    assert (
        f"user-reconciliations/active/{active_email_confirmation_id}/"
        in email_1_content
    )

    # pylint: disable-next=no-member
    email_2 = mail.outbox[1]

    assert email_2.to == [user_2.email]
    email_2_content = " ".join(email_2.body.split())

    assert (
        "You have requested a reconciliation of your user accounts on Docs."
        in email_2_content
    )

    assert (
        f"user-reconciliations/inactive/{inactive_email_confirmation_id}/"
        in email_2_content
    )


def test_user_reconciliation_only_starts_if_checks_are_made(
    user_reconciliation_users_and_docs,
):
    """Test that the admin action does not process entries
    unless both email checks are confirmed.
    """
    user_1, user_2, _userdocs_u1, _userdocs_u2 = user_reconciliation_users_and_docs

    # Create a reconciliation entry where only one email has been checked
    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_email_checked=True,
        inactive_email_checked=False,
        status="pending",
    )
    rec.save()

    # Capture counts before running admin action
    accesses_before_active = models.DocumentAccess.objects.filter(user=user_1).count()
    accesses_before_inactive = models.DocumentAccess.objects.filter(user=user_2).count()
    users_active_before = (user_1.is_active, user_2.is_active)

    # Call the admin action with the queryset containing our single rec
    qs = models.UserReconciliation.objects.filter(id=rec.id)
    process_reconciliation(None, None, qs)

    # Reload from DB and assert nothing was processed (checks prevent processing)
    rec.refresh_from_db()
    user_1.refresh_from_db()
    user_2.refresh_from_db()

    assert rec.status == "ready"
    assert (
        models.DocumentAccess.objects.filter(user=user_1).count()
        == accesses_before_active
    )
    assert (
        models.DocumentAccess.objects.filter(user=user_2).count()
        == accesses_before_inactive
    )
    assert (user_1.is_active, user_2.is_active) == users_active_before


def test_process_reconciliation_updates_accesses(
    user_reconciliation_users_and_docs, django_capture_on_commit_callbacks
):
    """Test that accesses are consolidated on the active user."""
    user_1, user_2, userdocs_u1, userdocs_u2 = user_reconciliation_users_and_docs

    u1_2 = userdocs_u1[2]
    u1_5 = userdocs_u1[5]
    u2doc1 = userdocs_u2[1].document
    u2doc5 = userdocs_u2[5].document

    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )

    qs = models.UserReconciliation.objects.filter(id=rec.id)
    with django_capture_on_commit_callbacks(execute=True):
        process_reconciliation(None, None, qs)

    rec.refresh_from_db()
    user_1.refresh_from_db()
    user_2.refresh_from_db()
    u1_2.refresh_from_db(
        from_queryset=models.DocumentAccess.objects.select_for_update()
    )
    u1_5.refresh_from_db(
        from_queryset=models.DocumentAccess.objects.select_for_update()
    )

    # After processing, inactive user should have no accesses
    # and active user should have one access per union document
    # with the highest role
    assert rec.status == "done"
    assert "Requested update for 10 DocumentAccess items" in rec.logs
    assert "and deletion for 12 DocumentAccess items" in rec.logs
    assert models.DocumentAccess.objects.filter(user=user_2).count() == 0
    assert models.DocumentAccess.objects.filter(user=user_1).count() == 20
    assert u1_2.role == "editor"
    assert u1_5.role == "owner"

    assert (
        models.DocumentAccess.objects.filter(user=user_1, document=u2doc1).first().role
        == "editor"
    )
    assert (
        models.DocumentAccess.objects.filter(user=user_1, document=u2doc5).first().role
        == "owner"
    )

    assert user_1.is_active is True
    assert user_2.is_active is False

    # pylint: disable-next=no-member
    assert len(mail.outbox) == 1

    # pylint: disable-next=no-member
    email = mail.outbox[0]

    assert email.to == [user_1.email]
    email_content = " ".join(email.body.split())

    assert "Your accounts have been merged" in email_content


def test_process_reconciliation_without_notification(
    user_reconciliation_users_and_docs, django_capture_on_commit_callbacks
):
    """Processed with notify=False, a reconciliation should merge without email."""
    user_1, user_2, _userdocs_u1, _userdocs_u2 = user_reconciliation_users_and_docs
    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )

    with django_capture_on_commit_callbacks(execute=True):
        rec.process_reconciliation_request(notify=False)

    rec.refresh_from_db()
    assert rec.status == "done"
    assert models.DocumentAccess.objects.filter(user=user_2).count() == 0
    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0


def test_process_reconciliation_updates_linktraces(
    user_reconciliation_users_and_docs,
):
    """Test that linktraces are consolidated on the active user."""
    user_1, user_2, userdocs_u1, userdocs_u2 = user_reconciliation_users_and_docs

    u1_2 = userdocs_u1[2]
    u1_5 = userdocs_u1[5]

    doc_both = u1_2.document
    models.LinkTrace.objects.create(document=doc_both, user=user_1)
    models.LinkTrace.objects.create(document=doc_both, user=user_2)

    doc_inactive_only = userdocs_u2[4].document
    models.LinkTrace.objects.create(document=doc_inactive_only, user=user_2)

    doc_active_only = userdocs_u1[4].document
    models.LinkTrace.objects.create(document=doc_active_only, user=user_1)

    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )

    qs = models.UserReconciliation.objects.filter(id=rec.id)
    process_reconciliation(None, None, qs)

    rec.refresh_from_db()
    user_1.refresh_from_db()
    user_2.refresh_from_db()
    u1_2.refresh_from_db(
        from_queryset=models.DocumentAccess.objects.select_for_update()
    )
    u1_5.refresh_from_db(
        from_queryset=models.DocumentAccess.objects.select_for_update()
    )

    # Inactive user should have no linktraces
    assert models.LinkTrace.objects.filter(user=user_2).count() == 0

    # doc_both should have a single LinkTrace owned by the active user
    assert (
        models.LinkTrace.objects.filter(user=user_1, document=doc_both).exists() is True
    )
    assert models.LinkTrace.objects.filter(user=user_1, document=doc_both).count() == 1
    assert (
        models.LinkTrace.objects.filter(user=user_2, document=doc_both).exists()
        is False
    )

    # doc_inactive_only should now be linked to active user
    lt = models.LinkTrace.objects.filter(
        user=user_1, document=doc_inactive_only
    ).first()
    assert lt is not None

    # doc_active_only should still belong to active user
    assert models.LinkTrace.objects.filter(
        user=user_1, document=doc_active_only
    ).exists()


def test_process_reconciliation_updates_threads_comments_reactions(
    user_reconciliation_users_and_docs,
):
    """Test that threads, comments and reactions are transferred/deduplicated
    on reconciliation."""
    user_1, user_2, _userdocs_u1, userdocs_u2 = user_reconciliation_users_and_docs

    # Use a document from the inactive user's set
    document = userdocs_u2[0].document

    # Thread and comment created by inactive user -> should be moved to active
    thread = factories.ThreadFactory(document=document, creator=user_2)
    comment = factories.CommentFactory(thread=thread, user=user_2)

    # Reaction where only inactive user reacted -> should be moved to active user
    reaction_inactive_only = factories.ReactionFactory(comment=comment, users=[user_2])

    # Reaction where both users reacted -> inactive user's participation should be removed
    thread2 = factories.ThreadFactory(document=document, creator=user_1)
    comment2 = factories.CommentFactory(thread=thread2, user=user_1)
    reaction_both = factories.ReactionFactory(comment=comment2, users=[user_1, user_2])

    # Reaction where only active user reacted -> unchanged
    thread3 = factories.ThreadFactory(document=document, creator=user_1)
    comment3 = factories.CommentFactory(thread=thread3, user=user_1)
    reaction_active_only = factories.ReactionFactory(comment=comment3, users=[user_1])

    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )

    qs = models.UserReconciliation.objects.filter(id=rec.id)
    process_reconciliation(None, None, qs)

    # Refresh objects
    thread.refresh_from_db()
    comment.refresh_from_db()
    reaction_inactive_only.refresh_from_db()
    reaction_both.refresh_from_db()
    reaction_active_only.refresh_from_db()

    # Thread and comment creator should now be the active user
    assert thread.creator == user_1
    assert comment.user == user_1

    # reaction_inactive_only: inactive user's participation should be removed and
    # active user's participation added
    reaction_inactive_only.refresh_from_db()
    assert not reaction_inactive_only.users.filter(pk=user_2.pk).exists()
    assert reaction_inactive_only.users.filter(pk=user_1.pk).exists()

    # reaction_both: should end up with only active user's participation
    assert reaction_both.users.filter(pk=user_2.pk).exists() is False
    assert reaction_both.users.filter(pk=user_1.pk).exists() is True

    # reaction_active_only should still have active user's participation
    assert reaction_active_only.users.filter(pk=user_1.pk).exists()


def test_process_reconciliation_updates_favorites(
    user_reconciliation_users_and_docs,
):
    """Test that favorites are consolidated on the active user."""
    user_1, user_2, userdocs_u1, userdocs_u2 = user_reconciliation_users_and_docs

    u1_2 = userdocs_u1[2]
    u1_5 = userdocs_u1[5]

    doc_both = u1_2.document
    models.DocumentFavorite.objects.create(document=doc_both, user=user_1)
    models.DocumentFavorite.objects.create(document=doc_both, user=user_2)

    doc_inactive_only = userdocs_u2[4].document
    models.DocumentFavorite.objects.create(document=doc_inactive_only, user=user_2)

    doc_active_only = userdocs_u1[4].document
    models.DocumentFavorite.objects.create(document=doc_active_only, user=user_1)

    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )

    qs = models.UserReconciliation.objects.filter(id=rec.id)
    process_reconciliation(None, None, qs)

    rec.refresh_from_db()
    user_1.refresh_from_db()
    user_2.refresh_from_db()
    u1_2.refresh_from_db(
        from_queryset=models.DocumentAccess.objects.select_for_update()
    )
    u1_5.refresh_from_db(
        from_queryset=models.DocumentAccess.objects.select_for_update()
    )

    # Inactive user should have no document favorites
    assert models.DocumentFavorite.objects.filter(user=user_2).count() == 0

    # doc_both should have a single DocumentFavorite owned by the active user
    assert (
        models.DocumentFavorite.objects.filter(user=user_1, document=doc_both).exists()
        is True
    )
    assert (
        models.DocumentFavorite.objects.filter(user=user_1, document=doc_both).count()
        == 1
    )
    assert (
        models.DocumentFavorite.objects.filter(user=user_2, document=doc_both).exists()
        is False
    )

    # doc_inactive_only should now be linked to active user
    assert (
        models.DocumentFavorite.objects.filter(
            user=user_2, document=doc_inactive_only
        ).count()
        == 0
    )
    assert models.DocumentFavorite.objects.filter(
        user=user_1, document=doc_inactive_only
    ).exists()

    # doc_active_only should still belong to active user
    assert models.DocumentFavorite.objects.filter(
        user=user_1, document=doc_active_only
    ).exists()


def test_process_reconciliation_resets_connections(
    user_reconciliation_users_and_docs,
    mock_reset_service_connections,
    capture_service_resets,
):
    """
    The accesses are updated in bulk, without the signal: every document
    getting an access moved or raised should have its connections re-checked,
    both users being concerned. The accesses removed go through the signal.
    """
    user_1, user_2, userdocs_u1, userdocs_u2 = user_reconciliation_users_and_docs
    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )

    with capture_service_resets():
        process_reconciliation(
            None, None, models.UserReconciliation.objects.filter(id=rec.id)
        )

    calls = mock_reset_service_connections.call_args_list
    # moved to the active user: the documents of the inactive user alone
    for access in userdocs_u2[6:]:
        assert mock.call(str(access.document_id), None) in calls
    # raised on the active user: the documents where the inactive user had more
    for access in userdocs_u2[0:3] + userdocs_u1[3:6]:
        assert mock.call(str(access.document_id), None) in calls
    # the documents where the active user already had as much are untouched,
    # only the removed access of the inactive user is reported
    for access in userdocs_u1[0:3] + userdocs_u2[3:6]:
        assert mock.call(str(access.document_id), None) not in calls
        assert mock.call(str(access.document_id), str(user_2.id)) in calls


def test_process_reconciliation_refreshes_caches_and_index(
    user_reconciliation_users_and_docs, django_capture_on_commit_callbacks
):
    """
    The accesses are updated and deleted in bulk, without DocumentAccess.save and
    delete nor the post_save signal: the caches of both users and of the documents
    losing an access should be cleared, and every document whose accesses changed
    should be indexed again.
    """
    user_1, user_2, userdocs_u1, userdocs_u2 = user_reconciliation_users_and_docs
    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )
    for user in (user_1, user_2):
        cache.set(get_users_sharing_documents_with_cache_key(user.pk), {})
    # the inactive user loses its access on the documents the active user also has
    shared_document = userdocs_u1[0].document
    assert shared_document.get_nb_accesses() == (2, 2)

    with (
        mock.patch("core.signals.trigger_subtree_document_indexer") as mock_indexer,
        django_capture_on_commit_callbacks() as callbacks,
    ):
        process_reconciliation(
            None, None, models.UserReconciliation.objects.filter(id=rec.id)
        )

    # a request reading the accesses still committed caches them again before
    # the commit: the caches should be cleared once committed
    for user in (user_1, user_2):
        cache.set(get_users_sharing_documents_with_cache_key(user.pk), {})
    cache.set(shared_document.get_nb_accesses_cache_key(), (2, 2))

    for callback in callbacks:
        callback()

    for user in (user_1, user_2):
        assert cache.get(get_users_sharing_documents_with_cache_key(user.pk)) is None
    assert shared_document.get_nb_accesses() == (1, 1)
    # moved, raised or removed: all the documents of the inactive user, with their
    # descendants, whatever their last update
    mock_indexer.assert_called_once_with(
        {access.document_id for access in userdocs_u2 + userdocs_u1[0:6]}
    )


def test_process_reconciliation_updates_creators_and_issuers(
    user_reconciliation_users_and_docs,
):
    """
    The documents created and the invitations issued by the inactive user, soft
    deleted documents included, should be transferred to the active user.
    """
    user_1, user_2, _userdocs_u1, _userdocs_u2 = user_reconciliation_users_and_docs
    created = factories.DocumentFactory(creator=user_2)
    deleted = factories.DocumentFactory(creator=user_2)
    deleted.soft_delete()
    other = factories.DocumentFactory()
    issued = factories.InvitationFactory(issuer=user_2)
    other_invitation = factories.InvitationFactory()

    rec = models.UserReconciliation.objects.create(
        active_email=user_1.email,
        inactive_email=user_2.email,
        active_user=user_1,
        inactive_user=user_2,
        active_email_checked=True,
        inactive_email_checked=True,
        status="ready",
    )
    process_reconciliation(
        None, None, models.UserReconciliation.objects.filter(id=rec.id)
    )

    for obj in (created, deleted, other, issued, other_invitation):
        obj.refresh_from_db()
    assert created.creator == user_1
    assert deleted.creator == user_1
    assert other.creator not in (user_1, user_2)
    assert issued.issuer == user_1
    assert other_invitation.issuer not in (user_1, user_2)
    rec.refresh_from_db()
    assert "Transferred 2 created Document items" in rec.logs
    assert "and 1 issued Invitation items" in rec.logs
