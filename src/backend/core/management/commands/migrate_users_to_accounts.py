"""Replace the identity provider's subs of the users by accounts subs."""

import logging

from lasuite.oidc_login.management.commands.migrate_users_to_accounts import (
    Command as BaseCommand,
)

from core import models

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    """
    Migrate the active users only, and merge the duplicates.

    The users whose sub is unknown to accounts but whose email belongs to an accounts
    user (email conflicts) are left unchanged: their first login through accounts finds
    them by email (OIDC_FALLBACK_TO_EMAIL_FOR_IDENTIFICATION) and stores their accounts
    sub.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # The user which replaced each inactive holder, by primary key of the holder
        self._replacements = {}

    def get_users_queryset(self):
        """
        Leave out the inactive users, e.g. already merged into another user.

        Sent first, being older, they would take the email of the person in accounts and
        the active user would be an email conflict. They cannot log in anyway.
        """
        return super().get_users_queryset().filter(is_active=True)

    def handle_duplicate(self, user, holder):
        """
        Merge a user into the holder of its accounts sub, or the other way round.

        The holder keeps the accounts sub when it is active. An inactive holder, e.g.
        already merged into another user, is merged into the user, which gets the sub.
        """
        # The duplicates of a batch are all handed the holder found before any merge:
        # once replaced, the holder's next duplicates are duplicates of its replacement
        holder = self._replacements.get(holder.pk, holder)
        # Never expected: only the superusers have no email, and no sub either. A
        # reconciliation needs both emails
        if not user.email or not holder.email:
            logger.warning(
                "User %s: duplicate of user %s, not merged: no email",
                user.pk,
                holder.pk,
            )
            return False

        # The holder may come from a previous batch of this run: read its current state
        holder.refresh_from_db(fields=["is_active"])
        if holder.is_active:
            self._merge(user, into=holder)
            return False

        self._merge(holder, into=user)
        # Released before the user takes it: the sub is unique
        models.User.objects.filter(pk=holder.pk).update(sub=None, issuer=None)
        self._replacements[holder.pk] = user
        return True

    @staticmethod
    def _merge(user, into):
        """
        Merge a user into another one, as the admin does, then deactivate it.

        Without the email of the admin: the person did not ask for this merge.
        """
        # Created ready with both users set, so its save does not look them up by email
        models.UserReconciliation.objects.create(
            active_email=into.email,
            inactive_email=user.email,
            active_user=into,
            inactive_user=user,
            active_email_checked=True,
            inactive_email_checked=True,
            status="ready",
        ).process_reconciliation_request(notify=False)
        logger.info("User %s merged into user %s", user.pk, into.pk)
