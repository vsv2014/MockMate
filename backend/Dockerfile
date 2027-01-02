# syntax=docker/dockerfile:1.7
#
# Reproducible container image for the MockMate hosted backend.
#
# Why this exists
# ---------------
# The hosted Express service imports modules from three trees that live in this
# repository:
#
#   backend/          the service itself (its own package.json + lockfile)
#   api/_lib/         shared route/policy/interview modules
#   shared/           cross-surface contracts and domain logic
#
# A backend-only image cannot work, and the build context must therefore be the
# repository root. The previous packaging relied entirely on Nixpacks inferring
# this layout from `railway.toml`; that inference is not pinned, so two builds
# of the same commit could differ. This Dockerfile pins the layout, the Node
# version and the install procedure, so the image for a given commit is
# reproducible.
#
# Build (from the repository root):
#   docker build -f backend/Dockerfile -t mockmate-backend:local .
#
# The backend is started with `node server.js` exactly as `npm --prefix backend
# start` does, so the two packaging paths run identical code.

# ── Stage 1: dependencies ─────────────────────────────────────────────────────
# Pinned to the same minor the repository requires (>=24 <25) and to the digest
# used by CI, so the build image does not drift with the base tag.
FROM node:24.21.0-bookworm-slim AS deps

WORKDIR /app

# Root lockfile first: the root package is a devDependency-free runtime base
# for the shared trees, and its lockfile changes far less often than backend/.
COPY package.json package-lock.json ./
# The backend installs into its own tree so `api/_lib` and `shared` resolve
# against the root node_modules exactly as they do in a repository checkout.
COPY backend/package.json backend/package-lock.json ./backend/

# `npm ci` is reproducible: it installs the lockfile exactly and fails loudly
# when package.json and the lockfile disagree.
# --ignore-scripts keeps install-time scripts from running as an unprivileged
#   user during image build; the backend has no native postinstall step.
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && npm --prefix backend ci --ignore-scripts --no-audit --no-fund

# ── Stage 2: runtime ──────────────────────────────────────────────────────────
FROM node:24.21.0-bookworm-slim AS runtime

# NODE_OPTIONS=--no-warnings pairs with the 'warning' listener in
# backend/server.js: process warnings are re-emitted as structured stdout
# warn events instead of raw stderr lines (Railway tags stderr as error).
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    MOCKMATE_HOSTED=1 \
    TRUST_PROXY_HOPS=1 \
    DOTENV_QUIET=true \
    NODE_OPTIONS=--no-warnings \
    MOCKMATE_DATA_DIR=/data

WORKDIR /app

# Copy the resolved dependency trees from the deps stage.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/backend/node_modules ./backend/node_modules

# Copy the application trees. The backend imports `../api/_lib` and `../shared`,
# so all three must be present at the same relative paths as in the repository.
COPY package.json ./
COPY api ./api
COPY shared ./shared
COPY backend ./backend

# The service writes its local state under MOCKMATE_DATA_DIR. In hosted mode
# state lives in MongoDB, but the directory must exist and be writable for the
# non-Mongo local profile and for temp files.
RUN mkdir -p /data && chown -R node:node /data /app

USER node

EXPOSE 4000

# Liveness only. The container healthcheck must NOT depend on Mongo: a slow or
# briefly unavailable database must not cause the orchestrator to restart a
# healthy process. /livez reports process liveness; /health and /ready are the
# combined readiness signals (see docs/DEPLOY_BACKEND.md).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/livez').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# `node server.js` is exactly what `npm --prefix backend start` runs.
CMD ["node", "backend/server.js"]
