"""Outbound image fetches for the document CORS proxy."""

import ipaddress
import socket
from urllib.parse import urlparse

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator

import requests


class MalformedURL(Exception):
    """The supplied URL is invalid."""


class BlockedDestination(Exception):
    """The destination cannot be used."""


class UpstreamFailure(Exception):
    """The upstream request failed."""


def fetch(url, headers):
    """Validate and fetch an external image URL."""
    try:
        URLValidator(schemes=["http", "https"])(url)
    except ValidationError as exc:
        raise MalformedURL(str(exc)) from exc

    hostname = urlparse(url).hostname
    if not hostname:
        raise BlockedDestination("Invalid hostname")
    try:
        try:
            addresses = [ipaddress.ip_address(hostname)]
        except ValueError:
            records = socket.getaddrinfo(hostname, None, socket.AF_UNSPEC)
            addresses = [
                ipaddress.ip_address(sockaddr[0])
                for family, _, _, _, sockaddr in records
                if family in (socket.AF_INET, socket.AF_INET6)
            ]
    except (ValueError, OSError) as exc:
        raise BlockedDestination(str(exc)) from exc
    if not addresses:
        raise BlockedDestination("No IP addresses found for hostname")
    for ip in addresses:
        if any(
            (
                ip.is_loopback,
                ip.is_link_local,
                ip.is_private,
                ip.is_multicast,
                ip.is_reserved,
            )
        ):
            raise BlockedDestination(f"Access to {ip} is not allowed")
    try:
        return requests.get(
            url, stream=True, headers=headers, allow_redirects=False, timeout=10
        )
    except requests.RequestException as exc:
        raise UpstreamFailure(str(exc)) from exc
