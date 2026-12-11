"""Test the reschedule_processing_analysis command of django-lasuite with our settings."""

from datetime import timedelta
from unittest import mock

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.management import call_command
from django.utils import timezone

import pytest
from lasuite.malware_detection.models import MalwareDetection, MalwareDetectionStatus
from lasuite.malware_detection.tasks.filescanner import submit_scan_async

pytestmark = pytest.mark.django_db

BACKEND = "lasuite.malware_detection.backends.filescanner.FileScannerBackend"


def test_reschedule_processing_analysis_days_setting(settings):
    """
    MALWARE_DETECTION_RESCHEDULE_PROCESSING_ANALYSIS_DAYS is the name the command
    reads: with 0.25 day, only an analysis queued more than 6 hours ago is
    submitted again.
    """
    settings.MALWARE_DETECTION = {
        "BACKEND": BACKEND,
        "PARAMETERS": {
            "callback_path": "core.malware_detection.malware_detection_callback",
            "base_url": "http://file-scanner:8090",
            "jwt_private_key": "A" * 43,
            "jwt_issuer": "docs",
            "webhook_base_url": "http://app-dev:8000/api/v1.0/webhooks/malware",
        },
    }
    settings.MALWARE_DETECTION_RESCHEDULE_PROCESSING_ANALYSIS_DAYS = 0.25

    records = {}
    for name, age in (("stuck", timedelta(hours=7)), ("recent", timedelta(hours=1))):
        path = default_storage.save(f"reschedule/{name}.txt", ContentFile(b"text"))
        record = MalwareDetection.objects.create(
            path=path,
            status=MalwareDetectionStatus.PROCESSING,
            backend=BACKEND,
            parameters={},
        )
        # created_at is auto_now_add: only an update can move it to the past.
        MalwareDetection.objects.filter(pk=record.pk).update(
            created_at=timezone.now() - age
        )
        records[name] = path

    try:
        with mock.patch.object(submit_scan_async, "delay") as mock_delay:
            call_command("reschedule_processing_analysis")
    finally:
        for path in records.values():
            default_storage.delete(path)

    mock_delay.assert_called_once()
    assert mock_delay.call_args.kwargs["file_path"] == records["stuck"]
