#!/bin/sh
#
# Run by /docker-entrypoint.sh of the nginx image: renders the server of the
# pages from the environment, into /tmp as the container may run as a user
# that cannot write /etc/nginx. Only these variables are substituted: the
# variables of nginx stay, and an unset one is empty.
set -eu

# The policy goes into a quoted nginx string: a line break (a YAML `|` block)
# would break the header, a `"` or a `\` the configuration, so the whitespace
# becomes single spaces and both are escaped. A `$` stays literal, see
# `$csp_dollar` in the template.
FRONTEND_CSP_POLICY=$(printf '%s' "${FRONTEND_CSP_POLICY:-}" \
  | tr -s '\r\n\t ' ' ' \
  | sed -e 's/^ //' -e 's/ $//' -e 's/[\\"]/\\&/g' -e 's/\$/${csp_dollar}/g')
export FRONTEND_CSP_POLICY

# Only these modes are known: any other value, a `"` included, is report-only.
# Lowercased first: the nginx `map` it replaces ignored case.
FRONTEND_CSP_MODE=$(printf '%s' "${FRONTEND_CSP_MODE:-}" | tr '[:upper:]' '[:lower:]')
case "$FRONTEND_CSP_MODE" in
  enforce|off|false) ;;
  *) FRONTEND_CSP_MODE=report-only ;;
esac
export FRONTEND_CSP_MODE

mkdir -p /tmp/impress
envsubst '${FRONTEND_CSP_MODE} ${FRONTEND_CSP_POLICY} ${FRAME_ANCESTORS_URL} ${NGINX_LOCAL_RESOLVERS}' \
  < /etc/nginx/impress/default.conf.template \
  > /tmp/impress/default.conf
echo "$0: rendered /tmp/impress/default.conf"
