ARG FRONTEND_IMAGE=frontend-build-output

# Packages of third-party plugins given as files. Empty by default;
# `docker build --build-context plugins=<dir>` replaces it with a local
# folder, so DOCS_FRONTEND_PLUGINS can name files of that folder
# (/plugins/<file>) next to packages published on npm.
FROM scratch AS plugins

FROM node:24-alpine AS frontend-deps

# Upgrade system packages to install security updates
RUN apk update && \
  apk upgrade && \
  rm -rf /var/cache/apk/*

WORKDIR /home/frontend/

COPY ./src/frontend/package.json ./package.json
COPY ./src/frontend/yarn.lock ./yarn.lock
COPY ./src/frontend/apps/impress/package.json ./apps/impress/package.json
COPY ./src/frontend/packages/eslint-plugin-docs/package.json ./packages/eslint-plugin-docs/package.json

# Keep the yarn download cache out of the image (it weighed more than
# node_modules itself), while still reusing it between local builds
RUN --mount=type=cache,target=/usr/local/share/.cache/yarn,sharing=locked \
  yarn install --frozen-lockfile

# Install every frontend plugin listed in DOCS_FRONTEND_PLUGINS. Draft: the
# plugin system is experimental and its API can change without notice (see
# documentation/third-party-apps.md).
# `--ignore-workspace-root-check` is needed because the add happens at the
# yarn workspace root.
ARG DOCS_FRONTEND_PLUGINS
ENV DOCS_FRONTEND_PLUGINS=${DOCS_FRONTEND_PLUGINS}
RUN --mount=type=bind,from=plugins,target=/plugins \
    if [ -n "$DOCS_FRONTEND_PLUGINS" ]; then \
      cd /home/frontend && \
      yarn add --ignore-workspace-root-check $DOCS_FRONTEND_PLUGINS ; \
    fi

COPY .dockerignore ./.dockerignore
COPY ./src/frontend/.prettierrc.js ./.prettierrc.js
COPY ./src/frontend/packages/eslint-plugin-docs ./packages/eslint-plugin-docs
COPY ./src/frontend/apps/impress ./apps/impress

### ---- Front-end builder image ----
FROM frontend-deps AS impress

WORKDIR /home/frontend/apps/impress

FROM frontend-deps AS impress-dev

WORKDIR /home/frontend/apps/impress

EXPOSE 3000

CMD [ "yarn", "dev"]

# Tilt will rebuild impress target so, we dissociate impress and impress-builder
# to avoid rebuilding the app at every changes.
FROM impress AS impress-builder

WORKDIR /home/frontend/apps/impress

ARG API_ORIGIN
ENV NEXT_PUBLIC_API_ORIGIN=${API_ORIGIN}

ARG SW_DEACTIVATED
ENV NEXT_PUBLIC_SW_DEACTIVATED=${SW_DEACTIVATED}

ARG PUBLISH_AS_MIT
ENV NEXT_PUBLIC_PUBLISH_AS_MIT=${PUBLISH_AS_MIT}

# The frontend plugins to build into the app (see apps/impress/scripts/plugins.mjs)
ARG DOCS_FRONTEND_PLUGINS
ENV DOCS_FRONTEND_PLUGINS=${DOCS_FRONTEND_PLUGINS}

RUN yarn build

# Normalize output path to /app (matches the runtime-prod layout)
FROM scratch AS frontend-build-output
COPY --from=impress-builder /home/frontend/apps/impress/out /app

# When FRONTEND_IMAGE is set to an external image, BuildKit skips
# frontend-deps,impress-builder, and frontend-build-output entirely
FROM ${FRONTEND_IMAGE} AS frontend-source

# ---- Front-end image ----
FROM nginx/nginx-unprivileged:alpine3.24 AS frontend-production

# Upgrade system packages to install security updates
USER root
RUN apk update && \
  apk upgrade && \
  rm -rf /var/cache/apk/* && \
  echo "include /tmp/impress/default.conf;" > /etc/nginx/conf.d/default.conf

# Un-privileged user running the application
ARG DOCKER_USER
USER ${DOCKER_USER}

COPY --from=frontend-source /app /app

# /docker-entrypoint.sh runs the script, which renders the server of the pages
# into /tmp/impress/default.conf, included by /etc/nginx/conf.d/default.conf
COPY ./src/frontend/apps/impress/conf/default.conf.template /etc/nginx/impress/default.conf.template
COPY --chmod=755 ./src/frontend/apps/impress/conf/render-pages-conf.sh /docker-entrypoint.d/40-render-pages-conf.sh

# FRAME_ANCESTORS_URL, the endpoint of the backend telling who may frame a page,
# is required (checked at start). The DNS servers of the container resolve its
# host on each request.
COPY --chmod=755 ./src/frontend/apps/impress/conf/require-frame-ancestors-url.sh /docker-entrypoint.d/05-require-frame-ancestors-url.sh
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY ./docker/files/usr/local/bin/entrypoint /usr/local/bin/entrypoint

ENTRYPOINT [ "/usr/local/bin/entrypoint", "/docker-entrypoint.sh" ]

CMD ["nginx", "-g", "daemon off;"]
