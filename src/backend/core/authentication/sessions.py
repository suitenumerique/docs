"""Diagnostics of the authentication sessions, written to the logs."""

import hashlib

from django.contrib import auth

import structlog

logger = structlog.get_logger(__name__)


def hash_session_key(session_key):
    """Return a short hash of a session key, to follow a session in the logs without leaking it."""
    return hashlib.sha256(session_key.encode()).hexdigest()[:12]


def get_user(request):
    """
    Return the user of the request session like Django does, and log why a
    request bringing a session cookie ends anonymous.

    The session is loaded before Django reads it: the store is asked once, and
    what the session held is still known when Django flushes it.
    """
    session = request.session
    user_id = session.get(auth.SESSION_KEY)
    session_was_empty = not session.keys()

    user = auth.get_user(request)
    if user.is_authenticated:
        return user

    if user_id is None:
        if session_was_empty:
            # Expired, deleted by a logout or a login elsewhere, or lost by the store
            logger.info("session_lost", reason="session_not_found")
        # Otherwise an anonymous session, e.g. holding the state of a pending login
    elif session.session_key is None:
        # Django flushes the session when the hash stored at login no longer
        # matches the user's: password or secret key changed
        logger.warning("session_lost", reason="auth_hash_mismatch", user_id=user_id)
    else:
        logger.warning("session_lost", reason="user_unavailable", user_id=user_id)
    return user
