"""Test the posthog_alias_emails management command."""

from io import StringIO
from unittest import mock

from django.core.management import CommandError, call_command

import pytest

from core import factories

pytestmark = pytest.mark.django_db


def test_posthog_alias_emails_no_posthog_key(settings):
    """The command should refuse to run without a PostHog key."""
    settings.POSTHOG_KEY = None

    with (
        mock.patch("core.management.commands.posthog_alias_emails.posthog") as mock_ph,
        pytest.raises(CommandError, match="POSTHOG_KEY is not set"),
    ):
        call_command("posthog_alias_emails")

    mock_ph.alias.assert_not_called()


def test_posthog_alias_emails(settings):
    """
    Every user with an email of their own should be aliased; users without email
    or sharing it with another user should be skipped.
    """
    settings.POSTHOG_KEY = "test-key"
    users = factories.UserFactory.create_batch(3)
    factories.UserFactory(email=None)
    factories.UserFactory(email="")
    shared = factories.UserFactory()
    factories.UserFactory(email=shared.email)

    stdout = StringIO()
    with mock.patch("core.management.commands.posthog_alias_emails.posthog") as mock_ph:
        call_command("posthog_alias_emails", stdout=stdout)

    assert {
        (call.kwargs["previous_id"], call.kwargs["distinct_id"])
        for call in mock_ph.alias.call_args_list
    } == {(user.email, str(user.id)) for user in users}
    assert mock_ph.alias.call_count == 3
    mock_ph.flush.assert_called()
    assert "3 users aliased." in stdout.getvalue()


def test_posthog_alias_emails_flushes_by_batch(settings):
    """The client queue should be flushed after each batch and at the end."""
    settings.POSTHOG_KEY = "test-key"
    factories.UserFactory.create_batch(5)

    with (
        mock.patch("core.management.commands.posthog_alias_emails.BATCH_SIZE", 2),
        mock.patch("core.management.commands.posthog_alias_emails.posthog") as mock_ph,
    ):
        call_command("posthog_alias_emails", stdout=StringIO())

    assert mock_ph.alias.call_count == 5
    assert mock_ph.flush.call_count == 3


def test_posthog_alias_emails_dry_run(settings):
    """A dry run should only count the users to alias."""
    settings.POSTHOG_KEY = "test-key"
    factories.UserFactory.create_batch(2)

    stdout = StringIO()
    with mock.patch("core.management.commands.posthog_alias_emails.posthog") as mock_ph:
        call_command("posthog_alias_emails", "--dry-run", stdout=stdout)

    mock_ph.alias.assert_not_called()
    mock_ph.flush.assert_not_called()
    assert "2 users would be aliased." in stdout.getvalue()
