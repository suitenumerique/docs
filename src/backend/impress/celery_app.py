"""Impress celery configuration file."""

import os

from celery import Celery
from configurations.importer import install
from django_structlog.celery.steps import DjangoStructLogInitStep

# Set the default Django settings module for the 'celery' program.
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "impress.settings")
os.environ.setdefault("DJANGO_CONFIGURATION", "Development")

install(check_options=True)

# Can not be loaded only after install call.
from django.conf import settings  # pylint: disable=wrong-import-position

from impress.celery_probes import HeartbeatStep  # pylint: disable=wrong-import-position

app = Celery("impress")
# Log the tasks with the context of the request that sent them
app.steps["worker"].add(DjangoStructLogInitStep)

# Using a string here means the worker doesn't have to serialize
# the configuration object to child processes.
# - namespace='CELERY' means all celery-related configuration keys
#   should have a `CELERY_` prefix.
app.config_from_object("django.conf:settings", namespace="CELERY")

# Load task modules from all registered Django apps.
app.autodiscover_tasks(lambda: settings.INSTALLED_APPS)

# Health files read by the probes of the worker container.
app.steps["consumer"].add(HeartbeatStep)
