"""Impress core authentication views."""

from urllib.parse import urlsplit, urlunsplit

from django.contrib import auth
from django.http import HttpResponseRedirect

from lasuite.oidc_login.views import (
    OIDCAuthenticationCallbackView as LaSuiteOIDCAuthenticationCallbackView,
)

from core.authentication.exceptions import UserCannotAccessApp


class OIDCAuthenticationCallbackView(LaSuiteOIDCAuthenticationCallbackView):
    """
    Callback view sending the users who may not access Docs back to the
    frontend, with the reason, instead of failing with an error.
    """

    def get(self, request):
        try:
            return super().get(request)
        except UserCannotAccessApp:
            # After a silent login, failure_url is the page the user was on.
            # It is read from the session, before the logout clears it.
            url = urlsplit(self.failure_url)
            # A session opened before must not outlive the refusal
            auth.logout(request)
            query = "&".join(
                filter(None, [url.query, "auth_error=user_cannot_access_app"])
            )
            return HttpResponseRedirect(urlunsplit(url._replace(query=query)))
