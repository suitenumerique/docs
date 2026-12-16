"""Send mail using celery task."""

from logging import getLogger

from django.conf import settings
from django.utils.translation import gettext_lazy as _

from kombu.exceptions import OperationalError

from core import models
from core.utils.analytics import PosthogEventName, posthog_capture

from impress.celery_app import app

logger = getLogger(__name__)

# Seconds. EMAIL_TIMEOUT limits each SMTP step, and a send has about 8 steps.
# This limit stops a slow SMTP server from holding a worker for longer.
EMAIL_TASK_SOFT_TIME_LIMIT = 60


def queue_email(task, *args):
    """
    Queue an email task, and log an error if the broker refuses it.

    The request calls this after it saved its data. If the request fails, the
    client sends it again and the request saves the data a second time.
    """
    try:
        task.delay(*args)
    except OperationalError as error:
        logger.error("email task %s was not queued: %s", task.name, error)


@app.task
def send_ask_for_access_mail(ask_for_access_id):
    """Send mail using celery task."""
    # Send email to document owners/admins
    ask_for_access = models.DocumentAskForAccess.objects.get(id=ask_for_access_id)
    owner_admin_accesses = models.DocumentAccess.objects.filter(
        document=ask_for_access.document, role__in=models.PRIVILEGED_ROLES
    ).select_related("user")

    for access in owner_admin_accesses:
        if access.user and access.user.email:
            ask_for_access.send_ask_for_access_email(
                access.user.email,
                access.user.language or settings.LANGUAGE_CODE,
            )


@app.task
def send_mention_notification_mail(mention_id):
    """Notify a mentioned user by email, outside the request/response cycle."""
    mention = models.Mention.objects.select_related(
        "document", "mentioned_user", "mentioned_by_user"
    ).get(id=mention_id)

    notified = mention.notify()

    posthog_capture(
        PosthogEventName.MENTION_CREATED,
        mention.mentioned_by_user,
        {
            "mention_id": str(mention.id),
            "mentioned_user_id": str(mention.mentioned_user_id),
            "thread_id": str(mention.thread_id) if mention.thread_id else None,
            "notified": notified,
        },
        document=mention.document,
    )


@app.task(soft_time_limit=EMAIL_TASK_SOFT_TIME_LIMIT)
def send_invitation_mail(document_id, email, role, sender_id, language):
    """
    Tell a person that a user gave them a role on a document.

    The SMTP server can be slow. A request that waits for it keeps its database
    connection, so the request gives this work to a worker.
    """
    document = models.Document.objects.filter(id=document_id).first()
    sender = models.User.objects.filter(id=sender_id).first()
    if document is None or sender is None:
        # Someone deleted one of them before the worker ran the task
        return
    document.send_invitation_email(email, role, sender, language)


@app.task(soft_time_limit=EMAIL_TASK_SOFT_TIME_LIMIT)
def send_document_created_mail(
    document_id, email, language, subject=None, message=None
):
    """
    Tell the owner of a document that a server created it on their behalf.

    The subject and the message come from the server that created the document.
    When it gives none, a default text applies.
    """
    document = models.Document.objects.filter(id=document_id).first()
    if document is None:
        # Someone deleted it before the worker ran the task
        return
    subject = subject or _("A new document was created on your behalf!")
    context = {
        "message": message or _("You have been granted ownership of a new document:"),
        "title": subject,
    }
    document.send_email(subject, [email], context, language)
