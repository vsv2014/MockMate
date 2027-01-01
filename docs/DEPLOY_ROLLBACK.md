# Hosted backend deployment and rollback

Covers the reproducible Railway packaging, the health/readiness contract, and
how to roll a bad deploy back. [Deployment guide](DEPLOY_BACKEND.md) ·
[Architecture](ARCHITECTURE.md)

## What is deployed

One service: the hosted Express backend in `backend/`. It imports `api/_lib/`
and `shared/`, so the build context is the **repository root**, not `backend/`.

| Piece | Where | Why |
|---|---|---|
| Image definition | `backend/Dockerfile` | Pins Node, the install procedure and the tree layout so the image for a commit is reproducible. |
| Build context excludes | `.dockerignore` | Keeps secrets, local state and `node_modules` out of the image. |
| Platform config | `railway.toml` | Selects the Dockerfile, the start command and the liveness probe. |
| Packaging contract check | `scripts/verify-backend-packaging.mjs` | Fails when the Dockerfile, `.dockerignore`, `railway.toml` and the backend code disagree. |
| Health endpoints | `backend/src/health.js` | Liveness, readiness and combined health as separate signals. |

### Why a Dockerfile instead of Nixpacks

The previous configuration used the Nixpacks builder, which infers the Node
version, the install procedure and the tree layout. None of those are pinned,
so two builds of the same commit could differ, and the multi-tree layout
(`backend/` + `api/_lib/` + `shared/`) is exactly the case Nixpacks infers
least reliably. The Dockerfile removes the inference.

The Nixpacks path is **not removed** — it is preserved in the git history and
can be restored by reverting `railway.toml` to `builder = "NIXPACKS"`. The
Dockerfile does not change how the service runs: `CMD ["node", "backend/server.js"]`
is exactly what `npm --prefix backend start` executes.

### Build and run locally

```sh
# From the repository root.
docker build -f backend/Dockerfile -t mockmate-backend:local .

docker run --rm -p 4000:4000 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e MONGO_URI="mongodb://127.0.0.1:27017/mockmate" \
  mockmate-backend:local
```

Then check the signals:

```sh
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4000/livez   # 200 when the process is up
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4000/ready   # 200 when the store is ready
```

## The health contract

| Endpoint | Meaning | 200 when | 503 when |
|---|---|---|---|
| `/livez` | **Liveness.** Is the process alive and able to serve? | the process finished starting | the process has not finished starting |
| `/health` | **Combined.** Process *and* store. | both | either |
| `/ready` | **Readiness.** Can this instance serve traffic? | both | either |

`/livez` deliberately does **not** consult the datastore. A Mongo connection
that is slow, reconnecting, or briefly unavailable must not make an
orchestrator restart a healthy process — that turns a dependency blip into a
restart loop. The container healthcheck therefore targets `/livez`, and the
deployment readiness gate targets `/ready`.

`/health` additionally returns `pid` **only** when the service is neither
hosted nor publicly bound. That field exists for the Electron-owned loopback
probe; a public endpoint must not disclose the process id.

These separations are asserted, not just documented:

- `backend/src/health.test.js` — the behavioural contract of all three endpoints.
- `scripts/verify-backend-packaging.mjs` — that `/livez` does not depend on the
  store, that `/health` and `/ready` do, and that `railway.toml` points its
  healthcheck at `/livez`.

## Deployment checklist

```sh
# 1. Repository checks (no API key needed).
npm ci
npm --prefix backend ci
npm run verify:backend-packaging
npm test
npm run smoke:api
npm run build
```

2. Confirm the target commit is on `main` and the pull request that produced
   it has been reviewed. Check `docs/evidence/VALIDATION_STATUS.md` for what
   has and has not been verified for that commit.
3. Apply the deployment. Watch the deploy logs for the store mode line:
   `[store] mode: mongo`. A `file` store in a hosted deployment is a
   misconfiguration — the service refuses a public bind without Mongo, but a
   hosted deployment that silently falls back to the file store must be
   rolled back.
4. Verify the deployed host:

```sh
API=https://your-api.example.com
curl -s "$API/livez"    # {"ok":true,...}
curl -s "$API/ready"    # {"ok":true,"store":"mongo","hosted":true}
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/interview" -d '{}'   # 401
```

5. Complete the signup/login/verification/recovery flow with a disposable
   hosted account, then exercise one managed LLM call and one managed STT
   connection. The full checklist is in [DEPLOY_BACKEND.md](DEPLOY_BACKEND.md).

## Rollback

### Triggers

Roll back immediately when any of these is true:

- `/ready` does not return 200 within the readiness window after the deploy.
- The store mode is not `mongo` in a hosted deployment.
- Signup, login, verification or password reset fails for a disposable account.
- A managed LLM or STT call fails, double-charges, or silently falls back to
  an unconfigured provider.
- Error rate or p95 latency regresses materially against the previous deploy.
- A deployment touches data shape without a migration path.

### Procedure

1. **Stop the bleeding.** Redeploy the previous known-good commit. On Railway
   this is a rollback to the previous successful deployment, which reuses the
   same environment variables and service configuration.

   ```sh
   # The deployment to restore, by commit:
   git log --oneline -20
   ```

2. **Do not roll the database back by default.** The Mongo store is shared
   across deploys. If the bad deploy changed a data shape, roll back the
   *code* first, then handle the data separately — a code rollback that
   expects the old schema will fail against the new one, so decide
   explicitly which side is authoritative:

   ```sh
   # Inspect what the bad deploy changed.
   git diff <good-commit>..<bad-commit> -- backend/src/ backend/server.js
   ```

   Any release operation that clamps counters at zero or otherwise mutates
   stored data is **not** reversible by a code rollback.

3. **Verify the rolled-back deployment** with the same checks as a fresh
   deploy: `/livez`, `/ready`, the unauthenticated 401, and the
   signup/login/managed-call flow.

4. **Record the incident.** Note the commits involved, the trigger, the time
   to detect, and the time to recover, in `docs/evidence/VALIDATION_STATUS.md`.
   A rollback that is not written down is a rollback that will be repeated.

### Rolling forward instead

Roll forward when the fix is small, tested, and the current deploy is actively
losing data or money (for example, a managed path that is charging for work
it does not deliver). In that case:

1. Land the fix on `main` with the failing evidence attached.
2. Let CI run the full suite.
3. Deploy the fix and re-verify the same checklist.
4. Record both the incident and the fix in the validation ledger.

Do not roll forward without the failing evidence — that is how the same
regression ships twice.

## What is verified where

| Claim | Where it is verified |
|---|---|
| The Dockerfile, `.dockerignore`, `railway.toml` and backend code agree | `npm run verify:backend-packaging` (CI) |
| Liveness/readiness/combined behave as documented | `backend/src/health.test.js` (CI) |
| The service boots and the endpoints answer | local run; `npm run smoke:api` |
| An image builds and runs | a Docker daemon — **not** available in this repository's CI |
| A deployed instance is healthy | the deployment checklist above — **external** |

Configuration is not evidence that a service is deployed. A `railway.toml` in
the repository proves the intended shape; only a successful deploy plus the
checks in this document prove a running service.
