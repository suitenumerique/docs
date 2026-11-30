#!/bin/sh
#
# Run by /docker-entrypoint.sh of the nginx image: renders the server of the
# pages from the environment, into /tmp as the container may run as a user
# that cannot write /etc/nginx. Only these variables are substituted: the
# variables of nginx stay, and an unset one is empty.
set -eu

# A `$` of the policy stays literal, see `$csp_dollar` in the template
FRONTEND_CSP_POLICY=$(printf '%s' "${FRONTEND_CSP_POLICY:-}" | sed 's/\$/${csp_dollar}/g')
export FRONTEND_CSP_POLICY

mkdir -p /tmp/impress
envsubst '${FRONTEND_CSP_MODE} ${FRONTEND_CSP_POLICY}' \
  < /etc/nginx/impress/default.conf.template \
  > /tmp/impress/default.conf
echo "$0: rendered /tmp/impress/default.conf"
