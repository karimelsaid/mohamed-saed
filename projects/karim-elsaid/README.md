# Karim Elsaid — Personal Business Platform

An integrated personal brand platform combining a premium public website with a private
business management dashboard for projects, CRM, proposals, invoicing, tasks, content, and
analytics.

> **Status:** All ten development phases are complete, including Phase 10 hardening, CI, and
> operational docs. Production launch is blocked only on external decisions (managed database,
> deployment target, email provider, offsite backups). See
> [docs/DEVELOPMENT-PLAN.md](docs/DEVELOPMENT-PLAN.md).

## Stack

| Layer    | Technology                                                |
| -------- | --------------------------------------------------------- |
| Frontend | Angular 22, standalone components, signals, SSR, SCSS     |
| Backend  | NestJS 12, REST API, class-validator, Swagger             |
| Database | PostgreSQL with Prisma ORM 7.10.1                         |
| i18n     | Transloco, Arabic (RTL) and English (LTR)                 |
| Monorepo | npm workspaces                                            |
| Local DB | Prisma local Postgres (PGlite-backed), no Docker required |

## Repository layout

```text
karim-platform/
├── apps/
│   ├── web/                 # Angular public site + admin dashboard
│   └── api/                 # NestJS REST API
├── docs/                    # Product, architecture, database, API, plan, and ops docs
├── .github/workflows/ci.yml # CI: format, lint, tests, build, API e2e
├── package.json             # Workspace scripts
└── README.md
```

## Requirements

- Node.js `^22.22.3 || ^24.15.0 || >=26.0.0` (verified with Node 26.13.0)
- npm 11+
- Git

The Angular 22 toolchain requires a recent Node release. The previous Node 22.20 installation
does not satisfy Angular 22's engine requirement.

## Getting started

```bash
npm install
cp apps/api/.env.example apps/api/.env
npm run db:dev          # start local Prisma Postgres in the background
npm run db:migrate      # apply migrations (first run)
npm run db:seed         # load clearly-marked sample content
npm run auth:create-owner -w @karim/api -- --email owner@example.com --password "a-long-password" --name "Owner"
npm run dev             # start API (:3100) and web (:4300)
```

The initial owner account is created only through the CLI above. There is no public registration
endpoint. The password must be at least 12 characters, and the script refuses to overwrite an
existing email unless `--reset-password` is passed.

The local database is provided by Prisma's local Postgres server. It prints the connection URL and
normally uses ports `51214` (database) and `51215` (shadow database). If the ports differ, copy the
printed URL into `apps/api/.env`.

Check the local database instances:

```bash
npx prisma dev ls
```

Stop a local database:

```bash
npx prisma dev stop karim-platform
```

> Production and staging use a managed PostgreSQL connection string in `DATABASE_URL`. The local
> PGlite-backed server is for development only and accepts a single connection at a time.

## URLs

| Service        | URL                                       |
| -------------- | ----------------------------------------- |
| Public website | http://localhost:4300                     |
| Admin          | http://localhost:4300/admin               |
| API            | http://127.0.0.1:3100/api/v1              |
| Swagger (dev)  | http://127.0.0.1:3100/api/docs            |
| Health         | http://127.0.0.1:3100/api/v1/health       |
| Readiness      | http://127.0.0.1:3100/api/v1/health/ready |

The dev API listens on `3100`. The local Prisma dev helper occupies `::3000`, which shadows IPv4 on
port 3000, so use `3100` for API requests and Swagger. Use `127.0.0.1`, not `localhost`, when calling
the API directly from scripts.

## Scripts

| Command                                   | Description                                    |
| ----------------------------------------- | ---------------------------------------------- |
| `npm run dev`                             | Run API and web together                       |
| `npm run dev:web`                         | Run Angular only                               |
| `npm run dev:api`                         | Run NestJS in watch mode                       |
| `npm run build`                           | Build API, then Angular (including SSR bundle) |
| `npm run test`                            | Run API and web unit tests                     |
| `npm run test:e2e -w @karim/api`          | Run API e2e tests                              |
| `npm run auth:create-owner -w @karim/api` | Create/reset the initial owner account         |
| `npm run lint`                            | Run Oxlint (API) and ESLint (web)              |
| `npm run format`                          | Format the repository with Prettier            |
| `npm run db:dev`                          | Start local Prisma Postgres                    |
| `npm run db:generate`                     | Regenerate Prisma Client                       |
| `npm run db:migrate`                      | Create/apply development migrations            |
| `npm run db:studio`                       | Open Prisma Studio                             |
| `npm run db:backup`                       | Create a database backup in `BACKUP_DIR`       |
| `npm run db:restore`                      | Restore a backup (requires `--force`)          |
| `npm run db:backup:register`              | Register the daily 02:00 Windows backup task   |

See [docs/BACKUP.md](docs/BACKUP.md) for formats, verification, restore drills, and scheduling.

## Backups

- Daily at 02:00 local time via the Windows task `KarimPlatform-DB-Backup`.
- Written to `C:\Users\karim\Backups\karim-platform` (outside OneDrive) with 30-day retention.
- Each file has a `.sha256` sidecar; `backup.log` records every run.
- Uses a native `.dump` archive when PostgreSQL client tools are installed, otherwise a
  gzip-compressed JSON export.
- Restore is destructive, requires `--force`, creates a safety backup first, and refuses
  `NODE_ENV=production` without `--allow-production`.

```bash
npm run db:backup
node apps/api/scripts/backup-db.mjs --verify "C:\Users\karim\Backups\karim-platform\<file>"
node apps/api/scripts/restore-db.mjs --file "C:\Users\karim\Backups\karim-platform\<file>" --force
```

Use the direct `node` form for restore. With npm 11, pass script arguments after a double
separator: `npm run db:restore -- -- --file <file> --force`.

## Environment

Copy `apps/api/.env.example` to `apps/api/.env`. Never commit `.env` files.

| Variable                 | Purpose                                                |
| ------------------------ | ------------------------------------------------------ |
| `NODE_ENV`               | `development`, `test`, or `production`                 |
| `PORT`                   | API port, default `3100`                               |
| `DATABASE_URL`           | PostgreSQL connection string                           |
| `SHADOW_DATABASE_URL`    | Shadow DB used by Prisma Migrate                       |
| `DATABASE_POOL_MAX`      | Connection pool size; use `1` for local PGlite         |
| `CORS_ORIGINS`           | Comma-separated allowed frontend origins               |
| `PUBLIC_SITE_URL`        | Base URL used to build public proposal links           |
| `JWT_ACCESS_SECRET`      | Required; at least 32 random characters                |
| `JWT_ACCESS_TTL_SECONDS` | Access-token lifetime, default `900`                   |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh-session lifetime, default `30`                 |
| `AUTH_COOKIE_SECURE`     | Override cookie `Secure`; defaults to on in production |
| `LOG_LEVEL`              | Pino log level                                         |
| `MEDIA_STORAGE_DIR`      | Directory for uploaded WebP files                      |
| `BACKUP_DIR`             | Backup destination directory                           |
| `BACKUP_RETENTION_DAYS`  | Days to keep backups, default `30`                     |
| `PG_DUMP_PATH`           | Optional explicit `pg_dump` path                       |
| `PG_RESTORE_PATH`        | Optional explicit `pg_restore` path                    |

## Current implementation

- Monorepo with Angular 22 (SSR) and NestJS 12.
- Design tokens, dark premium UI, responsive public and admin shells.
- Arabic-first runtime i18n with English switch and RTL/LTR document direction.
- API-driven public pages: home, work list, project detail, services + pricing, about, contact, 404.
- Server-side rendering with route resolvers so pages arrive with real database content and SEO
  metadata (title, description, canonical, JSON-LD).
- Project request form with validation, honeypot, duplicate suppression, and budget stored as integer
  piastres.
- Admin dashboard with live content, lead, client, proposal, delivery, invoice, and expense counts.
- Phase 2 database models and migration `20261106000000_phase2_content_and_leads`, plus an idempotent
  seed with clearly-marked sample projects, services, pricing plans, and testimonials.
- Phase 3 authentication: Argon2id passwords, short-lived JWT access tokens, rotating hashed refresh
  sessions in httpOnly cookies, immediate revocation, login lockout, and role-based authorization
  (`VIEWER` < `EDITOR` < `ADMIN` < `OWNER`). Admin routes and API endpoints require a signed-in user.
- Phase 4 CRM: lead board and table views with search, source/assignee/follow-up/status filters,
  metrics, drag-and-drop status changes, assignment, follow-up dates, internal notes, and an activity
  timeline. Leads convert to clients; duplicate client emails return a merge option instead of
  creating a second record. Client drawer manages profile, contacts (one primary), notes, linked
  leads, and status. Clients are soft-deleted; every CRM mutation is audited.
- Migration `20261110000000_phase4_crm` adds `Client`, `ClientContact`, `ClientNote`, `ClientStatus`,
  and the lead assignment/follow-up/conversion fields.
- Phase 5 proposals and delivery: service and pricing management at `/admin/services`; proposal list,
  builder, detail, and print preview; public acceptance at `/proposal/:token`; delivery projects with
  milestones, progress, file links, and timeline. Totals are computed server-side in integer minor
  units, documents are numbered per year, and only accepted proposals convert to a delivery project.
- Migration `20261110010000_phase5_proposals_delivery` adds `Proposal`, `ProposalItem`,
  `DeliveryProject`, `ProjectMilestone`, `ProjectFile`, and `DocumentSequence`.
- Phase 6 finance: invoice list, builder, detail, and expenses screens; invoices numbered
  `INV-YYYY-####`; an append-only signed transaction ledger for payments, refunds, reversals, and
  adjustments with idempotency keys; expenses and categories; and reports for collected, outstanding,
  overdue, expenses, and net, including a twelve-month chart. Status is derived from the ledger and due
  date, voiding keeps history, and financial records are never hard-deleted.
- Migration `20261114020000_phase6_finance` adds `Invoice`, `InvoiceItem`, `Transaction`, `Expense`,
  `ExpenseCategory`, and the finance enums.
- Phase 7 tasks and calendar: a five-column task board and filterable list with drag-and-drop, a
  status select on every card, priority, due/reminder times, and optional assignee/client/project/lead
  links; a Saturday-start calendar month grid with event CRUD and task deadlines; and dashboard
  counters plus a today/overdue panel. Completing a task stamps `completedAt`; deletes are soft and
  audited.
- Migration `20261119010000_phase7_tasks_calendar` adds `Task`, `CalendarEvent`, and the task and
  calendar enums.
- Phase 8 blog and media: bilingual Markdown articles with category, tags, cover, featured flag, SEO
  fields, and a draft/scheduled/published/archived workflow; server-side Markdown rendering and
  sanitisation; append-only revisions with restore; hashed, expiring preview links; lazy scheduled
  publishing; a media library with magic-byte validation and WebP re-encoding; and a public `/blog`
  list, article detail, and private preview route with SEO metadata and `noindex` previews. Soft-deleted
  media is protected while used as a cover.
- Migration `20261122010000_phase8_blog_media` adds `ArticleCategory`, `Tag`, `Article`, `ArticleTag`,
  `ArticleRevision`, `ArticlePreviewToken`, `Media`, and `ArticleStatus`.
- Phase 9 operational visibility: `/admin/analytics` with range presets, eight metric cards, a daily
  series, lead sources, and delivery/task/content panels; a per-user notification inbox with a bell,
  unread badge, 60-second refresh, and deep links; `/admin/activity` with actor/action/entity/search/
  date filters and CSV export; and `/admin/settings` for SEO and finance defaults with validation,
  merge-on-save, and audit. Notifications fan out on new lead, lead conversion, proposal acceptance,
  and full invoice payment. CSV exports are UTF-8 with a BOM.
- Migration `20261128010000_phase9_notifications` adds the `Notification` model and
  `NotificationType` enum.
- Phase 10 hardening: response compression on the API and SSR server, dependency audit cleanup
  (`@nestjs/mau` removed), a GitHub Actions CI pipeline (format, lint, unit tests, build, and a
  PostgreSQL-backed API e2e job), and operational docs — `docs/RUNBOOK.md`, `docs/DEPLOYMENT.md`,
  and `docs/HANDOVER.md`.
- Post-plan additions: `/admin/projects` manages portfolio projects and testimonials (the API existed
  since Phase 2); `/admin/account` provides password change and active-session management on top of
  the Phase 3 auth endpoints.
- Validated API configuration, structured logging, consistent success/error envelopes, throttling,
  Helmet, CORS, origin checks, Swagger, Prisma, and health endpoints.
- Backup and restore tooling with a verified daily Windows scheduled task and a tested restore drill.
- API e2e tests for public content, lead capture, login/lockout, refresh rotation and replay, logout
  revocation, RBAC, password change, origin checks, the CRM pipeline/conversion/merge flows, the
  proposal/delivery lifecycle, the finance ledger/reporting flows, tasks/calendar, the
  blog/media/content workflow, and Phase 9 notifications, audit, analytics, and settings; web unit
  tests for auth state, the route guard, money formatting/parsing, language switching, and CRM
  helpers.

Not yet implemented: admin user-management UI (accounts are CLI-only), MFA, email delivery, PDF
generation, payment gateway, object storage for media, and production deployment (blocked on the
open decisions in `docs/DEVELOPMENT-PLAN.md`).

## Notes

- The workspace currently lives inside OneDrive. For faster builds and fewer file-lock issues,
  exclude `node_modules` and `dist` from OneDrive sync or move the repository outside OneDrive.
- Frontend calls `/api/v1` and the Angular dev server proxies `/api` to `127.0.0.1:3100`.
- The standalone SSR server does not proxy `/api`. In staging and production, put the web and API
  behind a reverse proxy that routes `/api/*` to the NestJS service (or set an equivalent upstream
  rule). Without it, the admin health panel reports the API as offline.
- Sample content is intentionally labelled in the UI. Replace it with real projects, services,
  pricing, testimonials, and articles before launch.
- Uploaded media is written to the API's local `storage/media` directory by default. Set
  `MEDIA_STORAGE_DIR` to a persistent path before production.
- SSR allowed hosts are currently `localhost` and `127.0.0.1`; update
  `apps/web/angular.json` → `security.allowedHosts` for the production domain.
