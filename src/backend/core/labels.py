"""Label helpers for the Docs API."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any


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
