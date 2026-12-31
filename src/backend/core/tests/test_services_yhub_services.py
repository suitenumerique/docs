"""Test yhub services."""

from base64 import b64encode
from uuid import uuid4

from django.contrib.auth.models import AnonymousUser

import jwt
import pytest
import requests
import responses
from responses import matchers

from core import models
from core.factories import UserFactory
from core.services.jwt_services import Audiences
from core.services.yhub_services import (
    APIError,
    ConfigurationError,
    ServiceUnavailableError,
    YHubService,
)
from core.tests.utils.jwt_helper import generate_key_pair

# Generating an RSA key is expensive, do it once for the whole module
PRIVATE_KEY, PUBLIC_KEY = generate_key_pair()

# the service only ever reads the id of the document, no need to save one
DOCUMENT = models.Document(id=uuid4())


@pytest.fixture(autouse=True)
def yhub_settings(settings):
    """Setup valid settings for the yhub service and the JWT service it signs with."""
    settings.YHUB_API_BASE_URL = "http://yhub:3002"
    settings.YHUB_ORG = "docs"
    settings.YHUB_API_TIMEOUT = 30
    settings.JWT_PRIVATE_KEY = PRIVATE_KEY
    settings.JWT_TOKEN_LIFETIME = 3600


@pytest.fixture(name="yhub")
def yhub_fixture():
    """Mock the yhub API: a request that is not registered, or not sent, fails."""
    with responses.RequestsMock() as mock:
        yield mock


def yhub_url(endpoint):
    """Return the url of a yhub endpoint scoped to the document of the tests."""
    return f"http://yhub:3002/collaboration/{endpoint}/v1/docs/{DOCUMENT.id!s}"


def test_base_url_required(settings):
    """Should raise ConfigurationError when the base url is not configured."""
    settings.YHUB_API_BASE_URL = None
    service = YHubService()

    with pytest.raises(ConfigurationError, match="YHUB_API_BASE_URL"):
        _ = service.base_url


def test_base_url_strips_trailing_slash(settings):
    """The trailing slash of the base url should not leak into the urls we build."""
    settings.YHUB_API_BASE_URL = "http://yhub:3002/"

    assert YHubService().base_url == "http://yhub:3002"


def test_build_url():
    """A document scoped url should be mounted under the api prefix of yhub."""
    url = YHubService().build_url("ydoc", DOCUMENT)

    assert url == f"http://yhub:3002/collaboration/ydoc/v1/docs/{DOCUMENT.id!s}"


def test_build_url_with_an_id():
    """A document deleted for good can only be named by its id."""
    url = YHubService().build_url("ydoc", str(DOCUMENT.id))

    assert url == f"http://yhub:3002/collaboration/ydoc/v1/docs/{DOCUMENT.id!s}"


def test_jwks_url():
    """The keys validating what yhub signs should be read from yhub itself."""
    service = YHubService()

    assert service.jwks_url == "http://yhub:3002/collaboration/jwks/v1"
    assert service.jwks.url == service.jwks_url


def test_auth_header():
    """The auth header should carry an admin JWT signed with the configured key."""
    scheme, token = YHubService().auth_header.split(" ")

    assert scheme == "Bearer"
    payload = jwt.decode(
        token, PUBLIC_KEY, algorithms=["RS256"], audience=Audiences.YHUB
    )
    assert payload["admin"] is True
    assert payload["aud"] == Audiences.YHUB
    assert "sub" not in payload


def test_auth_header_with_user():
    """The token should name the user a call is made on behalf of as its subject."""
    user = UserFactory.build()

    _scheme, token = YHubService(user=user).auth_header.split(" ")

    payload = jwt.decode(
        token, PUBLIC_KEY, algorithms=["RS256"], audience=Audiences.YHUB
    )
    assert payload["sub"] == str(user.pk)
    # naming a subject should not restrict what the call can do
    assert payload["admin"] is True
    assert payload["aud"] == Audiences.YHUB


def test_auth_header_with_anonymous_user():
    """An anonymous user is no subject, the token should not name one."""
    _scheme, token = YHubService(user=AnonymousUser()).auth_header.split(" ")

    payload = jwt.decode(
        token, PUBLIC_KEY, algorithms=["RS256"], audience=Audiences.YHUB
    )
    assert "sub" not in payload
    assert payload["admin"] is True
    assert payload["aud"] == Audiences.YHUB


def test_request(yhub):
    """Should send an authenticated request to the yhub API."""
    yhub.post(
        yhub_url("ydoc"),
        match=[matchers.request_kwargs_matcher({"timeout": 30})],
        json={"success": True},
    )
    service = YHubService()

    response = service.request(
        "post", service.build_url("ydoc", DOCUMENT), data=b"body"
    )

    assert response.json() == {"success": True}
    request = yhub.calls[0].request
    assert request.body == b"body"
    assert request.headers["Authorization"].startswith("Bearer ")
    # asked of every endpoint: yhub answers its lib0 encoding otherwise
    assert request.headers["Accept"] == "application/json"


def test_request_service_unavailable(yhub):
    """Should raise ServiceUnavailableError when yhub cannot be reached."""
    yhub.get(yhub_url("ydoc"), body=requests.ConnectionError("Connection error"))

    with pytest.raises(
        ServiceUnavailableError, match="Failed to connect to the yhub service"
    ):
        YHubService().request("get", yhub_url("ydoc"))


def test_request_error_status(yhub):
    """Should raise APIError, carrying the status, when yhub answers an error."""
    yhub.get(yhub_url("ydoc"), status=403, body="Forbidden")

    with pytest.raises(APIError, match="The yhub API answered 403") as excinfo:
        YHubService().request("get", yhub_url("ydoc"))

    assert excinfo.value.status_code == 403


def test_create_ydoc(yhub):
    """Should post the raw update, unencoded, to the create-ydoc endpoint."""
    yhub.post(yhub_url("create-ydoc"), json={"success": True})
    update = b"\x01\x02\x03\x04"

    response = YHubService().create_ydoc(DOCUMENT, update)

    assert response.status_code == 200
    request = yhub.calls[0].request
    assert request.body == update
    assert request.headers["Content-Type"] == "application/octet-stream"
    # nobody to attribute the content to
    assert "X-User-Id" not in request.headers


def test_create_ydoc_attributes_the_content_to_the_user(yhub):
    """The content should be attributed to the user the service is bound to."""
    user = UserFactory.build()
    yhub.post(
        yhub_url("create-ydoc"),
        match=[matchers.header_matcher({"X-User-Id": str(user.pk)})],
        json={"success": True},
    )

    YHubService(user=user).create_ydoc(DOCUMENT, b"\x01\x02\x03\x04")

    assert len(yhub.calls) == 1


def test_create_ydoc_already_exists(yhub):
    """The strict create of yhub should surface as an APIError carrying the 409."""
    yhub.post(yhub_url("create-ydoc"), status=409, body="Document already exists")

    with pytest.raises(APIError) as excinfo:
        YHubService().create_ydoc(DOCUMENT, b"\x01\x02\x03\x04")

    assert excinfo.value.status_code == 409


def test_migrate(yhub):
    """Should ask yhub to replay the legacy history, and answer what it did."""
    yhub.post(
        yhub_url("migrate"),
        match=[
            # not forced unless asked for
            matchers.query_param_matcher({}),
            # reading every version of a document takes longer than any other call
            matchers.request_kwargs_matcher({"timeout": 600}),
        ],
        json={
            "status": "ok",
            "message": "Migration completed",
            "migrated": True,
            "versions": 12,
            "applied": 9,
            "durationMs": 1234,
        },
    )

    result = YHubService().migrate(DOCUMENT)

    assert result["status"] == "ok"
    assert result["applied"] == 9


def test_migrate_forced(yhub):
    """Forcing a document that is already migrated should be asked for explicitly."""
    yhub.post(
        yhub_url("migrate"),
        match=[matchers.query_param_matcher({"force": "true"})],
        json={"status": "ok"},
    )

    YHubService().migrate(DOCUMENT, force=True)

    assert len(yhub.calls) == 1


def test_delete_ydoc(yhub):
    """Should ask yhub to delete the document, on its built-in endpoint."""
    yhub.delete(
        yhub_url("ydoc"),
        # a soft deletion: the hard one is `erase_ydoc`
        match=[matchers.query_param_matcher({})],
        json={"deletedAt": 1796803920040, "hard": False, "by": "system"},
    )

    response = YHubService().delete_ydoc(DOCUMENT)

    assert response.status_code == 200


def test_restore_ydoc(yhub):
    """Should ask yhub to bring the document back, on our own endpoint."""
    # yhub has a built-in route to delete a document but none to restore one
    yhub.post(yhub_url("restore-ydoc"), json={"success": True})

    response = YHubService().restore_ydoc(DOCUMENT)

    assert response.status_code == 200


def test_reset_ydoc(yhub):
    """Should ask yhub to erase the content of the document."""
    user = UserFactory.build()
    yhub.post(
        yhub_url("reset-ydoc"),
        # who erased the content, for the record yhub keeps of the deletion it does
        match=[matchers.header_matcher({"X-User-Id": str(user.pk)})],
        json={"success": True},
    )

    response = YHubService(user=user).reset_ydoc(DOCUMENT)

    assert response.status_code == 200


def test_erase_ydoc(yhub):
    """Should ask yhub for a hard deletion of the document, final for its room."""
    yhub.delete(
        yhub_url("ydoc"),
        match=[matchers.query_param_matcher({"hard": "true"})],
        json={"deletedAt": 1796803920040, "hard": True, "by": "system"},
    )

    YHubService().erase_ydoc(DOCUMENT.id)

    assert len(yhub.calls) == 1


def test_restore_ydoc_erased_content(yhub):
    """A document whose content was erased should report the conflict it is."""
    yhub.post(
        yhub_url("restore-ydoc"),
        status=409,
        json={"error": "Document content was erased"},
    )

    with pytest.raises(APIError) as excinfo:
        YHubService().restore_ydoc(DOCUMENT)

    assert excinfo.value.status_code == 409
    assert "Document content was erased" in str(excinfo.value)


def test_reset_connections(yhub):
    """Should ask yhub to re-check every connection of the document."""
    yhub.post(yhub_url("reset-connections"), json={"success": True})

    response = YHubService().reset_connections(DOCUMENT)

    assert response.status_code == 200
    # no user named: every connection of the document is re-checked
    assert "X-User-Id" not in yhub.calls[0].request.headers


def test_reset_connections_of_a_single_user(yhub):
    """Naming a user should restrict the re-check to their own connections."""
    user = UserFactory.build()
    yhub.post(
        yhub_url("reset-connections"),
        match=[matchers.header_matcher({"X-User-Id": str(user.pk)})],
        json={"success": True},
    )

    # the user whose access changed, not the one making the call
    YHubService(user=UserFactory.build()).reset_connections(DOCUMENT, user.pk)

    assert len(yhub.calls) == 1


def test_get_ydoc(yhub):
    """Should return the raw update the collaboration server holds."""
    # the built-in endpoint, which answers the update base64 encoded in json
    yhub.get(
        yhub_url("ydoc"),
        match=[matchers.header_matcher({"Accept": "application/json"})],
        json={"doc": b64encode(b"\x01\x02raw yjs update").decode()},
    )

    update = YHubService().get_ydoc(DOCUMENT)

    assert update == b"\x01\x02raw yjs update"


def test_get_ydoc_without_content(yhub):
    """A document the collaboration server holds no content for should return None."""
    # a room with no content answers the encoding of an empty document
    yhub.get(yhub_url("ydoc"), json={"doc": b64encode(b"\x00\x00").decode()})

    assert YHubService().get_ydoc(DOCUMENT) is None


def test_get_ydoc_unreadable_answer(yhub):
    """An answer we cannot read a document out of should raise, never look empty."""
    yhub.get(yhub_url("ydoc"), json={"unexpected": "payload"})

    with pytest.raises(APIError):
        YHubService().get_ydoc(DOCUMENT)


def test_request_error_reports_what_yhub_said(yhub):
    """The message yhub puts in its json error should travel with the status."""
    yhub.post(
        yhub_url("create-ydoc"),
        status=409,
        json={"error": "Document already exists"},
    )

    with pytest.raises(APIError, match="Document already exists") as excinfo:
        YHubService().create_ydoc(DOCUMENT, b"\x01\x02update")

    assert excinfo.value.status_code == 409


def test_request_error_without_json_body(yhub):
    """An error from something else on the way should be reported all the same."""
    yhub.get(yhub_url("ydoc"), status=502, body="<html>Bad Gateway</html>")

    with pytest.raises(APIError, match="answered 502") as excinfo:
        YHubService().get_ydoc(DOCUMENT)

    assert excinfo.value.status_code == 502
