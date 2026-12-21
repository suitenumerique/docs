"""Resolve the DCS feature flag and the policy for a user."""

from __future__ import annotations

from collections.abc import Mapping

from django.conf import settings

POLICIES = ("mandatory", "optional")


def dcs_enabled() -> bool:
    """Return whether DCS is enabled on this instance."""
    return bool(getattr(settings, "DCS_ENABLED", False))


def _group_policies() -> Mapping[str, str]:
    """Return the configured group policies as a mapping."""
    policies = getattr(settings, "DCS_GROUP_POLICIES", {})
    return policies if isinstance(policies, Mapping) else {}


def _default_policy() -> str:
    """Return the instance default policy."""
    policy = getattr(settings, "DCS_DEFAULT_POLICY", "optional")
    return policy if policy in POLICIES else "optional"


def _user_teams(user) -> list[str]:
    """Return the team identifiers of an authenticated user."""
    if not user or not getattr(user, "is_authenticated", False):
        return []
    return [str(team) for team in getattr(user, "teams", []) or []]


def dcs_policy_for(user) -> str | None:
    """Return the effective DCS policy for a user, or None when disabled."""
    if not dcs_enabled():
        return None

    policies = _group_policies()
    matched = [
        (policies[team], team)
        for team in _user_teams(user)
        if policies.get(team) in POLICIES
    ]
    if any(policy == "mandatory" for policy, _team in matched):
        return "mandatory"
    if any(policy == "optional" for policy, _team in matched):
        return "optional"
    return _default_policy()


def dcs_source_for(user) -> str:
    """Return the configuration source that selected the policy."""
    if not dcs_enabled():
        return "instance"

    policies = _group_policies()
    matched = [
        (policies[team], team)
        for team in _user_teams(user)
        if policies.get(team) in POLICIES
    ]
    for policy, team in matched:
        if policy == "mandatory":
            return f"group:{team}"
    for policy, team in matched:
        if policy == "optional":
            return f"group:{team}"
    return "instance"


def dcs_config_for(user) -> dict[str, object]:
    """Return the DCS feature policy for the current visitor."""
    enabled = dcs_enabled()
    return {
        "enabled": enabled,
        "policy": dcs_policy_for(user),
        "source": dcs_source_for(user),
    }
