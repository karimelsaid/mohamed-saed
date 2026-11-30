# @karim/web

Angular 22 frontend for the Karim Elsaid platform: the public brand site (SSR) and the
client-rendered admin dashboard.

Run commands from the repository root, not from this folder:

```bash
npm run dev:web                    # dev server on http://localhost:4300
npm run build -w @karim/web        # production build (including SSR bundle)
npm run test -w @karim/web         # web unit tests
npm run lint -w @karim/web         # ESLint
```

## Authentication

- The access token is held in memory by `AuthService`; the refresh token is an httpOnly cookie the
  browser never exposes to JavaScript.
- `authInterceptor` attaches the bearer token and refreshes once on a `401`, sharing a single refresh
  request between concurrent failures.
- `authGuard` protects `/admin/*` and restores the session on a full page load. Anonymous visitors go
  to `/admin/login?redirectTo=...`.
- The admin shell shows the current user, role, and sign-out; losing the session redirects to login.

## CRM screens

- `/admin/leads` — board and table views, search and filters, metric cards, drag-and-drop status
  changes, and a drawer for assignment, follow-up, notes, timeline, and conversion. Duplicate client
  emails open a merge panel instead of creating a second client.
- `/admin/clients` — searchable client list and a drawer for profile editing, contacts (one primary),
  internal notes, linked leads, timeline, and status.
- Drawers ignore stale detail responses: opening or closing invalidates earlier requests, and
  background refreshes only apply while the same record is selected.

## Phase 5 screens

- `/admin/services` — service and pricing-plan catalogues with bilingual forms, EGP money input,
  publish/featured toggles, plan feature rows, and confirmed deletes.
- `/admin/proposals` — filterable list with page-size pagination and status badges.
- `/admin/proposals/new` and `/admin/proposals/:id/edit` — builder with client selection, bilingual
  copy, catalogue quick-add, line items, discount, tax, validity, and a live estimate. The client is
  locked when editing; edits are limited to drafts.
- `/admin/proposals/:id` — totals, terms, lifecycle actions, send/re-send panel with validity date,
  one-time public link, reject/convert/delete confirmations, linked project, and audit timeline.
- `/admin/proposals/:id/preview` — standalone print view (outside the admin shell) using the shared
  `ProposalDocumentComponent`.
- `/admin/delivery` and `/admin/delivery/:id` — delivery projects with filtering, budget and dates,
  milestones with derived progress, external file links, linked proposal, timeline, and archive.
- `/proposal/:token` — standalone public acceptance page with loading/ready/accepted/invalid/gone/
  error states, the shared document, print, language switch, and `noindex`.

Money helpers in `core/money/money.ts` convert between integer minor units and EGP form values without
floating-point arithmetic. The proposal document styles include print rules (light background, hidden
chrome) and are shared by the preview and public pages.

## Phase 6 screens

- `/admin/finance` — collected, outstanding, overdue, expenses, and net for a date range, plus a
  twelve-month CSS bar chart with year switching.
- `/admin/invoices` — searchable, filterable invoice list with status, totals, paid, balance, due date,
  and clear-filters.
- `/admin/invoices/new` and `/admin/invoices/:id/edit` — builder with client selection, bilingual copy,
  catalogue quick-add, line items, discount, tax, dates, and a live estimate. Drafts only.
- `/admin/invoices/:id` — item table, totals, balance, ledger, issue/void actions, and an inline
  transaction panel for payments, refunds, reversals, and adjustments with an idempotency key.
- `/admin/expenses` — expense list and entry form with category management (create, rename,
  activate/deactivate, delete).

## Phase 7 screens

- `/admin/tasks` — five-column board and filterable list (search, priority, assignee, due window),
  metrics for open/today/overdue/done this week, native drag-and-drop between columns, a status select
  on every card, and a create/edit drawer with bilingual fields and optional business links.
- `/admin/calendar` — Saturday-start month grid with previous/next/today navigation, event type
  badges, task deadlines, a selected-day panel, and an event drawer with type, start/end, all-day,
  location, client, and project.
- The dashboard adds task counters, a today/overdue panel, due reminders, and links to both pages.

## Phase 8 screens

- `/admin/blog` — filterable article list with status/category/search, pagination, and row actions.
- `/admin/blog/new` and `/admin/blog/:id` — bilingual Markdown editor with server-rendered preview,
  category/tag pickers, featured flag, cover picker/upload, SEO fields, revision restore, preview-link
  generation, publish/schedule/unpublish/archive, and delete confirmation.
- `/admin/blog/taxonomy` — category and tag management with usage counts and guarded deletion.
- `/admin/media` — searchable media library with upload, alt/caption editing, link copying, and
  guarded deletion.
- `/blog` — public article list with featured card, category/tag/search filters, pagination, reading
  time, and language-aware dates.
- `/blog/:slug` — article detail with cover, sanitised prose, tags, related articles, author, and
  `BlogPosting` structured data.
- `/blog/preview/:token` — private preview with `noindex, nofollow`, no canonical/structured data, and
  a preview banner.

## Phase 9 screens

- `/admin/analytics` — date-range presets, eight metric cards, a daily series chart, lead-source
  breakdown, delivery/task/content panels, and a CSV export for the current range.
- `/admin/notifications` — paginated inbox with unread filter, per-row and mark-all read, deep links,
  and keyboard-accessible rows. The admin shell bell shows the unread count and the latest five unread
  items, refreshing every 60 seconds.
- `/admin/activity` — filterable audit table (actor, action, entity type, search, date range) with
  pagination, action facets, and CSV export.
- `/admin/settings` — tabbed profile, contact, social, SEO, and finance settings. Social links use a
  `links` form array with add/remove; SEO and finance merge on save and show the last-updated time.
  Profile, contact, and social still save through `/admin/site`.

The first owner account must exist in the API before signing in:

```bash
npm run auth:create-owner -w @karim/api -- --email owner@example.com --password "a-long-password" --name "Owner"
```

See the root [README](../../README.md) for setup, database provisioning, and project conventions.
