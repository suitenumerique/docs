"""
Test the Google Cloud Storage interop header on ListObjectVersions requests.

The GCS S3-interoperability XML API answers a ``?versions`` listing with a
legacy tag set that botocore cannot parse, unless the request opts into the
AWS-compatible dialect with ``x-goog-interop-list-objects-format: enabled``.
The helper must attach the header before signing, so it travels inside the
SigV4 signature and reaches the provider on the wire.
"""

import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import boto3
import pytest

from core.utils.s3 import (
    GCS_INTEROP_LIST_OBJECTS_FORMAT_HEADER,
    enable_interop_versions_listing,
)

VERSIONS_XML = (
    "<?xml version='1.0' encoding='UTF-8'?>"
    "<ListVersionsResult><Name>media</Name>"
    "<IsTruncated>false</IsTruncated></ListVersionsResult>"
).encode()
LIST_XML = (
    "<?xml version='1.0' encoding='UTF-8'?>"
    "<ListBucketResult><Name>media</Name>"
    "<IsTruncated>false</IsTruncated></ListBucketResult>"
).encode()


class _FakeS3Handler(BaseHTTPRequestHandler):
    """Answer listings with canned XML and record what was sent."""

    def do_GET(self):
        self.server.requests.append(
            (self.path, {k.lower(): v for k, v in self.headers.items()})
        )
        payload = VERSIONS_XML if "versions" in self.path else LIST_XML
        self.send_response(200)
        self.send_header("Content-Type", "application/xml")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_HEAD(self):
        self.server.requests.append(
            (self.path, {k.lower(): v for k, v in self.headers.items()})
        )
        self.send_response(200)
        self.send_header("Content-Length", "3")
        self.end_headers()

    def log_message(self, *args):
        """Keep the test output clean."""


@pytest.fixture
def fake_s3():
    """Serve a fake S3 on localhost, yield (endpoint_url, recorded requests)."""
    server = HTTPServer(("127.0.0.1", 0), _FakeS3Handler)
    server.requests = []
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}", server.requests
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def s3_client(fake_s3):
    """A boto3 client wired to the fake S3, with the interop helper enabled."""
    endpoint_url, _ = fake_s3
    client = boto3.client(
        "s3",
        region_name="us-east-1",
        endpoint_url=endpoint_url,
        aws_access_key_id="ak",
        aws_secret_access_key="sk",
    )
    enable_interop_versions_listing(client)
    return client


def test_list_object_versions_carries_the_interop_header(fake_s3, s3_client):
    """The header must be sent on the wire with a versions listing."""
    _, requests = fake_s3

    s3_client.list_object_versions(Bucket="media")

    path, headers = requests[-1]
    assert "versions" in path
    assert headers.get(GCS_INTEROP_LIST_OBJECTS_FORMAT_HEADER) == "enabled"


def test_list_object_versions_header_is_signed(fake_s3, s3_client):
    """Added before signing, the header is covered by the SigV4 signature."""
    _, requests = fake_s3

    s3_client.list_object_versions(Bucket="media")

    _path, headers = requests[-1]
    signed_headers = headers["authorization"].split("SignedHeaders=")[1]
    signed_headers = signed_headers.split(",")[0]
    assert GCS_INTEROP_LIST_OBJECTS_FORMAT_HEADER in signed_headers.split(";")


def test_other_calls_never_carry_the_header(fake_s3, s3_client):
    """The header is specific to versions listings, GCS ignores it elsewhere."""
    _, requests = fake_s3

    s3_client.list_objects_v2(Bucket="media")
    s3_client.head_object(Bucket="media", Key="k")

    assert requests
    for _path, headers in requests:
        assert GCS_INTEROP_LIST_OBJECTS_FORMAT_HEADER not in headers
