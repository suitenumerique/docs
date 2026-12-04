"""Custom middlewares of the impress core app."""

import uuid
from secrets import compare_digest

from django.conf import settings
from django.db import DatabaseError
from django.http import HttpResponse
from django.utils.deprecation import MiddlewareMixin
from django.utils.functional import SimpleLazyObject

import structlog
from django_structlog.app_settings import app_settings as structlog_settings
from django_structlog.middlewares import RequestMiddleware

from core.authentication import sessions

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


class SessionLogMiddleware(MiddlewareMixin):
    """
    Follow the session of each request in the logs.

    The request logs get a hash of the session cookie, taken from the cookie
    alone: the session is not read for it. Reading the user then logs why a
    request bringing a session cookie ends anonymous (core.authentication.sessions).
    Installed right after the authentication middleware, whose user it replaces.
    """

    def process_request(self, request):
        """Bind the session hash and load the user through get_user."""
        session_key = request.COOKIES.get(settings.SESSION_COOKIE_NAME)
        if not session_key:
            return
        structlog.contextvars.bind_contextvars(
            session_hash=sessions.hash_session_key(session_key)
        )
        request.user = SimpleLazyObject(lambda: sessions.get_user(request))


class RequestLogMiddleware(RequestMiddleware):
    """
    The request logs of django-structlog, without making a response vary on the
    cookie when its user does not come from the session.

    Installed above the other middlewares, so that the responses they build or
    change are logged as sent (CORS preflights, redirects). The user is not
    known yet when the request starts: UserLogMiddleware binds it once the
    authentication middleware has run.

    To log the user id, django-structlog reads the user, then wraps it so that
    reading it later marks the session as read again. It wraps any user, even
    one the session did not give, such as the anonymous user that DRF sets on a
    view without authentication: the AnonymousIdMiddleware then reads it, and
    the public configuration (ConfigView) gets "Vary: Cookie", which keeps it
    out of the shared caches.

    A user that cannot be read is not logged: django-structlog reads it again
    from its receiver of got_request_exception, where an error would escape
    the error handling of Django, without any request_failed log.
    """

    @staticmethod
    def bind_user_id(request):
        """Bind the id of the user, leaving the session as unread as it was."""
        user_id_field = structlog_settings.USER_ID_FIELD
        if not user_id_field or not hasattr(request, "user"):
            return

        session = getattr(request, "session", None)
        session_was_accessed = session.accessed if session is not None else None

        user = request.user
        if user is not None:
            try:
                user_id = getattr(user, user_id_field, None)
            except DatabaseError:
                # The database is down: the view meets the same error, and
                # Django answers it as usual
                return
            if isinstance(user_id, uuid.UUID):
                user_id = str(user_id)
            structlog.contextvars.bind_contextvars(user_id=user_id)

        if session_was_accessed is False and session.accessed:
            # Reading the user read the session: whoever reads the user next
            # depends on the session, and must mark it as read
            session.accessed = False

            def get_user():
                session.accessed = True
                return user

            request.user = SimpleLazyObject(get_user)


class UserLogMiddleware(MiddlewareMixin):
    """
    Bind the id of the user to the logs of the request as soon as it is known,
    so that the logs written by the view and the tasks it sends carry it.
    Installed after the authentication middleware, and after SessionLogMiddleware
    whose user it reads.
    """

    def process_request(self, request):
        """Bind the user id, leaving the session as unread as it was."""
        RequestLogMiddleware.bind_user_id(request)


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
