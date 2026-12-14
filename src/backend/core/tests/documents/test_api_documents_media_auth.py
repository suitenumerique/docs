"""
Test media-auth authorization API endpoint in docs core app.
"""

from datetime import timedelta
from io import BytesIO
from unittest.mock import patch
from urllib.parse import urlparse
from uuid import uuid4

from django.core.files.storage import default_storage
from django.utils import timezone

import pytest
import requests
from botocore.client import BaseClient
from freezegun import freeze_time
from rest_framework.test import APIClient

from core import factories, models
from core.enums import DocumentAttachmentStatus
from core.tests.conftest import TEAM, USER, VIA

pytestmark = pytest.mark.django_db


def test_api_documents_media_auth_unkown_document():
    """
    Trying to download a media related to a document ID that does not exist
    should not have the side effect to create it (no regression test).
    """
    original_url = f"http://localhost/media/{uuid4()!s}/attachments/{uuid4()!s}.jpg"

    response = APIClient().get(
        "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=original_url
    )

    assert response.status_code == 403
    assert models.Document.objects.exists() is False


def test_api_documents_media_auth_anonymous_public(settings):
    """Anonymous users should be able to retrieve attachments linked to a public document"""
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
        Metadata={"status": DocumentAttachmentStatus.READY},
    )

    factories.DocumentFactory(id=document_id, link_reach="public", attachments=[key])

    original_url = f"http://localhost/media/{key:s}"
    now = timezone.now()
    with freeze_time(now):
        response = APIClient().get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=original_url
        )

    assert response.status_code == 200

    authorization = response["Authorization"]
    assert "AWS4-HMAC-SHA256 Credential=" in authorization
    assert (
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        in authorization
    )
    assert response["X-Amz-Date"] == now.strftime("%Y%m%dT%H%M%SZ")

    s3_url = urlparse(settings.AWS_S3_ENDPOINT_URL)
    file_url = f"{settings.AWS_S3_ENDPOINT_URL:s}/impress-media-storage/{key:s}"
    response = requests.get(
        file_url,
        headers={
            "authorization": authorization,
            "x-amz-date": response["x-amz-date"],
            "x-amz-content-sha256": response["x-amz-content-sha256"],
            "Host": f"{s3_url.hostname:s}:{s3_url.port:d}",
        },
        timeout=1,
    )
    assert response.content.decode("utf-8") == "my prose"


def test_api_documents_media_auth_extensions():
    """Files with extensions of any format should work."""
    extensions = [
        "c",
        "go",
        "gif",
        "mp4",
        "woff2",
        "appimage",
    ]
    document_id = uuid4()
    keys = []
    for ext in extensions:
        filename = f"{uuid4()!s}.{ext:s}"
        key = f"{document_id!s}/attachments/{filename:s}"
        default_storage.connection.meta.client.put_object(
            Bucket=default_storage.bucket_name,
            Key=key,
            Body=BytesIO(b"my prose"),
            ContentType="text/plain",
            Metadata={"status": DocumentAttachmentStatus.READY},
        )
        keys.append(key)

    factories.DocumentFactory(link_reach="public", attachments=keys)

    for key in keys:
        original_url = f"http://localhost/media/{key:s}"
        response = APIClient().get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=original_url
        )

        assert response.status_code == 200


@pytest.mark.parametrize("reach", ["authenticated", "restricted"])
def test_api_documents_media_auth_anonymous_authenticated_or_restricted(reach):
    """
    Anonymous users should not be allowed to retrieve attachments linked to a document
    with link reach set to authenticated or restricted.
    """
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    media_url = f"http://localhost/media/{document_id!s}/attachments/{filename:s}"

    factories.DocumentFactory(id=document_id, link_reach=reach)

    response = APIClient().get(
        "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=media_url
    )

    assert response.status_code == 403
    assert "Authorization" not in response


def test_api_documents_media_auth_anonymous_attachments(settings):
    """
    Declaring a media key as original attachment on a document to which
    a user has access should give them access to the attachment file
    regardless of their access rights on the original document.
    """
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    media_url = f"http://localhost/media/{key:s}"

    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
        Metadata={"status": DocumentAttachmentStatus.READY},
    )

    factories.DocumentFactory(id=document_id, link_reach="restricted")

    response = APIClient().get(
        "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=media_url
    )
    assert response.status_code == 403

    # Let's now add a document to which the anonymous user has access and
    # pointing to the attachment
    parent = factories.DocumentFactory(link_reach="public")
    factories.DocumentFactory(parent=parent, link_reach="restricted", attachments=[key])

    now = timezone.now()
    with freeze_time(now):
        response = APIClient().get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=media_url
        )

    assert response.status_code == 200

    authorization = response["Authorization"]
    assert "AWS4-HMAC-SHA256 Credential=" in authorization
    assert (
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        in authorization
    )
    assert response["X-Amz-Date"] == now.strftime("%Y%m%dT%H%M%SZ")

    s3_url = urlparse(settings.AWS_S3_ENDPOINT_URL)
    file_url = f"{settings.AWS_S3_ENDPOINT_URL:s}/impress-media-storage/{key:s}"
    response = requests.get(
        file_url,
        headers={
            "authorization": authorization,
            "x-amz-date": response["x-amz-date"],
            "x-amz-content-sha256": response["x-amz-content-sha256"],
            "Host": f"{s3_url.hostname:s}:{s3_url.port:d}",
        },
        timeout=1,
    )
    assert response.content.decode("utf-8") == "my prose"


@pytest.mark.parametrize("reach", ["public", "authenticated"])
def test_api_documents_media_auth_authenticated_public_or_authenticated(
    reach, settings
):
    """
    Authenticated users who are not related to a document should be able to retrieve
    attachments related to a document with public or authenticated link reach.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    media_url = f"http://localhost/media/{key:s}"

    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
        Metadata={"status": DocumentAttachmentStatus.READY},
    )

    factories.DocumentFactory(id=document_id, link_reach=reach, attachments=[key])

    now = timezone.now()
    with freeze_time(now):
        response = client.get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=media_url
        )

    assert response.status_code == 200

    authorization = response["Authorization"]
    assert "AWS4-HMAC-SHA256 Credential=" in authorization
    assert (
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        in authorization
    )
    assert response["X-Amz-Date"] == now.strftime("%Y%m%dT%H%M%SZ")

    s3_url = urlparse(settings.AWS_S3_ENDPOINT_URL)
    file_url = f"{settings.AWS_S3_ENDPOINT_URL:s}/impress-media-storage/{key:s}"
    response = requests.get(
        file_url,
        headers={
            "authorization": authorization,
            "x-amz-date": response["x-amz-date"],
            "x-amz-content-sha256": response["x-amz-content-sha256"],
            "Host": f"{s3_url.hostname:s}:{s3_url.port:d}",
        },
        timeout=1,
    )
    assert response.content.decode("utf-8") == "my prose"


def test_api_documents_media_auth_authenticated_restricted():
    """
    Authenticated users who are not related to a document should not be allowed to
    retrieve attachments linked to a document that is restricted.
    """
    user = factories.UserFactory(with_owned_document=True)
    client = APIClient()
    client.force_login(user)

    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    media_url = f"http://localhost/media/{key:s}"

    factories.DocumentFactory(
        id=document_id, link_reach="restricted", attachments=[key]
    )

    response = client.get(
        "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=media_url
    )

    assert response.status_code == 403
    assert "Authorization" not in response


@pytest.mark.parametrize("via", VIA)
def test_api_documents_media_auth_related(via, mock_user_teams, settings):
    """
    Users who have a specific access to a document, whatever the role, should be able to
    retrieve related attachments.
    """
    user = factories.UserFactory()
    client = APIClient()
    client.force_login(user)

    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    media_url = f"http://localhost/media/{key:s}"
    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
        Metadata={"status": DocumentAttachmentStatus.READY},
    )

    document = factories.DocumentFactory(
        id=document_id, link_reach="restricted", attachments=[key]
    )
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user)
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(document=document, team="lasuite")

    now = timezone.now()
    with freeze_time(now):
        response = client.get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=media_url
        )

    assert response.status_code == 200

    authorization = response["Authorization"]
    assert "AWS4-HMAC-SHA256 Credential=" in authorization
    assert (
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        in authorization
    )
    assert response["X-Amz-Date"] == now.strftime("%Y%m%dT%H%M%SZ")

    s3_url = urlparse(settings.AWS_S3_ENDPOINT_URL)
    file_url = f"{settings.AWS_S3_ENDPOINT_URL:s}/impress-media-storage/{key:s}"
    response = requests.get(
        file_url,
        headers={
            "authorization": authorization,
            "x-amz-date": response["x-amz-date"],
            "x-amz-content-sha256": response["x-amz-content-sha256"],
            "Host": f"{s3_url.hostname:s}:{s3_url.port:d}",
        },
        timeout=1,
    )
    assert response.content.decode("utf-8") == "my prose"


def test_api_documents_media_auth_not_ready_status():
    """Attachments with status not ready should not be accessible"""
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
        Metadata={"status": DocumentAttachmentStatus.PROCESSING},
    )

    factories.DocumentFactory(id=document_id, link_reach="public", attachments=[key])

    original_url = f"http://localhost/media/{key:s}"
    response = APIClient().get(
        "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=original_url
    )

    assert response.status_code == 403


def test_api_documents_media_auth_uppercase_status_metadata():
    """
    Object storage metadata keys are case insensitive, and some S3 implementations give them
    back capitalized. A ready attachment should still be served in that case.
    """
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"

    factories.DocumentFactory(id=document_id, link_reach="public", attachments=[key])

    head_resp = {
        "ContentType": "text/plain",
        "Metadata": {"Status": DocumentAttachmentStatus.READY.value},
    }

    original_url = f"http://localhost/media/{key:s}"
    with patch.object(
        default_storage.connection.meta.client, "head_object", return_value=head_resp
    ):
        response = APIClient().get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=original_url
        )

    assert response.status_code == 200
    assert "AWS4-HMAC-SHA256 Credential=" in response["Authorization"]


def test_api_documents_media_auth_missing_status_metadata(settings):
    """Attachments without status metadata should be considered as ready"""
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
    )

    factories.DocumentFactory(id=document_id, link_reach="public", attachments=[key])

    now = timezone.now()
    original_url = f"http://localhost/media/{key:s}"
    with freeze_time(now):
        response = APIClient().get(
            "/api/v1.0/documents/media-auth/", HTTP_X_ORIGINAL_URL=original_url
        )

    assert response.status_code == 200

    authorization = response["Authorization"]
    assert "AWS4-HMAC-SHA256 Credential=" in authorization
    assert (
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        in authorization
    )
    assert response["X-Amz-Date"] == now.strftime("%Y%m%dT%H%M%SZ")

    s3_url = urlparse(settings.AWS_S3_ENDPOINT_URL)
    file_url = f"{settings.AWS_S3_ENDPOINT_URL:s}/impress-media-storage/{key:s}"
    response = requests.get(
        file_url,
        headers={
            "authorization": authorization,
            "x-amz-date": response["x-amz-date"],
            "x-amz-content-sha256": response["x-amz-content-sha256"],
            "Host": f"{s3_url.hostname:s}:{s3_url.port:d}",
        },
        timeout=1,
    )
    assert response.content.decode("utf-8") == "my prose"


def test_api_documents_media_auth_anonymous_public_custom_origin_header(settings):
    """Changing the setting MEDIA_AUTH_ORIGINAL_URL_HEADER to match other header should work"""
    settings.MEDIA_AUTH_ORIGINAL_URL_HEADER = "HTTP_X_FORWARDED_URI"
    document_id = uuid4()
    filename = f"{uuid4()!s}.jpg"
    key = f"{document_id!s}/attachments/{filename:s}"
    default_storage.connection.meta.client.put_object(
        Bucket=default_storage.bucket_name,
        Key=key,
        Body=BytesIO(b"my prose"),
        ContentType="text/plain",
        Metadata={"status": DocumentAttachmentStatus.READY},
    )

    factories.DocumentFactory(id=document_id, link_reach="public", attachments=[key])

    original_url = f"http://localhost/media/{key:s}"
    now = timezone.now()
    with freeze_time(now):
        response = APIClient().get(
            "/api/v1.0/documents/media-auth/", HTTP_X_FORWARDED_URI=original_url
        )

    assert response.status_code == 200

    authorization = response["Authorization"]
    assert "AWS4-HMAC-SHA256 Credential=" in authorization
    assert (
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="
        in authorization
    )
    assert response["X-Amz-Date"] == now.strftime("%Y%m%dT%H%M%SZ")

    s3_url = urlparse(settings.AWS_S3_ENDPOINT_URL)
    file_url = f"{settings.AWS_S3_ENDPOINT_URL:s}/impress-media-storage/{key:s}"
    response = requests.get(
        file_url,
        headers={
            "authorization": authorization,
            "x-amz-date": response["x-amz-date"],
            "x-amz-content-sha256": response["x-amz-content-sha256"],
            "Host": f"{s3_url.hostname:s}:{s3_url.port:d}",
        },
        timeout=1,
    )
    assert response.content.decode("utf-8") == "my prose"


def _media_auth_ready(user, key):
    """
    Call media-auth for `key` as `user` (None = anonymous), with the object
    storage HEAD mocked as a READY attachment so the test exercises only the
    authorization logic and does not depend on a live object store.
    """
    client = APIClient()
    if user is not None:
        # Authenticate with the very instance of `user`, so that the access
        # granted to it (`user.grant_access`) is seen by the request
        client.force_authenticate(user)

    real_make_api_call = BaseClient._make_api_call  # pylint: disable=protected-access

    def fake_make_api_call(self, operation_name, api_params):
        if operation_name == "HeadObject":
            return {"Metadata": {"status": DocumentAttachmentStatus.READY}}
        return real_make_api_call(self, operation_name, api_params)

    with patch.object(BaseClient, "_make_api_call", new=fake_make_api_call):
        return client.get(
            "/api/v1.0/documents/media-auth/",
            HTTP_X_ORIGINAL_URL=f"http://localhost/media/{key:s}",
        )


def test_api_documents_media_auth_grant_via_deep_ancestor():
    """
    Access to an attachment is granted when a *distant* ancestor of the
    document holding it is readable, even though the document and every
    intermediate ancestor are restricted and the user has no direct access to
    them. This mirrors the production scenario where the attachment lived on a
    deeply nested document.
    """
    user = factories.UserFactory()

    # User has access only at the root; everything below is restricted.
    root = factories.DocumentFactory(users=[user], link_reach="restricted")
    level1 = factories.DocumentFactory(parent=root, link_reach="restricted")
    level2 = factories.DocumentFactory(parent=level1, link_reach="restricted")

    filename = f"{uuid4()!s}.jpg"
    key = f"{level2.id!s}/attachments/{filename:s}"
    factories.DocumentFactory(parent=level2, link_reach="restricted", attachments=[key])

    response = _media_auth_ready(user, key)

    assert response.status_code == 200
    assert "AWS4-HMAC-SHA256 Credential=" in response["Authorization"]

    # A user with no access anywhere in the tree is denied.
    other = factories.UserFactory()
    assert _media_auth_ready(other, key).status_code == 403


def _attachment_key(document):
    """Add one attachment to `document` and return its key."""
    key = f"{document.id!s}/attachments/{uuid4()!s}.jpg"
    document.attachments = [*document.attachments, key]
    document.save()
    return key


@pytest.mark.parametrize("via", VIA)
@pytest.mark.parametrize(
    "role", [role for role in models.RoleChoices if role != models.RoleChoices.OWNER]
)
def test_api_documents_media_auth_deleted_document_member(role, via, mock_user_teams):
    """
    Members of a soft-deleted document who are not owners lose access to its
    attachments, like they lose access to the document itself.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(link_reach="restricted")
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role=role)
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role=role
        )
    key = _attachment_key(document)
    assert _media_auth_ready(user, key).status_code == 200

    document.soft_delete()

    response = _media_auth_ready(user, key)
    assert response.status_code == 403
    assert "Authorization" not in response

    # Access comes back with the document
    document.restore()
    assert _media_auth_ready(user, key).status_code == 200


@pytest.mark.parametrize("via", VIA)
def test_api_documents_media_auth_deleted_document_owner(via, mock_user_teams):
    """
    The owner of a soft-deleted document can still read it from the trashbin,
    and so its attachments, until the trashbin cutoff.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(link_reach="restricted")
    if via == USER:
        factories.UserDocumentAccessFactory(document=document, user=user, role="owner")
    elif via == TEAM:
        mock_user_teams.return_value = ["lasuite", "unknown"]
        factories.TeamDocumentAccessFactory(
            document=document, team="lasuite", role="owner"
        )
    key = _attachment_key(document)

    document.soft_delete()

    response = _media_auth_ready(user, key)
    assert response.status_code == 200
    assert "AWS4-HMAC-SHA256 Credential=" in response["Authorization"]


def test_api_documents_media_auth_deleted_document_owner_past_cutoff(settings):
    """Past the trashbin cutoff, not even the owner can read the attachments."""
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        link_reach="restricted", users=[(user, "owner")]
    )
    key = _attachment_key(document)

    past_cutoff = timezone.now() - timedelta(days=settings.TRASHBIN_CUTOFF_DAYS + 1)
    with patch("django.utils.timezone.now", return_value=past_cutoff):
        document.soft_delete()

    assert _media_auth_ready(user, key).status_code == 403


@pytest.mark.parametrize(
    "role, status_code",
    [
        (role, 200 if role == models.RoleChoices.OWNER else 403)
        for role in models.RoleChoices
    ],
)
def test_api_documents_media_auth_deleted_ancestor(role, status_code):
    """
    A document under a soft-deleted ancestor is deleted too: only an owner of
    the tree may still read its attachments.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(link_reach="restricted", users=[(user, role)])
    parent = factories.DocumentFactory(parent=root, link_reach="restricted")
    child = factories.DocumentFactory(parent=parent, link_reach="restricted")
    key = _attachment_key(child)
    assert _media_auth_ready(user, key).status_code == 200

    parent.soft_delete()

    assert _media_auth_ready(user, key).status_code == status_code


@pytest.mark.parametrize(
    "reach, authenticated",
    [("public", False), ("public", True), ("authenticated", True)],
)
def test_api_documents_media_auth_deleted_document_link_reach(reach, authenticated):
    """
    The link reach of a soft-deleted document no longer grants access to its
    attachments.
    """
    user = factories.UserFactory() if authenticated else None
    document = factories.DocumentFactory(link_reach=reach)
    key = _attachment_key(document)
    assert _media_auth_ready(user, key).status_code == 200

    document.soft_delete()

    assert _media_auth_ready(user, key).status_code == 403


def test_api_documents_media_auth_deleted_document_attachment_shared():
    """
    An attachment also held by a document that is not deleted, a duplicate for
    instance, stays readable through that document.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(
        link_reach="restricted", users=[(user, "reader")]
    )
    key = _attachment_key(document)
    duplicate = factories.DocumentFactory(
        link_reach="restricted", users=[(user, "reader")], attachments=[key]
    )

    document.soft_delete()
    assert _media_auth_ready(user, key).status_code == 200

    duplicate.soft_delete()
    assert _media_auth_ready(user, key).status_code == 403


# Number of DB queries a single media-auth authorization performs (the
# attachment lookup and the readable EXISTS: the helper authenticates the user
# directly, no session is read, see `_media_auth_ready`).
# It is a small constant and, crucially, independent of how many documents the
# instance holds -- that invariance is the regression guard for the thundering
# herd, where the check used to materialise the user's entire readable set.
MEDIA_AUTH_QUERY_COUNT = 2


def test_api_documents_media_auth_authorization_cost_is_bounded(
    django_assert_num_queries,
):
    """
    The authorization decision must not get more expensive as the instance
    grows: adding many unrelated readable documents leaves the query count
    unchanged.
    """
    user = factories.UserFactory()
    filename = f"{uuid4()!s}.jpg"
    document = factories.DocumentFactory(users=[user], link_reach="restricted")
    key = f"{document.id!s}/attachments/{filename:s}"
    document.attachments = [key]
    document.save()

    with django_assert_num_queries(MEDIA_AUTH_QUERY_COUNT):
        assert _media_auth_ready(user, key).status_code == 200

    # Flood the instance with unrelated readable (public) documents: the query
    # count must not change.
    factories.DocumentFactory.create_batch(30, link_reach="public")

    with django_assert_num_queries(MEDIA_AUTH_QUERY_COUNT):
        assert _media_auth_ready(user, key).status_code == 200


def _public_attachment_key():
    """Create a public document holding one attachment and return its key."""
    document = factories.DocumentFactory(link_reach="public")
    key = f"{document.id!s}/attachments/{uuid4()!s}.jpg"
    document.attachments = [key]
    document.save()
    return key


def test_api_documents_media_auth_throttling_own_scope(monkeypatch, settings):
    """
    Media-auth is throttled by its own "media_auth" scope: the throttle failure
    is reported under that scope once its rate is exceeded.
    """
    rates = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
    monkeypatch.setitem(rates, "media_auth", "3/minute")
    monkeypatch.setitem(rates, "document", "1000/minute")
    key = _public_attachment_key()

    for _i in range(3):
        assert _media_auth_ready(None, key).status_code == 200

    with patch("core.api.throttling.capture_message") as mock_capture_message:
        assert _media_auth_ready(None, key).status_code == 429
    mock_capture_message.assert_called_once_with(
        "Rate limit exceeded for scope media_auth", "warning"
    )


def test_api_documents_media_auth_throttling_does_not_consume_document_scope(
    monkeypatch, settings
):
    """
    Displaying many attachments must not use up the "document" bucket shared by
    the other document endpoints (retrieve, children...).
    """
    rates = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
    monkeypatch.setitem(rates, "media_auth", "1000/minute")
    monkeypatch.setitem(rates, "document", "2/minute")
    key = _public_attachment_key()
    document_id = key.split("/", maxsplit=1)[0]

    # Far more media-auth calls than the "document" rate allows all succeed.
    for _i in range(10):
        assert _media_auth_ready(None, key).status_code == 200

    # The "document" bucket of the same anonymous client is still untouched. A
    # new client for each request, so that none holds the anonymous id cookie
    # and all are keyed on the IP address, like the media-auth calls above.
    for _i in range(2):
        response = APIClient().get(f"/api/v1.0/documents/{document_id:s}/")
        assert response.status_code == 200
    response = APIClient().get(f"/api/v1.0/documents/{document_id:s}/")
    assert response.status_code == 429


def test_api_documents_media_auth_throttling_not_blocked_by_document_scope(
    monkeypatch, settings
):
    """
    An exhausted "document" bucket must not break the attachments of the
    document, since nginx shows a broken image when media-auth answers 429.
    """
    rates = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
    monkeypatch.setitem(rates, "media_auth", "1000/minute")
    monkeypatch.setitem(rates, "document", "1/minute")
    key = _public_attachment_key()
    document_id = key.split("/", maxsplit=1)[0]

    # A new client for each request, so that none holds the anonymous id cookie
    # and all are keyed on the IP address, like the media-auth call below.
    url = f"/api/v1.0/documents/{document_id:s}/"
    assert APIClient().get(url).status_code == 200
    assert APIClient().get(url).status_code == 429

    assert _media_auth_ready(None, key).status_code == 200


def test_api_documents_media_auth_granted_access_covers_descendants():
    """
    The granted access covers the attachments of the documents below. A user
    with no access, or with an access granted on another document, is denied.
    """
    user = factories.UserFactory()
    root = factories.DocumentFactory(link_reach="restricted")
    child = factories.DocumentFactory(parent=root, link_reach="restricted")
    key = f"{child.id!s}/attachments/{uuid4()!s}.jpg"
    child.attachments = [key]
    child.save()

    response = _media_auth_ready(user, key)

    assert response.status_code == 403
    assert "Authorization" not in response

    user.grant_access(
        factories.DocumentFactory(link_reach="restricted"), models.RoleChoices.READER
    )
    response = _media_auth_ready(user, key)

    assert response.status_code == 403
    assert "Authorization" not in response

    user.grant_access(root, models.RoleChoices.READER)
    assert _media_auth_ready(user, key).status_code == 200


def test_api_documents_media_auth_granted_access_serves_the_attachment(
    django_assert_num_queries,
):
    """
    A user whose only access to a restricted document is the one the
    request grants reads its attachments, with the same single query.
    """
    user = factories.UserFactory()
    document = factories.DocumentFactory(link_reach="restricted")
    key = f"{document.id!s}/attachments/{uuid4()!s}.jpg"
    document.attachments = [key]
    document.save()

    user.grant_access(document, models.RoleChoices.READER)
    with django_assert_num_queries(MEDIA_AUTH_QUERY_COUNT):
        response = _media_auth_ready(user, key)

    assert response.status_code == 200
    assert "AWS4-HMAC-SHA256 Credential=" in response["Authorization"]
