# Runbook

Operational guide for running the Karim Elsaid platform in production. For local development see
[README.md](../README.md); for backup internals see [BACKUP.md](BACKUP.md).

## Architecture at a glance

| Piece     | Process                        | Notes                                              |
| --------- | ------------------------------ | -------------------------------------------------- |
| Web (SSR) | Node.js Express (`server.mjs`) | Serves Angular SSR + static assets, port `PORT`    |
| API       | NestJS (`dist/main.js`)        | REST under `/api/v1`, port `PORT` (default `3100`) |
| Database  | Managed PostgreSQL             | Prisma 7 with `@prisma/adapter-pg`                 |
| Media     | Local disk `MEDIA_STORAGE_DIR` | WebP files served with `ETag` + immutable caching  |
| Backups   | `scripts/backup-db.mjs`        | Scheduled daily, local destination                 |

The SSR server does **not** proxy `/api`. A reverse proxy must route `/api/*` to the API and
everything else to the web server.

## Deploying a release

1. Build both apps from a clean checkout:

   ```bash
   npm ci
   npm run build        # builds apps/api then apps/web (incl. SSR bundle)
   ```

2. Apply database migrations against the target database:

   ```bash
   cd apps/api
   DATABASE_URL=<production-url> npx prisma migrate deploy
   cd ../..
   ```

   `migrate deploy` is the production-safe command: it applies committed migrations only and never
   prompts or resets data. Never run `migrate dev` or `db push` against production.

3. Start the API:

   ```bash
   NODE_ENV=production node apps/api/dist/main.js
   ```

4. Start the web SSR server:

   ```bash
   PORT=4000 node apps/web/dist/web/server/server.mjs
   ```

5. Create the first owner account (once per environment):

   ```bash
   npm run auth:create-owner -w @karim/api -- --email owner@example.com --password "<long-password>" --name "Owner"
   ```

6. Put both processes behind the reverse proxy (see [DEPLOYMENT.md](DEPLOYMENT.md)) and verify:

   - `GET https://<domain>/api/v1/health` → `200`
   - `GET https://<domain>/api/v1/health/ready` → `200` (confirms database connectivity)
   - `GET https://<domain>/` renders the Arabic homepage
   - `https://<domain>/api/docs` is **not** reachable in production (Swagger is dev-only)

## Environment variables

See `apps/api/.env.example` for the full list. Production-critical values:

| Variable             | Production requirement                                        |
| -------------------- | ------------------------------------------------------------- |
| `NODE_ENV`           | `production`                                                  |
| `DATABASE_URL`       | Managed PostgreSQL URL; `DATABASE_POOL_MAX` sized to the plan |
| `JWT_ACCESS_SECRET`  | ≥32 random characters, unique per environment                 |
| `AUTH_COOKIE_SECURE` | Defaults to `true` in production — do not disable             |
| `CORS_ORIGINS`       | Exact web origin(s), e.g. `https://example.com`               |
| `PUBLIC_SITE_URL`    | Public origin used for proposal acceptance links              |
| `MEDIA_STORAGE_DIR`  | Persistent disk path; back it up or migrate to object storage |
| `LOG_LEVEL`          | `info` or `warn`                                              |

Generate secrets with e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

## Rollback

- **Code:** redeploy the previous build artifact. Database migrations are forward-only; see below.
- **Migration rollback:** Prisma has no automatic down-migrations. If a release's migration must be
  reverted, restore the pre-deploy backup (below) or write a compensating migration. Take a backup
  before every production deploy.
- **Data:** `node apps/api/scripts/restore-db.mjs --file <backup> --force` restores a backup. It is
  destructive, requires `--force`, creates a safety backup first, and refuses `NODE_ENV=production`
  without `--allow-production`.

## Backups

- Local: `npm run db:backup` writes a `.dump` (or gzipped JSON fallback) plus `.sha256` to
  `BACKUP_DIR` with `BACKUP_RETENTION_DAYS` retention. Verify any file with
  `node apps/api/scripts/backup-db.mjs --verify <file>`.
- Schedule: `npm run db:backup:register` installs the Windows task `KarimPlatform-DB-Backup`.
  On Linux/macOS or a server, schedule the same command with cron/systemd.
- **Gap:** backups are local-only. Before production launch, copy backups to encrypted offsite
  storage (see open decisions in DEVELOPMENT-PLAN.md).

## Monitoring and observability

- **Logs:** the API emits structured JSON via Pino (`nestjs-pino`); request logs include method,
  url, status, duration, and a request id. Authorization headers, cookies, and `set-cookie` are
  redacted automatically. In production set `LOG_LEVEL=info` and ship stdout to your log platform.
- **Health:** `/api/v1/health` (liveness) and `/api/v1/health/ready` (includes a database check).
  Point an uptime monitor at the readiness endpoint.
- **Errors:** all exceptions pass through `AllExceptionsFilter` and return the standard error
  envelope; 5xx responses are logged with stack traces at `error` level.
- **Gap:** there is no external error tracker (Sentry etc.) and no alerting. Add one before launch
  if uptime SLAs matter.

## Incident basics

1. **API down:** check process logs, then `GET /api/v1/health/ready` — a failing readiness check
   usually means the database is unreachable (check `DATABASE_URL`, pool limits, provider status).
2. **Login failures for everyone:** verify the API can reach the DB and that `JWT_ACCESS_SECRET`
   was not rotated without a planned re-login; check `auth.login_failed` entries in
   `/admin/activity`.
3. **Suspicious traffic:** the global throttler (100 req/min/IP) and `OriginGuard` are the first
   line; tighten `THROTTLER` limits or block at the proxy/WAF for attacks. Never disable guards to
   "fix" an outage.
4. **Data corruption suspected:** stop writes, take a backup, restore the last known-good backup
   in a staging environment first, then plan the production restore.
5. **Compromised secret:** rotate `JWT_ACCESS_SECRET` (logs everyone out — acceptable), rotate the
   database password, and review `/admin/activity` for unexpected privileged actions.

## Security posture (Phase 10 review)

Already in place: Helmet headers, strict CORS origin allowlist, `OriginGuard` on mutations,
global rate limiting, Argon2id password hashing, 15-minute JWT access tokens with rotating hashed
refresh sessions in `httpOnly`/`SameSite=Strict` cookies, hierarchical RBAC, audit logging for
privileged mutations, `no-store` on admin responses, server-side Markdown sanitisation, media
magic-byte validation + WebP re-encoding, integer minor units for money, and input validation on
every endpoint.

Dependency audit (post-hardening): `npm audit fix` applied; `@nestjs/mau` removed (unused, pulled
vulnerable `tmp`/`undici`). Remaining: 3 high-severity advisories in `effect`, reachable only
through the `prisma` **CLI** devDependency (`@prisma/config`). The fix requires downgrading to
Prisma 6.x or upgrading to the Prisma 8 RC — both breaking. It is not shipped to production
(the runtime uses `@prisma/client` + `adapter-pg`), so it is accepted as a dev-only risk. Re-check
`npm audit` on each dependency update.
