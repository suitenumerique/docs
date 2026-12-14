"""
Merge the PostHog person keyed by the email of every user into the one keyed by their id,
and set the email on that person.

The backend used to capture its events with the email as distinct id while the
frontend identifies users by their id. It is safe to run more than once. Emails
shared by several users are skipped, as their person mixes their events.

PostHog decides on each merge when it ingests the alias: a refused merge only
shows as an ingestion warning in PostHog, not here.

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

        failed = 0

        def count_failed(_error, batch):
            nonlocal failed
            failed += len(batch)

        # A client of its own: the default one only logs the failed uploads
        client = posthog.Client(
            settings.POSTHOG_KEY, host=settings.POSTHOG_HOST, on_error=count_failed
        )
        processed = 0
        try:
            for user_id, email in users.iterator(chunk_size=BATCH_SIZE):
                events = (
                    # PostHog refuses to attach an id already identified, and the
                    # frontend identifies users by their id: the email is the alias
                    client.alias(previous_id=str(user_id), distinct_id=email),
                    # The history merged from the email person carries no email
                    # property, and a user who does not come back would get none
                    client.set(distinct_id=str(user_id), properties={"email": email}),
                )
                failed += events.count(None)
                processed += 1
                # The client drops events once its queue is full
                if processed % BATCH_SIZE == 0:
                    client.flush()
                    self.stdout.write(f"{processed} users processed...")
            client.flush()
        finally:
            client.shutdown()

        if failed:
            raise CommandError(
                f"{failed} of {processed * 2} events could not be sent to PostHog, "
                "run the command again."
            )
        self.stdout.write(
            self.style.SUCCESS(f"Alias and email of {processed} users sent to PostHog.")
        )
