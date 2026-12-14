#!/bin/sh
#
# Refuse to start without FRAME_ANCESTORS_URL: nginx would start and answer a
# 500 to each page loaded in a frame (see default.conf.template). Run by the
# entrypoint of the nginx image, from /docker-entrypoint.d/, before it renders
# the template.

if [ -z "${FRAME_ANCESTORS_URL}" ]; then
  echo "FRAME_ANCESTORS_URL is required: the URL of the frame-ancestors endpoint of the backend" >&2
  exit 1
fi
