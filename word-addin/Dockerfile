# Build from the repository root: `docker build -f word-addin/Dockerfile .`
# The add-in bundles the packages it shares with the web app (packages/ui,
# packages/client and packages/i18n, reached through webpack aliases, tsconfig paths, and a
# Tailwind @source entry), the web app's icons (frontend/public/icons, the
# @icons alias), the web app's fonts (frontend/src/app/fonts, the @litt/fonts
# alias) and the @mike/contracts declarations. Nothing else outside
# word-addin/ is read.
# No CI workflow builds this image: build it from the repository root at the
# deployment gate (deploy/prod/README.md) so a new outside dependency fails
# there, not after the deploy.
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS build

WORKDIR /app
COPY word-addin/package*.json ./
RUN npm ci
COPY word-addin/ ./
COPY frontend/public/icons /frontend/public/icons
COPY frontend/src/app/fonts /frontend/src/app/fonts
COPY packages/contracts /packages/contracts
COPY packages/ui /packages/ui
COPY packages/client /packages/client
COPY packages/i18n /packages/i18n

ARG REACT_APP_WEB_APP_URL
ARG WORD_ADDIN_PUBLIC_URL
# AGPL-3.0 §13: the full SHA of the published commit this image is built
# from. webpack.config.js bakes it into the "Código fuente" link and fails the
# production build without it.
ARG GIT_SHA=
# Optional: the DSN of the add-in's own Sentry project, baked into the static
# bundle. Empty (the default) = the add-in sends no error reports. It must be
# the same DSN the server gets as SENTRY_DSN at run time: that one names the
# only origin the pane's content-security policy lets it reach.
ARG REACT_APP_SENTRY_DSN=
ARG REACT_APP_SENTRY_ENVIRONMENT=
ENV REACT_APP_API_BASE_URL=/api \
    REACT_APP_WEB_APP_URL=$REACT_APP_WEB_APP_URL \
    WORD_ADDIN_PUBLIC_URL=$WORD_ADDIN_PUBLIC_URL \
    REACT_APP_SENTRY_DSN=$REACT_APP_SENTRY_DSN \
    REACT_APP_SENTRY_ENVIRONMENT=$REACT_APP_SENTRY_ENVIRONMENT
RUN npm run build

FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
# Debian 13 (trixie), the same Node image as the other two: the base layers stay
# shared in the release size (deploy/prod/image-bytes.sh). The base lags Debian's
# security updates, so take them here. Build caches keep this layer: change the
# date to pick up newer fixes when the image scan reports one (.github/grype.yaml).
ARG PACKAGES_AS_OF=2026-12-21
RUN : "packages as of ${PACKAGES_AS_OF}" \
  && apt-get update \
  && apt-get upgrade -y \
  && rm -rf /var/lib/apt/lists/*
ARG GIT_SHA=
LABEL org.opencontainers.image.revision=$GIT_SHA
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY word-addin/server.mjs ./server.mjs
ENV NODE_ENV=production PORT=3200
EXPOSE 3200
CMD ["node", "server.mjs"]
