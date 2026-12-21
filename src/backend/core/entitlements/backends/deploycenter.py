"""DeployCenter Entitlements Backend."""

import requests

from core.entitlements import EntitlementsUnavailableError
from core.entitlements.backends.base import EntitlementsBackend


class DeployCenterEntitlementsBackend(EntitlementsBackend):
    """Entitlements backend that checks permissions via a DeployCenter service."""

    def __init__(self, base_url, service_id, api_key, oidc_claims=None):
        self.base_url = base_url
        self.service_id = service_id
        self.api_key = api_key
        self.oidc_claims = oidc_claims or []

    def fetch_entitlements(self, user):
        """Fetch entitlements for a user from the DeployCenter service."""
        params = {
            "account_type": "user",
            "account_email": user.email,
            "service_id": self.service_id,
        }
        for claim in self.oidc_claims:
            value = user.claims.get(claim)
            if value is not None:
                params[claim] = value

        try:
            response = requests.get(
                self.base_url,
                params=params,
                headers={"X-Service-Auth": f"Bearer {self.api_key}"},
                timeout=10,
            )
            response.raise_for_status()
            return response.json()
        except requests.HTTPError as err:
            raise EntitlementsUnavailableError(
                f"DeployCenter answered {err.response.status_code}"
            ) from err
        except (requests.RequestException, ValueError) as err:
            # Not the message of the error: its url holds the email of the user
            raise EntitlementsUnavailableError(type(err).__name__) from err

    def can_access(self, user):
        """Check if a user can access the app."""
        data = self.fetch_entitlements(user)
        entitlements = data.get("entitlements") if isinstance(data, dict) else None
        can_access = (
            isinstance(entitlements, dict) and entitlements.get("can_access") is True
        )
        return {"result": can_access}
