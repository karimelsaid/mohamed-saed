# Development Plan

Phases are sequential in terms of dependencies, but individual tasks may ship early when they do not
block later work. Each phase must pass the same definition of done before it is marked complete.

## Definition of done (every phase)

- Feature works against the real API and database — no mocks in shipped UI.
- API endpoints are documented in Swagger and `docs/API-SPEC.md`.
- Validation, authorization, and error handling exist for every new endpoint.
- Unit tests cover business rules; integration tests cover critical flows.
- `npm run lint`, `npm run test`, and `npm run build` pass from the repository root.
- Arabic and English copy exist for all new UI; RTL and LTR are both checked.
- Accessibility basics: keyboard navigation, labels, focus states, sensible headings.
- Money, if touched, uses integer minor units and no floating point.
- Audit logging is emitted for privileged or financial mutations.
- Documentation reflects the delivered state.

## Phase status

| Phase | Name                                           | Status      |
| ----- | ---------------------------------------------- | ----------- |
| 0     | Repository and environment inspection          | Complete    |
| 1     | Foundation                                     | Complete    |
| 2     | Public content and lead capture                | Complete    |
| 3     | Authentication and authorization               | Complete    |
| 4     | CRM: leads and clients                         | Complete    |
| 5     | Services, projects, and proposals              | Complete    |
| 6     | Finance: invoices, payments, expenses, reports | Complete    |
| 7     | Tasks and calendar                             | Complete    |
| 8     | Blog, media library, and content workflow      | Complete    |
| 9     | Analytics, notifications, settings, audit UI   | Complete    |
| 10    | Hardening, deployment, and handover            | In progress |

## Phase 1 — Foundation (complete)

Delivered:

- npm workspaces monorepo with Angular 22 (`apps/web`) and NestJS 12 (`apps/api`).
- Angular standalone components, signals, lazy routes, SSR/prerender, and an admin shell.
- SCSS design tokens, dark premium theme, typography (Inter + IBM Plex Sans Arabic).
- Transloco runtime i18n, Arabic default, English switch, RTL/LTR application.
- API foundation: validated environment, Pino logging, response/error envelopes, throttling,
  Helmet, CORS, Swagger in development, global validation.
- Prisma 7 with PostgreSQL, pinned version, baseline migration, and `PrismaService`.
- Health liveness and readiness endpoints, including database connectivity.
- Linting, unit tests, e2e tests, and production build pipeline.
- Documentation set (`PRD`, `ARCHITECTURE`, `DATABASE`, `API-SPEC`, `BACKUP`, this plan, editor
  rules).
- Daily local PostgreSQL backup at 02:00 via Windows Task Scheduler, with 30-day retention,
  checksums, a restore script, and a completed restore drill.

Known limitations carried into Phase 2 (all resolved during Phase 2):

- `/admin` was publicly reachable until Phase 3 adds authentication.
- Public project and service content was preview data in `home.data.ts` (removed in Phase 2).
- No per-request locale routing; SSR always renders the Arabic document.
- The local Prisma Postgres is single-connection and development-only.
- Backups are local-only; offsite encrypted copies and monitoring belong to Phase 10.
- PostgreSQL client tools (`pg_dump`) are not installed, so backups currently use the JSON fallback.
- No CI pipeline yet.

## Phase 2 — Public content and lead capture (complete)

Goal: replace hardcoded public content with API-managed content, and capture real project requests.

Backend delivered:

- Prisma models: `Project`, `ProjectImage`, `Service`, `PricingPlan`, `PricingFeature`,
  `Testimonial`, `Lead`, `LeadNote`, plus `SiteProfile` and `ActivityLog`.
- Idempotent seed script with clearly marked sample data (`isSample = true`, EGP pricing).
- Public endpoints under `/public`: site profile, projects (list/detail by slug, `featured` filter),
  services, pricing, testimonials, and `POST /public/project-requests`.
- Admin CRUD under `/admin` for site, projects, services, pricing, testimonials, plus dashboard
  overview and lead management, protected by a temporary shared token until Phase 3 lands full auth.
- Spam protection: honeypot field, 10-minute duplicate suppression, 5 requests/minute throttle.
- Lead creation, status changes, and notes write `ActivityLog` entries.
- Money stored as `BigInt` minor units and serialized to strings in JSON.
- API e2e tests cover public content, lead creation/duplicate suppression, validation, admin auth,
  lead list/detail/status/notes, and 404 handling.

Frontend delivered:

- Real pages: home (API-driven), work list, project detail, services + pricing, about, contact, 404.
- Typed API services and route resolvers that render real content during SSR.
- Reactive contact form with validation, minor-unit budget conversion, honeypot, and success/error
  feedback.
- Admin leads page with token unlock, search, status filter, pagination, detail panel, status updates,
  and notes; admin dashboard shows live overview counts when unlocked.
- SEO: per-page title, meta description, canonical, JSON-LD for home and project pages, robots.txt.
- Arabic and English copy for every new screen; sample content is visibly labelled.

Acceptance:

- [x] Public pages load from the API and render server-side.
- [x] A submitted request appears as a lead in the admin leads screen.
- [x] No hardcoded portfolio content remains in components (`home.data.ts` deleted).
- [x] `npm run build`, `npm run test`, and the API e2e suite pass.

Known limitations carried into Phase 3 (all resolved during Phase 3):

- `/admin` was reachable without a login; the page-level token prompt was a temporary stopgap.
- Admin tokens lived in `sessionStorage`, not httpOnly cookies.
- No per-request locale routing; SSR renders the Arabic document and the client switches language
  (the choice is persisted in `localStorage`).
- Content editing screens exist in the API but not yet in the admin UI (only leads and dashboard).
- Sample content must be replaced with real projects, services, pricing, and testimonials.
- The dev API runs on port `3100` because the local Prisma dev helper occupies `::3000`.
- The local Prisma Postgres is single-connection and development-only.
- Backups are local-only; offsite encrypted copies and monitoring belong to Phase 10.
- PostgreSQL client tools (`pg_dump`) are not installed, so backups currently use the JSON fallback.
- No CI pipeline yet.

## Phase 3 — Authentication and authorization (complete)

Goal: protect the admin surface and establish the RBAC foundation.

Backend delivered:

- Argon2id password hashing (19 MiB, 2 passes, 1 lane); owner created only by the
  `auth:create-owner` CLI.
- Short-lived JWT access tokens (15 minutes by default) carrying a refresh-session id, plus rotating
  refresh sessions stored as SHA-256 hashes.
- `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`, `POST /auth/change-password`,
  and session listing/revocation endpoints.
- Refresh cookie: `httpOnly`, `Secure` in production, `SameSite=Strict`, scoped to `/api/v1/auth`.
- `JwtAuthGuard` validates the token and the live session on every request, so logout and password
  changes revoke access immediately. `RolesGuard` implements hierarchical RBAC
  (`VIEWER` < `EDITOR` < `ADMIN` < `OWNER`).
- Login throttling (20/min/IP), 5-attempt lockout for 15 minutes, and audit entries for successful
  logins, failures, refreshes, replay detection, logout, and password changes.
- Global `OriginGuard` rejects state-changing requests from non-allowlisted origins.
- Migration `20261108000000_phase3_auth` adds lockout/password-change fields.

Frontend delivered:

- Login page at `/admin/login` with validation, error states, language switch, and return-URL
  handling.
- `AuthService` keeps the access token in memory, exposes the current user as a signal, shares one
  refresh request between concurrent callers, and restores the session from the refresh cookie.
- Functional `authInterceptor` attaches the bearer token and retries one time after a successful
  refresh; `authGuard` protects `/admin/*`.
- Admin shell shows the current user, role, and a working sign-out; session loss redirects to login.
- Token-gate UI and `sessionStorage` token handling removed.

Acceptance:

- [x] Unauthenticated users cannot reach `/admin` or admin API routes.
- [x] Refresh rotation revokes the old session; replaying a replaced token revokes every session.
- [x] Role restrictions are verified by tests (`VIEWER` reads but cannot write).
- [x] Logout and password changes invalidate existing access tokens.
- [x] `npm run build`, `npm run lint`, `npm run test`, and `npm run test:e2e` pass.

Known limitations carried into Phase 4:

- No UI yet for session management or password change (endpoints are implemented and tested).
- Account management (inviting editors, role changes) is CLI/database-only.
- No MFA for the owner account.
- The client refreshes on a 401 rather than proactively before expiry; acceptable at 15-minute TTL.
- The local Prisma Postgres is single-connection, so API e2e files run sequentially.
- The admin content editing screens still do not exist; only dashboard and leads are in the UI.

## Phase 4 — CRM: leads and clients (complete)

Goal: turn enquiries into a managed pipeline.

Backend delivered:

- Migration `20261110000000_phase4_crm`: leads gain `assignedToId`, `followUpAt`, `convertedAt`, and
  `clientId`; new `Client`, `ClientContact`, and `ClientNote` models plus the `ClientStatus` enum.
- Pipeline endpoints: `GET /admin/leads` (search, source, assignee, follow-up, status, pagination),
  `GET /admin/leads/board`, `GET /admin/leads/metrics`, `GET /admin/leads/assignees`,
  `GET /admin/leads/:id`, `PATCH /admin/leads/:id`, `POST /admin/leads/:id/notes`, and
  `POST /admin/leads/:id/convert`.
- Client endpoints: `GET/POST /admin/clients`, `GET/PATCH/DELETE /admin/clients/:id`, contact CRUD at
  `/admin/clients/:id/contacts`, and internal notes at `/admin/clients/:id/notes`.
- Lead detail returns notes and a merged activity timeline (status, assignment, follow-up, notes,
  conversion). `PATCH /admin/leads/:id` returns the full detail so the drawer refreshes in one round
  trip.
- Conversion creates or links a client and primary contact, marks the lead `WON`, and writes audit
  entries (`lead.converted`, `client.created_from_lead`, `client.lead_merged`). A duplicate email
  returns `409` with `details.reason = "duplicate_email"` and the existing client; the client can then
  be merged by passing `mergeIntoClientId`. Already-converted leads return
  `details.reason = "already_converted"`.
- Follow-up filters use UTC day boundaries: `overdue`, `today`, `upcoming`, `none`. Metrics return
  totals plus `conversionRate = won / total` and `winRate = won / (won + lost)` (0 when undefined).
- Client notes and lead notes are append-only; clients are soft-deleted (`deletedAt`), never removed
  from the database.
- `GET /admin/overview` now includes `clients` and `wonLeads` counts.
- E2E coverage in `apps/api/test/crm.e2e-spec.ts`: pipeline filters, board, metrics, detail timeline,
  status/assignment updates, notes, conversion, duplicate merge, contact CRUD, client notes, RBAC, and
  already-converted conflicts. Total API e2e suite: 39 tests across 4 files.

Frontend delivered:

- `/admin/leads` pipeline with board and table views, search, source/assignee/follow-up/status
  filters, six metric cards, drag-and-drop status changes, pagination, and empty/error states.
- Lead drawer with editable status/source/owner/follow-up, read-only enquiry metadata and message,
  internal notes, activity timeline, conversion confirmation, and duplicate-merge panel.
- `/admin/clients` list with search, status filter, pagination, and client drawer showing editable
  profile, contacts (add/edit/remove with primary badge), internal notes, linked requests, and
  activity timeline.
- Guards against stale detail responses: opening or closing a drawer invalidates earlier in-flight
  requests, and background refreshes only apply when the same record is still selected.
- Dashboard shows client and won-lead totals; admin navigation exposes Requests and Clients.
- Full Arabic and English copy, RTL/LTR layouts, keyboard-operable cards/rows, labelled drawer
  backdrops, and shared CRM styles in `apps/web/src/styles/_crm.scss`.
- Unit tests for CRM helpers; 28 tests across 4 files. Production build, lint, and Prettier checks are
  clean.

Acceptance:

- [x] A public request becomes a lead, moves through the pipeline, and converts to a client.
- [x] Every status change, assignment, note, and conversion is auditable.
- [x] Duplicate emails are detected and can be merged into the existing client instead of creating a
      second record.
- [x] Contacts and client notes can be managed from the client drawer.
- [x] Arabic and English layouts work from 390 px to desktop without page-level horizontal overflow.
- [x] `npm run build`, `npm run lint`, `npm run test`, and `npm run test:e2e` pass.

Known limitations carried into Phase 5:

- Duplicate detection uses the unique client email only; company/phone matching is not attempted.
- Merging links the lead to an existing client but does not merge contact records or notes between
  clients.
- Lead deletion and client hard-deletion are not exposed; clients are archived via status.
- Pipeline drag-and-drop is pointer-driven; keyboard users change status through the drawer form.
- Session management and password-change UI from Phase 3 remain outstanding.
- The local Prisma Postgres is single-connection, so API e2e files run sequentially; a managed
  PostgreSQL host is required before production.

## Phase 5 — Services, delivery projects, and proposals (complete)

Goal: manage delivery and commercial offers.

Backend delivered:

- Migration `20261110010000_phase5_proposals_delivery` adds `Proposal`, `ProposalItem`,
  `DeliveryProject`, `ProjectMilestone`, `ProjectFile`, and `DocumentSequence`. The existing
  `Project` model remains the public portfolio case study; `DeliveryProject` tracks paid client work.
- Admin proposal endpoints: `GET/POST /admin/proposals`, `GET/PATCH/DELETE /admin/proposals/:id`,
  `POST /admin/proposals/:id/send`, `POST /admin/proposals/:id/reject`, and
  `POST /admin/proposals/:id/convert`.
- Public endpoints: `GET /public/proposals/:token` and `POST /public/proposals/:token/accept`.
- Document numbers are allocated inside the same transaction from `DocumentSequence`:
  `PR-YYYY-####` for proposals and `PRJ-YYYY-####` for delivery projects.
- Totals are computed server-side only: subtotal from line items, discount validated against the
  subtotal, tax in basis points with half-up rounding `(taxable * bps + 5000) / 10000`, and integer
  minor units throughout.
- Proposal items are editable only while `DRAFT`; the client is immutable after creation. Sending
  issues a fresh 256-bit opaque token, stores only its SHA-256 hash, and rotates the token on every
  re-send. Invalid tokens return `404`; rejected or expired proposals return `410`; a non-acceptable
  status returns `409`; repeat acceptance is idempotent.
- Only an `ACCEPTED` proposal converts, and only one delivery project can be created per proposal.
  Conversion copies the client and totals, seeds the audit timeline, and links both records.
- Delivery endpoints: `GET /admin/delivery-projects`,
  `GET/PATCH/DELETE /admin/delivery-projects/:id`, milestone CRUD under
  `/admin/delivery-projects/:id/milestones`, and external file-link CRUD under
  `/admin/delivery-projects/:id/files`.
- Proposal statuses: `DRAFT`, `SENT`, `ACCEPTED`, `REJECTED`, `EXPIRED`. Delivery statuses:
  `PLANNED`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `CANCELLED`. Milestones: `PENDING`, `IN_PROGRESS`,
  `COMPLETED`. Archiving is a soft delete; every mutation writes an audit entry.
- `GET /admin/overview` gains `proposals`, `openProposals`, `deliveryProjects`, and `activeProjects`.
  `PUBLIC_SITE_URL` drives the public acceptance link.
- E2E coverage in `apps/api/test/proposals.e2e-spec.ts`: numbering, totals and rounding, draft-only
  edits, send/resend rotation, public view/accept, expiry/rejection `410`, conflicts, conversion, and
  delivery CRUD. Total API e2e suite: 58 tests across 5 files.

Frontend delivered:

- `/admin/services` manages the service catalogue and pricing plans with bilingual forms, EGP money
  input, publish/featured toggles, reusable feature rows, and guarded deletes.
- `/admin/proposals` lists proposals with status filter, search, totals, validity, and linked project.
- Proposal builder supports client selection, bilingual title/summary/terms, catalogue quick-add from
  services and plans, a line-item `FormArray`, discount, tax, validity, and a live estimate that
  mirrors the server calculation. The client control is disabled when editing an existing proposal.
- Proposal detail exposes print preview, edit (drafts only), send/re-send with validity date, a
  one-time public link with copy, reject/convert/delete confirmations, totals, terms, outcome
  metadata, linked delivery project, and the merged audit timeline.
- `/admin/proposals/:id/preview` is declared before the admin shell so printing never includes the
  sidebar or top bar. `ProposalDocumentComponent` is shared by the preview and the public page.
- `/admin/delivery` and `/admin/delivery/:id` cover filtering, status and dates, budget, milestones
  with progress and status changes, external file links, client/proposal context, timeline, and
  archive.
- Public `/proposal/:token` is standalone (no site chrome), has loading/ready/accepted/invalid/gone/
  error states, the shared document, an acceptance form, print, a language switch, and `noindex`.
- Dashboard gains proposal and delivery counters plus navigation links; admin navigation exposes
  Services, Proposals, and Delivery projects.
- Full Arabic and English copy, RTL/LTR checked, responsive admin grids, and shared Phase 5 CRM
  styles. Build, lint, and 28 web unit tests are clean.

Acceptance:

- [x] A proposal can be built, sent, accepted publicly, and converted to a delivery project without
      manual data entry.
- [x] Totals are computed server-side in integer minor units and match the builder estimate.
- [x] Invalid, rejected/expired, and repeat-acceptance paths return stable `404`/`410`/`409` states.
- [x] Edits are limited to drafts, the client cannot change, and one proposal yields at most one
      project.
- [x] `npm run build`, `npm run lint`, `npm run test`, and `npm run test:e2e` pass.
- [x] Browser QA covered services CRUD, proposal create/edit/send/accept/convert, delivery milestones
      and files, print preview isolation, and public error states in Arabic and English.

Known limitations carried into Phase 6:

- No email delivery or PDF generation: sending returns a public link for manual sharing, and print is
  browser-based.
- The public token is not recoverable after leaving the detail page; re-sending rotates it and shows a
  new link.
- Delivery files are external URLs only; uploads and object storage arrive with the media work.
- Delivery projects have no tasks, calendar, or time tracking (Phase 7).
- Acceptance records a typed name only — no e-signature, OTP, or email confirmation.
- Proposal acceptance does not create invoices or payments; that starts Phase 6.
- Proposals have no revision history beyond the audit timeline.
- Responsive layouts were verified through CSS breakpoints and DOM checks; true device emulation was
  not available in the QA browser.
- The local Prisma Postgres is single-connection, so API e2e files run sequentially; a managed
  PostgreSQL host is required before production.

## Phase 6 — Finance: invoices, payments, expenses, reports (complete)

Goal: accurate, auditable money handling.

Backend delivered:

- Migration `20261114020000_phase6_finance` adds `Invoice`, `InvoiceItem`, `Transaction`,
  `Expense`, `ExpenseCategory`, and the `InvoiceStatus`, `TransactionType`, and `PaymentMethod`
  enums. Invoices are numbered `INV-YYYY-####` from `DocumentSequence` in the same transaction that
  creates the record.
- Admin invoice endpoints: `GET/POST /admin/invoices`, `GET/PATCH/DELETE /admin/invoices/:id`,
  `POST /admin/invoices/:id/issue`, `POST /admin/invoices/:id/void`, and
  `POST /admin/invoices/:id/transactions`.
- `Transaction.amountMinor` is signed and append-only: payments are positive, refunds and reversals
  are negative, and adjustments may be either. There is no update or delete path for a transaction.
- Totals reuse the Phase 5 `computeDocumentTotals` helper: subtotal from line items, discount capped
  at the subtotal, tax in basis points with half-up rounding, and integer minor units throughout.
- Status derivation: `DRAFT` and `VOID` are preserved; paid ≥ total → `PAID`; past due → `OVERDUE`;
  partial → `PARTIALLY_PAID`; otherwise `ISSUED`. Listing or reading an invoice flips stale issued
  invoices to `OVERDUE` and writes an `invoice.overdue` activity entry.
- Only drafts are editable. `DRAFT` and `VOID` invoices reject transactions; overpayment and refunds
  that would make the paid amount negative return `400`; a reversal targets a specific
  not-yet-reversed payment; re-issuing or re-voiding returns `409`.
- Every transaction accepts an optional `Idempotency-Key` (8–120 characters, unique). A replay
  returns the original invoice state; reusing a key on another invoice returns `409`.
- Voiding keeps the ledger and reports a zero balance while `paidMinor` remains historical.
- Expense endpoints: category list/create/update/delete under `/admin/expenses/categories` and
  expense list/create/update/delete under `/admin/expenses` with date, category, and text filters.
  Both use soft deletes; deactivated categories stay attached to older expenses.
- Reports: `GET /admin/finance/summary?from&to` returns collected (from the transaction ledger),
  outstanding and overdue (live invoice balances), expenses, net, and counters;
  `GET /admin/finance/monthly?year` returns twelve buckets of collected, expenses, and net.
  Collected revenue is never derived from invoice totals.
- `GET /admin/overview` gains `invoices`, `openInvoices`, `overdueInvoices`, and `expenses`.
- E2E coverage in `apps/api/test/finance.e2e-spec.ts`: numbering, totals and rounding, draft-only
  edits, issue/void, payment/refund/reversal/adjustment rules, overpayment rejection, idempotency,
  overdue transitions and audit, expense and category CRUD, reports, and RBAC. Total API e2e suite:
  86 tests across 6 files.

Frontend delivered:

- `/admin/finance` shows collected, outstanding, overdue, expenses, and net for a date range plus a
  twelve-month collected/expenses chart built from CSS bars, with period presets and year switching.
- `/admin/invoices` lists invoices with search, status filter, clear-filters, pagination, and aging.
- The invoice builder mirrors the proposal builder: client selection, bilingual titles and notes,
  catalogue quick-add, a line-item `FormArray`, discount, tax, issue/due dates, and a live estimate
  that matches the server calculation. The client control is disabled when editing.
- Invoice detail exposes issue, void, edit (drafts only), the item table, totals, balance, the ledger
  with payment method and reference, an inline transaction panel for payments, refunds, reversals,
  and adjustments with a client-generated idempotency key, invoice metadata, and the audit timeline.
- `/admin/expenses` combines the expense list and entry form with category management (create,
  rename, activate/deactivate, delete).
- Dashboard gains invoice and expense counters plus navigation links; admin navigation exposes
  Finance, Invoices, and Expenses.
- Full Arabic and English copy, RTL/LTR checked, responsive grids, and shared finance styles. Build,
  lint, and 28 web unit tests are clean.

Acceptance:

- [x] An invoice can be created, edited, issued, paid in instalments, refunded, reversed, adjusted,
      and voided from the admin UI.
- [x] Partial payments, overpayment attempts, over-refunds, and repeat reversals are rejected with
      explicit errors.
- [x] Voiding an invoice keeps every ledger entry and reports a zero balance.
- [x] Repeated payment requests with the same `Idempotency-Key` do not duplicate transactions.
- [x] Revenue reports reconcile to the transaction ledger, not to invoice totals.
- [x] `npm run build`, `npm run lint`, `npm run test`, and `npm run test:e2e` pass.
- [x] Browser QA covered the invoice lifecycle in Arabic and English, expenses and categories, date
      and year filters, search, status filters, empty states, and translation coverage.

Known limitations carried into Phase 7:

- No payment gateway, online checkout, or receipt uploads; transactions are recorded manually.
- No PDF invoices or email delivery; invoices are printed from the admin detail page.
- Expenses are single-currency (EGP) and have no recurring templates or attachments.
- No tax reports, credit notes, or partial write-offs; adjustments are the only manual correction.
- Client-facing invoice pages and statements are not built — the public surface remains proposals.
- Responsive layouts were verified through CSS breakpoints and DOM checks; true device emulation was
  not available in the QA browser.
- The local Prisma Postgres is single-connection, so API e2e files run sequentially; a managed
  PostgreSQL host is required before production.

## Phase 7 — Tasks and calendar (complete)

Goal: day-to-day execution.

Backend delivered:

- Migration `20261119010000_phase7_tasks_calendar` adds `Task`, `CalendarEvent`, and the
  `TaskStatus`, `TaskPriority`, and `CalendarEventType` enums. Both models are soft-deleted and link
  optionally to users, clients, delivery projects, and (for tasks) leads with `SetNull`.
- Admin task endpoints: `GET/POST /admin/tasks`, `GET/PATCH/DELETE /admin/tasks/:id`,
  `GET /admin/tasks/board`, `GET /admin/tasks/metrics`, and `GET /admin/tasks/reminders`.
- Task list filters cover status, priority, assignee, client, project, lead, due window
  (`today`, `overdue`, `week`), and bilingual text search, with pagination.
- `completedAt` is stamped automatically on entering `DONE` and cleared on leaving it. Moving between
  columns appends the task to its target column via `sortOrder`; moving within a column accepts an
  explicit order.
- The board is a projection: fixed columns (`TODO`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `CANCELLED`)
  with per-column totals, up to 50 items each, and live metrics.
- Metrics use local-day boundaries: open, due today, overdue, done this week, cancelled, and total.
- Reminders are a single `reminderAt` field, not a separate table. The reminders endpoint returns up
  to 20 open tasks whose reminder time has arrived; delivery is in-app only.
- Link validation rejects missing or soft-deleted clients/projects, unknown leads, and inactive
  assignees with `400`.
- Admin calendar endpoints: `GET/POST /admin/calendar` and `PATCH/DELETE /admin/calendar/:id`. The
  range query returns events overlapping the window plus task deadlines inside it, capped at 370 days.
- Event validation rejects an end before the start. Events link optionally to a client and delivery
  project and record `calendar_event.*` audit entries; tasks record `task.*` entries.
- `GET /admin/overview` gains `tasksOpen`, `tasksToday`, and `tasksOverdue`.
- E2E coverage in `apps/api/test/tasks.e2e-spec.ts`: task CRUD and validation, search and filters,
  board and metrics, status transitions and `completedAt`, reminders, due windows, calendar CRUD and
  range ordering, RBAC, soft deletion with audit, and overview counters. Total API e2e suite:
  98 tests across 7 files.

Frontend delivered:

- `/admin/tasks` combines a five-column board and a filterable list. Filters cover search, priority,
  assignee, and due window, with clear-filters and pagination; metrics show open, due today, overdue,
  and done this week.
- Cards use native HTML5 drag-and-drop between columns, with a status `<select>` on every card as the
  keyboard path. Create/edit uses a drawer with bilingual fields, status, priority, due/reminder
  times, and optional assignee, client, project, and lead links. Deletion requires confirmation.
- `/admin/calendar` renders a Saturday-start month grid with previous/next/today navigation, event
  type badges, task deadlines, a selected-day panel, and an event drawer with type, start/end,
  all-day, location, client, and project. Deleting an event requires confirmation.
- The dashboard gains task counters, a "Today and overdue" panel, due reminders, and links to tasks
  and calendar. Admin navigation exposes Tasks and Calendar.
- Full Arabic and English copy, RTL/LTR checked, responsive grids, and shared styles. Build, lint, and
  28 web unit tests are clean.

Acceptance:

- [x] Tasks can be created, edited, filtered, moved across the board, completed, reopened, and soft
      deleted.
- [x] Tasks and events link to clients, projects, leads, and assignees, and invalid links are rejected.
- [x] Due-today, overdue, and reminder views return the right tasks and appear on the dashboard.
- [x] Calendar events can be created, edited, ranged, and soft deleted in both languages.
- [x] Writes are role-gated (read `VIEWER`, write `EDITOR`, delete `ADMIN`) and audited.
- [x] `npm run build`, `npm run lint`, `npm run test`, and `npm run test:e2e` pass.
- [x] Browser QA verified the Arabic task board and list, drag and status-select moves,
      create/edit/delete, filters, the reminder marker, the calendar month grid and empty-day state,
      and the dashboard task counters and panel.
- [x] Browser QA verified the calendar event drawer end to end (create, edit type, delete with
      confirmation, live grid and day-panel updates) and a live English/LTR pass of the calendar,
      tasks, and dashboard pages, including localized task titles, date/time formats, RTL/LTR
      switching, and no raw translation keys.
- [x] Final verification after the last dashboard/template edits: `npm run build` and
      `npm run lint` clean for the web app, 28/28 web unit tests, and 98/98 API e2e tests across
      7 files.

Known limitations carried into Phase 8:

- Reminders are in-app only: no email, push, or background notification worker.
- There is no drag reordering inside a column from the UI; order is set on create or when changing
  status. Milestone-style dependencies, recurrence, and time tracking do not exist.
- Calendar has a month grid only; week/day views and external calendar sync (ICS/Google) are not
  built.
- Tasks have no comments, attachments, watchers, or human-readable task numbers.
- Responsive layouts were verified through CSS breakpoints and DOM checks; true device emulation was
  not available in the QA browser.
- The local Prisma Postgres is single-connection, so API e2e files run sequentially; a managed
  PostgreSQL host is required before production.

## Phase 8 — Blog, media library, and content workflow (complete)

Goal: publishing without code changes.

Delivered — data and API:

- Migration `20261122010000_phase8_blog_media` adds `ArticleCategory`, `Tag`, `Article`,
  `ArticleTag`, `ArticleRevision`, `ArticlePreviewToken`, `Media`, and `ArticleStatus`. Article and
  media rows support soft deletion; revisions are append-only.
- `blog` module (DTOs, `BlogService`, `TaxonomyService`, admin/public controllers):
  - Admin article CRUD with bilingual titles, excerpts, Markdown bodies, category, up to 30 tags,
    cover, featured flag, and bilingual SEO fields. Slugs are generated from the English title when
    omitted and are unique.
  - Workflow actions: publish, schedule, unpublish, archive, delete. Publishing requires both
    language titles and both content bodies.
  - Every write snapshots the article into the newest revision; the API lists the latest 50 and can
    restore any snapshot as a new draft.
  - Hashed preview tokens (32 random bytes, SHA-256 at rest, 72-hour default, 168-hour maximum) with
    automatic revocation of earlier tokens.
  - Scheduled publishing is a lazy sweep at the start of blog reads, capped at 50 rows per pass.
  - Public list/detail with category, tag, search, featured, and pagination filters, plus public
    taxonomy endpoints with live usage counts.
  - Overview counters for articles and media on the admin dashboard.
- Markdown pipeline: markdown-it with raw HTML disabled and sanitize-html allowlisting. External
  links receive `target="_blank"` and `rel="noopener noreferrer"`, and content headings are shifted
  down one level so the article title stays the page's only `h1`. Rendering and sanitisation happen
  only on the server.
- `media` module: magic-byte sniffing for JPEG, PNG, WebP, and AVIF; 8 MB and 50 MP limits; sharp
  auto-rotate, 2000 px fit, WebP quality 82, metadata stripping, and SHA-256 checksums. Public files
  are served with immutable caching and an `ETag`. Deletion is blocked while an image is a live
  article cover.

Delivered — web:

- Admin blog list with status/category filters, search, pagination, and per-row actions.
- Admin editor with Arabic/English tabs, Markdown preview through the API, taxonomy pickers, media
  picker/upload, cover management, revision history and restore, publish/schedule/unpublish/archive,
  preview-link generation, and delete confirmation.
- Admin taxonomy page for categories and tags, including usage counts and guarded deletion.
- Admin media library with search, pagination, upload, alt/caption editing, link copying, and guarded
  deletion.
- Public `/blog` list with featured card, category/tag/search filters, pagination, reading time, and
  empty/error states; `/blog/:slug` detail with cover, sanitised prose, tags, related articles, and
  author; `/blog/preview/:token` for private previews.
- SEO: canonical URLs, Open Graph, Twitter cards, robots directives, and `BlogPosting` structured data
  for published articles. Preview pages emit `noindex, nofollow`, remove canonical/structured data,
  and show a private-preview banner.
- Arabic and English translations for every Phase 8 label, status, and error state; RTL/LTR switching
  across admin and public pages.
- Hardening fixes: admin API responses are `Cache-Control: no-store`; admin article covers are
  serialised with their public URL; the local database pool is size-configurable
  (`DATABASE_POOL_MAX=2` locally for single-writer PGlite).
- The editor refreshes the revision list after publish, schedule, unpublish, and archive, so the
  history and status stay in sync without a reload.

Acceptance:

- [x] An article can be drafted in both languages with a category, tags, cover, featured flag, and SEO
      metadata.
- [x] The cover survives a reload and renders on the public article.
- [x] Markdown is rendered and sanitised server-side; raw scripts are never emitted.
- [x] A private preview link opens the draft with `noindex, nofollow` and no structured data.
- [x] Scheduling stores a future time, shows the scheduled state, and exposes cancel-schedule.
- [x] The scheduled article flips to published through the lazy sweep and appears in the public feed.
- [x] Restoring a revision returns the article to draft, appends a new revision, and can be published
      again.
- [x] Archiving removes the article from the public feed and can be undone by restoring a revision.
- [x] The public blog list and article detail render correctly in English/LTR with localised dates,
      tags, and reading time.

Final verification:

- Browser QA (Arabic RTL and English LTR): admin blog list, editor, media library, public list,
  article detail, and the private preview page. Confirmed the lazy publish (feed item plus
  "Published automatically" revision), revision restore, archive and republish, media deletion block
  (`409`), cover rendering, translated status labels, and no raw translation keys.
- Preview pages after the final copy/SEO edits: `noindex, nofollow`, no canonical link, no structured
  data, and the new banner in both languages.
- API: 110/110 e2e tests across 8 files; 16/16 unit tests; lint and build clean.
- Web: production build (including SSR) succeeds, lint clean, 28/28 unit tests.
- Formatting: Prettier applied to the changed docs and sources.

Known limitations:

- There is no background worker: scheduled articles publish on the next blog read, not at the exact
  scheduled second. A cron/queue is required for exact timing.
- Media is stored on the local disk of the API process. There is no object storage, CDN, or image
  variant set; the single WebP is resized to fit 2000 px.
- Soft-deleted media files stay on disk until the retention/cleanup policy is implemented.
- Markdown has no embedded image uploads inside the body; images are managed through the cover field
  and media library.
- Revisions are capped at the newest 50 in the API response; older rows remain in the database.
- Server-generated revision notes (`Created`, `Updated`, `Published automatically`,
  `Restored revision from …`) are stored and shown in English inside the Arabic interface.
- Public taxonomy pages are filters on `/blog`, not dedicated indexable category/tag routes.
- True mobile-device QA is still manual.

## Phase 9 — Analytics, notifications, settings, audit UI (complete)

Goal: operational visibility.

Delivered — data and API:

- Migration `20261128010000_phase9_notifications` adds the `NotificationType` enum and the
  `Notification` model (`user_id`, type, bilingual title/body, link, JSON metadata, `read_at`,
  `created_at`). Indexes: `(user_id, read_at, created_at)` for inbox reads and unread counts, plus
  `(created_at)` for retention queries. Deleting a user cascades to their notifications.
- `notifications` module:
  - `GET /admin/notifications` lists the current user's rows with `unread`, `page`, and `pageSize`
    (max 50, default 20) and returns `total`, `unread`, and `totalPages`.
  - `GET /admin/notifications/unread-count`, `POST /admin/notifications/:id/read`, and
    `POST /admin/notifications/read-all` update read state. Marking another user's row returns `404`
    because the update is scoped by `user_id`.
  - `NotificationsService.notify()` fans an event out to every active, non-deleted user (or an
    explicit recipient list) with `createMany`. It swallows its own errors so a notification failure
    can never roll back a committed business action.
  - Business hooks: public lead created, lead converted to client, proposal accepted, invoice fully
    paid. Each row carries a bilingual title/body and an admin deep link.
- `activity` module: `GET /admin/activity` returns a paginated audit trail (default 25, max 100) with
  `actorId`, `action`, `entityType`, `search`, `from`, and `to` filters, ordered newest-first, plus
  facet lists of distinct actions, entity types, and active actors. `GET /admin/activity/export`
  streams the same filtered set as CSV (5,000-row cap).
- `analytics` module: `GET /admin/analytics` returns a cross-module summary for a date range — leads
  (status buckets, conversion rate, open count, source breakdown), finance (collected, expenses, net,
  outstanding, overdue, invoice counts), delivery, tasks, content, and a per-day series of leads,
  collected minor units, and expenses minor units. `GET /admin/analytics/export` streams the summary
  and series as CSV.
  - `from` defaults to the first day of the current UTC month and `to` to now. Invalid or inverted
    dates and ranges longer than 366 days return `400`.
  - Money is serialised as strings of integer minor units; the series fills every day in the range,
    including empty days.
- `settings` module: `GET /admin/settings` reads SEO and finance defaults; `PATCH /admin/settings`
  merges and upserts the `seo.defaults` and `finance.defaults` JSON rows and writes a
  `settings.updated` audit entry. `GET /public/settings` exposes only the SEO defaults for public
  metadata fallbacks.
  - SEO fields: bilingual default title (120) and description (320), Open Graph image URL, Twitter
    handle. Finance fields: ISO 4217 currency, tax rate in basis points (0–10,000), payment terms
    (0–365 days), proposal validity (1–365 days), invoice/proposal prefixes (2–10 uppercase letters),
    and fiscal-year start month (1–12).
  - Reads require `VIEWER`; writes require `EDITOR`. Missing or partial values fall back to the
    built-in defaults (EGP, 14% tax, 14-day terms/validity, `INV`/`PROP`, January start).
- Shared `toCsv` helper (RFC 4180 quoting) is used by both exports. CSV responses bypass the JSON
  envelope, are sent as `text/csv; charset=utf-8` with an attachment filename, and are prefixed with a
  UTF-8 BOM so Excel renders Arabic correctly.

Delivered — web:

- `/admin/analytics`: range picker with presets, eight metric cards, a 30-day daily bar chart, lead
  source breakdown, and delivery/task/content panels. CSV export uses the current range.
- `/admin/notifications`: paginated inbox with unread filter, per-item mark-read, mark-all-read, and
  deep links into the related admin page. Rows are keyboard accessible.
- Admin layout notification bell with unread badge and a popover showing the latest five unread items,
  plus mark-all-read. It polls the unread count every 60 seconds and refreshes immediately after a
  read action.
- `/admin/activity`: filterable audit table (actor, action, entity type, search, date range) with
  pagination, action facets, and CSV export.
- `/admin/settings`: tabbed page for profile, contact, social links, SEO, and finance. Profile,
  contact, and social links continue to use `/admin/site`; SEO and finance use `/admin/settings`.
  Social links use a parent `FormGroup` with a `links` `FormArray`, so add/remove works with
  validation. Each section reports its own save result and last-updated timestamp.
- Arabic and English translations for every Phase 9 label, empty state, and error; RTL/LTR switching
  across all four pages and the bell.

Acceptance:

- [x] Analytics totals reconcile with the underlying lead, transaction, expense, delivery, task, and
      content records for the selected range.
- [x] A date range longer than 366 days and an inverted range are rejected with `400`.
- [x] CSV exports download with Arabic-safe UTF-8, a BOM, and an attachment filename.
- [x] A public lead fans out one notification to every active user; unread counts and read state are
      per user and cannot be changed across users.
- [x] Marking one row and then the whole inbox updates the badge and list without a reload.
- [x] The audit trail filters by actor, action, entity type, search, and date range, and exports the
      filtered rows.
- [x] SEO and finance defaults persist, partial updates merge with existing values, invalid values are
      rejected, and each change writes a `settings.updated` audit entry.
- [x] `GET /public/settings` exposes SEO defaults but never finance defaults.
- [x] Viewer can read all four admin surfaces but cannot write settings; editor can write settings.

Final verification:

- Browser QA (Arabic RTL and English LTR): analytics cards/chart/source/panels, notification inbox
  (9 rows, 9 unread), bell badge and five-item popover, activity table (25 rows, 64 action facets,
  `308 عملية · 1 / 13`), and settings tabs including social add/remove and a finance save
  (14 → 15 → 14) with success notice and updated timestamp. No console errors and no raw translation
  keys.
- API: 116/116 e2e tests across 9 files (including the 6 new Phase 9 tests); 16/16 unit tests; lint
  and build clean.
- Web: production build (including SSR) succeeds, lint clean, 28/28 unit tests.
- Formatting: Prettier applied across the repository; `format:check` passes.

Known limitations:

- Notifications are in-app only. The email delivery adapter is not implemented; there is no push,
  digest, or background sender, so events that happen while nobody is signed in are only visible on
  the next inbox load.
- Notification fan-out targets every active user; there are no per-user preferences, muting, or
  role-based routing.
- Analytics is request-time aggregation over the live tables. There is no warehouse, cached rollup, or
  scheduled snapshot, so very large datasets will eventually need pre-aggregation.
- The daily series is always per calendar day; there is no hourly, weekly, or custom bucketing.
- Activity CSV export is capped at 5,000 rows per request; older rows require narrower filters.
- Settings cover SEO and finance defaults only. Profile, contact, and social links remain on
  `/admin/site`, so there are two admin entry points for brand configuration.
- There is no notification retention or archival job; rows accumulate until a future cleanup policy.
- True mobile-device QA is still manual.

## Phase 10 — Hardening, deployment, and handover (complete)

Goal: production readiness.

Delivered:

- Security review documented in `docs/RUNBOOK.md`: Helmet, strict CORS allowlist, `OriginGuard`,
  global throttling, Argon2id, rotating refresh sessions, RBAC, audit logging, `no-store` admin
  responses, Markdown sanitisation, media validation, and integer minor units were verified in
  place. No gaps required code changes.
- Dependency hardening: `npm audit fix` applied (18 → 3 advisories); unused `@nestjs/mau` removed
  (eliminated the `tmp`/`undici` chain). The remaining 3 high advisories are in `effect`, reachable
  only through the `prisma` CLI devDependency; the fix requires a breaking Prisma downgrade or the
  Prisma 8 RC, so it is accepted as dev-only risk and documented.
- Performance: response compression (`compression`) enabled on the API and the Angular SSR server;
  production bundle budgets were already configured in `angular.json`; media files serve with
  `ETag` + immutable caching; admin responses are `no-store`.
- CI/CD: `.github/workflows/ci.yml` runs format check, lint, unit tests, and the production build,
  plus a separate e2e job that provisions PostgreSQL 16, runs `prisma migrate deploy`, seeds, and
  executes the full API e2e suite. This is the migration gate for production schema changes.
- Operational docs: `docs/RUNBOOK.md` (deploy, rollback, backups, monitoring, incident basics,
  security posture), `docs/DEPLOYMENT.md` (topology, nginx sketch, host allowlist, process
  management, launch checklist), and `docs/HANDOVER.md` (admin walkthrough, content entry guide,
  day-to-day operations).
- Backups and restore were already delivered in Phase 1 and re-verified here; migration strategy is
  `prisma migrate deploy` (documented, never `migrate dev` in production).

Blocked on external decisions (cannot be completed from the repository alone):

- Managed PostgreSQL host/region, deployment target, and object storage provider — see "Open
  decisions" below. Until chosen, staging/production environments cannot be provisioned.
- Email provider for transactional mail (proposal links, notifications) — notifications remain
  in-app only.
- Encrypted offsite backup destination and retention policy.
- Legal pages (privacy, terms, cookie notice) — content, not code.
- External error tracking/alerting integration — the logging and health endpoints it would consume
  are ready.

Final verification:

- `npm run lint`, `npm run test`, `npm run build`, and `npm run format:check` pass locally; the new
  CI workflow encodes the same gates.
- API e2e suite remains green against the local database (116 tests); the CI e2e job reproduces the
  same run against PostgreSQL 16.

## Open decisions requiring Karim

These block or shape later phases and should be confirmed before the phase that needs them:

| Decision                                                                 | Needed by    |
| ------------------------------------------------------------------------ | ------------ |
| Approve Arabic-first default and EGP currency, or override               | Phase 2      |
| Move repository outside OneDrive (or exclude build folders from sync)    | Phase 2      |
| Managed PostgreSQL host and region                                       | Phase 3 / 10 |
| Email provider and sending domain                                        | Phase 3      |
| Encrypted offsite backup storage and retention policy                    | Phase 10     |
| Object storage provider for media                                        | Phase 8      |
| Deployment target for web SSR and API                                    | Phase 10     |
| Approved biography, photo, services, pricing, case studies, testimonials | Phase 2      |
| Public domain and social handles                                         | Phase 2      |
| Legal pages: privacy, terms, cookie notice                               | Phase 2      |
