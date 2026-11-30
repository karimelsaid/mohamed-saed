# API Specification

## 1. Base

- Base URL: `/api/v1`
- Local development: `http://127.0.0.1:3100/api/v1`
- Swagger UI (development only): `http://127.0.0.1:3100/api/docs`
- Content type: `application/json`
- Public endpoints: no authentication.
- Admin endpoints: `Authorization: Bearer <accessToken>` issued by `/auth/login`.
- The refresh token is a `httpOnly` cookie scoped to `/api/v1/auth`; JavaScript never reads it.

> The development port is `3100`, not `3000`. The local Prisma dev server binds `::3000` for its own
> HTTP helper and shadows IPv4 on that port, so the API was moved to `3100` to avoid the conflict.

## 2. Response envelope

Success:

```json
{
  "success": true,
  "data": {},
  "message": "Operation completed successfully"
}
```

Error:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "BAD_REQUEST",
  "errors": ["email must be an email"],
  "details": null,
  "requestId": "1"
}
```

`details` is optional and only present when an endpoint returns structured context (for example the
duplicate-client payload on lead conversion). Internal errors never expose stack traces or database
details.

## 3. Implemented endpoints

### Health

| Method | Path                   | Auth   | Description                                         |
| ------ | ---------------------- | ------ | --------------------------------------------------- |
| GET    | `/api/v1/health`       | Public | Liveness: service name, version, uptime, timestamp  |
| GET    | `/api/v1/health/ready` | Public | Readiness: checks database connectivity and latency |

Readiness returns `503 SERVICE_UNAVAILABLE` when the database is unreachable.

### Public content

All responses are cached with `Cache-Control: public, max-age=60, stale-while-revalidate=300`.
Records seeded for the initial launch carry `isSample: true` and are labelled as sample content in
the UI until replaced with real data.

| Method | Path                            | Auth   | Description                                     |
| ------ | ------------------------------- | ------ | ----------------------------------------------- |
| GET    | `/api/v1/public/site`           | Public | Brand profile, contact details, skills, stats   |
| GET    | `/api/v1/public/projects`       | Public | Published projects (`?featured=true` to filter) |
| GET    | `/api/v1/public/projects/:slug` | Public | A published project by slug (`404` if missing)  |
| GET    | `/api/v1/public/services`       | Public | Published services                              |
| GET    | `/api/v1/public/pricing`        | Public | Published pricing plans with features           |
| GET    | `/api/v1/public/testimonials`   | Public | Published client testimonials                   |

### Public lead capture

| Method | Path                              | Auth   | Description                              |
| ------ | --------------------------------- | ------ | ---------------------------------------- |
| POST   | `/api/v1/public/project-requests` | Public | Submit a project request; creates a lead |

Request body:

```json
{
  "name": "Full name",
  "email": "name@example.com",
  "phone": "+20 100 000 0000",
  "company": "Company name",
  "projectType": "service-slug",
  "budgetMinor": 1500000,
  "budgetCurrency": "EGP",
  "message": "What the client needs (10-5000 chars)",
  "locale": "ar",
  "consent": true,
  "website": ""
}
```

Rules:

- `budgetMinor` is an integer in minor units (piastres for EGP). Never send a decimal.
- `consent` must be `true`.
- `website` is a honeypot. When filled, the API returns success but stores nothing.
- Identical `email` + `message` submissions within 10 minutes return the existing lead with
  `duplicate: true` instead of creating a second row.
- Rate limit: 5 requests per minute per client (`429 RATE_LIMITED`).

Response (`201`):

```json
{ "id": "uuid", "received": true, "duplicate": false }
```

A duplicate submission returns `201` with `duplicate: true` and the original lead id.

### Authentication

Passwords are hashed with Argon2id. The initial owner account is created only by the
`npm run auth:create-owner -w @karim/api` CLI or the owner-only `/admin/users` endpoints —
never by a public endpoint.

| Method | Path                           | Auth           | Description                                        |
| ------ | ------------------------------ | -------------- | -------------------------------------------------- |
| POST   | `/api/v1/auth/login`           | Public         | Email + password; returns an access token          |
| POST   | `/api/v1/auth/refresh`         | Refresh cookie | Rotates the session and returns a new access token |
| POST   | `/api/v1/auth/logout`          | Refresh cookie | Revokes the current refresh session                |
| GET    | `/api/v1/auth/me`              | Bearer         | Current user profile                               |
| POST   | `/api/v1/auth/change-password` | Bearer         | Change password and revoke every session           |
| GET    | `/api/v1/auth/sessions`        | Bearer         | List active sessions for the current user          |
| DELETE | `/api/v1/auth/sessions/:id`    | Bearer         | Revoke one session                                 |
| DELETE | `/api/v1/auth/sessions`        | Bearer         | Revoke every other session                         |

Login request:

```json
{ "email": "owner@example.com", "password": "a-long-password" }
```

Login/refresh response (`200`):

```json
{
  "accessToken": "jwt",
  "expiresIn": 900,
  "user": { "id": "uuid", "email": "owner@example.com", "name": "Owner", "role": "OWNER" }
}
```

Rules:

- Access tokens are short-lived (`JWT_ACCESS_TTL_SECONDS`, default 900) and carry the session id.
  Every protected request checks that session, so logout or a password change revokes access
  immediately instead of waiting for the JWT to expire.
- Refresh tokens are random 48-byte values stored only as SHA-256 hashes. Each refresh revokes the
  previous session and issues a new one. Replaying an already-replaced token revokes every session
  for that user.
- The refresh cookie is `httpOnly`, `SameSite=Strict`, `Secure` in production, and scoped to
  `/api/v1/auth`.
- Five failed logins lock the account for 15 minutes. Login is also limited to 20 requests/minute
  per IP.
- Roles are hierarchical: `VIEWER` < `EDITOR` < `ADMIN` < `OWNER`. Read endpoints require `VIEWER`;
  content and lead writes require `EDITOR`; deletes require `ADMIN`.

### Admin content

Requires a bearer access token with at least `VIEWER`. Missing or invalid tokens return
`401 UNAUTHORIZED`; insufficient roles return `403 FORBIDDEN`.

| Method | Path                                     | Description                            |
| ------ | ---------------------------------------- | -------------------------------------- |
| GET    | `/api/v1/admin/overview`                 | Counts for the dashboard               |
| GET    | `/api/v1/admin/site`                     | Full site profile                      |
| PATCH  | `/api/v1/admin/site`                     | Update the site profile                |
| GET    | `/api/v1/admin/content/projects`         | List projects, including drafts        |
| POST   | `/api/v1/admin/content/projects`         | Create a project                       |
| PATCH  | `/api/v1/admin/content/projects/:id`     | Update a project                       |
| DELETE | `/api/v1/admin/content/projects/:id`     | Soft-delete a project                  |
| GET    | `/api/v1/admin/content/services`         | List services, including drafts        |
| POST   | `/api/v1/admin/content/services`         | Create a service                       |
| PATCH  | `/api/v1/admin/content/services/:id`     | Update a service                       |
| DELETE | `/api/v1/admin/content/services/:id`     | Soft-delete a service                  |
| GET    | `/api/v1/admin/content/pricing`          | List pricing plans with features       |
| POST   | `/api/v1/admin/content/pricing`          | Create a pricing plan                  |
| PATCH  | `/api/v1/admin/content/pricing/:id`      | Update a pricing plan and its features |
| DELETE | `/api/v1/admin/content/pricing/:id`      | Soft-delete a pricing plan             |
| GET    | `/api/v1/admin/content/testimonials`     | List testimonials, including drafts    |
| POST   | `/api/v1/admin/content/testimonials`     | Create a testimonial                   |
| PATCH  | `/api/v1/admin/content/testimonials/:id` | Update a testimonial                   |
| DELETE | `/api/v1/admin/content/testimonials/:id` | Soft-delete a testimonial              |

Deletes are soft deletes (`deletedAt`); no published content is destroyed. Every content mutation
writes an activity log entry.

The site profile includes an optional `avatarUrl` — an `http(s)` URL or a site-relative path such
as `/api/v1/public/media/:id`. It is shown as the profile photo on the public home page and is
managed from `/admin/settings` → profile (uploads go through the media pipeline and are stored as
WebP).

### Admin leads

Reads require `VIEWER`; writes (`PATCH`, notes, conversion) require `EDITOR`.

| Method | Path                              | Description                                        |
| ------ | --------------------------------- | -------------------------------------------------- |
| GET    | `/api/v1/admin/leads`             | List leads with search, filters, pagination        |
| GET    | `/api/v1/admin/leads/board`       | Leads grouped into pipeline columns                |
| GET    | `/api/v1/admin/leads/metrics`     | Totals, open/won counts, rates, follow-up buckets  |
| GET    | `/api/v1/admin/leads/assignees`   | Users that can own leads                           |
| GET    | `/api/v1/admin/leads/:id`         | Lead detail with notes and activity timeline       |
| PATCH  | `/api/v1/admin/leads/:id`         | Update status, source, owner, or follow-up         |
| PATCH  | `/api/v1/admin/leads/:id/status`  | Update pipeline status only                        |
| POST   | `/api/v1/admin/leads/:id/notes`   | Add an internal note                               |
| POST   | `/api/v1/admin/leads/:id/convert` | Convert the lead, or merge into an existing client |

List query: `?search=text&source=WEBSITE&assignedToId=<uuid|unassigned>&followUp=overdue|today|upcoming|none&status=NEW&page=1&pageSize=20`.
`pageSize` is capped at 100. Follow-up buckets use UTC day boundaries.

Response:

```json
{
  "items": [],
  "page": 1,
  "pageSize": 20,
  "total": 3,
  "totalPages": 1
}
```

Lead statuses: `NEW`, `CONTACTED`, `QUALIFIED`, `WON`, `LOST`. Sources:
`WEBSITE`, `REFERRAL`, `SOCIAL`, `EMAIL`, `PHONE`, `OTHER`.

`GET /admin/leads/:id` returns the lead plus `notes[]` and a merged `timeline[]`. `PATCH` returns the
same detail shape so the drawer can refresh in one request.

Conversion body:

```json
{ "mergeIntoClientId": "optional-existing-client-uuid" }
```

- Success (`201`) returns `{ lead, client, merged }`; the lead becomes `WON`, `convertedAt` is set,
  and the client is created or linked.
- `409` with `details.reason = "duplicate_email"` includes `details.client` (the existing client) so
  the UI can offer a merge. Retry with `mergeIntoClientId` to link the lead instead of creating a
  duplicate.
- `409` with `details.reason = "already_converted"` means the lead already has a client.

Status changes, assignment changes, follow-up updates, notes, conversions, and merges write activity
log entries. Leads are never hard-deleted from the API.

### Admin clients

Reads require `VIEWER`; profile/contact/note writes require `EDITOR`; deletes require `ADMIN`.

| Method | Path                                            | Description                              |
| ------ | ----------------------------------------------- | ---------------------------------------- |
| GET    | `/api/v1/admin/clients`                         | List clients with search/status/paging   |
| POST   | `/api/v1/admin/clients`                         | Create a client                          |
| GET    | `/api/v1/admin/clients/:id`                     | Client detail with contacts and timeline |
| PATCH  | `/api/v1/admin/clients/:id`                     | Update profile and status                |
| DELETE | `/api/v1/admin/clients/:id`                     | Soft-delete (archive) a client           |
| POST   | `/api/v1/admin/clients/:id/contacts`            | Add a contact                            |
| PATCH  | `/api/v1/admin/clients/:id/contacts/:contactId` | Update a contact                         |
| DELETE | `/api/v1/admin/clients/:id/contacts/:contactId` | Remove a contact                         |
| POST   | `/api/v1/admin/clients/:id/notes`               | Add an internal note                     |

Client statuses: `ACTIVE`, `ON_HOLD`, `ARCHIVED`. Emails are unique (case-insensitive); creating or
updating to a duplicate returns `409 CONFLICT`. Exactly one contact can be primary; setting a new
primary clears the flag on the others. Client detail includes `contacts`, `notes`, `leads` (linked
requests), and `timeline`. Clients are soft-deleted, and every mutation writes an activity log entry.

### Admin proposals

Reads require `VIEWER`; create/update/send/reject/convert require `EDITOR`; deleting requires `ADMIN`.

| Method | Path                                  | Description                                      |
| ------ | ------------------------------------- | ------------------------------------------------ |
| GET    | `/api/v1/admin/proposals`             | List with status/client/search filters, paging   |
| POST   | `/api/v1/admin/proposals`             | Create a draft; totals are computed server-side  |
| GET    | `/api/v1/admin/proposals/:id`         | Detail with items, client, project, timeline     |
| PATCH  | `/api/v1/admin/proposals/:id`         | Edit a draft and recompute totals                |
| POST   | `/api/v1/admin/proposals/:id/send`    | Mark sent and rotate the public link             |
| POST   | `/api/v1/admin/proposals/:id/reject`  | Reject a sent proposal                           |
| POST   | `/api/v1/admin/proposals/:id/convert` | Create the delivery project from an accepted one |
| DELETE | `/api/v1/admin/proposals/:id`         | Soft-delete (not allowed once accepted)          |

List query: `?status=SENT&clientId=<uuid>&search=text&page=1&pageSize=20`.

Create/update body (update omits `clientId`, which is immutable):

```json
{
  "clientId": "uuid",
  "leadId": "optional-uuid",
  "titleAr": "…",
  "titleEn": "…",
  "summaryAr": "…",
  "summaryEn": "…",
  "termsAr": "…",
  "termsEn": "…",
  "currency": "EGP",
  "discountMinor": 500000,
  "taxRateBps": 1400,
  "validUntil": "2026-12-15T23:59:59.000Z",
  "items": [
    {
      "descriptionAr": "…",
      "descriptionEn": "…",
      "quantity": 2,
      "unitPriceMinor": 1500050,
      "sortOrder": 1
    }
  ]
}
```

- Statuses: `DRAFT`, `SENT`, `ACCEPTED`, `REJECTED`, `EXPIRED`.
- Numbers come from the database sequence: `PR-2026-0001`, incremented per calendar year.
- Only `DRAFT` proposals accept edits (`409` otherwise). Items are limited to 50 and quantities to
  100,000.
- Totals are never accepted from the client: `subtotalMinor` = Σ(`unitPriceMinor` × `quantity`),
  `taxMinor = (taxableMinor × taxRateBps + 5000) / 10000` with integer division, and
  `totalMinor = taxableMinor + taxMinor`. A discount above the subtotal returns `400`.
- `validUntil` in the send body (optional) sets both the public-link expiry and the proposal validity.
- `POST /send` returns `{ proposal, publicUrl }`; the plain token exists only in that response. Sending
  a `DRAFT` or `SENT` proposal rotates the token and extends the link expiry.
- Re-sent proposals keep the same number and items; only `SENT` proposals can be rejected.
- `POST /convert` returns the created delivery project. It requires `ACCEPTED` and returns `409` when
  a project already exists for the proposal.
- Every mutation writes an `ActivityLog` entry, surfaced as `timeline[]` on the detail response.

### Public proposals

No authentication. Access is granted solely by the opaque token in the link.

| Method | Path                                     | Rate limit |
| ------ | ---------------------------------------- | ---------- |
| GET    | `/api/v1/public/proposals/:token`        | 30/min/IP  |
| POST   | `/api/v1/public/proposals/:token/accept` | 10/min/IP  |

- Tokens are 256-bit random values; only their SHA-256 hash is stored. Tokens shorter than 20
  characters or unknown hashes return `404`.
- A `SENT` proposal whose `validUntil` or link expiry has passed is flipped to `EXPIRED` and returns
  `410 Gone`; `REJECTED`/`EXPIRED` proposals also return `410`. `DRAFT` links are never public and
  return `404`.
- Accepting requires `{ "acceptedByName": "Full name" }` (2–160 characters). Accepting a `SENT`
  proposal returns `201`/`200` with the accepted proposal and is idempotent for repeat calls.
- Accepting anything other than `SENT` (except an already accepted record) returns `409`.
- The public payload contains the document data only: number, titles, summaries, terms, currency,
  item lines, computed totals, validity/sent dates, client display name, company, status, and
  acceptance metadata. It never exposes client contact details, internal notes, or actor identities.

### Admin delivery projects

Reads require `VIEWER`; writes require `EDITOR`; archive, milestone removal, and file removal require
`ADMIN`.

| Method | Path                                                          | Description                             |
| ------ | ------------------------------------------------------------- | --------------------------------------- |
| GET    | `/api/v1/admin/delivery-projects`                             | List with status/client/search          |
| GET    | `/api/v1/admin/delivery-projects/:id`                         | Detail with milestones, files, timeline |
| PATCH  | `/api/v1/admin/delivery-projects/:id`                         | Update names, status, budget, dates     |
| DELETE | `/api/v1/admin/delivery-projects/:id`                         | Archive (soft delete)                   |
| POST   | `/api/v1/admin/delivery-projects/:id/milestones`              | Add a milestone                         |
| PATCH  | `/api/v1/admin/delivery-projects/:id/milestones/:milestoneId` | Update a milestone                      |
| DELETE | `/api/v1/admin/delivery-projects/:id/milestones/:milestoneId` | Remove a milestone                      |
| POST   | `/api/v1/admin/delivery-projects/:id/files`                   | Attach an external link                 |
| DELETE | `/api/v1/admin/delivery-projects/:id/files/:fileId`           | Remove a file link                      |

- Delivery statuses: `PLANNED`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `CANCELLED`. Milestone statuses:
  `PENDING`, `IN_PROGRESS`, `COMPLETED`.
- Codes are allocated as `PRJ-YYYY-####` when a proposal is converted. Projects hold bilingual names
  and descriptions, optional integer `budgetMinor`, currency, start/due dates, and the source
  proposal.
- Completed milestones drive the progress percentage shown in the admin UI; there is no separate
  progress field to drift out of sync.
- Archiving sets `deletedAt`; records are never hard-deleted. Milestone removal and file removal are
  recorded in the audit trail.

### Admin invoices

Reads require `VIEWER`; create, update, issue, void, and transactions require `EDITOR`; deleting a
draft requires `ADMIN`.

| Method | Path                                      | Description                                       |
| ------ | ----------------------------------------- | ------------------------------------------------- |
| GET    | `/api/v1/admin/invoices`                  | List with status/client/search filters, paging    |
| POST   | `/api/v1/admin/invoices`                  | Create a draft; totals are computed server-side   |
| GET    | `/api/v1/admin/invoices/:id`              | Detail with items, ledger, balance, and timeline  |
| PATCH  | `/api/v1/admin/invoices/:id`              | Edit a draft and recompute totals                 |
| POST   | `/api/v1/admin/invoices/:id/issue`        | Issue a draft so it can receive payments          |
| POST   | `/api/v1/admin/invoices/:id/void`         | Void without deleting ledger entries              |
| POST   | `/api/v1/admin/invoices/:id/transactions` | Record a payment, refund, reversal, or adjustment |
| DELETE | `/api/v1/admin/invoices/:id`              | Soft-delete a draft                               |

List query: `?status=PARTIALLY_PAID&clientId=<uuid>&search=text&page=1&pageSize=20`.

Create/update body (update omits `clientId`, which is immutable):

```json
{
  "clientId": "uuid",
  "titleAr": "…",
  "titleEn": "…",
  "notesAr": "…",
  "notesEn": "…",
  "currency": "EGP",
  "discountMinor": 50000,
  "taxRateBps": 1400,
  "issueDate": "2026-11-14T00:00:00.000Z",
  "dueDate": "2026-11-28T00:00:00.000Z",
  "items": [
    {
      "descriptionAr": "…",
      "descriptionEn": "…",
      "quantity": 1,
      "unitPriceMinor": 1_600_000,
      "sortOrder": 0
    }
  ]
}
```

- Statuses: `DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `VOID`. Numbers come from the
  database sequence as `INV-2026-0001`, incremented per calendar year.
- Totals are never accepted from the client: `subtotalMinor` = Σ(`unitPriceMinor` × `quantity`),
  `taxMinor = (taxableMinor × taxRateBps + 5000) / 10000` with integer division, and
  `totalMinor = taxableMinor + taxMinor`. A discount above the subtotal returns `400`.
- Only `DRAFT` invoices accept edits and only `DRAFT` invoices can be issued (`409` otherwise).
  `DRAFT` and `VOID` invoices reject transactions (`409`).
- `issueDate` is stamped on issue when omitted; `dueDate` cannot precede `issueDate`. Issuing an
  invoice whose due date has already passed returns `OVERDUE` and records both `invoice.issued` and
  `invoice.overdue` in the timeline.
- Listing or reading invoices re-evaluates stale `ISSUED`/`PARTIALLY_PAID` records and moves them to
  `OVERDUE` with an `invoice.overdue` entry.
- `balanceMinor` is `totalMinor − paidMinor`, except for `VOID` invoices, whose reported balance is
  always `0` while the historical paid amount stays visible.

Transaction body:

```json
{
  "type": "PAYMENT",
  "method": "BANK_TRANSFER",
  "amountMinor": 500_000,
  "occurredAt": "2026-11-14T12:00:00.000Z",
  "reference": "TRF-1001",
  "note": "First instalment",
  "reversesTransactionId": "uuid (reversals only)"
}
```

- Types: `PAYMENT`, `REFUND`, `REVERSAL`, `ADJUSTMENT`. Methods: `CASH`, `BANK_TRANSFER`, `CARD`,
  `WALLET`, `OTHER` (optional for adjustments).
- Amounts are signed on the ledger: payments positive, refunds and reversals negative, adjustments
  either. `amountMinor` cannot be zero. Payments, refunds, and reversals send a positive amount and
  the server applies the sign; adjustments send the signed value they want recorded.
- A payment above the remaining balance returns `400`; paying an already fully paid invoice returns
  `409`; a refund or negative adjustment that would drive the paid total below zero returns `400`.
- A reversal requires `reversesTransactionId` pointing at an unreversed `PAYMENT` on the same
  invoice; the reversal amount mirrors that payment. Reversing twice returns `409`.
- `Idempotency-Key` is optional and must be 8–120 characters. A replay with the same key returns the
  current invoice without creating another transaction; reusing a key on a different invoice returns
  `409`. The key is stored on the `Transaction` row.
- Payments, refunds, reversals, and adjustments write `invoice.payment_recorded`,
  `invoice.refund_recorded`, `invoice.reversal_recorded`, or `invoice.adjustment_recorded`.

### Admin expenses

Reads require `VIEWER`; writes require `EDITOR`; deletion requires `ADMIN`.

| Method | Path                                    | Description                                  |
| ------ | --------------------------------------- | -------------------------------------------- |
| GET    | `/api/v1/admin/expenses/categories`     | List categories, including inactive ones     |
| POST   | `/api/v1/admin/expenses/categories`     | Create a category                            |
| PATCH  | `/api/v1/admin/expenses/categories/:id` | Rename, recolour, activate, or deactivate    |
| DELETE | `/api/v1/admin/expenses/categories/:id` | Soft-delete a category                       |
| GET    | `/api/v1/admin/expenses`                | List with date, category, and search filters |
| POST   | `/api/v1/admin/expenses`                | Record an expense                            |
| PATCH  | `/api/v1/admin/expenses/:id`            | Update an expense                            |
| DELETE | `/api/v1/admin/expenses/:id`            | Soft-delete an expense                       |

- Expense list query: `?categoryId=<uuid>&search=text&from=2026-11-01&to=2026-11-30&page=1&pageSize=20`.
  The response adds `totalMinor` for the filtered set.
- Expense body: optional `categoryId`, required `description` (1–300), optional `vendor`, required
  positive `amountMinor`, optional `currency` (default `EGP`), required `incurredAt`, optional
  `notes`.
- Category body: required Arabic/English names (1–120), optional hex `color`, and `isActive` on
  update. Deleting a category detaches it from existing expenses (`SetNull`) instead of removing
  history.

### Admin finance reports

Reads require `VIEWER`.

| Method | Path                            | Query        | Description                                      |
| ------ | ------------------------------- | ------------ | ------------------------------------------------ |
| GET    | `/api/v1/admin/finance/summary` | `from`, `to` | Collected, outstanding, overdue, expenses, net   |
| GET    | `/api/v1/admin/finance/monthly` | `year`       | Twelve monthly buckets of collected and expenses |

- `from` defaults to the first day of the current month and `to` to now; invalid or inverted ranges
  return `400`. `year` defaults to the current year and must be between 2000 and 2100.
- `collectedMinor` sums the signed transaction ledger inside the range, so refunds and reversals
  reduce it. `outstandingMinor` and `overdueMinor` are point-in-time balances of live, non-draft,
  non-void invoices, independent of the selected range.
- `expensesMinor` sums non-deleted expenses incurred inside the range; `netMinor` is
  `collectedMinor − expensesMinor`.
- Monthly buckets are `{ month, collectedMinor, expensesMinor, netMinor }` for all twelve months of
  the requested year, labelled `YYYY-MM`.

### Admin tasks

Reads require `VIEWER`; create and update require `EDITOR`; deletion requires `ADMIN`.

| Method | Path                            | Description                                      |
| ------ | ------------------------------- | ------------------------------------------------ |
| GET    | `/api/v1/admin/tasks`           | List tasks with filters, search, and pagination  |
| GET    | `/api/v1/admin/tasks/board`     | Five status columns plus live metrics            |
| GET    | `/api/v1/admin/tasks/metrics`   | Open, due-today, overdue, and completed counters |
| GET    | `/api/v1/admin/tasks/reminders` | Tasks whose in-app reminder time has arrived     |
| GET    | `/api/v1/admin/tasks/:id`       | Read one task with its audit timeline            |
| POST   | `/api/v1/admin/tasks`           | Create a task                                    |
| PATCH  | `/api/v1/admin/tasks/:id`       | Update a task or move it between board columns   |
| DELETE | `/api/v1/admin/tasks/:id`       | Soft-delete a task                               |

- List query: `?status=TODO&priority=HIGH&assigneeId=<uuid>&clientId=<uuid>&projectId=<uuid>&leadId=<uuid>&due=today|overdue|week&search=text&page=1&pageSize=20`.
  `due` is ignored when an explicit `status` is supplied. `overdue` also restricts results to the
  open statuses `TODO`, `IN_PROGRESS`, and `BLOCKED`.
- Task body: required Arabic/English titles (2–200), optional descriptions (≤5000), `status`,
  `priority`, `dueAt`, `reminderAt`, `completedAt`, `assigneeId`, `clientId`, `projectId`, `leadId`,
  and `sortOrder`.
- Statuses: `TODO`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `CANCELLED`. Priorities: `LOW`, `MEDIUM`,
  `HIGH`, `URGENT`.
- `completedAt` is set automatically when a task enters `DONE` and cleared when it leaves `DONE`;
  an explicit `completedAt` is honoured on create and on status changes.
- Moving a task to another status assigns the next `sortOrder` in the target column. Moving within a
  column passes `sortOrder` explicitly.
- Linked records must exist and be live: clients and delivery projects must not be soft-deleted, and
  the assignee must be an active user. Unknown links return `400`.
- Board response: `columns` in fixed order (`TODO`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `CANCELLED`)
  with `total` and up to 50 `items`, plus `metrics`, `scanned`, `limitPerColumn`, and `generatedAt`.
- Metrics: `open` (not `DONE`/`CANCELLED`), `today` (open and due inside the local day), `overdue`
  (open and due before today), `doneThisWeek` (completed in the last seven days), `cancelled`,
  and `total`.
- Reminders return at most 20 open tasks with `reminderAt <= now`, ordered oldest first. Reminders
  are in-app only; no email or push delivery exists.
- Every write records `task.created`, `task.updated`, `task.status_changed`, or `task.deleted` in the
  activity timeline.

### Admin calendar

Reads require `VIEWER`; create and update require `EDITOR`; deletion requires `ADMIN`.

| Method | Path                         | Description                                        |
| ------ | ---------------------------- | -------------------------------------------------- |
| GET    | `/api/v1/admin/calendar`     | Events and task deadlines overlapping a date range |
| POST   | `/api/v1/admin/calendar`     | Create a calendar event                            |
| PATCH  | `/api/v1/admin/calendar/:id` | Update a calendar event                            |
| DELETE | `/api/v1/admin/calendar/:id` | Soft-delete a calendar event                       |

- Range query: `?from=<ISO>&to=<ISO>`. `from` defaults to the start of today and `to` to the end of
  the current month; an inverted range or one longer than 370 days returns `400`.
- Events overlap the range when they start inside it, end inside it, or span it. Tasks are returned
  when `dueAt` falls inside the range and the status is not `CANCELLED`.
- Response: `{ from, to, events, tasks }`. Events include client/project summaries and are ordered
  all-day first, then by start time; tasks are ordered by due time.
- Event body: required Arabic/English titles (2–200), optional descriptions (≤5000), `type`
  (default `MEETING`), required `startsAt`, optional `endsAt`, `allDay`, `location` (≤200),
  `clientId`, and `projectId`. `endsAt` cannot be before `startsAt` (`400`).
- Types: `MEETING`, `CALL`, `DEADLINE`, `REMINDER`, `OTHER`.
- Writes record `calendar_event.created`, `calendar_event.updated`, or `calendar_event.deleted` in
  the activity timeline.

### Public blog

Only `PUBLISHED`, non-deleted articles are exposed. Scheduled articles become public through a lazy
sweep that runs at the start of blog reads; there is no background worker, so a due article appears on
the next request after its scheduled time.

| Method | Path                                     | Description                                 |
| ------ | ---------------------------------------- | ------------------------------------------- |
| GET    | `/api/v1/public/articles`                | List published articles                     |
| GET    | `/api/v1/public/articles/:slug`          | Read one published article                  |
| GET    | `/api/v1/public/articles/preview/:token` | Read a draft through a preview token        |
| GET    | `/api/v1/public/article-categories`      | Active categories with published counts     |
| GET    | `/api/v1/public/article-tags`            | Tags used by at least one published article |

- List query: `?category=<slug>&tag=<slug>&search=text&featured=true&page=1&pageSize=9`. `pageSize`
  defaults to 9 and is capped at 24. Results are ordered featured first, then newest publication.
- Cards include the category, tags, cover, reading time, and publication date. Responses never include
  drafts, scheduled, or archived rows.
- Detail returns bilingual fields, rendered content (`contentHtmlAr`, `contentHtmlEn`), resolved SEO
  fields, and the author name. Markdown is rendered and sanitised on the server (markdown-it with raw
  HTML disabled, then an allowlist); external links receive `target="_blank"` and
  `rel="noopener noreferrer"`. Content headings are shifted down one level (`h1` → `h2`, …), so the
  article title stays the page's only `h1`.
- Preview tokens are 32 random bytes encoded as base64url. Only their SHA-256 hash is stored. The
  default lifetime is 72 hours and the maximum is 168. Creating a token revokes every earlier token
  for the same article. Unknown, expired, or revoked tokens return `404`; valid previews add
  `preview: true` and the current `status` to the payload.

### Admin blog

Reads require `VIEWER`; create, update, preview, publish, schedule, unpublish, archive, restore, and
preview-token creation require `EDITOR`; deletion requires `ADMIN`.

| Method | Path                                                       | Description                                      |
| ------ | ---------------------------------------------------------- | ------------------------------------------------ |
| GET    | `/api/v1/admin/articles`                                   | List articles in every workflow state            |
| POST   | `/api/v1/admin/articles`                                   | Create a draft                                   |
| POST   | `/api/v1/admin/articles/preview`                           | Render sanitised HTML for the editor preview     |
| GET    | `/api/v1/admin/articles/:id`                               | Read one article with content and tags           |
| PATCH  | `/api/v1/admin/articles/:id`                               | Update an article                                |
| DELETE | `/api/v1/admin/articles/:id`                               | Soft-delete and revoke preview links             |
| POST   | `/api/v1/admin/articles/:id/publish`                       | Publish immediately                              |
| POST   | `/api/v1/admin/articles/:id/schedule`                      | Schedule a future publication                    |
| POST   | `/api/v1/admin/articles/:id/unpublish`                     | Return a published or scheduled article to draft |
| POST   | `/api/v1/admin/articles/:id/archive`                       | Archive an article                               |
| GET    | `/api/v1/admin/articles/:id/revisions`                     | List the 50 most recent content revisions        |
| POST   | `/api/v1/admin/articles/:id/revisions/:revisionId/restore` | Restore a snapshot as a new draft                |
| POST   | `/api/v1/admin/articles/:id/preview-token`                 | Create a short-lived preview link                |

- List query: `?status=DRAFT|SCHEDULED|PUBLISHED|ARCHIVED&categoryId=<uuid>&tagId=<uuid>&search=text&sort=updated|published|title&page=1&pageSize=20`.
  `pageSize` is capped at 50. Each row carries `hasContent` (both language bodies present) and
  `revisionCount`.
- Body: required Arabic and English titles (2–200), optional excerpts (≤1000), Markdown content
  (≤120,000 per language), `featured`, `categoryId`, `coverMediaId`, up to 30 `tagIds`, bilingual SEO
  titles (≤200) and descriptions (≤320), and `authorId`. `slug` is optional; when omitted it is
  generated from the English title. Slugs must match `^[a-z0-9]+(?:-[a-z0-9]+)*$` and are unique
  (`409` on collision).
- Publishing requires both titles and both content bodies (`400` otherwise). Scheduling requires a
  valid future ISO timestamp. Scheduled rows become `PUBLISHED` lazily, with `publishedAt` set to the
  scheduled instant.
- Unpublishing is allowed only from `PUBLISHED` or `SCHEDULED`, and returns the article to `DRAFT`
  with `publishedAt` and `scheduledFor` cleared. Archiving is allowed from any state.
- Every create, update, status change, and restore appends a full content snapshot to
  `ArticleRevision`. Restoring a snapshot creates a new `DRAFT` revision; history is never rewritten.
- Preview-token body: optional `expiresInHours` (1–168, default 72). Response:
  `{ token, expiresAt, path }`, where `path` is `/blog/preview/:token`.
- All writes record an `article.*` action in the activity log.

### Admin blog taxonomy

Reads require `VIEWER`; writes require `EDITOR`; deletion requires `ADMIN`.

| Method | Path                                | Description                       |
| ------ | ----------------------------------- | --------------------------------- |
| GET    | `/api/v1/admin/blog/categories`     | List categories with usage counts |
| POST   | `/api/v1/admin/blog/categories`     | Create a category                 |
| PATCH  | `/api/v1/admin/blog/categories/:id` | Update a category                 |
| DELETE | `/api/v1/admin/blog/categories/:id` | Soft-delete an unused category    |
| GET    | `/api/v1/admin/blog/tags`           | List tags with usage counts       |
| POST   | `/api/v1/admin/blog/tags`           | Create a tag                      |
| PATCH  | `/api/v1/admin/blog/tags/:id`       | Update a tag                      |
| DELETE | `/api/v1/admin/blog/tags/:id`       | Delete an unused tag              |

- Category fields: required `slug` and Arabic/English names, optional bilingual descriptions,
  `sortOrder`, and `isActive`. Tag fields: required `slug` and Arabic/English names.
- Slugs are unique across live rows (`409` on collision). Category and tag deletion is refused with
  `409` while a live article still uses them: categories are soft-deleted, tags are hard-deleted once
  unused.
- Category listings return `articleCount` and `publishedCount`; tag listings return `articleCount`.
- Every change records `article_category.*` or `tag.*` in the activity log.

### Admin media

Reads require `VIEWER`; upload and metadata updates require `EDITOR`; deletion requires `ADMIN`.

| Method | Path                      | Description                                 |
| ------ | ------------------------- | ------------------------------------------- |
| GET    | `/api/v1/admin/media`     | List images with usage counts               |
| POST   | `/api/v1/admin/media`     | Upload and re-encode an image as WebP       |
| PATCH  | `/api/v1/admin/media/:id` | Update Arabic/English alt text and captions |
| DELETE | `/api/v1/admin/media/:id` | Soft-delete an image that is not a cover    |

- List query: `?search=text&page=1&pageSize=24`. `pageSize` is capped at 60. Search matches the
  original file name and both alt texts. Rows include `url` (`/api/v1/public/media/:id`) and
  `usageCount` (live articles using the image as their cover).
- Upload is `multipart/form-data` with a single `file`. Limits: 8 MB, 50 megapixels, and JPEG, PNG,
  WebP, or AVIF only (magic-byte sniffing, not the declared MIME type). Every upload is auto-rotated,
  resized to fit inside 2000×2000, re-encoded as WebP (quality 82), stripped of metadata, and hashed
  with SHA-256.
- Metadata updates accept `altAr`, `altEn`, `captionAr`, and `captionEn` (≤300 each).
- Deletion is a soft delete. It is refused with `409` while the image is the cover of one or more
  live articles; replace the cover first. Files stay on disk for the retention window.
- Upload, metadata changes, and deletion record `media.*` in the activity log.

### Public media

| Method | Path                       | Description          |
| ------ | -------------------------- | -------------------- |
| GET    | `/api/v1/public/media/:id` | Serve a stored image |

- Responses use `Content-Type: image/webp`, `Cache-Control: public, max-age=31536000, immutable`,
  and a strong `ETag` derived from the SHA-256 checksum.
- Soft-deleted images return `404`.

### Admin notifications

Reads require `VIEWER` and are always scoped to the signed-in user; there is no endpoint to read or
mutate another user's inbox.

| Method | Path                                       | Description                           |
| ------ | ------------------------------------------ | ------------------------------------- |
| GET    | `/api/v1/admin/notifications`              | List the current user's notifications |
| GET    | `/api/v1/admin/notifications/unread-count` | Unread count for the current user     |
| POST   | `/api/v1/admin/notifications/:id/read`     | Mark one notification as read         |
| POST   | `/api/v1/admin/notifications/read-all`     | Mark every notification as read       |

- List query: `?unread=true&page=1&pageSize=20`. `pageSize` defaults to 20 and is capped at 50. The
  response is `{ items, total, unread, page, pageSize, totalPages }`, newest first.
- Each item carries `type` (`LEAD_CREATED`, `LEAD_CONVERTED`, `PROPOSAL_SENT`, `PROPOSAL_ACCEPTED`,
  `PROPOSAL_REJECTED`, `INVOICE_ISSUED`, `INVOICE_PAID`, `INVOICE_OVERDUE`, `TASK_REMINDER`,
  `ARTICLE_PUBLISHED`), bilingual `titleAr`/`titleEn` and `bodyAr`/`bodyEn`, an optional `link` to an
  admin page, JSON `metadata`, `readAt`, and `createdAt`.
- `POST /:id/read` returns `{ notification, unread }`. Marking a row that belongs to another user
  returns `404`, because the update is scoped by `user_id`.
- `POST /read-all` returns `{ updated, unread: 0 }`.
- Rows are created by server-side business hooks (public lead created, lead converted, proposal
  accepted, invoice fully paid), not by client calls. The fan-out targets every active, non-deleted
  user and never blocks or rolls back the triggering business action.

### Admin activity

Reads require `VIEWER`.

| Method | Path                            | Description                                   |
| ------ | ------------------------------- | --------------------------------------------- |
| GET    | `/api/v1/admin/activity`        | Paginated audit trail with filters and facets |
| GET    | `/api/v1/admin/activity/export` | Filtered audit trail as a CSV download        |

- Query: `?actorId=&action=&entityType=&search=&from=&to=&page=1&pageSize=25`. `pageSize` defaults
  to 25 and is capped at 100. `search` matches action, entity type, and entity id (case-insensitive).
  `from` and `to` are ISO date-times.
- The response is `{ items, total, page, pageSize, totalPages, filters }`. `filters` contains the
  distinct `actions`, distinct `entityTypes`, and active `actors` (`id`, `name`, `email`) for the
  filter controls.
- Rows are ordered newest first and include the actor (`id`, `name`, `email`), `action`,
  `entityType`, `entityId`, `ipAddress`, `metadata`, and `createdAt`.
- `export` accepts the same filters, is capped at 5,000 rows, and streams `text/csv; charset=utf-8`
  with an attachment filename and a UTF-8 BOM. Columns: `id`, `created_at`, `actor_name`,
  `actor_email`, `action`, `entity_type`, `entity_id`, `ip_address`, `metadata`.

### Admin analytics

Reads require `VIEWER`.

| Method | Path                             | Description                           |
| ------ | -------------------------------- | ------------------------------------- |
| GET    | `/api/v1/admin/analytics`        | Cross-module summary and daily series |
| GET    | `/api/v1/admin/analytics/export` | Summary and series as a CSV download  |

- Query: `?from=ISO&to=ISO`. `from` defaults to the first day of the current UTC month and `to` to
  now. Invalid or inverted dates and ranges longer than 366 days return `400`.
- The response contains `range`, `currency` (always `EGP`), and:
  - `leads`: `total`, `new`, `contacted`, `qualified`, `won`, `lost`, `open`, `conversionRate`
    (percentage, one decimal), and `bySource` (`source`, `count`, descending).
  - `finance`: `collectedMinor`, `expensesMinor`, `netMinor`, `outstandingMinor`, `overdueMinor`
    (integer minor units as strings), `invoices`, `openInvoices`, `overdueInvoices`,
    `transactionsCount`, `expensesCount`.
  - `delivery`: `total`, `active` (active + on hold), `completed`.
  - `tasks`: `open`, `overdue`, `completedInRange`.
  - `content`: `articles`, `published`, `drafts`, `scheduled`, `publishedInRange`, `media`.
  - `series`: one row per calendar day with `date`, `leads`, `collectedMinor`, and `expensesMinor`.
- `export` accepts the same range and streams a `section,metric,value` CSV with the summary rows and
  one `series` row per day (`date`, then `leads,collectedMinor,expensesMinor`). It uses the same
  UTF-8 BOM and attachment headers as the activity export.

### Admin settings

Reads require `VIEWER`; `PATCH` requires `EDITOR`.

| Method | Path                     | Description                              |
| ------ | ------------------------ | ---------------------------------------- |
| GET    | `/api/v1/admin/settings` | Read SEO and finance defaults            |
| PATCH  | `/api/v1/admin/settings` | Merge and persist SEO and finance values |

- The response is `{ seo, finance, updatedAt: { seo, finance } }`. Missing rows or partial JSON fall
  back to the built-in defaults (EGP, 14% tax, 14-day payment terms, 14-day proposal validity,
  `INV`/`PROP` prefixes, January fiscal start).
- `PATCH` accepts optional `seo` and `finance` objects. Provided keys merge over the current values;
  omitted keys are preserved. At least one section is expected.
- SEO fields: `defaultTitleAr`, `defaultTitleEn` (≤120), `defaultDescriptionAr`,
  `defaultDescriptionEn` (≤320), `ogImageUrl` (absolute URL, ≤500), `twitterHandle` (`@?handle`,
  ≤15).
- Finance fields: `currency` (ISO 4217, 3 uppercase letters), `taxRateBps` (0–10,000),
  `paymentTermsDays` (0–365), `proposalValidityDays` (1–365), `invoicePrefix` and `proposalPrefix`
  (2–10 uppercase letters), `fiscalYearStartMonth` (1–12).
- Every successful update writes a `settings.updated` activity entry with the changed sections.
- Values are stored as the JSON rows `seo.defaults` and `finance.defaults` in the `settings` table.

### Admin users

All endpoints require `OWNER`. Accounts are created either here or via the
`auth:create-owner` CLI — never by a public endpoint.

| Method | Path                                     | Description                                        |
| ------ | ---------------------------------------- | -------------------------------------------------- |
| GET    | `/api/v1/admin/users`                    | List non-deleted users                             |
| POST   | `/api/v1/admin/users`                    | Create a user with an initial password (≥12 chars) |
| PATCH  | `/api/v1/admin/users/:id`                | Update name, role, or `isActive`                   |
| DELETE | `/api/v1/admin/users/:id`                | Soft-delete and revoke all sessions                |
| POST   | `/api/v1/admin/users/:id/reset-password` | Set a new password and revoke all sessions         |

- Deactivating, deleting, or demoting a user revokes their refresh sessions immediately.
- Guards: an owner cannot change their own role, deactivate or delete their own account, and the
  last active `OWNER` cannot lose owner status.
- Every mutation writes a `user.*` activity entry (`user.created`, `user.updated`,
  `user.deleted`, `user.password_reset`).

### Public settings

| Method | Path                      | Description                         |
| ------ | ------------------------- | ----------------------------------- |
| GET    | `/api/v1/public/settings` | Site-wide SEO defaults for metadata |

- Returns `{ seo }` only. Finance defaults are never exposed publicly.
- Used by the web app as a fallback for page titles, descriptions, Open Graph images, and Twitter
  handles when a page has no specific metadata.

## 4. Conventions

### Resource naming

- Plural nouns: `/projects`, `/leads`, `/invoices`.
- Public read-only resources: `/api/v1/public/*`.
- Authenticated management resources: `/api/v1/admin/*`.
- Authentication: `/api/v1/auth/*`.
- Nested resources only when ownership is intrinsic; otherwise use filters.

### Pagination

Query parameters: `?page=1&pageSize=20`.

Defaults: `page=1`, `pageSize=20`, maximum `pageSize=100`. Collections return pagination metadata
inside `data` (`items`, `page`, `pageSize`, `total`, `totalPages`).

### Filtering and sorting

- Filters are explicit query parameters (`status`, `search`, `featured`).
- Future sortable collections use `sort=field` and `sort=-field` for descending.
- Only whitelisted sortable fields are accepted; invalid fields return `400 BAD_REQUEST`.

### Money

- Stored and transported as integer minor units (`BigInt` in PostgreSQL, serialized as a string in
  JSON to avoid precision loss).
- `priceMinor: null` means "custom pricing".
- Currency is an ISO 4217 code; the platform defaults to `EGP`.
- No floating-point money anywhere in the stack.

### HTTP semantics

| Status | Meaning                                                         |
| ------ | --------------------------------------------------------------- |
| 200    | Success                                                         |
| 201    | Resource created                                                |
| 204    | No content (used sparingly; most mutations return the resource) |
| 400    | Validation or malformed request                                 |
| 401    | Missing/invalid authentication                                  |
| 403    | Authenticated but not authorized                                |
| 404    | Resource not found                                              |
| 409    | Conflict (duplicate email, invalid state transition)            |
| 410    | Gone (expired or revoked public proposal link)                  |
| 422    | Business rule violation                                         |
| 429    | Rate limited                                                    |
| 503    | Dependency unavailable                                          |

### Caching

- Every `/api/v1/admin/*` response sets `Cache-Control: no-store`. Admin payloads are user-specific and
  must never be reused by the browser or a shared cache.
- Public content responses may be cached briefly by clients; the API does not set a shared cache.
- Stored media is immutable and is served with `Cache-Control: public, max-age=31536000, immutable`
  plus a checksum `ETag`.

### Rate limits

- Global default: 100 requests per minute per client.
- Public project requests: 5 requests per minute per client.
- Public proposal view: 30 requests per minute per client; public acceptance: 10 requests per minute.
- Login: 20 requests per minute per client, plus a 5-attempt account lockout for 15 minutes.
- Refresh: 30 requests per minute per client.
- Health endpoints: exempt from the stricter limits (global limit still applies).

## 5. Route map status

Every route planned through Phase 9 is implemented and documented above. There are no pending
placeholder routes. New endpoints are added with their module and documented in section 3 before
release.

## 6. Security headers

The API uses Helmet, removes the `X-Powered-By` header, restricts CORS to configured origins, and
uses a global request throttle. State-changing requests that carry an `Origin` header are rejected
unless the origin is allowlisted. Refresh tokens use httpOnly cookies; access tokens are bearer
tokens kept in memory by the client. Role-based authorization is enforced by guards on every
admin route.
