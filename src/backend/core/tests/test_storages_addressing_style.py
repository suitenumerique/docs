"""
Test the wiring of the ``AWS_S3_ADDRESSING_STYLE`` setting to the S3 storage.

Providers whose endpoint is not AWS, like Google Cloud Storage, are addressed
path-style (``https://storage.googleapis.com/<bucket>/<key>``): the setting
must be readable from the environment and reach the boto3 client config,
otherwise the url style is decided by boto3's "auto" heuristics and the
media-auth signatures built from it can disagree with what the ingress proxies.
"""

from storages.backends.s3 import S3Storage


def test_storages_addressing_style_reaches_the_client(settings):
    """``AWS_S3_ADDRESSING_STYLE`` must reach the boto3 client configuration."""
    settings.AWS_S3_ADDRESSING_STYLE = "path"

    storage = S3Storage()

    assert storage.connection.meta.client.meta.config.s3["addressing_style"] == "path"


def test_storages_addressing_style_default_is_auto(settings):
    """Without the setting, boto3 keeps deciding the addressing style itself."""
    settings.AWS_S3_ADDRESSING_STYLE = None

    storage = S3Storage()

    assert storage.connection.meta.client.meta.config.s3["addressing_style"] is None
