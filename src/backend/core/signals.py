"""
Declare and configure the signals for the impress core application
"""

import time
from functools import partial

from django.contrib.auth import signals as auth_signals
from django.core.cache import cache
from django.db import transaction
from django.db.models import signals
from django.dispatch import receiver

import structlog
from django_structlog import signals as structlog_signals
from rest_framework.exceptions import ErrorDetail

from core import models
from core.authentication.sessions import hash_session_key
from core.tasks.access import reset_service_connections_on_commit
from core.tasks.search import (
    trigger_batch_document_indexer,
    trigger_subtree_document_indexer,
)
from core.utils.users import get_users_sharing_documents_with_cache_key


@receiver(signals.post_save, sender=models.Document)
def document_post_save(sender, instance, created, **kwargs):  # pylint: disable=unused-argument
    """
    Asynchronous call to the document indexer at the end of the transaction.
    Note : Within the transaction we can have an empty content and a serialization
    error.

    A change of the link definition changes who may open the document and its
    descendants, from wherever it was saved: the collaboration server is told
    to re-check their connections.
    """
    transaction.on_commit(
        partial(trigger_batch_document_indexer, instance.pk, instance.updated_at)
    )

    if not created and instance.link_definition_changed():
        reset_service_connections_on_commit(instance.pk)
    # once committed: taken now, a save rolled back with its savepoint would
    # leave the snapshot of a value the database never got, and saving that
    # value again would report no change
    transaction.on_commit(instance.remember_link_definition)


@receiver(signals.post_save, sender=models.DocumentAccess)
def document_access_post_save(sender, instance, created, **kwargs):  # pylint: disable=unused-argument
    """
    Asynchronous call to the document indexer at the end of the transaction.
    Clear cache for the affected user.

    Every change of an access, wherever it comes from (API, admin, an accepted
    access request...), is reported to the collaboration server so that the
    connections of the user, or of everybody for a team, are re-checked.
    """
    if not created:
        document = instance.document
        transaction.on_commit(
            partial(trigger_batch_document_indexer, document.pk, document.updated_at)
        )

    # Invalidate cache for the user
    cache_key = get_users_sharing_documents_with_cache_key(instance.user_id)
    cache.delete(cache_key)

    reset_service_connections_on_commit(instance.document_id, instance.user_id)


@receiver(signals.post_delete, sender=models.DocumentAccess)
def document_access_post_delete(sender, instance, **kwargs):  # pylint: disable=unused-argument
    """
    Clear cache for the affected user when document access is deleted, and
    have the collaboration server re-check their connections: they may have
    lost their access, or an inherited one.
    """
    cache_key = get_users_sharing_documents_with_cache_key(instance.user_id)
    cache.delete(cache_key)

    reset_service_connections_on_commit(instance.document_id, instance.user_id)


@receiver(models.document_accesses_bulk_changed, sender=models.DocumentAccess)
def document_accesses_bulk_changed(
    sender, users, updated_accesses, removed_accesses, **kwargs
):  # pylint: disable=unused-argument
    """
    Refresh what the signals and the methods of DocumentAccess keep up to date,
    bypassed by the bulk operations of a user reconciliation.

    - The users sharing documents with each user changed.
    - The documents losing an access, and their descendants, have one access less.
    - The users having access to the documents are part of their search index,
      and of the index of their descendants.
    """
    removed_document_ids = {access.document_id for access in removed_accesses}
    # Once committed: cleared before, an entry read meanwhile from the accesses
    # still committed would be cached again for its whole lifetime
    transaction.on_commit(
        partial(
            invalidate_bulk_changed_caches,
            [user.pk for user in users],
            removed_document_ids,
        )
    )

    trigger_subtree_document_indexer(
        removed_document_ids | {access.document_id for access in updated_accesses}
    )


def invalidate_bulk_changed_caches(user_ids, removed_document_ids):
    """
    Clear the users sharing documents with each user, and the number of accesses
    of the documents losing an access and of their descendants.
    """
    for user_id in user_ids:
        cache.delete(get_users_sharing_documents_with_cache_key(user_id))

    for document in models.Document.objects.filter(pk__in=removed_document_ids).only(
        "id", "path"
    ):
        document.invalidate_nb_accesses_cache()


@receiver(structlog_signals.bind_extra_request_metadata)
def start_request_timer(request, **kwargs):  # pylint: disable=unused-argument
    """Record when the request started, to log its duration when it finishes."""
    request.started_at = time.monotonic()


@receiver(structlog_signals.bind_extra_request_finished_metadata)
def log_request_duration(request, log_kwargs, **kwargs):  # pylint: disable=unused-argument
    """Log the duration of the request with its end."""
    log_kwargs["duration_ms"] = round((time.monotonic() - request.started_at) * 1000)


@receiver(structlog_signals.bind_extra_request_finished_metadata)
@receiver(structlog_signals.bind_extra_request_failed_metadata)
def log_request_user_agent(request, log_kwargs, **kwargs):  # pylint: disable=unused-argument
    """Log the user agent with the end of the request, request_started being off by default."""
    log_kwargs["user_agent"] = request.META.get("HTTP_USER_AGENT")


def get_error_codes(data):
    """Return the codes of the DRF errors held by an API response, in order, once each."""
    if isinstance(data, ErrorDetail):
        return [data.code]
    if isinstance(data, dict):
        data = data.values()
    elif not isinstance(data, list):
        return []
    codes = []
    for value in data:
        for code in get_error_codes(value):
            if code not in codes:
                codes.append(code)
    return codes


@receiver(structlog_signals.bind_extra_request_finished_metadata)
def log_api_error_codes(response, log_kwargs, **kwargs):  # pylint: disable=unused-argument
    """Log the codes of the API errors, never their messages, which can hold user data."""
    if response.status_code >= 400 and (
        codes := get_error_codes(getattr(response, "data", None))
    ):
        log_kwargs["error_codes"] = codes


auth_logger = structlog.get_logger("core.authentication")


@receiver(auth_signals.user_logged_in)
def log_user_logged_in(sender, request, user, **kwargs):  # pylint: disable=unused-argument
    """Log a login with the session it opens, which the next requests carry."""
    session = getattr(request, "session", None)
    if session is not None and session.session_key is None:
        # A login over the session of another user flushes it: save it now to
        # get its new key, as the session middleware would once the view returns
        session.save()
    session_key = session.session_key if session is not None else None
    auth_logger.info(
        "user_logged_in",
        user_id=str(user.pk),
        new_session_hash=hash_session_key(session_key) if session_key else None,
        silent=bool(session is not None and session.get("silent")),
    )


@receiver(auth_signals.user_logged_out)
def log_user_logged_out(sender, request, user, **kwargs):  # pylint: disable=unused-argument
    """
    Log a logout with the path that caused it. An OIDC callback carrying an error
    logs out the user it finds logged in: its error is logged too.
    """
    error = request.GET.get("error") if request is not None else None
    auth_logger.info(
        "user_logged_out",
        user_id=str(user.pk) if user is not None else None,
        path=request.path if request is not None else None,
        **({"error": error} if error else {}),
    )


@receiver(auth_signals.user_login_failed)
def log_user_login_failed(sender, credentials, request=None, **kwargs):  # pylint: disable=unused-argument
    """Log a failed login, never its credentials."""
    auth_logger.warning(
        "user_login_failed", path=request.path if request is not None else None
    )
