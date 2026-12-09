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
