"""
ASGI config for impress project.

It exposes the ASGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/dev/howto/deployment/asgi/
"""

import os

from configurations.asgi import get_asgi_application

from core.logs import RequestIdMiddleware

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "impress.settings")
os.environ.setdefault("DJANGO_CONFIGURATION", "Development")
os.environ.setdefault("PYTHON_SERVER_MODE", "async")

# The request id is kept for the logs uvicorn writes about the request
application = RequestIdMiddleware(get_asgi_application())
