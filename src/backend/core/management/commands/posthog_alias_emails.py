"""
Merge the PostHog person keyed by the email of every user into the one keyed by their id.

The backend used to capture its events with the email as distinct id while the
frontend identifies users by their id. A login does the same merge for one user:
this command does it at once for all of them. It is safe to run more than once.
Emails shared by several users are skipped, as their person mixes their events.

    python manage.py posthog_alias_emails --dry-run
    python manage.py posthog_alias_emails
"""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Count

import posthog

from core.models import User

BATCH_SIZE = 1000


class Command(BaseCommand):
    """Alias the email of every user to their id in PostHog."""

    help = __doc__

    def add_arguments(self, parser):
        """Define command arguments."""
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Count the users to alias without sending anything to PostHog.",
        )

    def handle(self, *args, **options):
        """Send an alias for each user whose email is set and not shared."""
        if not settings.POSTHOG_KEY:
            raise CommandError("POSTHOG_KEY is not set.")

        with_email = User.objects.exclude(email__isnull=True).exclude(email="")
        shared_emails = (
            with_email.order_by()
            .values("email")
            .annotate(count=Count("id"))
            .filter(count__gt=1)
            .values("email")
        )
        users = (
            with_email.exclude(email__in=shared_emails)
            .order_by()
            .values_list("id", "email")
        )

        if options["dry_run"]:
            self.stdout.write(f"{users.count()} users would be aliased.")
            return

        aliased = 0
        for user_id, email in users.iterator(chunk_size=BATCH_SIZE):
            posthog.alias(previous_id=email, distinct_id=str(user_id))
            aliased += 1
            # The client drops events once its queue is full
            if aliased % BATCH_SIZE == 0:
                posthog.flush()
                self.stdout.write(f"{aliased} users aliased...")
        posthog.flush()

        self.stdout.write(self.style.SUCCESS(f"{aliased} users aliased."))
