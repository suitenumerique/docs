"""
Sessions of Docs pages embedded in another application.

Another application may show Docs pages in an
iframe of its own pages. It opens a session for its user (its own views log
the user in) and marks it as embedded with :func:`embed_session`, naming the
origins allowed to frame its pages. Docs then:

- sends the session and CSRF cookies of an embedded session with
  ``SameSite=None; Secure; Partitioned``, the only cookies a browser keeps in
  the iframe of another site (``EmbeddedSessionCookieMiddleware``);
- lets only those origins frame the pages of the session (the
  ``frame-ancestors`` the frontend server asks for, see
  :func:`frame_ancestors`);
- offers a fallback for a browser that drops the cookie in the iframe: a
  single-use hand-off code (:func:`create_handoff`), which the entry page of
  the frontend exchanges for a first-party session in a new tab.
"""

import secrets

from django.conf import settings
from django.core.cache import caches
from django.utils.module_loading import import_string

EMBEDDED_SESSION_KEY = "embedded"

# Time-To-Live of a hand-off code, in seconds.
HANDOFF_TTL = 2 * 60
HANDOFF_CACHE_PREFIX = "embedded:handoff:"
_HANDOFF_ENTROPY_BYTES = 32


def embed_session(session, origins, language=None):
    """
    Mark ``session`` as embedded, framed by the origins ``origins``.

    ``language``, a code of ``settings.LANGUAGES``, makes Docs show its
    interface in that language; an unknown code is ignored, falling back to
    the profile language. The profile is never written by this path.
    """
    marker = {"frame_ancestors": list(origins)}
    if language in (code for code, _name in settings.LANGUAGES):
        marker["language"] = language
    session[EMBEDDED_SESSION_KEY] = marker


def is_embedded(session):
    """Return whether ``session`` is embedded in another application."""
    return bool(session and session.get(EMBEDDED_SESSION_KEY))


def embedded_language(session):
    """Return the language of an embedded ``session``, or ``None``."""
    if not is_embedded(session):
        return None
    return session[EMBEDDED_SESSION_KEY].get("language")


def frame_ancestors(request):
    """
    Return the CSP source expressions allowed to frame a page of ``request``.

    For an embedded session, the origins it was embedded with. Without one,
    those the providers of ``EMBEDDING_FRAME_ANCESTORS_PROVIDERS`` return: an
    application may let its pages be framed before any session exists (its
    entry page, or the fallback page of a browser that drops the cookie).
    Nothing may frame them when there is none.
    """
    session = getattr(request, "session", None)
    if is_embedded(session):
        origins = session[EMBEDDED_SESSION_KEY]["frame_ancestors"]
    else:
        origins = []
        for path in settings.EMBEDDING_FRAME_ANCESTORS_PROVIDERS:
            for origin in import_string(path)(request):
                if origin not in origins:
                    origins.append(origin)
    return origins or ["'none'"]


def create_handoff(user, session_data):
    """
    Store a single-use hand-off code opening a session for ``user``.

    ``session_data`` is what the session of the new tab must hold, e.g. the
    embedded session marker and the context of the application. Returns the
    opaque, URL-safe code, to pass in the fragment of a URL so that it stays
    out of server and proxy logs.
    """
    code = secrets.token_urlsafe(_HANDOFF_ENTROPY_BYTES)
    caches[settings.EMBEDDING_HANDOFF_CACHE_ALIAS].set(
        f"{HANDOFF_CACHE_PREFIX}{code}",
        {"user_id": str(user.pk), "session_data": session_data},
        HANDOFF_TTL,
    )
    return code


def exchange_handoff(code):
    """
    Consume a hand-off code and return its payload, or ``None``.

    Single-use: the entry is deleted on read. An expired and a never-issued
    code are indistinguishable.
    """
    cache = caches[settings.EMBEDDING_HANDOFF_CACHE_ALIAS]
    key = f"{HANDOFF_CACHE_PREFIX}{code}"
    payload = cache.get(key)
    if payload is None:
        return None
    cache.delete(key)
    return payload


def partition_cookies(response):
    """
    Send the session and CSRF cookies of ``response`` with
    ``SameSite=None; Secure; Partitioned``.

    Django has no ``Partitioned`` cookie attribute: it is set on the morsel of
    each cookie, so that the browser receives it in the ``Set-Cookie`` header.
    """
    for name in (settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME):
        cookie = response.cookies.get(name)
        if cookie is None:
            continue
        cookie["samesite"] = "None"
        cookie["secure"] = True
        cookie["partitioned"] = True
