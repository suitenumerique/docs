"""Local Entitlements Backend."""

from core.entitlements.backends.base import EntitlementsBackend


class LocalEntitlementsBackend(EntitlementsBackend):
    """Entitlements backend letting every user access the app."""

    def can_access(self, user):
        """Check if a user can access the app."""
        return {"result": True}
