# Build from the repository root: `docker build -f frontend/Dockerfile .`
# (docker-compose.yml does the same). The image mirrors the repository layout
# under /app: the frontend at /app/frontend plus the sibling directories
# production code reaches through tsconfig `paths` aliases, `@mike/contracts`
# -> /app/packages/contracts, `@mike/ui` -> /app/packages/ui,
# `@mike/client` -> /app/packages/client and `@litt/i18n` -> /app/packages/i18n.
# Nothing else. The layout matters:
# next.config.ts sets the Turbopack root to the frontend's parent directory,
# which must contain the packages. `next build` type-checks
# tsconfig.build.json, which leaves test files -- and their imports of shared
# fixtures and add-in sources -- out of the image.
#
# A new outside dependency needs a COPY here and a tsconfig alias that
# resolves to the same path; frontend/src/__tests__/architecture.test.ts
# checks that the two agree. No CI workflow builds this image: building it
# from the repository root at the deployment gate (deploy/prod/README.md) is
# the check that catches a missing COPY.
#
# LiTT: two stages. The build stage has the full dependency tree; the runtime
# stage keeps only Next's standalone output (the traced server files), its
# static assets and `public/`, so the image fits the shared production host.
# The start page's pictures are licensed artwork: they may be shown on the site but not
# published as files, so they are not in this repository. This empty stage stands for
# them; the production build replaces it with the private folder (`--build-context
# portada-arte=<folder>`, deploy/prod/README.md §1) and sets REQUIRE_LANDING_ART. Anyone
# else builds with the empty stage: the image runs, but the page is incomplete (no pictures,
# and two script errors in the browser console), so it is not meant to be served.
FROM scratch AS portada-arte

FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298 AS build

WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
COPY packages/contracts /app/packages/contracts
COPY packages/ui /app/packages/ui
COPY packages/client /app/packages/client
COPY packages/i18n /app/packages/i18n

# The pictures, then the check against landing/arte.sha256: with REQUIRE_LANDING_ART set
# (the production build) the build fails when any is missing or different.
COPY --from=portada-arte / /app/frontend/public/portada/
ARG REQUIRE_LANDING_ART=
RUN node scripts/checkLandingArt.mjs ${REQUIRE_LANDING_ART:+--required}

# AGPL-3.0 §13: the full SHA of the published commit this image is built
# from. next.config.ts inlines it into the "Código fuente" link and fails the
# build without it (.git is outside the build context, so there is no fallback).
ARG GIT_SHA=
# Optional: the DSN of the web app's own Sentry project, inlined into the
# browser bundle. Empty (the default) = the browser sends no error reports. The
# Next server reads SENTRY_DSN at run time (the same DSN): that one names the
# only origin the page's content-security policy lets the browser reach.
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT=
ENV NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_SENTRY_ENVIRONMENT=$NEXT_PUBLIC_SENTRY_ENVIRONMENT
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
# The Turbopack root (and so the trace root) is /app, so the standalone tree
# mirrors the repository: the server sits at frontend/server.js beside the
# traced node_modules, and the static assets and public/ go next to it.
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/frontend/.next/standalone ./
COPY --from=build --chown=node:node /app/frontend/.next/static ./frontend/.next/static
COPY --from=build --chown=node:node /app/frontend/public ./frontend/public
WORKDIR /app/frontend
USER node
EXPOSE 3000
CMD ["node", "server.js"]
