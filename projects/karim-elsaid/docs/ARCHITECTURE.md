# Architecture

## 1. Decision summary

| Area           | Decision                                           | Rationale                                                       |
| -------------- | -------------------------------------------------- | --------------------------------------------------------------- |
| Repository     | npm workspaces monorepo                            | Atomic frontend/API changes, shared tooling, one CI pipeline    |
| Frontend       | Angular 22 standalone + signals                    | Modern Angular, lazy features, strong typing, SSR support       |
| Rendering      | SSR/prerender for public routes; client-only admin | SEO and social previews without complicating the dashboard      |
| State          | Signals + RxJS; no global store yet                | Sufficient for current scope; avoids premature NgRx complexity  |
| Styling        | SCSS + CSS custom properties                       | Brand-specific design system without template lock-in           |
| i18n           | Transloco, Arabic default, runtime switching       | Runtime language change; RTL and LTR from the start             |
| Backend        | NestJS 12                                          | Module boundaries, DI, guards, validation, Swagger, testability |
| Database       | PostgreSQL                                         | Relational integrity and ACID for CRM and financial data        |
| ORM            | Prisma 7.10.1                                      | Typed queries, migrations, relations; explicit stable pin       |
| Auth           | Argon2id + JWT access + rotating refresh sessions  | Control over session revocation, rotation, and RBAC             |
| Local database | Prisma local Postgres (PGlite)                     | No Docker or local PostgreSQL installation required             |

## 2. Repository structure

```text
apps/
├── web/                        # Angular application
│   ├── src/app/
│   │   ├── core/               # api, i18n, cross-cutting services
│   │   ├── shared/             # reusable UI (button, language switch, proposal document)
│   │   ├── layout/             # public and admin shells
│   │   └── features/           # public (home, work, services, about, contact, proposal) and admin
│   ├── src/styles/             # tokens, reset, utilities, content and CRM styles
│   └── src/server.ts           # Angular SSR server
└── api/                        # NestJS application
    ├── prisma/                 # schema and migrations
    └── src/
        ├── common/             # filters, interceptors, interfaces
        ├── config/             # environment validation
        ├── prisma/             # Prisma module and service
        └── modules/            # auth, content, leads, clients, proposals, delivery, finance, health
```

## 3. Frontend

- Standalone components, lazy-loaded feature routes, strict TypeScript.
- Signals for local and shared reactive state; RxJS for HTTP and async streams.
- Typed Reactive Forms for data entry (starting in Phase 2/3).
- API access through typed services; `/api/v1` is proxied to the API in development.
- The access token lives in an in-memory signal; the refresh token is an httpOnly cookie. A
  functional HTTP interceptor attaches the bearer token and, on a single `401`, refreshes once and
  retries. Concurrent 401s share one refresh request.
- A functional route guard protects `/admin/*`, restores the session from the refresh cookie on a
  full page load, and sends anonymous visitors to `/admin/login?redirectTo=...`.
- Public routes use SSR and prerendering. Admin routes render on the client.
- Admin routes: `/admin` (dashboard), `/admin/analytics`, `/admin/leads` (pipeline board and table),
  `/admin/clients` (client list and drawer), `/admin/services` (service and pricing catalogues),
  `/admin/proposals` (list, builder, detail), `/admin/delivery` (delivery projects and detail),
  `/admin/finance` (dashboard, invoices, expenses), `/admin/tasks`, `/admin/calendar`,
  `/admin/blog` (articles, editor, taxonomy, media), `/admin/activity`, `/admin/notifications`,
  `/admin/settings`, and `/admin/proposals/:id/preview` (print view outside the admin shell).
  `/admin/login` is public.
- Proposal printing uses `ProposalDocumentComponent`, shared with the public acceptance page, so the
  admin preview and the client-facing document cannot drift. The preview route is declared before the
  `/admin` layout route so printed output excludes navigation chrome.
- `/proposal/:token` is a standalone public route (no site layout, `noindex`) that renders the same
  document and the acceptance form.
- Lead and client drawers fetch their own detail on open and guard against stale responses: opening
  or closing invalidates earlier in-flight requests, and background refreshes only apply while the
  same record remains selected.
- A single root layout switches between the public and admin shells.
- Design tokens are defined in `src/styles/_tokens.scss`; components consume CSS variables.
- Accessibility baseline: skip link, semantic landmarks, focus styles, reduced-motion support.
- Arabic typography uses IBM Plex Sans Arabic; English uses Inter. Both are self-hosted.

### Internationalization

- Transloco provides runtime language switching.
- Arabic is the default language and document direction is `rtl`; English is `ltr`.
- The selected language is persisted in local storage and applied after hydration.
- Public content stored in the database will use per-language fields (for example `titleAr`,
  `titleEn`). UI copy lives in translation files.
- SSR currently renders the default Arabic document; per-request locale routing (`/ar`, `/en`) will
  be added with the public page implementation.

## 4. Backend

Each business capability is a NestJS module with a consistent shape:

```text
module/
├── module.ts
├── controller.ts
├── service.ts
├── dto/
└── entities or repositories where justified
```

Global request pipeline:

1. Helmet security headers.
2. Cookie parsing.
3. CORS allowlist.
4. Throttling guard.
5. Validation pipe (`whitelist`, `forbidNonWhitelisted`, `transform`).
6. Controller/service logic.
7. Response envelope interceptor.
8. Global exception filter.

- Swagger is generated from controllers and DTOs and is disabled in production.
- Pino provides structured request logs; authorization headers and cookies are redacted.
- Prisma is exposed through a global `PrismaService`.
- Configuration is validated at startup with Joi; missing `DATABASE_URL` stops the process.

## 5. CRM modules

`leads` and `clients` own the customer pipeline:

- `LeadsService` handles list/board/metrics projections, assignment and follow-up updates, internal
  notes, and conversion. Conversion runs in a transaction: it creates or links a `Client` and primary
  contact, marks the lead `WON`, and writes audit entries. A duplicate client email returns `409` with
  `details.reason = "duplicate_email"` and the existing client; the client can retry with
  `mergeIntoClientId` to link the lead instead of creating a second record.
- `ClientsService` owns profiles, contacts, internal notes, soft deletion, and case-insensitive email
  uniqueness. Setting a new primary contact clears the previous one.
- Lead detail responses merge notes and activity into a single timeline; `PATCH` returns the same
  detail shape so the drawer refreshes in one request.
- Shared CRM table, drawer, badge, note, and timeline styles live in `apps/web/src/styles/_crm.scss`.

## 6. Proposals and delivery

`proposals` and `delivery` separate commercial offers from delivery execution:

- `ProposalsService` owns numbering, totals, lifecycle transitions, public tokens, acceptance, and
  conversion. Totals are recomputed from line items on every write; the client never submits totals.
  `DocumentSequence` allocates `PR-YYYY-####` and `PRJ-YYYY-####` inside the same transaction as the
  record.
- Public access uses an opaque 256-bit token. Only its SHA-256 hash and expiry are stored. Sending and
  re-sending rotate the token; rejection and expiry keep it for a stable `410`, and soft deletion
  clears it. Acceptance is a conditional update on `status = SENT`, so retries are idempotent and
  cannot overwrite an accepted state.
- Only accepted proposals convert, and `proposalId` is unique on `DeliveryProject`, so a proposal
  yields at most one project. Conversion copies client, title, and totals and writes both
  `proposal.project_created` and `project.created` audit entries.
- `DeliveryService` owns project updates, milestones, external file links, and archive. Progress is
  derived from milestone status in the UI; the database stores no separate progress value.
- Proposal detail merges lifecycle audit entries with actor information for the timeline shown in the
  admin UI.
- The public proposal route and the admin preview both render `ProposalDocumentComponent`; brand and
  contact details come from `SiteProfile` when available.

## 7. Finance

`finance` owns invoices, their ledger, expenses, and reports:

- `InvoicesService` owns numbering (`INV-YYYY-####`), totals, lifecycle transitions, the transaction
  ledger, status derivation, and overdue sweeps. Totals reuse `computeDocumentTotals` from the
  proposals work; the client never submits money totals.
- `Transaction` is an append-only ledger. `amountMinor` is signed; payments are positive, refunds and
  reversals negative, and adjustments either. There is no update or delete path in the API.
- Status is derived, not stored by hand: paid ≥ total → `PAID`, partial → `PARTIALLY_PAID`, past due
  → `OVERDUE`, otherwise `ISSUED`. `DRAFT` and `VOID` are preserved. Listing or reading invoices
  sweeps stale records and records an `invoice.overdue` audit entry with a null actor.
- Voiding keeps the ledger, sets `voidedAt`, and reports a zero balance while the historical paid
  amount remains visible.
- `Idempotency-Key` is a unique nullable column on `Transaction`. Replays return the current invoice;
  a key reused on another invoice returns `409`.
- `ExpensesService` owns expense records and soft-deleted categories; deactivated categories remain
  attached to history, and deleted categories detach via `SetNull`.
- `FinanceReportsService` reads collected revenue from the signed ledger and outstanding/overdue from
  live invoice balances. Monthly reports return twelve buckets for a given year.
- Invoice detail in the admin UI combines the item table, totals, ledger, transaction panel, metadata,
  and the merged audit timeline. The finance dashboard renders its chart with CSS bars and no chart
  dependency.

## 8. Tasks and calendar

`tasks` owns day-to-day work and scheduled events:

- `TasksService` handles list, board, metrics, reminders, CRUD, link validation, and audit. The board
  is a projection, not a stored column: `groupBy(status)` supplies totals and a bounded scan fills
  each column in fixed order (`TODO`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `CANCELLED`).
- `completedAt` follows status automatically: entering `DONE` stamps it, leaving `DONE` clears it.
  Moving between columns appends the task to the end of the target column through `sortOrder`.
- Metrics use local-day boundaries: `today` is `[startOfToday, startOfTomorrow)`, `overdue` is
  `dueAt < startOfToday` on open statuses, and `doneThisWeek` covers the last seven days.
- Reminders are a task field, not a separate table. `/admin/tasks/reminders` returns open tasks whose
  `reminderAt` has arrived; delivery is in-app only (dashboard and tasks page).
- `CalendarService.range` returns events that overlap the window plus task deadlines inside it. The
  query accepts at most 370 days and defaults to the current month.
- Event validation rejects an end before its start. Both services validate client, project, lead, and
  assignee links before writing and record `task.*` / `calendar_event.*` audit entries.
- The admin UI reuses one page for a board and a list. The board uses native HTML5 drag-and-drop and
  keeps a status `<select>` on every card as the keyboard path. The calendar renders a Saturday-start
  month grid with a selected-day panel; both pages share the drawer, badge, and table patterns.

## 9. Blog, media, and content workflow

The `blog` module owns articles, taxonomy, revisions, preview tokens, and the public read model:

- Admin (`/admin/articles`, `/admin/blog`) and public (`/public/articles`, `/public/article-*`)
  controllers stay separate; taxonomy logic lives in `TaxonomyService`.
- Status machine: `DRAFT → SCHEDULED → PUBLISHED`, with `ARCHIVED` reachable from any state and
  `unpublish` returning to `DRAFT`. Scheduled publication runs as a lazy sweep at the start of blog
  reads instead of a worker; moving to a queue/cron is a production follow-up.
- Every create, update, and status change snapshots the full article into `ArticleRevision` in the
  same request. Restoring a revision copies the snapshot into the article as a new `DRAFT` and records
  another revision; history is never rewritten.
- Markdown is rendered only on the server (`markdown.ts`, markdown-it + sanitize-html). Raw HTML is
  disabled, attributes are allowlisted, external links are rewritten with `target="_blank"` and
  `rel="noopener noreferrer"`, and content headings are shifted down one level so the article title
  stays the only `h1`. Public and admin clients only display the sanitised HTML.
- Preview tokens are 32 random bytes; only their SHA-256 hash is stored. Issuing a new token revokes
  the previous ones. Preview pages emit `noindex, nofollow` and skip structured data.
- `media` stores files on local disk (`MEDIA_STORAGE_DIR`, default `<cwd>/storage/media`) with dated
  storage keys. Uploads are magic-byte sniffed, limited to 8 MB and 50 MP, auto-rotated, resized to fit
  2000 px, re-encoded as WebP (quality 82) with metadata stripped, and hashed with SHA-256.
- Media deletion is soft and refused while the image is a live article cover. Public media responses
  are immutable and carry a checksum `ETag`.
- Admin API responses are `Cache-Control: no-store`; the admin client never reuses user-specific
  payloads.
- The admin editor combines a Markdown textarea with a server-rendered preview, media picker/upload,
  taxonomy picker, revision list, schedule dialog, and status actions. The public blog supports
  category, tag, and search filters, a featured card, and full Arabic RTL / English LTR layouts.

## 10. Analytics, notifications, settings, and audit

Four modules provide operational visibility over the business data:

- `analytics` aggregates live tables at request time. It reuses `FinanceReportsService` for the money
  block, groups leads by status and source, counts delivery projects, tasks, and content, and builds
  the daily series in memory so every calendar day in the range is present, including empty days.
  Ranges default to the current UTC month and are capped at 366 days. `GET /admin/analytics/export`
  reuses the same summary and flattens it into a `section,metric,value` CSV.
- `notifications` stores one row per recipient. `NotificationsService.notify()` fans a business event
  out to every active, non-deleted user with `createMany`, and is deliberately best-effort: it
  catches its own errors so a notification failure cannot undo a committed lead, proposal, or
  payment. Read state is scoped by `user_id`, and marking another user's row returns `404`.
  Business hooks fire on lead creation, lead conversion, proposal acceptance, and full invoice
  payment.
- `settings` stores two JSON rows, `seo.defaults` and `finance.defaults`. Reads merge stored JSON over
  built-in defaults, so adding a field never breaks an older row. `PATCH` merges only the provided
  keys, upserts the affected sections, and writes `settings.updated` with the changed section names.
  Reads require `VIEWER`; writes require `EDITOR`. `GET /public/settings` exposes the SEO defaults
  only and never the finance values.
- `activity` exposes the append-only `ActivityLog` as a paginated, filterable query (actor, action,
  entity type, free-text search, date range) with facet lists for the UI. CSV export applies the same
  filters, caps at 5,000 rows, and streams through `StreamableFile`.

Both CSV controllers return `StreamableFile`; the response-envelope interceptor passes that type
through unwrapped, so downloads are raw `text/csv; charset=utf-8` with an attachment filename. Each
file is prefixed with a UTF-8 BOM so Excel renders Arabic correctly. CSV quoting comes from the
shared `toCsv` helper (RFC 4180).

The admin shell keeps the notification bell in sync by polling the unread count and latest five
unread rows every 60 seconds, and immediately after marking rows read. The analytics, activity,
notifications, and settings pages are lazy admin routes with Arabic/English copy and RTL/LTR layout.

## 11. Database

PostgreSQL is the system of record. Prisma owns schema migrations. See
[DATABASE.md](DATABASE.md) for conventions and the current model.

## 12. API

REST under `/api/v1` with a consistent success/error envelope. Public and admin routes will be
separated (`/public/*` and `/admin/*`) to keep access boundaries explicit. See
[API-SPEC.md](API-SPEC.md).

## 13. Security position

Implemented: validated environment configuration, Helmet, CORS restrictions, request throttling,
global DTO validation, structured logging with redaction, non-exposed internal errors, Prisma
parameterization, Argon2id password hashing, short-lived JWT access tokens bound to refresh sessions,
hashed rotating refresh tokens, immediate session revocation on logout/password change, replay
detection, hierarchical role guards, login lockout, origin checks for state-changing requests, strict
upload validation with re-encoding, server-side Markdown sanitisation, and hashed preview tokens.

Planned before production: secrets management, MFA for the owner account, and security
monitoring/alerting.

## 14. Financial architecture

- Amounts use integer minor units (`BigInt`) plus a currency code.
- All totals are calculated server-side with integer arithmetic and explicit half-up rounding;
  proposals and invoices share `computeDocumentTotals`.
- Invoice status is derived from recorded transactions; invoice totals are never treated as revenue.
- Transactions are append-only and signed. Corrections use refunds, reversals, or adjustments;
  nothing is hard-deleted.
- Financial writes use database transactions, and transaction creation accepts an idempotency key
  backed by a unique index.
- Reports aggregate the ledger for collected revenue and read live invoice balances for outstanding
  and overdue.

## 15. Testing strategy

- API: Vitest unit tests and Supertest integration/e2e tests.
- Web: Angular's Vitest-based unit-test builder and Testing Library where useful.
- Critical flows (auth, lead conversion/merge, proposal acceptance and conversion, invoice payment)
  receive integration and E2E coverage. `apps/api/test/crm.e2e-spec.ts` covers the pipeline,
  conversion, duplicate merge, contacts, notes, and RBAC; `apps/api/test/proposals.e2e-spec.ts`
  covers numbering, totals and rounding, draft-only edits, token rotation, public acceptance, expiry
  and rejection states, conversion, and delivery CRUD; `apps/api/test/finance.e2e-spec.ts` covers
  invoice numbering and totals, lifecycle, the transaction ledger, overpayment and over-refund rules,
  reversals, idempotency, overdue transitions, expenses and categories, reports, and RBAC;
  `apps/api/test/tasks.e2e-spec.ts` covers task CRUD and validation, search and filters, the board and
  metrics, status transitions, reminders, calendar CRUD and ranges, soft deletion with audit, and RBAC;
  `apps/api/test/blog.e2e-spec.ts` covers the article workflow, bilingual publish validation,
  scheduling and the lazy sweep, revisions and restore, preview tokens, taxonomy rules, media upload
  and re-encoding, usage-blocked deletion, public caching headers, Markdown sanitisation, and public
  filtering; `apps/api/test/phase9.e2e-spec.ts` covers notification fan-out and per-user read state,
  activity filters and CSV export, analytics totals, range limits and CSV export, settings merge and
  validation, the public SEO endpoint, and RBAC.
- Financial calculations receive dedicated unit tests, including rounding and partial payments.

## 16. Deployment (planned)

- Angular SSR Node server and NestJS API deployed as separate services.
- Managed PostgreSQL with backups and point-in-time recovery where available.
- Object storage for media (S3-compatible).
- Reverse proxy with TLS, security headers, and request size limits.
- CI runs format check, lint, tests, and production builds.
- Only `.env.example` is committed; secrets live in the deployment environment.
