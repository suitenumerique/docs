"""
API of the sessions of Docs pages embedded in another application.

See ``core.embedding``: the partitioned-cookie probe and the hand-off
exchange of the entry page of the frontend, and the origins allowed to frame
a page, which the frontend server asks for.
"""

import logging

from django.contrib.auth import get_user_model, login
from django.core.exceptions import ValidationError
from django.http import HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.views import View

from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from core import embedding

logger = logging.getLogger(__name__)
User = get_user_model()

PROBE_COOKIE = "embedded_cookie_probe"
_PROBE_VALUE = "ok"
_PROBE_TTL = 60


def is_cross_site(request):
    """
    Return whether the browser says another site sent this request.

    An endpoint logging the browser in as the user of a token cannot rely on
    a session or a CSRF cookie. A page of another site posting an attacker's
    own token would log the victim's browser in as the attacker (login CSRF):
    browsers mark such a request with ``Sec-Fetch-Site: cross-site`` or
    ``same-site``. Clients that send no such header (scripts, old browsers)
    are not a vector for this attack and are let through.
    """
    return request.headers.get("Sec-Fetch-Site", "same-origin") not in (
        "same-origin",
        "none",
    )


class CookieProbeView(View):
    """
    Set or check a short-lived partitioned probe cookie.

    The entry page runs the probe in the iframe of the embedding application
    to learn whether the browser keeps partitioned cookies (``SameSite=None;
    Secure; Partitioned``): ``step=set`` sets the cookie, ``step=check``
    reports whether it came back.
    """

    def get(self, request):
        """Handle ``cookie-probe/?step=set|check``."""
        step = request.GET.get("step")
        if step == "set":
            response = JsonResponse({"ok": True})
            response.set_cookie(
                PROBE_COOKIE,
                _PROBE_VALUE,
                max_age=_PROBE_TTL,
                samesite="None",
                secure=True,
                httponly=True,
            )
            response.cookies[PROBE_COOKIE]["partitioned"] = True
            return response
        if step == "check":
            return JsonResponse(
                {"ok": request.COOKIES.get(PROBE_COOKIE) == _PROBE_VALUE}
            )
        return JsonResponse({"error": "invalid_step"}, status=400)


class HandoffSessionView(APIView):
    """
    Exchange a hand-off code for a first-party session.

    ``POST session/ {code}`` consumes a single-use code created by the
    embedding application (``core.embedding.create_handoff``), logs its user
    in and restores the session data it was created with. The entry page of
    the frontend calls it once opened in a new tab, when the browser dropped
    the session cookie in the iframe.

    Refusals answer ``{"error": <code>}`` with a stable code
    (``cross_site_request``, ``missing_code``, ``invalid_code``).

    The code is the credential: no session authentication applies. The
    endpoint only reads JSON, which a plain HTML form of another site cannot
    send, and refuses the requests the browser marks as sent by another site:
    either would let that site log the browser in as the user of its own code
    (login CSRF). Its rate is limited per client address.
    """

    authentication_classes = []
    permission_classes = [AllowAny]
    parser_classes = [JSONParser]
    throttle_scope = "embedded_session"

    def post(self, request):
        """Consume the code and open a first-party session."""
        if is_cross_site(request):
            logger.warning("Embedded hand-off refused: cross-site request")
            return Response({"error": "cross_site_request"}, status=403)
        code = request.data.get("code")
        if not code:
            return Response({"error": "missing_code"}, status=400)

        payload = embedding.exchange_handoff(code)
        if payload is None:
            logger.warning("Embedded hand-off refused: invalid or expired code")
            return Response({"error": "invalid_code"}, status=400)

        try:
            user = User.objects.get(pk=payload["user_id"], is_active=True)
        except User.DoesNotExist, ValidationError, ValueError:
            logger.warning(
                "Embedded hand-off refused: user %s missing or inactive",
                payload["user_id"],
            )
            return Response({"error": "invalid_code"}, status=400)

        request.session.flush()
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        request.session.update(payload["session_data"])
        # The CSRF cookie lets the page send its next API calls.
        get_token(request)
        logger.info("Embedded hand-off ok: user %s", user.pk)
        return Response({"ok": True})


class FrameAncestorsView(View):
    """
    ``GET frame-ancestors/``: the origins allowed to frame a page of this session.

    The frontend server asks it before serving a page loaded in a frame
    (nginx ``auth_request``) and sends the answer as the page's
    ``frame-ancestors`` directive, from the ``X-Frame-Ancestors`` header.
    Always 204: ``auth_request`` takes any other status for a refusal or an
    error.
    """

    def get(self, request):
        """Answer the origins allowed to frame a page of the session."""
        response = HttpResponse(status=204)
        response["X-Frame-Ancestors"] = " ".join(embedding.frame_ancestors(request))
        return response
