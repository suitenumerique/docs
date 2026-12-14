"""Test the posthog_alias_emails management command."""

from io import StringIO
from unittest import mock

from django.core.management import CommandError, call_command

import pytest

from core import factories

pytestmark = pytest.mark.django_db

CLIENT = "core.management.commands.posthog_alias_emails.posthog.Client"


def test_posthog_alias_emails_no_posthog_key(settings):
    """The command should refuse to run without a PostHog key."""
    settings.POSTHOG_KEY = None

    with (
        mock.patch(CLIENT) as mock_client_class,
        pytest.raises(CommandError, match="POSTHOG_KEY is not set"),
    ):
        call_command("posthog_alias_emails")

    mock_client_class.assert_not_called()


def test_posthog_alias_emails(settings):
    """
    Every user with an email of their own should get it as an alias of their id,
    and as their email property; users without email or sharing it with another
    user should be skipped.
    """
    settings.POSTHOG_KEY = "test-key"
    settings.POSTHOG_HOST = "https://posthog.example.org"
    users = factories.UserFactory.create_batch(3)
    factories.UserFactory(email=None)
    factories.UserFactory(email="")
    shared = factories.UserFactory()
    factories.UserFactory(email=shared.email)

    stdout = StringIO()
    with mock.patch(CLIENT) as mock_client_class:
        call_command("posthog_alias_emails", stdout=stdout)

    assert mock_client_class.call_args.args == ("test-key",)
    assert mock_client_class.call_args.kwargs["host"] == "https://posthog.example.org"
    client = mock_client_class.return_value
    # The id is identified by the frontend: PostHog only attaches the email to it
    # when the email is the alias
    assert {
        (call.kwargs["previous_id"], call.kwargs["distinct_id"])
        for call in client.alias.call_args_list
    } == {(str(user.id), user.email) for user in users}
    assert client.alias.call_count == 3
    assert {
        (call.kwargs["distinct_id"], call.kwargs["properties"]["email"])
        for call in client.set.call_args_list
    } == {(str(user.id), user.email) for user in users}
    assert client.set.call_count == 3
    client.flush.assert_called()
    client.shutdown.assert_called_once_with()
    assert "Alias and email of 3 users sent to PostHog." in stdout.getvalue()


def test_posthog_alias_emails_flushes_by_batch(settings):
    """The client queue should be flushed after each batch and at the end."""
    settings.POSTHOG_KEY = "test-key"
    factories.UserFactory.create_batch(5)

    with (
        mock.patch("core.management.commands.posthog_alias_emails.BATCH_SIZE", 2),
        mock.patch(CLIENT) as mock_client_class,
    ):
        call_command("posthog_alias_emails", stdout=StringIO())

    client = mock_client_class.return_value
    assert client.alias.call_count == 5
    assert client.set.call_count == 5
    assert client.flush.call_count == 3


def test_posthog_alias_emails_upload_failure(settings):
    """The events of a batch that could not be uploaded should fail the command."""
    settings.POSTHOG_KEY = "test-key"
    factories.UserFactory.create_batch(3)

    def fail_upload():
        on_error = mock_client_class.call_args.kwargs["on_error"]
        on_error(Exception("upload failed"), [{}, {}])

    stdout = StringIO()
    with mock.patch(CLIENT) as mock_client_class:
        mock_client_class.return_value.flush.side_effect = fail_upload
        with pytest.raises(
            CommandError, match="2 of 6 events could not be sent to PostHog"
        ):
            call_command("posthog_alias_emails", stdout=stdout)

    mock_client_class.return_value.shutdown.assert_called_once_with()
    assert "sent to PostHog." not in stdout.getvalue()


def test_posthog_alias_emails_dropped_event(settings):
    """An alias or an email the client did not queue should fail the command."""
    settings.POSTHOG_KEY = "test-key"
    factories.UserFactory.create_batch(2)

    with mock.patch(CLIENT) as mock_client_class:
        client = mock_client_class.return_value
        client.alias.side_effect = ["event-uuid", None]
        client.set.side_effect = [None, "event-uuid"]
        with pytest.raises(
            CommandError, match="2 of 4 events could not be sent to PostHog"
        ):
            call_command("posthog_alias_emails", stdout=StringIO())


def test_posthog_alias_emails_dry_run(settings):
    """A dry run should only count the users to alias."""
    settings.POSTHOG_KEY = "test-key"
    factories.UserFactory.create_batch(2)

    stdout = StringIO()
    with mock.patch(CLIENT) as mock_client_class:
        call_command("posthog_alias_emails", "--dry-run", stdout=stdout)

    mock_client_class.assert_not_called()
    assert "2 users would be aliased." in stdout.getvalue()
