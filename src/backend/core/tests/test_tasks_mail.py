"""Tests of the Celery tasks that send emails."""

import uuid
from logging import Logger
from unittest import mock

from django.core import mail

import pytest
from kombu.exceptions import OperationalError

from core import factories, models
from core.tasks.mail import (
    EMAIL_TASK_SOFT_TIME_LIMIT,
    queue_email,
    send_document_created_mail,
    send_invitation_mail,
)

pytestmark = pytest.mark.django_db


def test_tasks_mail_send_invitation_mail():
    """The task should send the invitation email in the language it receives."""
    sender = factories.UserFactory(full_name="Jane Doe", email="jane@example.com")
    document = factories.DocumentFactory(title="My Document")

    send_invitation_mail(
        str(document.id),
        "guest@example.com",
        models.RoleChoices.EDITOR,
        str(sender.id),
        "fr-fr",
    )

    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    assert email.to == ["guest@example.com"]
    assert email.subject == "Jane Doe a partagé un document avec vous : My Document"
    message = email.message()
    assert message["To"] == "guest@example.com"
    assert [part.get_content_type() for part in message.walk()] == [
        "multipart/alternative",
        "text/plain",
        "text/html",
    ]
    email_content = " ".join(email.body.split())
    assert (
        "Jane Doe (jane@example.com) vous a invité avec le rôle &quot;éditeur&quot; "
        "sur le document suivant : My Document"
    ) in email_content


def test_tasks_mail_send_document_created_mail_default_text():
    """Without a subject and a message, the task should use the default texts."""
    document = factories.DocumentFactory(title="My Document")

    send_document_created_mail(str(document.id), "owner@example.com", "en-us")

    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    assert email.to == ["owner@example.com"]
    assert email.subject == "A new document was created on your behalf!"
    email_content = " ".join(email.body.split())
    assert (
        "You have been granted ownership of a new document: My Document"
    ) in email_content


def test_tasks_mail_send_document_created_mail_custom_text():
    """The subject and the message of the calling server should replace the defaults."""
    document = factories.DocumentFactory(title="My Document")

    send_document_created_mail(
        str(document.id), "owner@example.com", "en-us", "My subject", "My message"
    )

    assert len(mail.outbox) == 1
    email = mail.outbox[0]
    assert email.subject == "My subject"
    email_content = " ".join(email.body.split())
    assert "My message My Document" in email_content


def test_tasks_mail_send_invitation_mail_deleted_document_or_sender():
    """
    The task should do nothing when the document or the sender was deleted before
    the worker ran it.
    """
    sender = factories.UserFactory()
    document = factories.DocumentFactory()

    send_invitation_mail(
        str(uuid.uuid4()), "guest@example.com", "reader", str(sender.id), "en-us"
    )
    send_invitation_mail(
        str(document.id), "guest@example.com", "reader", str(uuid.uuid4()), "en-us"
    )

    assert len(mail.outbox) == 0


def test_tasks_mail_send_document_created_mail_deleted_document():
    """
    The task should do nothing when the document was deleted before the worker
    ran it.
    """
    send_document_created_mail(str(uuid.uuid4()), "owner@example.com", "en-us")

    assert len(mail.outbox) == 0


@pytest.mark.parametrize("task", [send_invitation_mail, send_document_created_mail])
def test_tasks_mail_soft_time_limit(task):
    """A slow SMTP server should not hold a worker for longer than the limit."""
    assert task.soft_time_limit == EMAIL_TASK_SOFT_TIME_LIMIT


def test_tasks_mail_queue_email():
    """The helper should queue the task with the arguments it receives."""
    with mock.patch.object(send_document_created_mail, "delay") as mock_delay:
        queue_email(send_document_created_mail, "id", "owner@example.com", "en-us")

    mock_delay.assert_called_once_with("id", "owner@example.com", "en-us")


@mock.patch.object(Logger, "error")
def test_tasks_mail_queue_email_broker_error(mock_logger):
    """
    The helper should log a broker error and not raise it. The request saved its
    data already, so it must not fail.
    """
    error = OperationalError("Error 111 connecting to redis:6379. Connection refused.")

    with mock.patch.object(send_document_created_mail, "delay", side_effect=error):
        queue_email(send_document_created_mail, "id", "owner@example.com", "en-us")

    mock_logger.assert_called_once_with(
        "email task %s was not queued: %s", send_document_created_mail.name, error
    )
