"""Test DocSpec converter services."""

from unittest.mock import MagicMock, patch

import pytest
import requests

from core.services import mime_types
from core.services.converter_services import (
    DocSpecConverter,
    ServiceUnavailableError,
    UnprocessableContentError,
    UnsupportedMediaTypeError,
    ValidationError,
)


def test_docspec_convert_empty_data():
    """Should raise ValidationError when data is empty."""
    converter = DocSpecConverter()
    with pytest.raises(ValidationError, match="Input data cannot be empty"):
        converter.convert("", mime_types.DOCX, mime_types.BLOCKNOTE)


def test_docspec_convert_none_input():
    """Should raise ValidationError when input is None."""
    converter = DocSpecConverter()
    with pytest.raises(ValidationError, match="Input data cannot be empty"):
        converter.convert(None, mime_types.DOCX, mime_types.BLOCKNOTE)


def test_docspec_convert_unsupported_content_type():
    """Should raise ValidationError when content type is not DOCX."""
    converter = DocSpecConverter()
    with pytest.raises(
        ValidationError, match="Conversion from text/plain to .* is not supported"
    ):
        converter.convert(b"test data", "text/plain", mime_types.BLOCKNOTE)


def test_docspec_convert_unsupported_accept():
    """Should raise ValidationError when accept type is not BLOCKNOTE."""
    converter = DocSpecConverter()
    with pytest.raises(
        ValidationError,
        match=f"Conversion from {mime_types.DOCX} to {mime_types.YJS} is not supported",
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.YJS)


@patch("requests.post")
def test_docspec_convert_service_unavailable(mock_post):
    """Should raise ServiceUnavailableError when service is unavailable."""
    converter = DocSpecConverter()
    mock_post.side_effect = requests.RequestException("Connection error")

    with pytest.raises(
        ServiceUnavailableError,
        match="Failed to connect to DocSpec conversion service",
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.BLOCKNOTE)


@patch("requests.post")
def test_docspec_convert_http_error(mock_post):
    """Should raise ServiceUnavailableError when HTTP error occurs."""
    converter = DocSpecConverter()
    mock_response = MagicMock()
    mock_response.raise_for_status.side_effect = requests.HTTPError("HTTP Error")
    mock_post.return_value = mock_response

    with pytest.raises(
        ServiceUnavailableError,
        match="Failed to connect to DocSpec conversion service",
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.BLOCKNOTE)


@patch("requests.post")
def test_docspec_convert_unsupported_media_type(mock_post):
    """Should raise UnsupportedMediaTypeError when DocSpec responds with HTTP 415."""
    converter = DocSpecConverter()
    mock_response = MagicMock(status_code=415)
    mock_response.raise_for_status.side_effect = requests.HTTPError(
        "Unsupported Media Type", response=mock_response
    )
    mock_post.return_value = mock_response

    with pytest.raises(
        UnsupportedMediaTypeError, match="DocSpec rejected the file type"
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.BLOCKNOTE)


@patch("requests.post")
def test_docspec_convert_unprocessable_content(mock_post):
    """Should raise UnprocessableContentError when DocSpec responds with HTTP 422."""
    converter = DocSpecConverter()
    mock_response = MagicMock(status_code=422)
    mock_response.raise_for_status.side_effect = requests.HTTPError(
        "Unprocessable Content", response=mock_response
    )
    mock_post.return_value = mock_response

    with pytest.raises(
        UnprocessableContentError, match="DocSpec could not process the file content"
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.BLOCKNOTE)


@patch("requests.post")
def test_docspec_convert_server_error(mock_post):
    """Should raise ServiceUnavailableError when DocSpec responds with HTTP 500."""
    converter = DocSpecConverter()
    mock_response = MagicMock(status_code=500)
    mock_response.raise_for_status.side_effect = requests.HTTPError(
        "Internal Server Error", response=mock_response
    )
    mock_post.return_value = mock_response

    with pytest.raises(
        ServiceUnavailableError,
        match="Failed to connect to DocSpec conversion service",
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.BLOCKNOTE)


@patch("requests.post")
def test_docspec_convert_timeout(mock_post):
    """Should raise ServiceUnavailableError when request times out."""
    converter = DocSpecConverter()
    mock_post.side_effect = requests.Timeout("Request timed out")

    with pytest.raises(
        ServiceUnavailableError,
        match="Failed to connect to DocSpec conversion service",
    ):
        converter.convert(b"test data", mime_types.DOCX, mime_types.BLOCKNOTE)


@patch("requests.post")
def test_docspec_convert_success(mock_post, settings):
    """Test successful DOCX to BlockNote conversion."""
    settings.DOCSPEC_API_URL = "http://docspec.test/convert"
    settings.CONVERSION_API_TIMEOUT = 5
    settings.CONVERSION_API_SECURE = False

    converter = DocSpecConverter()

    expected_content = b'[{"type": "paragraph", "content": "test"}]'
    mock_response = MagicMock()
    mock_response.content = expected_content
    mock_response.raise_for_status.return_value = None
    mock_post.return_value = mock_response

    docx_data = b"fake docx binary data"
    result = converter.convert(docx_data, mime_types.DOCX, mime_types.BLOCKNOTE)

    assert result == expected_content

    # Verify the request was made correctly
    mock_post.assert_called_once_with(
        "http://docspec.test/convert",
        headers={
            "Content-Type": mime_types.DOCX,
            "Accept": mime_types.BLOCKNOTE,
        },
        data=docx_data,
        timeout=5,
        verify=False,
    )


@patch("requests.post")
def test_docspec_convert_odt_success(mock_post, settings):
    """ODT is sent to DocSpec with its own content type."""
    settings.DOCSPEC_API_URL = "http://docspec.test/convert"

    mock_post.return_value = MagicMock(content=b"[]")

    result = DocSpecConverter().convert(b"odt", mime_types.ODT, mime_types.BLOCKNOTE)

    assert result == b"[]"
    assert mock_post.call_args.kwargs["headers"]["Content-Type"] == mime_types.ODT
