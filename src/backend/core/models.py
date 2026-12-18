"""
Declare and configure the models for the impress core application
"""

# pylint: disable=too-many-lines

import operator
import string
import uuid
from collections import Counter
from datetime import timedelta
from functools import reduce
from logging import getLogger

from django.conf import settings
from django.contrib.auth import models as auth_models
from django.contrib.auth.base_user import AbstractBaseUser
from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex
from django.contrib.sites.models import Site
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import IntegrityError, models, transaction
from django.db.models import Count
from django.db.models.functions import Greatest, Left, Length, Now
from django.dispatch import Signal
from django.template.loader import render_to_string
from django.utils import timezone
from django.utils.functional import cached_property
from django.utils.text import capfirst
from django.utils.translation import get_language, override
from django.utils.translation import gettext_lazy as _

from rest_framework.exceptions import ValidationError
from timezone_field import TimeZoneField
from treebeard.mp_tree import MP_Node, MP_NodeManager, MP_NodeQuerySet

from core.choices import (
    PRIVILEGED_ROLES,
    LinkReachChoices,
    LinkRoleChoices,
    RoleChoices,
    get_equivalent_link_definition,
)
from core.services.yhub_services import YHubError, YHubService
from core.utils.treebeard import create_tree_node_with_retry
from core.validators import sub_validator

logger = getLogger(__name__)

# Sent once accesses were updated or deleted in bulk, without the signals and the
# methods of DocumentAccess: core.signals refreshes what they keep up to date.
document_accesses_bulk_changed = Signal()

# Sent with the ids and keys `delete_subtrees` returns: core.signals erases their
# content and objects once committed.
documents_deleted_for_good = Signal()


# ASCII only: PostgreSQL's UPPER() and Python's str.lower() also fold some
# non-ASCII letters into ASCII ones (ı to I, ſ to S), merging distinct addresses.
_ASCII_LOWERCASE_TABLE = str.maketrans(
    string.ascii_uppercase,
    string.ascii_lowercase,
)


def normalize_email(email):
    """Strip an email and lowercase its ASCII letters only."""
    if not email:
        return email
    return email.strip().translate(_ASCII_LOWERCASE_TABLE)


def get_trashbin_cutoff():
    """
    Calculate the cutoff datetime for soft-deleted items based on the retention policy.

    The function returns the current datetime minus the number of days specified in
    the TRASHBIN_CUTOFF_DAYS setting, indicating the oldest date for items that can
    remain in the trash bin.

    Returns:
        datetime: The cutoff datetime for soft-deleted items.
    """
    return timezone.now() - timedelta(days=settings.TRASHBIN_CUTOFF_DAYS)


def get_purge_cutoff():
    """
    Return the datetime before which a soft-deleted document can be purged for good.

    The grace period (PURGE_GRACE_DAYS) starts when the document leaves the trashbin:
    hidden to everyone by then, it is still there for a recovery by hand.
    """
    return get_trashbin_cutoff() - timedelta(days=settings.PURGE_GRACE_DAYS)


def blocks_purge():
    """
    Match the documents not past the purge cutoff: live, or with time left in
    the trashbin or the grace period. One in the subtree of a document refuses
    its purge.
    """
    return models.Q(ancestors_deleted_at__isnull=True) | models.Q(
        ancestors_deleted_at__gte=get_purge_cutoff()
    )


class DuplicateEmailError(Exception):
    """Raised when an email is already associated with a pre-existing user."""

    def __init__(self, message=None, email=None):
        """Set message and email to describe the exception."""
        self.message = message
        self.email = email
        super().__init__(self.message)


class BaseModel(models.Model):
    """
    Serves as an abstract base model for other models, ensuring that records are validated
    before saving as Django doesn't do it by default.

    Includes fields common to all models: a UUID primary key and creation/update timestamps.
    """

    id = models.UUIDField(
        verbose_name=_("id"),
        help_text=_("primary key for the record as UUID"),
        primary_key=True,
        default=uuid.uuid4,
        editable=False,
    )
    created_at = models.DateTimeField(
        verbose_name=_("created on"),
        help_text=_("date and time at which a record was created"),
        auto_now_add=True,
        editable=False,
    )
    updated_at = models.DateTimeField(
        verbose_name=_("updated on"),
        help_text=_("date and time at which a record was last updated"),
        auto_now=True,
        editable=False,
    )

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        """Call `full_clean` before saving."""
        self.full_clean()
        super().save(*args, **kwargs)


class UserManager(auth_models.UserManager):
    """Custom manager for User model with additional methods."""

    def get_user_by_sub_or_email(self, sub, email):
        """Fetch existing user by sub or email."""
        try:
            return self.get(sub=sub)
        except self.model.DoesNotExist as err:
            if not email:
                return None

            normalized_email = normalize_email(email)
            # A blank email would match the users stored without one
            if not normalized_email:
                return None

            if settings.OIDC_FALLBACK_TO_EMAIL_FOR_IDENTIFICATION:
                # Active users first, an inactive one is returned so the login is refused
                users = self.filter(email=normalized_email).order_by("-is_active")[:2]
                if len(users) == 2 and users[1].is_active:
                    raise DuplicateEmailError(
                        _("Several active users are associated with this email.")
                    ) from err
                return users[0] if users else None
            if (
                self.filter(email=normalized_email).exists()
                and not settings.OIDC_ALLOW_DUPLICATE_EMAILS
            ):
                raise DuplicateEmailError(
                    _(
                        "We couldn't find a user with this sub but the email is already "
                        "associated with a registered user."
                    )
                ) from err
        return None


class User(AbstractBaseUser, BaseModel, auth_models.PermissionsMixin):
    """User model to work with OIDC only authentication."""

    sub = models.CharField(
        _("sub"),
        help_text=_("Required. 255 characters or fewer. ASCII characters only."),
        max_length=255,
        validators=[sub_validator],
        unique=True,
        blank=True,
        null=True,
    )
    # A sub is only unique for its issuer. Null for the users created before this field.
    issuer = models.URLField(
        _("issuer"),
        help_text=_("The OIDC provider which issued the sub."),
        max_length=255,
        null=True,
        blank=True,
    )

    full_name = models.CharField(_("full name"), max_length=100, null=True, blank=True)
    short_name = models.CharField(
        _("short name"), max_length=100, null=True, blank=True
    )

    email = models.EmailField(_("identity email address"), blank=True, null=True)

    # Unlike the "email" field which stores the email coming from the OIDC token, this field
    # stores the email used by staff users to login to the admin site
    admin_email = models.EmailField(
        _("admin email address"), unique=True, blank=True, null=True
    )

    language = models.CharField(
        max_length=10,
        choices=settings.LANGUAGES,
        default=None,
        verbose_name=_("language"),
        help_text=_("The language in which the user wants to see the interface."),
        null=True,
        blank=True,
    )
    timezone = TimeZoneField(
        choices_display="WITH_GMT_OFFSET",
        use_pytz=False,
        default=settings.TIME_ZONE,
        help_text=_("The timezone in which the user wants to see times."),
    )
    is_device = models.BooleanField(
        _("device"),
        default=False,
        help_text=_("Whether the user is a device or a real user."),
    )
    is_staff = models.BooleanField(
        _("staff status"),
        default=False,
        help_text=_("Whether the user can log into this admin site."),
    )
    is_active = models.BooleanField(
        _("active"),
        default=True,
        help_text=_(
            "Whether this user should be treated as active. "
            "Unselect this instead of deleting accounts."
        ),
    )
    is_first_connection = models.BooleanField(
        _("first connection status"),
        default=True,
        help_text=_("Whether the user has completed the first connection process."),
    )

    objects = UserManager()

    USERNAME_FIELD = "admin_email"
    REQUIRED_FIELDS = []

    class Meta:
        db_table = "impress_user"
        verbose_name = _("user")
        verbose_name_plural = _("users")

    def __str__(self):
        return self.email or self.admin_email or str(self.id)

    def save(self, *args, **kwargs):
        """
        If it's a new user, give its user access to the documents they were invited to.
        """
        is_adding = self._state.adding
        self.email = normalize_email(self.email)
        super().save(*args, **kwargs)

        if is_adding:
            self._handle_onboarding_documents_access()
            self._duplicate_onboarding_sandbox_document()
            self._convert_valid_invitations()

    def delete(self, using=None, keep_parents=False):
        """Completely delete a user and its relations."""
        with transaction.atomic():
            self._delete_user_shared_documents_accesses()
            self._delete_user_sub_documents_owner_accesses()
            self._delete_documents_single_owner()
            self._clear_user_created_documents()

            return super().delete(using=using, keep_parents=keep_parents)

    def _delete_user_shared_documents_accesses(self):
        """
        accesses to delete where there are more than one owner.

        Create first a subquery to filter all the the accesses having more than one
        owner. Then use this subquery to filter the accesses belonging to this list of
        documents and to the user to delete
        """
        docs_ids = (
            DocumentAccess.objects.filter(role=RoleChoices.OWNER)
            .values("document_id")
            .annotate(owner_count=Count("id"))
            .filter(owner_count__gte=2)
            .values("document_id")
        )
        DocumentAccess.objects.filter(user=self, document_id__in=docs_ids).delete()

        logger.info(
            "user_delete: shared documents accesses for user %s have been deleted",
            self.id,
        )

    def _delete_user_sub_documents_owner_accesses(self):
        """
        Delete the owner accesses of the user on the sub-documents that an owner,
        user or team, owns through an ancestor: they stay in that tree.

        An ancestor that the user owns alone goes with its subtree all the same.
        Only versions before the rule giving accesses on roots only, an invitation
        sent then, a transfer in the admin or a move inside a tree leave such an
        access.
        """
        accesses = list(
            DocumentAccess.objects.filter(
                user=self, role=RoleChoices.OWNER, document__depth__gt=1
            ).values_list("id", "document__path")
        )
        if not accesses:
            return

        steplen = Document.steplen
        ancestors = {
            access_id: [path[:pos] for pos in range(steplen, len(path), steplen)]
            for access_id, path in accesses
        }
        owned_ancestors = set(
            DocumentAccess.objects.filter(
                role=RoleChoices.OWNER,
                document__path__in={
                    path for paths in ancestors.values() for path in paths
                },
            ).values_list("document__path", flat=True)
        )
        # one by one: `DocumentAccess.delete` clears the counts of the documents
        # that stay
        for access in DocumentAccess.objects.filter(
            pk__in=[
                access_id
                for access_id, paths in ancestors.items()
                if owned_ancestors.intersection(paths)
            ]
        ).select_related("document"):
            access.delete()

        logger.info(
            "user_delete: owner accesses for user %s on sub-documents owned through "
            "an ancestor have been deleted",
            self.id,
        )

    def _delete_documents_single_owner(self):
        """
        Delete for good the documents where the user is the single owner,
        whoever their descendants are shared with: their rows now, their
        content on the collaboration server and their objects once the
        deletion is committed.
        """
        document_ids, keys = Document.objects.filter(
            accesses__user=self, accesses__role=RoleChoices.OWNER
        ).delete_subtrees()
        logger.info(
            "user_delete: documents where the user %s is the sole owner deleted",
            self.id,
        )

        if document_ids:
            # core.signals queues `erase_documents`: a direct import is cyclic
            documents_deleted_for_good.send(
                sender=Document, document_ids=document_ids, keys=keys
            )

    def _clear_user_created_documents(self):
        """Set creator to Null for documents where the user is the creator."""
        Document.objects.filter(creator=self).update(creator=None)
        logger.info(
            "user_delete: documents created by user %s have been cleared",
            self.id,
        )

    def _handle_onboarding_documents_access(self):
        """
        If the user is new and there are documents configured to be given to new users,
        create link traces to these documents and pin them as favorites for the user.
        """
        if settings.USER_ONBOARDING_DOCUMENTS:
            onboarding_document_ids = set(settings.USER_ONBOARDING_DOCUMENTS)
            onboarding_link_traces = []
            favorite_documents = []
            for document_id in onboarding_document_ids:
                try:
                    document = Document.objects.get(id=document_id)
                except Document.DoesNotExist:
                    logger.warning(
                        "Onboarding document with id %s does not exist. Skipping.",
                        document_id,
                    )
                    continue

                if document.computed_link_reach == LinkReachChoices.RESTRICTED:
                    logger.warning(
                        "Onboarding on a restricted document is not allowed. Must be public or "
                        "connected. Restricted document: %s",
                        document_id,
                    )
                    continue

                onboarding_link_traces.append(LinkTrace(user=self, document=document))
                favorite_documents.append(
                    DocumentFavorite(user=self, document_id=document_id)
                )

            LinkTrace.objects.bulk_create(onboarding_link_traces)
            DocumentFavorite.objects.bulk_create(favorite_documents)

    def _duplicate_onboarding_sandbox_document(self):
        """
        If the user is new and there is a sandbox document configured,
        duplicate the sandbox document for the user

        The content of the template is read from the collaboration server, which
        owns it, and seeded into the copy under the identity of the user: the
        sandbox is theirs from its very first revision.
        """
        if settings.USER_ONBOARDING_SANDBOX_DOCUMENT:
            sandbox_id = settings.USER_ONBOARDING_SANDBOX_DOCUMENT
            try:
                template_document = Document.objects.get(id=sandbox_id)
            except Document.DoesNotExist:
                logger.warning(
                    "Onboarding sandbox document with id %s does not exist. Skipping.",
                    sandbox_id,
                )
                return

            service = YHubService(user=self)
            try:
                # a template the collaboration server holds nothing for is an
                # empty template: the sandbox is created, empty as well
                ydoc_update = service.get_ydoc(template_document)

                with transaction.atomic():
                    sandbox_document = create_tree_node_with_retry(
                        lambda: Document.add_root(
                            title=template_document.title,
                            attachments=template_document.attachments,
                            duplicated_from=template_document,
                            creator=self,
                        )
                    )

                    DocumentAccess.objects.create(
                        user=self, document=sandbox_document, role=RoleChoices.OWNER
                    )

                    if ydoc_update:
                        service.create_ydoc(sandbox_document, ydoc_update)
            except YHubError:
                # Onboarding is not worth failing a signup for, and a sandbox
                # the content of which could not be copied is not one we want
                # to leave behind: the transaction takes it back.
                logger.exception(
                    "Onboarding sandbox document with id %s could not be copied. Skipping.",
                    sandbox_id,
                )

    def _convert_valid_invitations(self):
        """
        Convert valid invitations to document accesses.
        Expired invitations are ignored.
        """
        valid_invitations = Invitation.objects.filter(
            email=normalize_email(self.email),
            created_at__gte=(
                timezone.now()
                - timedelta(seconds=settings.INVITATION_VALIDITY_DURATION)
            ),
        ).select_related("document")

        if not valid_invitations.exists():
            return

        DocumentAccess.objects.bulk_create(
            [
                DocumentAccess(
                    user=self, document=invitation.document, role=invitation.role
                )
                for invitation in valid_invitations
            ]
        )

        # Set creator of documents if not yet set (e.g. documents created via server-to-server API)
        document_ids = [invitation.document_id for invitation in valid_invitations]

        Document.objects.filter(id__in=document_ids, creator__isnull=True).update(
            creator=self
        )

        valid_invitations.delete()

    def send_email(self, subject, context=None, language=None):
        """Generate and send email to the user from a template."""
        emails = [self.email]
        context = context or {}
        domain = settings.EMAIL_URL_APP or Site.objects.get_current().domain

        language = language or get_language()
        context.update(
            {
                "brandname": settings.EMAIL_BRAND_NAME,
                "domain": domain,
                "logo_img": settings.EMAIL_LOGO_IMG,
            }
        )

        with override(language):
            msg_html = render_to_string("mail/html/template.html", context)
            msg_plain = render_to_string("mail/text/template.txt", context)
            subject = str(subject)  # Force translation

            try:
                send_mail(
                    capfirst(subject),
                    msg_plain,
                    settings.EMAIL_FROM,
                    emails,
                    html_message=msg_html,
                    fail_silently=False,
                )
            # SMTPException is a subclass of OSError. A timeout and a refused
            # connection are OSErrors too.
            except OSError as exception:
                logger.error("invitation to %s was not sent: %s", emails, exception)

    @cached_property
    def teams(self):
        """
        Get list of teams in which the user is, as a list of strings.
        Must be cached if retrieved remotely.
        """
        return []


# The reconciled users are asked for a confirmation by email
RECONCILED_USER_CHOICES = models.Q(email__isnull=False) & ~models.Q(email="")


class UserReconciliation(BaseModel):
    """Model to run batch jobs to replace an active user by another one"""

    active_email = models.EmailField(_("Active email address"))
    inactive_email = models.EmailField(_("Email address to deactivate"))
    active_email_checked = models.BooleanField(default=False)
    inactive_email_checked = models.BooleanField(default=False)
    active_user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="active_user",
        limit_choices_to=RECONCILED_USER_CHOICES,
    )
    inactive_user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="inactive_user",
        limit_choices_to=RECONCILED_USER_CHOICES,
    )
    active_email_confirmation_id = models.UUIDField(
        default=uuid.uuid4, unique=True, editable=False, null=True
    )
    inactive_email_confirmation_id = models.UUIDField(
        default=uuid.uuid4, unique=True, editable=False, null=True
    )
    source_unique_id = models.CharField(
        max_length=100,
        blank=True,
        null=True,
        verbose_name=_("Unique ID in the source file"),
    )

    status = models.CharField(
        max_length=20,
        choices=[
            ("pending", _("Pending")),
            ("ready", _("Ready")),
            ("done", _("Done")),
            ("error", _("Error")),
        ],
        default="pending",
    )
    logs = models.TextField(blank=True)

    class Meta:
        db_table = "impress_user_reconciliation"
        verbose_name = _("user reconciliation")
        verbose_name_plural = _("user reconciliations")
        ordering = ["-created_at"]

    def __str__(self):
        return f"Reconciliation from {self.inactive_email} to {self.active_email}"

    def save(self, *args, **kwargs):
        """
        For pending queries, identify the actual users and send validation emails
        """
        if self.status == "pending":
            # Keep the users picked in the admin: several users can share an email
            if self.active_user is None:
                self.active_user = User.objects.filter(
                    email=normalize_email(self.active_email)
                ).first()
            if self.inactive_user is None:
                self.inactive_user = User.objects.filter(
                    email=normalize_email(self.inactive_email)
                ).first()

            if self.active_user and self.active_user == self.inactive_user:
                self.status = "error"
                self.logs = "Error: Active and inactive emails are the same address."
            elif self.active_user and self.inactive_user:
                if not self.active_email_checked:
                    self.send_reconciliation_confirm_email(
                        self.active_user, "active", self.active_email_confirmation_id
                    )
                if not self.inactive_email_checked:
                    self.send_reconciliation_confirm_email(
                        self.inactive_user,
                        "inactive",
                        self.inactive_email_confirmation_id,
                    )
                self.status = "ready"
            else:
                self.status = "error"
                self.logs = "Error: Both active and inactive users need to exist."

        super().save(*args, **kwargs)

    @transaction.atomic
    def process_reconciliation_request(self, notify=True):
        """
        Process the reconciliation request as a transaction.

        - Transfer document accesses from inactive to active user, updating roles as needed.
        - Transfer document favorites from inactive to active user.
        - Transfer link traces from inactive to active user.
        - Transfer comment-related content from inactive to active user
          (threads, comments and reactions)
        - Transfer the documents created and the invitations issued by the inactive user
          to the active user.
        - Activate the active user and deactivate the inactive user.
        - Update the reconciliation entry itself.
        - Email the active user, unless `notify` is False.
        """

        # Prepare the data to perform the reconciliation on
        updated_accesses, removed_accesses = (
            self.prepare_documentaccess_reconciliation()
        )
        updated_linktraces, removed_linktraces = self.prepare_linktrace_reconciliation()
        update_favorites, removed_favorites = (
            self.prepare_document_favorite_reconciliation()
        )
        updated_threads = self.prepare_thread_reconciliation()
        updated_comments = self.prepare_comment_reconciliation()
        updated_reactions, removed_reactions = self.prepare_reaction_reconciliation()

        self.active_user.is_active = True
        self.inactive_user.is_active = False

        # Actually perform the bulk operations
        DocumentAccess.objects.bulk_update(updated_accesses, ["user", "role"])
        # Saved in bulk, without DocumentAccess.save()
        DocumentAskForAccess.delete_covered_by(updated_accesses)

        if removed_accesses:
            ids_to_delete = [entry.id for entry in removed_accesses]
            DocumentAccess.objects.filter(id__in=ids_to_delete).delete()

        # Updated in bulk, so without the signal that reports a changed access to
        # the collaboration server. Both users are concerned, the one gaining
        # the accesses and the one being deactivated: every connection of the
        # document is re-checked.
        from core.tasks.access import (  # noqa: PLC0415 # pylint: disable=import-outside-toplevel
            reset_service_connections_on_commit,
        )

        for document_id in {access.document_id for access in updated_accesses}:
            reset_service_connections_on_commit(document_id)

        document_accesses_bulk_changed.send(
            sender=DocumentAccess,
            users=[self.active_user, self.inactive_user],
            updated_accesses=updated_accesses,
            removed_accesses=removed_accesses,
        )

        DocumentFavorite.objects.bulk_update(update_favorites, ["user"])
        if removed_favorites:
            ids_to_delete = [entry.id for entry in removed_favorites]
            DocumentFavorite.objects.filter(id__in=ids_to_delete).delete()

        LinkTrace.objects.bulk_update(updated_linktraces, ["user"])
        if removed_linktraces:
            ids_to_delete = [entry.id for entry in removed_linktraces]
            LinkTrace.objects.filter(id__in=ids_to_delete).delete()

        Thread.objects.bulk_update(updated_threads, ["creator"])
        Comment.objects.bulk_update(updated_comments, ["user"])

        # pylint: disable=C0103
        ReactionThroughModel = Reaction.users.through
        reactions_to_create = []
        for updated_reaction in updated_reactions:
            reactions_to_create.append(
                ReactionThroughModel(
                    user_id=self.active_user.pk, reaction_id=updated_reaction.pk
                )
            )

        if reactions_to_create:
            ReactionThroughModel.objects.bulk_create(reactions_to_create)

        if removed_reactions:
            ids_to_delete = [entry.id for entry in removed_reactions]
            ReactionThroughModel.objects.filter(
                reaction_id__in=ids_to_delete, user_id=self.inactive_user.pk
            ).delete()

        # Soft deleted documents included, a restored document stays with the active user
        updated_documents = Document.objects.filter(creator=self.inactive_user).update(
            creator=self.active_user
        )
        updated_invitations = Invitation.objects.filter(
            issuer=self.inactive_user
        ).update(issuer=self.active_user)

        User.objects.bulk_update([self.active_user, self.inactive_user], ["is_active"])

        # Wrap up the reconciliation entry
        self.logs += f"""Requested update for {len(updated_accesses)} DocumentAccess items
            and deletion for {len(removed_accesses)} DocumentAccess items.\n"""
        self.logs += f"""Transferred {updated_documents} created Document items
            and {updated_invitations} issued Invitation items.\n"""
        self.status = "done"
        self.save()

        # Once committed: a reconciliation processed with others in one transaction,
        # from the admin, may still be rolled back with them
        if notify:
            transaction.on_commit(self.send_reconciliation_done_email)

    def prepare_documentaccess_reconciliation(self):
        """
        Prepare the reconciliation by transferring document accesses from the inactive user
        to the active user.
        """
        updated_accesses = []
        removed_accesses = []
        inactive_accesses = DocumentAccess.objects.filter(user=self.inactive_user)

        # Check documents where the active user already has access
        inactive_accesses_documents = inactive_accesses.values_list(
            "document", flat=True
        )
        existing_accesses = DocumentAccess.objects.filter(user=self.active_user).filter(
            document__in=inactive_accesses_documents
        )
        existing_roles_per_doc = dict(existing_accesses.values_list("document", "role"))

        for entry in inactive_accesses:
            if entry.document_id in existing_roles_per_doc:
                # Update role if needed
                existing_role = existing_roles_per_doc[entry.document_id]
                max_role = RoleChoices.max(entry.role, existing_role)
                if existing_role != max_role:
                    existing_access = existing_accesses.get(document=entry.document)
                    existing_access.role = max_role
                    updated_accesses.append(existing_access)
                removed_accesses.append(entry)
            else:
                entry.user = self.active_user
                updated_accesses.append(entry)

        return updated_accesses, removed_accesses

    def prepare_document_favorite_reconciliation(self):
        """
        Prepare the reconciliation by transferring document favorites from the inactive user
        to the active user.
        """
        updated_favorites = []
        removed_favorites = []

        existing_favorites = DocumentFavorite.objects.filter(user=self.active_user)
        existing_favorite_doc_ids = set(
            existing_favorites.values_list("document_id", flat=True)
        )

        inactive_favorites = DocumentFavorite.objects.filter(user=self.inactive_user)

        for entry in inactive_favorites:
            if entry.document_id in existing_favorite_doc_ids:
                removed_favorites.append(entry)
            else:
                entry.user = self.active_user
                updated_favorites.append(entry)

        return updated_favorites, removed_favorites

    def prepare_linktrace_reconciliation(self):
        """
        Prepare the reconciliation by transferring link traces from the inactive user
        to the active user.
        """
        updated_linktraces = []
        removed_linktraces = []

        existing_linktraces = LinkTrace.objects.filter(user=self.active_user)
        inactive_linktraces = LinkTrace.objects.filter(user=self.inactive_user)

        for entry in inactive_linktraces:
            if existing_linktraces.filter(document=entry.document).exists():
                removed_linktraces.append(entry)
            else:
                entry.user = self.active_user
                updated_linktraces.append(entry)

        return updated_linktraces, removed_linktraces

    def prepare_thread_reconciliation(self):
        """
        Prepare the reconciliation by transferring threads from the inactive user
        to the active user.
        """
        updated_threads = []

        inactive_threads = Thread.objects.filter(creator=self.inactive_user)

        for entry in inactive_threads:
            entry.creator = self.active_user
            updated_threads.append(entry)

        return updated_threads

    def prepare_comment_reconciliation(self):
        """
        Prepare the reconciliation by transferring comments from the inactive user
        to the active user.
        """
        updated_comments = []

        inactive_comments = Comment.objects.filter(user=self.inactive_user)

        for entry in inactive_comments:
            entry.user = self.active_user
            updated_comments.append(entry)

        return updated_comments

    def prepare_reaction_reconciliation(self):
        """
        Prepare the reconciliation by creating missing reactions for the active user
        (ie, the ones that exist for the inactive user but not the active user)
        and then deleting all reactions of the inactive user.
        """

        inactive_reactions = Reaction.objects.filter(users=self.inactive_user)
        updated_reactions = inactive_reactions.exclude(users=self.active_user)

        return updated_reactions, inactive_reactions

    def send_reconciliation_confirm_email(
        self, user, user_type, confirmation_id, language=None
    ):
        """Method allowing to send confirmation email for reconciliation requests."""
        language = language or get_language()
        domain = settings.EMAIL_URL_APP or Site.objects.get_current().domain

        message = _(
            """You have requested a reconciliation of your user accounts on Docs.
            To confirm that you are the one who initiated the request
            and that this email belongs to you:"""
        )

        with override(language):
            subject = _("Confirm by clicking the link to start the reconciliation")
            context = {
                "title": subject,
                "message": message,
                "link": f"{domain}/user-reconciliations/{user_type}/{confirmation_id}/",
                "link_label": str(_("Click here")),
                "button_label": str(_("Confirm")),
            }

        user.send_email(subject, context, language)

    def send_reconciliation_done_email(self, language=None):
        """Method allowing to send done email for reconciliation requests."""
        language = language or get_language()
        domain = settings.EMAIL_URL_APP or Site.objects.get_current().domain

        message = _(
            """Your reconciliation request has been processed.
            New documents are likely associated with your account:"""
        )

        with override(language):
            subject = _("Your accounts have been merged")
            context = {
                "title": subject,
                "message": message,
                "link": f"{domain}/",
                "link_label": str(_("Click here to see")),
                "button_label": str(_("See my documents")),
            }

        self.active_user.send_email(subject, context, language)


class UserReconciliationCsvImport(BaseModel):
    """Model to import reconciliations requests from an external source
    (eg, )"""

    file = models.FileField(upload_to="imports/", verbose_name=_("CSV file"))
    status = models.CharField(
        max_length=20,
        choices=[
            ("pending", _("Pending")),
            ("running", _("Running")),
            ("done", _("Done")),
            ("error", _("Error")),
        ],
        default="pending",
    )
    logs = models.TextField(blank=True)

    class Meta:
        db_table = "impress_user_reconciliation_csv_import"
        verbose_name = _("user reconciliation CSV import")
        verbose_name_plural = _("user reconciliation CSV imports")

    def __str__(self):
        return f"User reconciliation CSV import {self.id}"

    def send_email(self, subject, emails, context=None, language=None):
        """Generate and send email to the user from a template."""
        context = context or {}
        domain = settings.EMAIL_URL_APP or Site.objects.get_current().domain
        language = language or get_language()
        context.update(
            {
                "brandname": settings.EMAIL_BRAND_NAME,
                "domain": domain,
                "logo_img": settings.EMAIL_LOGO_IMG,
            }
        )

        with override(language):
            msg_html = render_to_string("mail/html/template.html", context)
            msg_plain = render_to_string("mail/text/template.txt", context)
            subject = str(subject)  # Force translation

            try:
                send_mail(
                    capfirst(subject),
                    msg_plain,
                    settings.EMAIL_FROM,
                    emails,
                    html_message=msg_html,
                    fail_silently=False,
                )
            # SMTPException is a subclass of OSError. A timeout and a refused
            # connection are OSErrors too.
            except OSError as exception:
                logger.error("invitation to %s was not sent: %s", emails, exception)

    def send_reconciliation_error_email(
        self, recipient_email, other_email, language=None
    ):
        """Method allowing to send email for reconciliation requests with errors."""
        language = language or get_language()

        emails = [recipient_email]

        message = _(
            """Your request for reconciliation was unsuccessful.
            Reconciliation failed for the following email addresses:
            {recipient_email}, {other_email}.
            Please check for typos.
            You can submit another request with the valid email addresses."""
        ).format(recipient_email=recipient_email, other_email=other_email)

        with override(language):
            subject = _("Reconciliation of your Docs accounts not completed")
            context = {
                "title": subject,
                "message": message,
                "link": settings.USER_RECONCILIATION_FORM_URL,
                "link_label": str(_("Click here")),
                "button_label": str(_("Make a new request")),
            }

        self.send_email(subject, emails, context, language)


class BaseAccess(BaseModel):
    """Base model for accesses to handle resources."""

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
    )
    team = models.CharField(max_length=100, blank=True)
    role = models.CharField(
        max_length=20, choices=RoleChoices.choices, default=RoleChoices.READER
    )

    class Meta:
        abstract = True


class DocumentQuerySet(MP_NodeQuerySet):
    """
    Custom queryset for the Document model, providing additional methods
    to filter documents based on user permissions.
    """

    def readable_per_se(self, user):
        """
        Filters the queryset to return documents on which the given user has
        direct access, team access or link access. This will not return all the
        documents that a user can read because it can be obtained via an ancestor.
        :param user: The user for whom readable documents are to be fetched.
        :return: A queryset of documents for which the user has direct access,
            team access or link access.
        """
        if user.is_authenticated:
            return self.filter(
                models.Q(accesses__user=user)
                | models.Q(accesses__team__in=user.teams)
                | ~models.Q(link_reach=LinkReachChoices.RESTRICTED)
            )

        return self.filter(link_reach=LinkReachChoices.PUBLIC)

    def annotate_is_favorite(self, user):
        """
        Annotate document queryset with the favorite status for the current user.
        """
        if user.is_authenticated:
            favorite_exists_subquery = DocumentFavorite.objects.filter(
                document_id=models.OuterRef("pk"), user=user
            )
            return self.annotate(is_favorite=models.Exists(favorite_exists_subquery))

        return self.annotate(is_favorite=models.Value(False))

    def annotate_user_roles(self, user):
        """
        Annotate document queryset with the roles of the current user
        on the document or its ancestors (`user_roles`), and on the root of its
        tree (`user_root_roles`).
        """
        output_field = ArrayField(base_field=models.CharField())

        if user.is_authenticated:
            user_accesses = DocumentAccess.objects.filter(
                models.Q(user=user) | models.Q(team__in=user.teams)
            )
            user_roles_subquery = user_accesses.filter(
                document__path=Left(models.OuterRef("path"), Length("document__path")),
            ).values_list("role", flat=True)
            user_root_roles_subquery = user_accesses.filter(
                document__path=Left(models.OuterRef("path"), Document.steplen),
            ).values_list("role", flat=True)

            return self.annotate(
                user_roles=models.Func(
                    user_roles_subquery, function="ARRAY", output_field=output_field
                ),
                user_root_roles=models.Func(
                    user_root_roles_subquery,
                    function="ARRAY",
                    output_field=output_field,
                ),
            )

        return self.annotate(
            user_roles=models.Value([], output_field=output_field),
            user_root_roles=models.Value([], output_field=output_field),
        )

    def annotate_user_has_link_trace(self, user):
        """
        Annotate document queryset with a boolean to know if the current user
        has a link_trace on the current document.
        """

        if user.is_authenticated:
            link_trace_exists_subquery = LinkTrace.objects.filter(
                document_id=models.OuterRef("pk"), user=user
            )
            return self.annotate(
                user_has_link_trace=models.Exists(link_trace_exists_subquery)
            )

        return self.annotate(user_has_link_trace=models.Value(False))

    def iter_purge_roots(self):
        """
        Yield each document past the purge cutoff, the top of each subtree only
        as purging a document takes its subtree, with the ids of the documents
        of its subtree that refuse its purge (`blocks_purge`), as an
        `(id, blocker_ids)` pair.

        Only the document deleted carries `deleted_at`, its descendants carry the
        deletion in `ancestors_deleted_at`. A descendant deleted on its own before
        its ancestor keeps its own, older, `deleted_at`: it is skipped when that
        ancestor is past the cutoff too, unless the purge of that ancestor is
        refused, as its own may not be. Ordered by path, a subtree is contiguous,
        so comparing with the last root accepted is enough.
        """
        root_path = None
        for document_id, path in (
            self.filter(deleted_at__lt=get_purge_cutoff())
            .order_by("path")
            .values_list("id", "path")
            .iterator()
        ):
            if root_path is not None and path.startswith(root_path):
                continue
            blocker_ids = list(
                self.model.objects.filter(blocks_purge(), path__startswith=path)
                .order_by("path")
                .values_list("id", flat=True)
            )
            if not blocker_ids:
                root_path = path
            yield document_id, blocker_ids

    def delete_subtrees(self):
        """
        Delete the rows of these documents and of their whole subtree, whatever
        their deletion state. Run it in a transaction.

        Return the ids of the documents deleted, and the keys that their
        attachments list out of their own prefixes: nothing lists these keys
        once the rows are gone. `erase_contents` takes both, to erase the
        content and the objects of the documents.
        """
        # locked, so that a move does not give their paths to other documents
        paths = list(
            self.select_for_update(of=("self",))
            .order_by("path")
            .values_list("path", flat=True)
        )
        if not paths:
            return [], []

        rows = (
            self.model.objects.filter(
                reduce(
                    operator.or_, (models.Q(path__startswith=path) for path in paths)
                )
            )
            .select_for_update()
            .order_by("path")
            .values_list("id", "path", "deleted_at", "attachments")
        )
        document_ids, keys, root_path = [], set(), None
        removed_children = Counter()
        for row_id, path, deleted_at, attachments in rows:
            document_ids.append(row_id)
            keys.update(attachments or [])
            # ordered by path, a subtree is contiguous
            if root_path is not None and path.startswith(root_path):
                continue
            root_path = path
            # `numchild` counts the children not deleted on their own
            if deleted_at is None and len(path) > self.model.steplen:
                removed_children[path[: -self.model.steplen]] += 1

        for parent_path, count in removed_children.items():
            # floored as treebeard does, a stale count failing no deletion
            self.model.objects.filter(path=parent_path).update(
                numchild=Greatest(models.F("numchild") - count, 0)
            )
        # Django's own delete, as treebeard's lowers the `numchild` of the parent
        # of a document deleted on its own a second time
        models.QuerySet.delete(self.model.objects.filter(pk__in=document_ids))

        document_ids = [str(document_id) for document_id in document_ids]
        erased = set(document_ids)
        return document_ids, sorted(
            key for key in keys if key.split("/", 1)[0] not in erased
        )


class DocumentManager(MP_NodeManager.from_queryset(DocumentQuerySet)):
    """
    Custom manager for the Document model, enabling the use of the custom
    queryset methods directly from the model manager.
    """

    def get_queryset(self):
        """Sets the custom queryset as the default."""
        return self._queryset_class(self.model).order_by("path")


# pylint: disable=too-many-public-methods,too-many-instance-attributes
class Document(MP_Node, BaseModel):
    """Pad document, the content of which lives in the collaboration server."""

    title = models.CharField(_("title"), max_length=255, null=True, blank=True)
    excerpt = models.TextField(_("excerpt"), max_length=300, null=True, blank=True)
    link_reach = models.CharField(
        max_length=20,
        choices=LinkReachChoices.choices,
        default=LinkReachChoices.RESTRICTED,
    )
    link_role = models.CharField(
        max_length=20, choices=LinkRoleChoices.choices, default=LinkRoleChoices.READER
    )
    creator = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        related_name="documents_created",
        blank=True,
        null=True,
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    ancestors_deleted_at = models.DateTimeField(null=True, blank=True)
    has_deleted_children = models.BooleanField(default=False)
    duplicated_from = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        related_name="duplicates",
        editable=False,
        blank=True,
        null=True,
    )
    attachments = ArrayField(
        models.CharField(max_length=255),
        default=list,
        editable=False,
        blank=True,
        null=True,
    )
    subtree_updated_at = models.DateTimeField(
        verbose_name=_("subtree updated on"),
        help_text=_(
            "date and time at which the document or one of its descendants "
            "was last updated"
        ),
        default=timezone.now,
        # for the rows inserted by an instance not yet aware of this field
        db_default=Now(),
        editable=False,
    )

    # Tree structure
    alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    steplen = 7  # nb siblings max: 3,521,614,606,208
    node_order_by = []  # Manual ordering

    path = models.CharField(max_length=7 * 36, unique=True, db_collation="C")

    objects = DocumentManager()

    class Meta:
        db_table = "impress_document"
        ordering = ("path",)
        verbose_name = _("Document")
        verbose_name_plural = _("Documents")
        indexes = [
            # Used by media-auth to find the document(s) holding an attachment
            # key without scanning the table (attachments @> [key]).
            GinIndex(fields=["attachments"], name="document_attachments_gin"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(deleted_at__isnull=True)
                    | models.Q(deleted_at=models.F("ancestors_deleted_at"))
                ),
                name="check_deleted_at_matches_ancestors_deleted_at_when_set",
            ),
        ]

    def __str__(self):
        return str(self.title) if self.title else str(_("Untitled Document"))

    def __init__(self, *args, **kwargs):
        """Initialize cache property."""
        super().__init__(*args, **kwargs)
        self._ancestors_link_definition = None
        self._computed_link_definition = None

    def save(self, *args, **kwargs):
        """Report a new `updated_at` to the subtree date of the document and its ancestors."""
        super().save(*args, **kwargs)

        update_fields = kwargs.get("update_fields")
        if update_fields is None or "updated_at" in update_fields:
            self.propagate_subtree_updated_at(self.updated_at)

    def is_leaf(self):
        """
        :returns: True if the node is has no children
        """
        return not self.has_deleted_children and self.numchild == 0

    def forget_purged_children(self):
        """
        Treat as a leaf a document whose children are all gone, while its
        counts say otherwise: treebeard trusts them to place a new child, and
        the purge deletes deleted children without touching their parent's
        `has_deleted_children`, maybe after this document was read.
        """
        if not self.is_leaf() and not self.get_children().exists():
            self.numchild = 0
            self.has_deleted_children = False

    def add_child(self, **kwargs):
        """Add a child, placed from the children left (`forget_purged_children`)."""
        self.forget_purged_children()
        return super().add_child(**kwargs)

    @property
    def key_base(self):
        """Key base of the location where the document is stored in object storage."""
        if not self.pk:
            raise RuntimeError(
                "The document instance must be saved before requesting a storage key."
            )
        return str(self.pk)

    @property
    def file_key(self):
        """
        Key of the legacy object storage file that used to hold the content.

        The collaboration server owns the content now, and Django neither reads
        nor writes this object any more. The key outlives it: the collaboration
        server seeds a room from that object on first access and replays its
        versions to rebuild the history, and `clean_document` purges it so that
        a document it reset cannot be seeded back from what it left behind.
        """
        return f"{self.key_base}/file"

    def get_self_and_ancestors_paths(self):
        """
        Return the paths of the document and of all its ancestors, computed from
        the materialized path without querying the database.

        Filtering on `path__in` with this list hits the unique index on `path`,
        whereas comparing `path` with `LEFT(value, LENGTH(path))` forces a
        sequential scan of the whole table.
        """
        return [
            self.path[:pos]
            for pos in range(self.steplen, len(self.path) + 1, self.steplen)
        ]

    def move(self, target, pos=None):
        """
        Move the document, placed from the children left
        (`forget_purged_children`), and report its subtree date to its new
        ancestors.
        """
        if pos in ("first-child", "last-child", "sorted-child"):
            target.forget_purged_children()
        super().move(target, pos=pos)

        # treebeard moves the rows in SQL: the instance still holds its old path
        self.refresh_from_db(fields=["path", "depth", "subtree_updated_at"])
        self.propagate_subtree_updated_at(self.subtree_updated_at)

    def propagate_subtree_updated_at(self, updated_at):
        """
        Raise the subtree date of the document and of its ancestors to `updated_at`.

        The list view shows the highest document of a tree a user can access,
        ordered by this date: it moves up when any document below it changes.

        The ancestor paths are prefixes of the path, the update hits the unique
        index on `path`. It never moves a date back, and does not go through
        `save`: the `updated_at` of the ancestors, and so their search index, are
        left alone.
        """
        Document.objects.filter(
            path__in=self.get_self_and_ancestors_paths(),
            subtree_updated_at__lt=updated_at,
        ).update(subtree_updated_at=updated_at)

        if (
            "subtree_updated_at" not in self.get_deferred_fields()
            and self.subtree_updated_at < updated_at
        ):
            self.subtree_updated_at = updated_at

    def get_nb_accesses_cache_key(self):
        """Generate a unique cache key for each document."""
        return f"document_{self.id!s}_nb_accesses"

    def get_nb_accesses(self):
        """
        Calculate the number of accesses:
        - directly attached to the document
        - attached to any of the document's ancestors
        """
        cache_key = self.get_nb_accesses_cache_key()
        nb_accesses = cache.get(cache_key)

        if nb_accesses is None:
            nb_accesses = (
                DocumentAccess.objects.filter(document=self).count(),
                DocumentAccess.objects.filter(
                    document__path__in=self.get_self_and_ancestors_paths(),
                    document__ancestors_deleted_at__isnull=True,
                ).count(),
            )
            cache.set(
                cache_key, nb_accesses, settings.DOCUMENT_NB_ACCESSES_CACHE_TIMEOUT
            )

        return nb_accesses

    @property
    def nb_accesses_direct(self):
        """Returns the number of accesses related to the document or one of its ancestors."""
        return self.get_nb_accesses()[0]

    @property
    def nb_accesses_ancestors(self):
        """Returns the number of accesses related to the document or one of its ancestors."""
        return self.get_nb_accesses()[1]

    # the link definition as it was loaded from, or saved to, the database
    _saved_link_definition = None

    @classmethod
    def from_db(cls, db, field_names, values):
        """Load a document, remembering its link definition to spot its changes."""
        instance = super().from_db(db, field_names, values)
        instance.remember_link_definition()  # pylint: disable=no-member
        return instance

    def refresh_from_db(self, *args, **kwargs):
        """
        Reload a document, taking a new snapshot of the link fields reloaded.

        Django reloads a single field this way when a deferred one is read:
        the other one keeps its snapshot, its value in memory may be unsaved.
        """
        super().refresh_from_db(*args, **kwargs)
        # `fields` is the second positional argument of Django's signature
        fields = kwargs.get("fields", args[1] if len(args) > 1 else None)
        if fields is None or {"link_reach", "link_role"} & set(fields):
            self.remember_link_definition(fields)

    def remember_link_definition(self, fields=None):
        """
        Snapshot the link definition as it is in the database.

        Read from the instance's own state so that a deferred field is not
        loaded for it; a field not loaded is remembered as unknown. Naming
        `fields` restricts the snapshot to the link fields among them, the
        others keep what was remembered of them.
        """
        reach, role = self._saved_link_definition or (None, None)
        if fields is None or "link_reach" in fields:
            reach = self.__dict__.get("link_reach")
        if fields is None or "link_role" in fields:
            role = self.__dict__.get("link_role")
        self._saved_link_definition = (reach, role)

    def link_definition_changed(self):
        """
        Tell whether `link_reach` or `link_role` differ from the last snapshot.

        A document that was never loaded from the database, nor saved, is
        reported as changed: nothing is known of what its link definition was.
        """
        if self._saved_link_definition is None:
            return True
        return self._saved_link_definition != (self.link_reach, self.link_role)

    def invalidate_nb_accesses_cache(self):
        """
        Invalidate the cache for number of accesses, including on affected descendants.
        Args:
            path: can optionally be passed as argument (useful when invalidating cache for a
                document we just deleted)
        """

        for document in Document.objects.filter(path__startswith=self.path).only("id"):
            cache_key = document.get_nb_accesses_cache_key()
            cache.delete(cache_key)

    def get_role(self, user):
        """Return the roles a user has on a document."""
        if not user.is_authenticated:
            return None

        try:
            roles = self.user_roles or []
        except AttributeError:
            roles = DocumentAccess.objects.filter(
                models.Q(user=user) | models.Q(team__in=user.teams),
                document__path__in=self.get_self_and_ancestors_paths(),
            ).values_list("role", flat=True)

        return RoleChoices.max(*roles)

    def get_root_role(self, user):
        """Return the role a user has on the root of the document's tree."""
        if not user.is_authenticated:
            return None

        if self.is_root():
            return self.get_role(user)

        try:
            roles = self.user_root_roles or []
        except AttributeError:
            roles = DocumentAccess.objects.filter(
                models.Q(user=user) | models.Q(team__in=user.teams),
                document__path=self.path[: self.steplen],
            ).values_list("role", flat=True)

        return RoleChoices.max(*roles)

    def has_link_trace(self, user):
        """Return if the user has a link trace on this document."""

        if not user.is_authenticated:
            return False

        try:
            return self.user_has_link_trace
        except AttributeError:
            return LinkTrace.objects.filter(document=self, user=user).exists()

    def compute_ancestors_links_paths_mapping(self):
        """
        Compute the ancestors links for the current document up to the highest readable ancestor.
        """
        ancestors = (
            (self.get_ancestors() | self._meta.model.objects.filter(pk=self.pk))
            .filter(ancestors_deleted_at__isnull=True)
            .order_by("path")
            .only("path", "link_reach", "link_role")
        )
        ancestors_links = []
        paths_links_mapping = {}

        for ancestor in ancestors:
            ancestors_links.append(
                {"link_reach": ancestor.link_reach, "link_role": ancestor.link_role}
            )
            paths_links_mapping[ancestor.path] = ancestors_links.copy()

        return paths_links_mapping

    @property
    def link_definition(self):
        """Returns link reach/role as a definition in dictionary format."""
        return {"link_reach": self.link_reach, "link_role": self.link_role}

    @property
    def ancestors_link_definition(self):
        """Link definition equivalent to all document's ancestors."""
        if getattr(self, "_ancestors_link_definition", None) is None:
            if self.depth <= 1:
                ancestors_links = []
            else:
                mapping = self.compute_ancestors_links_paths_mapping()
                ancestors_links = mapping.get(self.path[: -self.steplen], [])
            self._ancestors_link_definition = get_equivalent_link_definition(
                ancestors_links
            )

        return self._ancestors_link_definition

    @ancestors_link_definition.setter
    def ancestors_link_definition(self, definition):
        """Cache the ancestors_link_definition."""
        self._ancestors_link_definition = definition

    @property
    def ancestors_link_reach(self):
        """Link reach equivalent to all document's ancestors."""
        return self.ancestors_link_definition["link_reach"]

    @property
    def ancestors_link_role(self):
        """Link role equivalent to all document's ancestors."""
        return self.ancestors_link_definition["link_role"]

    @property
    def computed_link_definition(self):
        """
        Link reach/role on the document, combining inherited ancestors' link
        definitions and the document's own link definition.
        """
        if getattr(self, "_computed_link_definition", None) is None:
            self._computed_link_definition = get_equivalent_link_definition(
                [self.ancestors_link_definition, self.link_definition]
            )
        return self._computed_link_definition

    @property
    def computed_link_reach(self):
        """Actual link reach on the document."""
        return self.computed_link_definition["link_reach"]

    @property
    def computed_link_role(self):
        """Actual link role on the document."""
        return self.computed_link_definition["link_role"]

    def get_abilities(self, user):  # pylint: disable=too-many-locals
        """
        Compute and return abilities for a given user on the document.
        """
        # First get the role based on specific access
        role = self.get_role(user)

        # Characteristics that are based only on specific access
        is_owner = role == RoleChoices.OWNER
        is_deleted = self.ancestors_deleted_at
        is_owner_or_admin = (is_owner or role == RoleChoices.ADMIN) and not is_deleted

        # Compute access roles before adding link roles because we don't
        # want anonymous users to access versions (we wouldn't know from
        # which date to allow them anyway)
        # Anonymous users should also not see document accesses
        #
        # This is what `versions_list` reports. The history itself lives in the
        # collaboration server, which reads the ability to decide whether to ask
        # this backend for the caller's access — the `created_at` it answers with
        # bounds what it serves. So the ability and `accesses/me/` have to agree,
        # and a test holds them to it
        # (test_api_document_accesses_me_agrees_with_the_versions_list_ability).
        has_access_role = bool(role) and not is_deleted
        can_update_from_access = (
            is_owner_or_admin or role == RoleChoices.EDITOR
        ) and not is_deleted

        # compute can_leave
        # An authenticated user can leave a document if it has a non
        # privileged role on the document or access to it with a link_trace
        can_leave = (
            user.is_authenticated
            and not is_deleted
            and (
                (has_access_role and not is_owner_or_admin)
                or (not has_access_role and self.has_link_trace(user))
            )
        )

        link_select_options = LinkReachChoices.get_select_options(
            **self.ancestors_link_definition
        )
        link_definition = get_equivalent_link_definition(
            [
                self.ancestors_link_definition,
                {"link_reach": self.link_reach, "link_role": self.link_role},
            ]
        )

        link_reach = link_definition["link_reach"]
        if link_reach == LinkReachChoices.PUBLIC or (
            link_reach == LinkReachChoices.AUTHENTICATED and user.is_authenticated
        ):
            role = RoleChoices.max(role, link_definition["link_role"])

        can_get = bool(role) and not is_deleted
        retrieve = can_get or is_owner
        can_update = (
            is_owner_or_admin or role == RoleChoices.EDITOR
        ) and not is_deleted
        can_comment = (can_update or role == RoleChoices.COMMENTER) and not is_deleted
        # Creating a child requires an actual access with at least an editor
        # role on the tree: a link definition alone is not enough
        can_create_children = can_update_from_access and user.is_authenticated
        # A creator keeps the destroy ability only while they can still create
        # children here, not on authorship alone: a removed or downgraded
        # creator must not delete the branch (and what others wrote under it).
        # They can also only delete a document without children: `numchild`
        # leaves out the children in the trashbin
        can_destroy = (
            is_owner
            if self.is_root()
            else (
                is_owner_or_admin
                or (
                    can_create_children
                    and self.creator_id == user.pk
                    and self.numchild == 0
                )
            )
        ) and not is_deleted

        ai_allow_reach_from = settings.AI_ALLOW_REACH_FROM
        ai_access = any(
            [
                ai_allow_reach_from == LinkReachChoices.PUBLIC and can_update,
                ai_allow_reach_from == LinkReachChoices.AUTHENTICATED
                and user.is_authenticated
                and can_update,
                ai_allow_reach_from == LinkReachChoices.RESTRICTED
                and can_update_from_access,
            ]
        )

        return {
            # Inside a tree, access comes from the ancestors or the link reach:
            # people are only added to a root
            "accesses_create": is_owner_or_admin and self.is_root(),
            "accesses_manage": is_owner_or_admin,
            "accesses_view": has_access_role,
            "ai_proxy": ai_access,
            "ai_transform": ai_access,
            "ai_translate": ai_access,
            "attachment_upload": can_update,
            "media_check": can_get,
            "children_list": can_get,
            "children_create": can_create_children,
            "collaboration_auth": can_get,
            "comment": can_comment,
            "formatted_content": can_get,
            "cors_proxy": can_get,
            "descendants": can_get,
            "destroy": can_destroy,
            "duplicate": can_get and user.is_authenticated,
            "favorite": can_get and user.is_authenticated,
            "link_configuration": is_owner_or_admin,
            "invite_owner": is_owner and not is_deleted,
            "leave": can_leave,
            "mention": has_access_role and can_comment,
            "move": is_owner_or_admin and not is_deleted,
            # Taking a document out of its tree takes it away from everyone who
            # has access to it through the tree: only the owners of the root may
            "move_to_another_tree": is_owner
            and not is_deleted
            and (self.is_root() or self.get_root_role(user) == RoleChoices.OWNER),
            "partial_update": can_update,
            "restore": is_owner and bool(self.deleted_at),
            "retrieve": retrieve,
            "media_auth": can_get,
            "link_select_options": link_select_options,
            "tree": retrieve,
            "update": can_update,
            "versions_list": has_access_role,
            "search": can_get,
        }

    def send_email(self, subject, emails, context=None, language=None):
        """Generate and send email from a template.

        Keys passed in `context` take precedence over the default values.
        """
        domain = settings.EMAIL_URL_APP or Site.objects.get_current().domain
        language = language or get_language()
        context = {
            "brandname": settings.EMAIL_BRAND_NAME,
            "document": self,
            "domain": domain,
            "link": f"{domain}/docs/{self.id}/?utm_source=docssharelink&utm_campaign={self.id}",
            "link_label": self.title or str(_("Untitled Document")),
            "button_label": _("Open"),
            "logo_img": settings.EMAIL_LOGO_IMG,
            **(context or {}),
        }

        with override(language):
            msg_html = render_to_string("mail/html/template.html", context)
            msg_plain = render_to_string("mail/text/template.txt", context)
            subject = str(subject)  # Force translation

            try:
                send_mail(
                    capfirst(subject),
                    msg_plain,
                    settings.EMAIL_FROM,
                    emails,
                    html_message=msg_html,
                    fail_silently=False,
                )
            # SMTPException is a subclass of OSError. A timeout and a refused
            # connection are OSErrors too.
            except OSError as exception:
                logger.error("invitation to %s was not sent: %s", emails, exception)

    def send_invitation_email(self, email, role, sender, language=None):
        """Method allowing a user to send an email invitation to another user for a document."""
        language = language or get_language()
        role = RoleChoices(role).label
        sender_name = sender.full_name or sender.email
        sender_name_email = (
            f"{sender.full_name:s} ({sender.email})"
            if sender.full_name
            else sender.email
        )

        with override(language):
            context = {
                "title": _("{name} shared a document with you!").format(
                    name=sender_name
                ),
                "message": _(
                    '{name} invited you with the role "{role}" on the following document:'
                ).format(name=sender_name_email, role=role.lower()),
            }
            subject = (
                context["title"]
                if not self.title
                else _("{name} shared a document with you: {title}").format(
                    name=sender_name, title=self.title
                )
            )

        self.send_email(subject, [email], context, language)

    @transaction.atomic
    def soft_delete(self):
        """
        Soft delete the document, marking the deletion on descendants.
        We still keep the .delete() method untouched for programmatic purposes.
        """
        if (
            self._meta.model.objects.filter(
                models.Q(deleted_at__isnull=False)
                | models.Q(ancestors_deleted_at__isnull=False),
                pk=self.pk,
            ).exists()
            or self.get_ancestors().filter(deleted_at__isnull=False).exists()
        ):
            raise RuntimeError(
                "This document is already deleted or has deleted ancestors."
            )

        self.ancestors_deleted_at = self.deleted_at = timezone.now()
        self.save()
        self.invalidate_nb_accesses_cache()

        if self.depth > 1:
            self._meta.model.objects.filter(pk=self.get_parent().pk).update(
                numchild=models.F("numchild") - 1,
                has_deleted_children=True,
            )

        # Mark all descendants as soft deleted
        self.get_descendants().filter(ancestors_deleted_at__isnull=True).update(
            ancestors_deleted_at=self.ancestors_deleted_at,
            updated_at=self.updated_at,
            subtree_updated_at=self.updated_at,
        )

    @transaction.atomic
    def restore(self):
        """Cancelling a soft delete with checks."""
        # This should not happen
        if self._meta.model.objects.filter(
            pk=self.pk, deleted_at__isnull=True
        ).exists():
            raise RuntimeError("This document is not deleted.")

        if self.deleted_at < get_trashbin_cutoff():
            raise RuntimeError(
                "This document has left the trashbin and cannot be restored."
            )

        # save the current deleted_at value to exclude it from the descendants update
        current_deleted_at = self.deleted_at

        # Restore the current document
        self.deleted_at = None

        # Calculate the minimum `deleted_at` among all ancestors
        ancestors_deleted_at = (
            self.get_ancestors()
            .filter(deleted_at__isnull=False)
            .order_by("deleted_at")
            .values_list("deleted_at", flat=True)
            .first()
        )
        self.ancestors_deleted_at = ancestors_deleted_at
        self.save(update_fields=["deleted_at", "ancestors_deleted_at"])
        self.invalidate_nb_accesses_cache()

        self.get_descendants().exclude(
            models.Q(deleted_at__isnull=False)
            | models.Q(ancestors_deleted_at__lt=current_deleted_at)
        ).update(ancestors_deleted_at=self.ancestors_deleted_at)

        if self.depth > 1:
            self._meta.model.objects.filter(pk=self.get_parent().pk).update(
                numchild=models.F("numchild") + 1
            )


class LinkTrace(BaseModel):
    """
    Relation model to trace accesses to a document via a link by a logged-in user.
    This is necessary to show the document in the user's list of documents even
    though the user does not have a role on the document.
    """

    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="link_traces",
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="link_traces")

    class Meta:
        db_table = "impress_link_trace"
        verbose_name = _("Document/user link trace")
        verbose_name_plural = _("Document/user link traces")
        constraints = [
            models.UniqueConstraint(
                fields=["user", "document"],
                name="unique_link_trace_document_user",
                violation_error_message=_(
                    "A link trace already exists for this document/user."
                ),
            ),
        ]

    def __str__(self):
        return f"{self.user!s} trace on document {self.document!s}"


class DocumentFavorite(BaseModel):
    """Relation model to store a user's favorite documents."""

    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="favorited_by_users",
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="favorite_documents"
    )

    class Meta:
        db_table = "impress_document_favorite"
        verbose_name = _("Document favorite")
        verbose_name_plural = _("Document favorites")
        constraints = [
            models.UniqueConstraint(
                fields=["user", "document"],
                name="unique_document_favorite_user",
                violation_error_message=_(
                    "This document is already targeted by a favorite relation instance "
                    "for the same user."
                ),
            ),
        ]

    def __str__(self):
        return f"{self.user!s} favorite on document {self.document!s}"


class DocumentAccess(BaseAccess):
    """Relation model to give access to a document for a user or a team with a role."""

    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="accesses",
    )

    class Meta:
        db_table = "impress_document_access"
        ordering = ("-created_at",)
        verbose_name = _("Document/user relation")
        verbose_name_plural = _("Document/user relations")
        constraints = [
            models.UniqueConstraint(
                fields=["user", "document"],
                condition=models.Q(user__isnull=False),  # Exclude null users
                name="unique_document_user",
                violation_error_message=_("This user is already in this document."),
            ),
            models.UniqueConstraint(
                fields=["team", "document"],
                condition=models.Q(team__gt=""),  # Exclude empty string teams
                name="unique_document_team",
                violation_error_message=_("This team is already in this document."),
            ),
            models.CheckConstraint(
                condition=models.Q(user__isnull=False, team="")
                | models.Q(user__isnull=True, team__gt=""),
                name="check_document_access_either_user_or_team",
                violation_error_message=_("Either user or team must be set, not both."),
            ),
        ]

    def __str__(self):
        return f"{self.user!s} is {self.role:s} in document {self.document!s}"

    def save(self, *args, **kwargs):
        """
        Override save to clear the document's cache for number of accesses, and to
        delete the access requests this access now covers.
        """
        super().save(*args, **kwargs)
        self.document.invalidate_nb_accesses_cache()
        # A partial save may leave fields unsaved: cover from what is stored then
        DocumentAskForAccess.delete_covered_by(
            [self]
            if kwargs.get("update_fields") is None
            else DocumentAccess.objects.filter(pk=self.pk)
        )

    @property
    def target_key(self):
        """Get a unique key for the actor targeted by the access, without possible conflict."""
        return f"user:{self.user_id!s}" if self.user_id else f"team:{self.team:s}"

    def delete(self, *args, **kwargs):
        """Override delete to clear the document's cache for number of accesses."""
        super().delete(*args, **kwargs)
        self.document.invalidate_nb_accesses_cache()

    def set_user_roles_tuple(self, ancestors_role, current_role):
        """
        Set a precomputed (ancestor_role, current_role) tuple for this instance.

        This avoids querying the database in `get_roles_tuple()` and is useful
        when roles are already known, such as in bulk serialization.

        Args:
            ancestor_role (str | None): Highest role on any ancestor document.
            current_role (str | None): Role on the current document.
        """
        # pylint: disable=attribute-defined-outside-init
        self._prefetched_user_roles_tuple = (ancestors_role, current_role)

    def get_user_roles_tuple(self, user):
        """
        Return a tuple of:
        - the highest role the user has on any ancestor of the document
        - the role the user has on the current document

        If roles have been explicitly set using `set_user_roles_tuple()`,
        those will be returned instead of querying the database.

        This allows viewsets or serializers to precompute roles for performance
        when handling multiple documents at once.

        Args:
            user (User): The user whose roles are being evaluated.

        Returns:
            tuple[str | None, str | None]: (max_ancestor_role, current_document_role)
        """
        if not user.is_authenticated:
            return None, None

        try:
            return self._prefetched_user_roles_tuple
        except AttributeError:
            pass

        ancestors = (
            self.document.get_ancestors() | Document.objects.filter(pk=self.document_id)
        ).filter(ancestors_deleted_at__isnull=True)

        access_tuples = DocumentAccess.objects.filter(
            models.Q(user=user) | models.Q(team__in=user.teams),
            document__in=ancestors,
        ).values_list("document_id", "role")

        ancestors_roles = []
        current_roles = []
        for doc_id, role in access_tuples:
            if doc_id == self.document_id:
                current_roles.append(role)
            else:
                ancestors_roles.append(role)

        return RoleChoices.max(*ancestors_roles), RoleChoices.max(*current_roles)

    def get_abilities(self, user):
        """
        Compute and return abilities for a given user on the document access.
        """
        ancestors_role, current_role = self.get_user_roles_tuple(user)
        role = RoleChoices.max(ancestors_role, current_role)
        is_owner_or_admin = role in PRIVILEGED_ROLES

        if self.role == RoleChoices.OWNER:
            can_delete = role == RoleChoices.OWNER and (
                # check if document is not root trying to avoid an extra query
                self.document.depth > 1
                or DocumentAccess.objects.filter(
                    document_id=self.document_id, role=RoleChoices.OWNER
                ).count()
                > 1
            )
            set_role_to = RoleChoices.values if can_delete else []
        else:
            can_delete = is_owner_or_admin
            set_role_to = []
            if is_owner_or_admin:
                set_role_to.extend(
                    [
                        RoleChoices.READER,
                        RoleChoices.COMMENTER,
                        RoleChoices.EDITOR,
                        RoleChoices.ADMIN,
                    ]
                )
            if role == RoleChoices.OWNER:
                set_role_to.append(RoleChoices.OWNER)

        # Filter out roles that would be lower than the one the user already has
        ancestors_role_priority = RoleChoices.get_priority(
            getattr(self, "max_ancestors_role", None)
        )
        set_role_to = [
            candidate_role
            for candidate_role in set_role_to
            if RoleChoices.get_priority(candidate_role) >= ancestors_role_priority
        ]
        # An access on a sub-document predates the rule that only roots get
        # accesses: it may be lowered or deleted, never raised
        if self.document.depth > 1:
            set_role_to = [
                candidate_role
                for candidate_role in set_role_to
                if RoleChoices.get_priority(candidate_role)
                <= RoleChoices.get_priority(self.role)
            ]
        if len(set_role_to) == 1:
            set_role_to = []

        return {
            "destroy": can_delete,
            "update": bool(set_role_to) and is_owner_or_admin,
            "partial_update": bool(set_role_to) and is_owner_or_admin,
            "retrieve": (self.user and self.user.id == user.id) or is_owner_or_admin,
            "set_role_to": set_role_to,
        }


class DocumentAskForAccess(BaseModel):
    """Relation model to ask for access to a document."""

    document = models.ForeignKey(
        Document, on_delete=models.CASCADE, related_name="ask_for_accesses"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="ask_for_accesses"
    )

    role = models.CharField(
        max_length=20, choices=RoleChoices.choices, default=RoleChoices.READER
    )

    class Meta:
        db_table = "impress_document_ask_for_access"
        verbose_name = _("Document ask for access")
        verbose_name_plural = _("Document ask for accesses")
        constraints = [
            models.UniqueConstraint(
                fields=["user", "document"],
                name="unique_document_ask_for_access_user",
                violation_error_message=_(
                    "This user has already asked for access to this document."
                ),
            ),
        ]

    def __str__(self):
        return f"{self.user!s} asked for access to document {self.document!s}"

    @classmethod
    def delete_covered_by(cls, accesses):
        """
        Delete the pending requests that the given accesses cover: their user holds
        the role requested or a higher one. Granted another way than by accepting it,
        a request would otherwise stay pending in the share dialog for nothing.
        """
        query = models.Q()
        for access in accesses:
            if access.user_id is None:
                continue
            priority = RoleChoices.get_priority(access.role)
            query |= models.Q(
                document_id=access.document_id,
                user_id=access.user_id,
                role__in=[
                    role
                    for role in RoleChoices.values
                    if RoleChoices.get_priority(role) <= priority
                ],
            )
        if query:
            cls.objects.filter(query).delete()

    def get_abilities(self, user):
        """Compute and return abilities for a given user."""
        user_role = self.document.get_role(user)
        is_admin_or_owner = user_role in PRIVILEGED_ROLES

        # Accepting never lowers a role: only the roles above the requester's can be
        # given, up to the role of the user accepting
        requester_priority = RoleChoices.get_priority(self.get_requester_role())
        set_role_to = [
            role
            for role in RoleChoices.values
            if requester_priority
            < RoleChoices.get_priority(role)
            <= RoleChoices.get_priority(user_role)
        ]

        return {
            "destroy": is_admin_or_owner,
            "update": is_admin_or_owner,
            "partial_update": is_admin_or_owner,
            "retrieve": is_admin_or_owner,
            "accept": is_admin_or_owner,
            "set_role_to": set_role_to,
        }

    def get_requester_role(self):
        """
        Return the role the requester holds on the document. Queried rather than read
        with Document.get_role, which would answer with the roles annotated on the
        document for the current user, the one accepting.
        """
        return RoleChoices.max(
            *DocumentAccess.objects.filter(
                models.Q(user=self.user) | models.Q(team__in=self.user.teams),
                document__path__in=self.document.get_self_and_ancestors_paths(),
            ).values_list("role", flat=True)
        )

    def _get_locked_access(self):
        """Return the requester's access to the document, locked, or None."""
        return (
            DocumentAccess.objects.select_for_update()
            .filter(document=self.document, user=self.user)
            .first()
        )

    def _get_or_create_locked_access(self, role):
        """
        Like get_or_create, under a lock: return the requester's access to the
        document and whether it was just created with the given role.
        """
        access = self._get_locked_access()
        if access is not None:
            return access, False
        try:
            # Savepoint: a failed insert must leave the outer transaction usable
            with transaction.atomic():
                access = DocumentAccess.objects.create(
                    document=self.document, user=self.user, role=role
                )
            return access, True
        # BaseModel.save() runs full_clean(), which reports the unique constraint first
        except DjangoValidationError, IntegrityError:
            # Created concurrently since our read, when there was nothing to lock
            access = self._get_locked_access()
            if access is None:
                raise
            return access, False

    def accept(self, role=None):
        """
        Accept the request: give the user an access to the document, or raise the role
        of the access they already have.

        It never lowers a role. A request can outlive its reason (the user was given a
        role another way since), and lowering a role is a change made on the access
        itself, where the rights of the caller on that access are checked: an owner
        must not be demoted through an old request.
        """
        if role is None:
            role = self.role

        with transaction.atomic():
            access, created = self._get_or_create_locked_access(role)
            if not created:
                if RoleChoices.get_priority(role) <= RoleChoices.get_priority(
                    access.role
                ):
                    raise ValidationError(
                        {
                            "detail": _(
                                "This user already has this role or a higher one "
                                "on this document."
                            )
                        }
                    )
                access.role = role
                access.save()
            # May already be gone: saving the access deletes the requests it covers
            self.delete()

    def send_ask_for_access_email(self, email, language=None):
        """
        Method allowing a user to send an email notification when asking for access to a document.
        """

        language = language or get_language()
        sender = self.user
        sender_name = sender.full_name or sender.email
        sender_name_email = (
            f"{sender.full_name:s} ({sender.email})"
            if sender.full_name
            else sender.email
        )

        with override(language):
            context = {
                "title": _("{name} would like access to a document!").format(
                    name=sender_name
                ),
                "message": _(
                    "{name} would like access to the following document:"
                ).format(name=sender_name_email),
            }
            subject = (
                context["title"]
                if not self.document.title
                else _("{name} is asking for access to the document: {title}").format(
                    name=sender_name, title=self.document.title
                )
            )

        self.document.send_email(subject, [email], context, language)


class Thread(BaseModel):
    """Discussion thread attached to a document.

    A thread groups one or many comments. For backward compatibility with the
    existing frontend (useComments hook) we still expose a flattened serializer
    that returns a "content" field representing the first comment's body.
    """

    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="threads",
    )
    creator = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="threads",
        null=True,
        blank=True,
    )
    resolved = models.BooleanField(default=False)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="resolved_threads",
        null=True,
        blank=True,
    )
    metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "impress_thread"
        ordering = ("-created_at",)
        verbose_name = _("Thread")
        verbose_name_plural = _("Threads")

    def __str__(self):
        author = self.creator or _("Anonymous")
        return f"Thread by {author!s} on {self.document!s}"

    def get_abilities(self, user):
        """Compute and return abilities for a given user (mirrors comment logic)."""
        role = self.document.get_role(user)
        doc_abilities = self.document.get_abilities(user)
        read_access = doc_abilities.get("comment", False)
        write_access = read_access and (
            self.creator == user or role in [RoleChoices.OWNER, RoleChoices.ADMIN]
        )
        return {
            "destroy": write_access,
            "update": write_access,
            "partial_update": write_access,
            "resolve": write_access,
            "unresolve": write_access,
            "retrieve": read_access,
        }

    @property
    def first_comment(self):
        """Return the first createdcomment of the thread."""
        return self.comments.order_by("created_at").first()


class Comment(BaseModel):
    """A comment belonging to a thread."""

    thread = models.ForeignKey(
        Thread,
        on_delete=models.CASCADE,
        related_name="comments",
    )
    user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="thread_comment",
        null=True,
        blank=True,
    )
    body = models.JSONField()
    metadata = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "impress_comment"
        ordering = ("created_at",)
        verbose_name = _("Comment")
        verbose_name_plural = _("Comments")

    def __str__(self):
        """Return the string representation of the comment."""
        author = self.user or _("Anonymous")
        return f"Comment by {author!s} on thread {self.thread_id}"

    def get_abilities(self, user):
        """Return the abilities of the comment."""
        role = self.thread.document.get_role(user)
        doc_abilities = self.thread.document.get_abilities(user)
        read_access = doc_abilities.get("comment", False)
        can_react = read_access and user.is_authenticated
        is_author = self.user == user
        can_moderate = read_access and (
            is_author or role in [RoleChoices.OWNER, RoleChoices.ADMIN]
        )
        return {
            "destroy": can_moderate,
            "update": read_access and is_author,
            "partial_update": read_access and is_author,
            "reactions": can_react,
            "retrieve": read_access,
        }


class Reaction(BaseModel):
    """Aggregated reactions for a given emoji on a comment.

    We store one row per (comment, emoji) and maintain the list of user IDs who
    reacted with that emoji. This matches the frontend interface where a
    reaction exposes: emoji, createdAt (first reaction date) and userIds.
    """

    comment = models.ForeignKey(
        Comment,
        on_delete=models.CASCADE,
        related_name="reactions",
    )
    emoji = models.CharField(max_length=32)
    users = models.ManyToManyField(User, related_name="reactions")

    class Meta:
        db_table = "impress_comment_reaction"
        constraints = [
            models.UniqueConstraint(
                fields=["comment", "emoji"],
                name="unique_comment_emoji",
                violation_error_message=_(
                    "This emoji has already been reacted to this comment."
                ),
            ),
        ]
        verbose_name = _("Reaction")
        verbose_name_plural = _("Reactions")

    def __str__(self):
        """Return the string representation of the reaction."""
        return f"Reaction {self.emoji} on comment {self.comment.id}"


# The notification guard only has to cover the window between the cooldown
# check and the `notified_at` save: a leaked key (e.g. killed worker) must not
# silence a context for the whole cooldown period
MENTION_NOTIFICATION_GUARD_TIMEOUT_SECONDS = 60


class Mention(BaseModel):
    """A mention of a user in a document body or in a comment thread.

    A mention record is always created, but the email notification is only
    sent if no notification was already sent to the same user in the same
    context (the document or a specific thread) within the cooldown period.
    """

    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="mentions",
    )
    anchor_id = models.TextField()
    thread = models.ForeignKey(
        Thread,
        on_delete=models.CASCADE,
        related_name="mentions",
        null=True,
        blank=True,
    )
    mentioned_user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="mentions_received",
        null=True,
        blank=True,
    )
    mentioned_by_user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="mentions_sent",
    )
    notified_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "impress_mention"
        ordering = ("-created_at",)
        verbose_name = _("Mention")
        verbose_name_plural = _("Mentions")
        indexes = [
            models.Index(
                fields=["mentioned_user", "-created_at"],
                name="mention_user_created_idx",
            ),
            models.Index(
                fields=["document", "mentioned_user"],
                name="mention_document_user_idx",
            ),
        ]

    def __str__(self):
        mentioned = self.mentioned_user or _("a deleted user")
        return (
            f"{self.mentioned_by_user!s} mentioned {mentioned!s} on {self.document!s}"
        )

    def clean(self):
        """Validate that the thread, if any, belongs to the mention's document."""
        super().clean()
        if self.thread_id and self.thread.document_id != self.document_id:
            raise ValidationError(
                {"thread_id": [_("The thread does not belong to this document.")]}
            )

    def is_notification_in_cooldown(self):
        """Return whether the mentioned user was already notified in the same context
        (same document and thread, the document body when the thread is null) within
        the cooldown period."""
        cooldown_start = timezone.now() - timedelta(
            minutes=settings.MENTION_NOTIFICATION_COOLDOWN_MINUTES
        )
        return (
            self._meta.model.objects.filter(
                document_id=self.document_id,
                mentioned_user_id=self.mentioned_user_id,
                thread_id=self.thread_id,
                notified_at__isnull=False,
                created_at__gt=cooldown_start,
            )
            .exclude(pk=self.pk)
            .exists()
        )

    @property
    def notification_guard_key(self):
        """Cache key claiming a notification slot for this mention's context."""
        return (
            "mention-notify:"
            f"{self.document_id}:{self.mentioned_user_id}:{self.thread_id or ''}"
        )

    def notify(self, language=None):
        """Send the mention notification email unless the context is in cooldown.

        Set `notified_at` on the mention and return True if an email was sent,
        return False otherwise.
        """

        if self.mentioned_user_id == self.mentioned_by_user_id:
            return False

        user = self.mentioned_user
        if user is None or not user.email or self.is_notification_in_cooldown():
            return False

        # Guard against concurrent notification tasks for the same context.
        # cache.add is atomic on the shared Redis backend: only the first task
        # acquires the key and proceeds, the others get False.
        # When the cache is down we send anyway, the guard is
        # best-effort and the database cooldown still applies
        if (
            cache.add(
                self.notification_guard_key,
                str(self.pk),
                timeout=MENTION_NOTIFICATION_GUARD_TIMEOUT_SECONDS,
            )
            is False
        ):
            return False

        sender = self.mentioned_by_user
        language = (
            language or user.language or sender.language or settings.LANGUAGE_CODE
        )
        sender_name = sender.full_name or sender.email
        domain = settings.EMAIL_URL_APP or Site.objects.get_current().domain

        with override(language):
            title = self.document.title or str(_("Untitled Document"))
            if self.thread_id:
                subject = _('{name} mentioned you in a comment in "{title}"').format(
                    name=sender_name, title=title
                )
                message = _(
                    "{name} mentioned you in a comment in the following document:"
                ).format(name=sender_name)
            else:
                subject = _('{name} mentioned you in "{title}"').format(
                    name=sender_name, title=title
                )
                message = _("{name} mentioned you in the following document:").format(
                    name=sender_name
                )
            context = {
                "title": subject,
                "message": message,
                "link": f"{domain}/docs/{self.document_id}/#{self.anchor_id}",
            }

        sent = False
        try:
            self.document.send_email(subject, [user.email], context, language)
            self.notified_at = timezone.now()
            self.save(update_fields=["notified_at", "updated_at"])
            sent = True
        finally:
            # Release the context so the next mention can notify
            if not sent:
                cache.delete(self.notification_guard_key)

        return True


class Invitation(BaseModel):
    """User invitation to a document."""

    email = models.EmailField(_("email address"), null=False, blank=False)
    document = models.ForeignKey(
        Document,
        on_delete=models.CASCADE,
        related_name="invitations",
    )
    role = models.CharField(
        max_length=20, choices=RoleChoices.choices, default=RoleChoices.READER
    )
    issuer = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="invitations",
        blank=True,
        null=True,
    )

    class Meta:
        db_table = "impress_invitation"
        verbose_name = _("Document invitation")
        verbose_name_plural = _("Document invitations")
        constraints = [
            models.UniqueConstraint(
                fields=["email", "document"], name="email_and_document_unique_together"
            )
        ]

    def __str__(self):
        return f"{self.email} invited to {self.document}"

    def save(self, *args, **kwargs):
        """Normalize the email before saving."""
        self.email = normalize_email(self.email)
        super().save(*args, **kwargs)

    def clean(self):
        """Validate fields."""
        super().clean()

        # Check if an identity already exists for the provided email
        if (
            User.objects.filter(email=normalize_email(self.email)).exists()
            and not settings.OIDC_ALLOW_DUPLICATE_EMAILS
        ):
            raise ValidationError(
                {"email": [_("This email is already associated to a registered user.")]}
            )

    @property
    def is_expired(self):
        """Calculate if invitation is still valid or has expired."""
        if not self.created_at:
            return None

        validity_duration = timedelta(seconds=settings.INVITATION_VALIDITY_DURATION)
        return timezone.now() > (self.created_at + validity_duration)

    def get_abilities(self, user):
        """
        Compute and return abilities for a given user.

        The role of the user counts the ancestors of the document, as for its
        accesses. The list view precomputes it once for the page (`user_role`).
        """
        try:
            role = self.user_role
        except AttributeError:
            role = self.document.get_role(user)

        is_admin_or_owner = role in PRIVILEGED_ROLES
        # Only owners may grant ownership, so only they may alter or cancel an
        # owner invitation, as for owner accesses
        can_manage = (
            role == RoleChoices.OWNER
            if self.role == RoleChoices.OWNER
            else is_admin_or_owner
        )
        set_role_to = (
            [
                candidate_role
                for candidate_role in RoleChoices.values
                if RoleChoices.get_priority(candidate_role)
                <= RoleChoices.get_priority(role)
            ]
            if can_manage
            else []
        )
        # As for accesses, an invitation on a sub-document predates the rule
        # that only roots get them: it may be lowered or deleted, never raised
        if self.document.depth > 1:
            set_role_to = [
                candidate_role
                for candidate_role in set_role_to
                if RoleChoices.get_priority(candidate_role)
                <= RoleChoices.get_priority(self.role)
            ]

        return {
            "destroy": can_manage,
            "update": can_manage,
            "partial_update": can_manage,
            "retrieve": is_admin_or_owner,
            "set_role_to": set_role_to,
        }


class DocumentMigrationStatus(models.TextChoices):
    """What became of a document handed to the collaboration server to migrate."""

    MIGRATED = "ok", _("Migrated")
    ALREADY = "already", _("Already migrated")
    EMPTY = "empty", _("Nothing in the object storage")
    NOTHING = "nothing", _("No readable version")
    FAILED = "failed", _("Failed")


class DocumentMigration(models.Model):
    """
    What the collaboration server did with the legacy content of a document.

    The ledger of the backfill: the collaboration server keeps its own set of
    the documents it migrated, but only of those it actually wrote history for.
    A document it found nothing for is not in it and would be handed over again
    on every run, and a valkey configured to evict would lose the set entirely.
    This table is what the command reads to know what is left to do, and what
    an operator reads to know how it went.
    """

    document = models.OneToOneField(
        Document,
        on_delete=models.CASCADE,
        related_name="migration",
        primary_key=True,
    )
    status = models.CharField(
        max_length=10,
        choices=DocumentMigrationStatus.choices,
        verbose_name=_("status"),
    )
    versions = models.PositiveIntegerField(default=0, verbose_name=_("versions"))
    applied = models.PositiveIntegerField(
        default=0,
        verbose_name=_("applied"),
        help_text=_("versions that added content, one activity entry each"),
    )
    skipped = models.PositiveIntegerField(
        default=0,
        verbose_name=_("skipped"),
        help_text=_("versions that could not be read"),
    )
    dropped = models.PositiveIntegerField(
        default=0,
        verbose_name=_("dropped"),
        help_text=_("versions older than the ones the server replays"),
    )
    duration_ms = models.PositiveIntegerField(default=0, verbose_name=_("duration"))
    error = models.TextField(blank=True, default="", verbose_name=_("error"))
    updated_at = models.DateTimeField(auto_now=True, verbose_name=_("updated on"))

    class Meta:
        db_table = "impress_document_migration"
        verbose_name = _("Document migration")
        verbose_name_plural = _("Document migrations")
        indexes = [models.Index(fields=["status"])]

    def __str__(self):
        return f"{self.document_id!s}: {self.status:s}"
