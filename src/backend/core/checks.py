"""System checks for the Docs core application."""

from django.core.checks import Warning, register
from django.db import OperationalError, ProgrammingError

from lasuite.labels.models import LabelProfile, LabelProfileState

from core import dcs


@register()
def check_mandatory_dcs_profile(app_configs=None, **kwargs):
    """Warn when mandatory DCS is configured without an active profile."""
    if not dcs.dcs_enabled():
        return []
    policies = dcs._group_policies()  # noqa: SLF001 - policy inspection belongs to this check
    if not (
        dcs._default_policy() == "mandatory"  # noqa: SLF001
        or any(policy == "mandatory" for policy in policies.values())
    ):
        return []
    try:
        active = LabelProfile.objects.filter(state=LabelProfileState.ACTIVE).exists()
    except OperationalError, ProgrammingError:
        return []
    if active:
        return []
    return [
        Warning(
            "DCS is mandatory but no label profile is active.",
            hint="Load and activate a DCS profile before enabling mandatory DCS.",
            id="core.dcs.W001",
        )
    ]
