"""Tests for the generic active label profile endpoint."""

from django.test import override_settings

import pytest
from rest_framework.test import APIClient

from core import factories

pytestmark = pytest.mark.django_db


@override_settings(DCS_ENABLED=True)
def test_profile_endpoint_returns_the_generic_profile(dcs_profile):
    """The profile endpoint returns dimensions from the active profile."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    response = client.get("/api/v1.0/label-profile/")

    assert response.status_code == 200
    payload = response.json()
    assert payload["code"] == dcs_profile.code
    assert payload["version"] == dcs_profile.version
    assert [dimension["code"] for dimension in payload["dimensions"]] == [
        "level",
        "regions",
        "topics",
    ]
    level = payload["dimensions"][0]
    assert level["label_key"] == "test.level"
    assert level["join"] == "max"
    assert level["is_primary"] is True
    assert level["values"][0]["label_key"] == "test.level.l0"
    regions = payload["dimensions"][1]
    assert regions["values"][0]["badge_code"] == "N"
    assert regions["values"][0]["badge_label_key"] == "test.regions.north_badge"
    assert regions["values"][0]["badge_color"] == "#2F6B4F"
    assert payload["bottom"] == {
        "level": "L0",
        "regions": ["north", "south"],
        "topics": [],
    }


@override_settings(DCS_ENABLED=False)
def test_profile_endpoint_is_hidden_when_dcs_is_disabled(dcs_profile):
    """A disabled instance does not advertise a taxonomy."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    assert client.get("/api/v1.0/label-profile/").status_code == 404


@override_settings(DCS_ENABLED=True)
def test_profile_endpoint_returns_503_without_an_active_profile(db):
    """An enabled instance without a profile reports a configuration gap."""
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    assert client.get("/api/v1.0/label-profile/").status_code == 503
