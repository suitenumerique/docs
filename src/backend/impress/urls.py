"""URL configuration for the impress project"""

import importlib.util

from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.contrib.staticfiles.urls import staticfiles_urlpatterns
from django.urls import include, path, re_path

from drf_spectacular.views import (
    SpectacularJSONAPIView,
    SpectacularRedocView,
    SpectacularSwaggerView,
)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", include("core.urls")),
]

# Serve the Prometheus metrics only when they are enabled for this environment
# (PROMETHEUS_METRICS_ENABLED=1). Outside of /api/ on purpose, so that the ingress
# of the application does not publish them, and behind a bearer token
# (core.middleware.PrometheusAuthMiddleware) — see documentation/metrics.md.
if settings.PROMETHEUS_METRICS_ENABLED:
    from core.metrics import metrics_view
    from core.middleware import METRICS_PATH

    urlpatterns += [
        path(METRICS_PATH.lstrip("/"), metrics_view, name="prometheus-metrics")
    ]

# Serve the django-silk profiling UI at /silk/ only when profiling is enabled
# for this environment (SILK_ENABLED=1). The view itself is further gated behind
# a staff session by SILKY_AUTHENTICATION / SILKY_AUTHORISATION.
if settings.SILK_ENABLED:
    urlpatterns += [path("silk/", include("silk.urls", namespace="silk"))]

# The routes of the third-party applications (settings.THIRD_PARTY_APPS), each
# under the API prefix, the only one the ingress routes to the backend.
for app in settings.THIRD_PARTY_APPS:
    if importlib.util.find_spec(f"{app}.urls"):
        urlpatterns += [
            path(
                f"api/{settings.API_VERSION}/{app}/",
                include((f"{app}.urls", app), namespace=app),
            )
        ]

if settings.DEBUG:
    urlpatterns = (
        urlpatterns
        + staticfiles_urlpatterns()
        + static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
    )


if settings.USE_SWAGGER or settings.DEBUG:
    urlpatterns += [
        path(
            f"api/{settings.API_VERSION}/swagger.json",
            SpectacularJSONAPIView.as_view(
                api_version=settings.API_VERSION,
                urlconf="core.urls",
            ),
            name="client-api-schema",
        ),
        path(
            f"api/{settings.API_VERSION}/swagger/",
            SpectacularSwaggerView.as_view(url_name="client-api-schema"),
            name="swagger-ui-schema",
        ),
        re_path(
            f"api/{settings.API_VERSION}/redoc/",
            SpectacularRedocView.as_view(url_name="client-api-schema"),
            name="redoc-schema",
        ),
    ]
