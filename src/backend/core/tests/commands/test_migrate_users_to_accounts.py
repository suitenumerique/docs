"""Unit tests for the `migrate_users_to_accounts` command, as customized by Docs."""

import json
from io import StringIO

from django.core import mail
from django.core.management import call_command

import pytest
import responses

from core import factories, models

pytestmark = pytest.mark.django_db

ENDPOINT = "https://accounts.example.com/api/v1.0/o/users-import/"
ISSUER = "https://accounts.example.com/api/v1.0/o"


@pytest.fixture(name="accounts")
def accounts_fixture(settings):
    """
    Fake the users import endpoint of accounts.

    Fill `matches` with the accounts sub of each sub to match: the other subs are
    created, with an accounts sub derived from theirs. Each request is kept in `sent`.
    """
    settings.OIDC_OP_USERS_IMPORT_ENDPOINT = ENDPOINT
    settings.OIDC_OP_URL = ISSUER

    class Accounts:
        """The state of the fake endpoint."""

        matches = {}
        sent = []

    def answer(request):
        payload = json.loads(request.body)
        Accounts.sent.append(payload)
        results = []
        for user in payload["users"]:
            if user["sub"] in Accounts.matches:
                status, accounts_sub = (
                    "identity_provider",
                    Accounts.matches[user["sub"]],
                )
            elif payload["dry_run"]:
                status, accounts_sub = "to_create", None
            else:
                status, accounts_sub = "created", f"accounts-{user['sub']}"
            results.append(
                {"pk": user["pk"], "status": status, "accounts_sub": accounts_sub}
            )
        return 200, {}, json.dumps({"results": results})

    with responses.RequestsMock(assert_all_requests_are_fired=False) as rsps:
        rsps.add_callback(responses.POST, ENDPOINT, callback=answer)
        yield Accounts


def run_command(*args):
    """Run the command and return what it wrote."""
    stdout = StringIO()
    call_command("migrate_users_to_accounts", *args, stdout=stdout)
    return stdout.getvalue()


def sent_pks(accounts):
    """The primary keys of the users sent to accounts."""
    return {user["pk"] for payload in accounts.sent for user in payload["users"]}


def test_commands_migrate_users_to_accounts_active_users_only(accounts):
    """The inactive users should keep their sub, without being sent to accounts."""
    active = factories.UserFactory(sub="active")
    inactive = factories.UserFactory(sub="inactive", is_active=False)

    run_command()

    assert sent_pks(accounts) == {str(active.pk)}
    active.refresh_from_db()
    assert (active.sub, active.issuer) == ("accounts-active", ISSUER)
    inactive.refresh_from_db()
    assert (inactive.sub, inactive.issuer) == ("inactive", None)


def test_commands_migrate_users_to_accounts_duplicate_active_holder(
    accounts, django_capture_on_commit_callbacks
):
    """
    A user whose accounts sub is held by an active user should be merged into it,
    without email: the holder keeps the sub and gets the accesses.
    """
    holder = factories.UserFactory(sub="accounts-sub", issuer=ISSUER)
    user = factories.UserFactory(sub="proconnect-sub")
    access = factories.UserDocumentAccessFactory(user=user)
    accounts.matches = {"proconnect-sub": "accounts-sub"}

    with django_capture_on_commit_callbacks(execute=True):
        output = run_command()

    assert "'duplicate': 1" in output
    # pylint: disable-next=no-member
    assert len(mail.outbox) == 0
    user.refresh_from_db()
    assert user.is_active is False
    assert (user.sub, user.issuer) == ("proconnect-sub", None)
    holder.refresh_from_db()
    assert holder.is_active is True
    assert (holder.sub, holder.issuer) == ("accounts-sub", ISSUER)
    access.refresh_from_db()
    assert access.user == holder
    reconciliation = models.UserReconciliation.objects.get()
    assert reconciliation.inactive_user == user
    assert reconciliation.active_user == holder
    assert reconciliation.status == "done"


def test_commands_migrate_users_to_accounts_duplicate_inactive_holder(accounts):
    """
    A user whose accounts sub is held by an inactive user should get the sub, and the
    holder be merged into it.
    """
    holder = factories.UserFactory(sub="accounts-sub", issuer=ISSUER, is_active=False)
    access = factories.UserDocumentAccessFactory(user=holder)
    user = factories.UserFactory(sub="proconnect-sub")
    accounts.matches = {"proconnect-sub": "accounts-sub"}

    output = run_command()

    assert "'duplicate': 1" in output
    user.refresh_from_db()
    assert user.is_active is True
    assert (user.sub, user.issuer) == ("accounts-sub", ISSUER)
    holder.refresh_from_db()
    assert holder.is_active is False
    assert (holder.sub, holder.issuer) == (None, None)
    access.refresh_from_db()
    assert access.user == user


def test_commands_migrate_users_to_accounts_duplicate_in_the_same_run(accounts):
    """Two users matched with the same accounts sub, in two batches, should be merged."""
    first = factories.UserFactory(sub="first")
    second = factories.UserFactory(sub="second")
    accounts.matches = {"first": "accounts-sub", "second": "accounts-sub"}

    run_command("--batch-size", "1")

    first.refresh_from_db()
    assert (first.sub, first.issuer, first.is_active) == ("accounts-sub", ISSUER, True)
    second.refresh_from_db()
    assert (second.sub, second.is_active) == ("second", False)


def test_commands_migrate_users_to_accounts_duplicates_of_an_inactive_holder(accounts):
    """
    Two users of a batch matched with the sub of an inactive holder: the first should
    take the sub, the holder and the second user be merged into it.
    """
    holder = factories.UserFactory(sub="accounts-sub", issuer=ISSUER, is_active=False)
    first = factories.UserFactory(sub="first")
    second = factories.UserFactory(sub="second")
    accounts.matches = {"first": "accounts-sub", "second": "accounts-sub"}

    output = run_command()

    assert "'duplicate': 2" in output
    first.refresh_from_db()
    assert (first.sub, first.issuer, first.is_active) == ("accounts-sub", ISSUER, True)
    holder.refresh_from_db()
    assert (holder.sub, holder.is_active) == (None, False)
    second.refresh_from_db()
    assert (second.sub, second.is_active) == ("second", False)
    merges = models.UserReconciliation.objects.values_list(
        "inactive_user", "active_user", "status"
    )
    assert set(merges) == {(holder.pk, first.pk, "done"), (second.pk, first.pk, "done")}


@pytest.mark.parametrize("email", [None, ""])
def test_commands_migrate_users_to_accounts_duplicate_without_email(accounts, email):
    """A duplicate without email should be left unchanged, as the admin refuses it."""
    holder = factories.UserFactory(sub="accounts-sub", issuer=ISSUER)
    user = factories.UserFactory(sub="proconnect-sub", email=email)
    accounts.matches = {"proconnect-sub": "accounts-sub"}

    run_command()

    user.refresh_from_db()
    assert (user.sub, user.is_active) == ("proconnect-sub", True)
    holder.refresh_from_db()
    assert holder.is_active is True
    assert not models.UserReconciliation.objects.exists()


def test_commands_migrate_users_to_accounts_dry_run(accounts):
    """A dry run should neither merge the duplicates nor store any sub."""
    factories.UserFactory(sub="accounts-sub", issuer=ISSUER)
    user = factories.UserFactory(sub="proconnect-sub")
    other = factories.UserFactory(sub="other")
    accounts.matches = {"proconnect-sub": "accounts-sub"}

    output = run_command("--dry-run")

    assert "'duplicate': 1" in output
    assert "'to_create': 1" in output
    for unchanged in (user, other):
        sub = unchanged.sub
        unchanged.refresh_from_db()
        assert (unchanged.sub, unchanged.issuer, unchanged.is_active) == (
            sub,
            None,
            True,
        )
    assert not models.UserReconciliation.objects.exists()
