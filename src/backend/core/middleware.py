"""Custom middlewares of the impress core app."""

import uuid
from secrets import compare_digest

from django.conf import settings
from django.http import HttpResponse
from django.middleware import csp
from django.utils.csp import CSP
from django.utils.deprecation import MiddlewareMixin

# Where the Prometheus metrics are served when PROMETHEUS_METRICS_ENABLED is set.
# Defined here rather than next to the view so that this module, which is always
# loaded, does not import prometheus_client when the metrics are disabled.
METRICS_PATH = "/metrics"

# Salt of the anonymous id cookie signature, so that a value signed with the
# same secret key for another purpose is not accepted as an anonymous id.
ANONYMOUS_ID_COOKIE_SALT = "core.middleware.AnonymousIdMiddleware"


def get_anonymous_id(request):
    """
    Return the id carried by the anonymous id cookie of the request, or None
    when the cookie is missing, its signature is not valid or it was signed
    more than ANONYMOUS_ID_COOKIE_MAX_AGE seconds ago.
    """
    return request.get_signed_cookie(
        settings.ANONYMOUS_ID_COOKIE_NAME,
        default=None,
        salt=ANONYMOUS_ID_COOKIE_SALT,
        # checked here, not left to the browser: a client could otherwise
        # stockpile signed ids and use them forever
        max_age=settings.ANONYMOUS_ID_COOKIE_MAX_AGE,
    )


class ContentSecurityPolicyMiddleware(csp.ContentSecurityPolicyMiddleware):
    """Keep the URL exclusions and implicit default source from django-csp."""

    def process_response(self, request, response):
        if request.path_info.startswith(
            tuple(settings.CONTENT_SECURITY_POLICY_EXCLUDE_URL_PREFIXES)
        ):
            return response

        has_policy = CSP.HEADER_ENFORCE in response
        response = super().process_response(request, response)
        header = response.get(CSP.HEADER_ENFORCE)
        # Respect existing headers and Django's explicit overrides on debug pages.
        if has_policy or (header is None and hasattr(response, "_csp_config")):
            return response
        if "default-src" not in settings.SECURE_CSP:
            default = f"default-src {CSP.SELF}"
            response[CSP.HEADER_ENFORCE] = f"{header}; {default}" if header else default
        elif header == "":
            del response[CSP.HEADER_ENFORCE]
        return response


class AnonymousIdMiddleware(MiddlewareMixin):
    """
    Give each anonymous visitor a signed cookie holding a random id.

    The throttles key an anonymous request on this id rather than on its IP
    address, so that visitors behind a shared NAT do not share their limits
    (see core.api.throttling.AnonymousIdThrottleMixin). The id is not stored in
    the session: anonymous visitors have none. Installed after the
    authentication middleware, which tells whether the visitor is logged in.

    Only API responses carry it: the throttles only apply there, and other
    callers (the metrics scraper, the admin...) have no use for it. A response
    a shared cache may keep (`Cache-Control: public`) never carries it: the
    cache would hand the same id to every visitor.
    """

    def process_response(self, request, response):
        """Set the cookie on an API response to an anonymous visitor without one."""
        if not request.path_info.startswith("/api/"):
            return response

        user = getattr(request, "user", None)
        if user is None or user.is_authenticated or get_anonymous_id(request):
            return response

        cache_control = response.get("Cache-Control", "").lower()
        if "public" in (directive.strip() for directive in cache_control.split(",")):
            return response

        response.set_signed_cookie(
            settings.ANONYMOUS_ID_COOKIE_NAME,
            uuid.uuid4().hex,
            salt=ANONYMOUS_ID_COOKIE_SALT,
            httponly=True,
            secure=True,
            samesite="Lax",
        )
        return response


class SaveRawBodyMiddleware(MiddlewareMixin):
    """
    Save the raw request body to use it later.
    """

    def process_request(self, request):
        """Save the raw request body in the request to use it later."""
        if request.path.endswith(("/ai-proxy/", "/ai-proxy")):
            request.raw_body = request.body


class PrometheusAuthMiddleware(MiddlewareMixin):
    """
    Require PROMETHEUS_API_KEY as a bearer token on the metrics endpoint.

    Installed first, and only when PROMETHEUS_METRICS_ENABLED is set. It fails
    closed: with no key configured nothing is served, whatever is presented.
    """

    def process_request(self, request):
        """Refuse a call to the metrics endpoint that does not present the key."""
        if request.path.rstrip("/") != METRICS_PATH:
            return None

        api_key = settings.PROMETHEUS_API_KEY
        authorization = request.headers.get("Authorization") or ""
        # compared as bytes: `compare_digest` refuses non-ASCII strings, and
        # what a caller sends in a header is not ours to trust
        if not api_key or not compare_digest(
            authorization.encode(), f"Bearer {api_key}".encode()
        ):
            response = HttpResponse("Unauthorized", status=401)
            response["WWW-Authenticate"] = 'Bearer realm="metrics"'
            return response

        return None
