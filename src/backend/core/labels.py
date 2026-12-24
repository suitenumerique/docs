"""Label helpers for the Docs API."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from django.db import transaction

from lasuite.labels import audit
from lasuite.labels.compile import active_profile
from lasuite.labels.exceptions import LabelError
from lasuite.labels.label import Label
from lasuite.labels.models import LabelDimension

from core import dcs
from core.choices import LinkReachChoices

PROFILE_VALUE_KEYS = (
    "code",
    "rank",
    "label_key",
    "short_code",
    "icon_key",
    "color",
    "description",
    "badge_code",
    "badge_label_key",
    "badge_color",
)


def json_value(value: Any) -> Any:
    """Return a JSON-safe form of one label value."""
    if isinstance(value, (frozenset, set)):
        return sorted(value)
    return value


def json_values(values: Mapping[str, Any]) -> dict[str, Any]:
    """Return JSON-safe label values."""
    return {code: json_value(value) for code, value in values.items()}


def label_payload(document) -> dict[str, Any]:
    """Render the label payload for one document."""
    label = document.label
    values = None
    if isinstance(label, Mapping):
        raw_values = label.get("values")
        if isinstance(raw_values, Mapping):
            values = json_values(raw_values)
    return {
        "state": document.label_state,
        "stale": document.label_is_stale,
        "values": values,
        "profile_code": document.label_profile_code,
        "profile_version": document.label_profile_version,
    }


def profile_payload() -> dict[str, Any]:
    """Render the active profile with generic dimension metadata."""
    compiled = active_profile()
    dimensions_by_code = {
        dimension.code: dimension
        for dimension in LabelDimension.objects.filter(profile_id=compiled.profile_id)
    }
    dimensions = []
    for spec in compiled.dimensions_spec:
        dimension = dimensions_by_code.get(spec["code"])
        values = [
            {key: value[key] for key in PROFILE_VALUE_KEYS if key in value}
            for value in spec.get("values", [])
            if isinstance(value, Mapping)
        ]
        dimensions.append(
            {
                "code": spec["code"],
                "label_key": dimension.label_key if dimension else "",
                "join": spec["join"],
                "is_primary": bool(spec.get("is_primary", False)),
                "values": values,
            }
        )
    return {
        "code": compiled.code,
        "version": compiled.version,
        "dimensions": dimensions,
        "bottom": json_values(compiled.lattice.bottom()),
    }


def apply_mandatory_dcs(document, user) -> bool:
    """Apply the profile bottom label and restrict links for a mandatory user."""
    if dcs.dcs_policy_for(user) != "mandatory":
        return False
    try:
        compiled = active_profile()
    except LabelError:
        return False

    with transaction.atomic():
        document.set_label(
            Label.bottom(compiled.lattice), trace=audit.Trace(actor=user)
        )
        if document.link_reach != LinkReachChoices.RESTRICTED:
            document.link_reach = LinkReachChoices.RESTRICTED
            document.save(update_fields=["link_reach"])
    return True
