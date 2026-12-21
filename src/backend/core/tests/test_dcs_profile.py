"""Tests for the labels application and the generic test profile."""

from django.apps import apps

from lasuite.labels.compile import active_profile


def test_labels_app_is_installed():
    """Install the labels app so its models and checks are available."""
    config = apps.get_app_config("lasuite_labels")

    assert config.name == "lasuite.labels"


def test_generic_profile_compiles(dcs_profile):
    """The fixture profile compiles with the dimensions it declares."""
    compiled = active_profile()

    assert compiled.code == "generic-test"
    assert [dimension.code for dimension in compiled.lattice.dimensions] == [
        "level",
        "regions",
        "topics",
    ]
    assert compiled.lattice.primary.code == "level"
