"""Utils for testing the purge of the documents deleted long ago."""

from datetime import timedelta

from django.utils import timezone

from core.models import Document


def days_ago(days):
    """Return the datetime `days` days ago."""
    return timezone.now() - timedelta(days=days)


def make_live(document):
    """Leave a document live under a deleted one, as a missed soft deletion does."""
    Document.objects.filter(pk=document.pk).update(ancestors_deleted_at=None)


def soft_delete(*documents, days):
    """Soft delete documents, their subtrees with them, as `days` days ago."""
    deleted_at = days_ago(days)
    for document in documents:
        document.soft_delete()
        Document.objects.filter(
            path__startswith=document.path,
            ancestors_deleted_at=document.ancestors_deleted_at,
        ).exclude(pk=document.pk).update(ancestors_deleted_at=deleted_at)
        Document.objects.filter(pk=document.pk).update(
            deleted_at=deleted_at, ancestors_deleted_at=deleted_at
        )
