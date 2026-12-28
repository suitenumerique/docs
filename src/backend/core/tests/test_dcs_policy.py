"""Tests for the DCS instance and group policy."""

from django.test import override_settings

import pytest
from rest_framework.test import APIClient

from core import factories
from core.dcs import dcs_config_for, dcs_policy_for, dcs_source_for

pytestmark = pytest.mark.django_db


@override_settings(DCS_ENABLED=False, DCS_GROUP_POLICIES={"alpha": "mandatory"})
def test_disabled_instance_ignores_group_policy(mock_user_teams):
    """The instance kill switch wins over every group policy."""
    user = factories.UserFactory()
    mock_user_teams.return_value = ["alpha"]

    assert dcs_policy_for(user) is None
    assert dcs_source_for(user) == "instance"
    assert dcs_config_for(user) == {
        "enabled": False,
        "policy": None,
        "source": "instance",
    }


@override_settings(DCS_ENABLED=True, DCS_DEFAULT_POLICY="optional")
def test_enabled_instance_uses_default_policy(mock_user_teams):
    """A user outside a configured group receives the instance default."""
    user = factories.UserFactory()
    mock_user_teams.return_value = ["unknown"]

    assert dcs_policy_for(user) == "optional"
    assert dcs_source_for(user) == "instance"


@override_settings(
    DCS_ENABLED=True,
    DCS_DEFAULT_POLICY="mandatory",
    DCS_GROUP_POLICIES={"alpha": "optional"},
)
def test_optional_group_overrides_mandatory_default(mock_user_teams):
    """An explicit group policy beats the instance default."""
    user = factories.UserFactory()
    mock_user_teams.return_value = ["alpha"]

    assert dcs_policy_for(user) == "optional"
    assert dcs_source_for(user) == "group:alpha"


@override_settings(
    DCS_ENABLED=True,
    DCS_DEFAULT_POLICY="optional",
    DCS_GROUP_POLICIES={"alpha": "mandatory", "beta": "optional"},
)
def test_mandatory_group_wins_when_user_belongs_to_several_groups(mock_user_teams):
    """The most restrictive configured group wins."""
    user = factories.UserFactory()
    mock_user_teams.return_value = ["beta", "alpha"]

    assert dcs_policy_for(user) == "mandatory"
    assert dcs_source_for(user) == "group:alpha"


@override_settings(
    DCS_ENABLED=True,
    DCS_DEFAULT_POLICY="optional",
    DCS_GROUP_POLICIES={"alpha": "mandatory"},
)
def test_dcs_endpoint_returns_the_effective_policy(mock_user_teams):
    """The frontend reads the effective policy from the DCS endpoint."""
    user = factories.UserFactory()
    mock_user_teams.return_value = ["alpha"]
    client = APIClient()
    client.force_login(user)

    response = client.get("/api/v1.0/dcs/")

    assert response.status_code == 200
    assert response.json() == {
        "enabled": True,
        "policy": "mandatory",
        "source": "group:alpha",
    }
