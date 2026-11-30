# Database

## 1. Engine

**PostgreSQL** is the system of record. MongoDB was evaluated but rejected for the financial and
CRM core: proposals, invoices, payments, and client relationships are highly relational and benefit
from foreign keys, constraints, multi-row transactions, and SQL reporting.

Prisma ORM 7.10.1 is pinned. The Prisma CLI's `latest` tag currently points at an 8.0 release
candidate; the project intentionally stays on the stable 7.10.1 line.

## 2. Local development

Local development uses Prisma's local Postgres server (PGlite-backed):

```bash
npm run db:dev
npx prisma dev ls
```

The default ports are `51214` for the database and `51215` for the shadow database. The local server
accepts one connection at a time and is not a production database.

Production/staging must use a managed PostgreSQL instance via `DATABASE_URL`.

## 3. Conventions

- Primary keys are UUIDs.
- Timestamps are timezone-aware (`timestamptz(3)`) and stored in UTC.
- Tables and columns use `snake_case` where mapped; Prisma models use `PascalCase`.
- Business content uses soft deletion (`deletedAt`) where recoverability is appropriate.
- Financial records must never be hard-deleted.
- Money uses integer minor units and a currency code. Floating point is forbidden.
- Every schema change is captured in a migration under `prisma/migrations`.

## 4. Current schema (Phase 9)

### User

Admin/team account. Created and managed by privileged flows only; there is no public sign-up.

| Field                                 | Notes                                |
| ------------------------------------- | ------------------------------------ |
| `id`                                  | UUID primary key                     |
| `email`                               | Unique, max 320 characters           |
| `passwordHash`                        | Argon2id hash                        |
| `name`                                | Display name                         |
| `role`                                | `OWNER`, `ADMIN`, `EDITOR`, `VIEWER` |
| `isActive`                            | Soft access disable                  |
| `lastLoginAt`                         | Last successful login                |
| `passwordChangedAt`                   | Last password change                 |
| `failedLoginAttempts`                 | Consecutive failed logins            |
| `lockedUntil`                         | Temporary lockout expiry             |
| `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps                     |

Index: `(role, isActive)`.

### RefreshSession

Hashed refresh-token session for rotation and revocation.

| Field                    | Notes                                  |
| ------------------------ | -------------------------------------- |
| `id`                     | UUID                                   |
| `userId`                 | FK to `User`, cascade on delete        |
| `tokenHash`              | Unique; never store raw refresh tokens |
| `expiresAt`              | Session expiry                         |
| `revokedAt`              | Revocation timestamp                   |
| `replacedByTokenHash`    | Rotation chain                         |
| `ipAddress`, `userAgent` | Session context                        |
| `createdAt`              | Creation time                          |

Indexes: `(userId, revokedAt)`, `(expiresAt)`.

### Content (Phase 2)

`SiteProfile` (singleton brand profile), `Project` + `ProjectImage`, `Service`, `PricingPlan` +
`PricingFeature`, `Testimonial`. Public-facing records support publication state, sort order, and
`isSample`; content uses soft deletion.

### Lead

Inbound project request. Leads are never hard-deleted.

| Field                                 | Notes                                              |
| ------------------------------------- | -------------------------------------------------- |
| `id`                                  | UUID primary key                                   |
| `name`, `email`, `phone`, `company`   | Contact details (`email` is not unique)            |
| `projectType`                         | Requested project category                         |
| `budgetMinor`, `budgetCurrency`       | Budget in integer minor units (default `EGP`)      |
| `message`                             | Free-text brief                                    |
| `locale`                              | Submission locale (`ar` default)                   |
| `source`                              | `WEBSITE`, `REFERRAL`, `SOCIAL`, `EMAIL`, `OTHER`  |
| `status`                              | `NEW`, `CONTACTED`, `QUALIFIED`, `WON`, `LOST`     |
| `assignedToId`                        | Optional FK to `User`, set null when removed       |
| `followUpAt`                          | Next follow-up timestamp (UTC)                     |
| `convertedAt`                         | When the lead became `WON`                         |
| `clientId`                            | Optional FK to `Client`, set null on client delete |
| `consentAt`, `ipAddress`, `userAgent` | Consent and request context                        |
| `createdAt`, `updatedAt`              | Audit timestamps                                   |

`clientId` is indexed but not unique: several leads can be merged into one client. Indexes:
`(status, createdAt)`, `(email)`, `(createdAt)`, `(assignedToId, status)`, `(followUpAt)`,
`(clientId)`.

### LeadNote

Append-only internal note on a lead. Fields: `leadId` (cascade delete with the lead), optional
`authorId` (set null on user delete), `body`, `createdAt`. Index: `(leadId, createdAt)`.

### Client

A converted lead or manually created customer. Soft-deleted via `deletedAt`; never hard-deleted.

| Field                                 | Notes                           |
| ------------------------------------- | ------------------------------- |
| `id`                                  | UUID primary key                |
| `name`, `company`, `email`, `phone`   | Profile details                 |
| `website`                             | Optional site URL               |
| `source`                              | `LeadSource` value              |
| `status`                              | `ACTIVE`, `ON_HOLD`, `ARCHIVED` |
| `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps                |

Email uniqueness is enforced case-insensitively in `ClientsService` rather than by a database unique
constraint, so the API can return `409` with the existing client for the merge flow. Indexes:
`(email)`, `(status, createdAt)`, `(deletedAt)`.

### ClientContact

A person associated with a client. Fields: `clientId` (cascade delete), `name`, optional `email`,
`phone`, and `role`, `isPrimary`, timestamps. Exactly one contact can be primary per client; the
service clears the flag on the previous primary when a new one is set. Index: `(clientId)`.

### ClientNote

Append-only internal note on a client. Fields: `clientId` (cascade delete), optional `authorId` (set
null on user delete), `body`, `createdAt`. Index: `(clientId, createdAt)`.

### CRM audit actions

Lead and client mutations write `ActivityLog` entries: `lead.created`, `lead.status_changed`,
`lead.source_changed`, `lead.assigned`, `lead.unassigned`, `lead.follow_up_scheduled`,
`lead.follow_up_cleared`, `lead.note_added`, `lead.converted`, `client.created`,
`client.created_from_lead`, `client.updated`, `client.archived`, `client.contact_added`,
`client.contact_updated`, `client.contact_removed`, `client.note_added`, and
`client.lead_merged`/`client.lead_linked` for conversion merges.

### Proposals and delivery (Phase 5)

#### DocumentSequence

Per-year counters used to allocate human-readable document numbers atomically inside a transaction.
Fields: `key` (for example `proposal:2026`), `value`, `updatedAt`. The service increments `value` and
formats the number, so sequences are never reused after deleted records.

#### Proposal

Priced offer sent to a client. Soft-deleted via `deletedAt`; never hard-deleted.

| Field                                                                    | Notes                                                       |
| ------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `id`                                                                     | UUID primary key                                            |
| `number`                                                                 | Unique `PR-YYYY-####`                                       |
| `clientId`                                                               | FK to `Client` (restrict on delete); immutable after create |
| `leadId`                                                                 | Optional FK to the originating `Lead`, set null on delete   |
| `titleAr`, `titleEn`                                                     | Bilingual proposal title (max 200)                          |
| `summaryAr/En`, `termsAr/En`                                             | Optional long text                                          |
| `status`                                                                 | `DRAFT`, `SENT`, `ACCEPTED`, `REJECTED`, `EXPIRED`          |
| `currency`                                                               | ISO 4217, default `EGP`                                     |
| `subtotalMinor`, `discountMinor`, `taxRateBps`, `taxMinor`, `totalMinor` | Server-computed totals (bigint minor units, bps tax)        |
| `validUntil`                                                             | Offer validity                                              |
| `sentAt`, `acceptedAt`, `rejectedAt`, `expiredAt`                        | Lifecycle timestamps                                        |
| `publicTokenHash`                                                        | Unique SHA-256 hash of the public link token, never raw     |
| `publicTokenExpiresAt`                                                   | Link expiry (aligned with the send validity)                |
| `acceptedByName`, `acceptanceIpAddress`                                  | Acceptance evidence                                         |
| `createdById`, `createdAt`, `updatedAt`, `deletedAt`                     | Audit timestamps                                            |

Indexes: `(status, createdAt)`, `(clientId, createdAt)`, `(leadId)`, `(deletedAt)`.

#### ProposalItem

Line item. Fields: `proposalId` (cascade delete), `descriptionAr/En` (max 300), `quantity` (default
1), `unitPriceMinor`, `totalMinor`, `sortOrder`. Index: `(proposalId, sortOrder)`.

#### DeliveryProject

Internal delivery record for accepted work; distinct from the public portfolio `Project`.

| Field                                  | Notes                                                           |
| -------------------------------------- | --------------------------------------------------------------- |
| `id`                                   | UUID primary key                                                |
| `code`                                 | Unique `PRJ-YYYY-####`                                          |
| `proposalId`                           | Optional unique FK to the accepted proposal, set null on delete |
| `clientId`                             | FK to `Client` (restrict on delete)                             |
| `nameAr`, `nameEn`, `descriptionAr/En` | Bilingual project copy                                          |
| `status`                               | `PLANNED`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `CANCELLED`        |
| `budgetMinor`, `currency`              | Optional budget in integer minor units                          |
| `startAt`, `dueAt`, `completedAt`      | Schedule                                                        |
| `createdAt`, `updatedAt`, `deletedAt`  | Audit timestamps; archive is a soft delete                      |

Indexes: `(clientId, status)`, `(status, dueAt)`, `(deletedAt)`.

#### ProjectMilestone

Fields: `projectId` (cascade delete), `titleAr/En`, `status` (`PENDING`, `IN_PROGRESS`, `COMPLETED`),
`dueAt`, `completedAt`, `sortOrder`, timestamps. Index: `(projectId, sortOrder)`. Progress is derived
from completed milestones, not stored separately.

#### ProjectFile

External link attached to a delivery project: `projectId` (cascade delete), `labelAr/En`, `url`
(max 500), `createdAt`. Index: `(projectId)`. Uploads and object storage are deferred to the media
phase.

#### Proposal and delivery audit actions

`proposal.created`, `proposal.updated`, `proposal.sent`, `proposal.resent`, `proposal.accepted`,
`proposal.rejected`, `proposal.expired`, `proposal.deleted`, `proposal.project_created`,
`project.created`, `project.updated`, `project.archived`, `project.milestone_added`,
`project.milestone_updated`, `project.milestone_removed`, `project.file_added`, and
`project.file_removed` are written to `ActivityLog` with actor and entity metadata. Public acceptance
and automatic expiry write entries with a null actor.

### Finance (Phase 6)

#### Invoice

Billed work sent to a client. Soft-deleted via `deletedAt`; only drafts may be deleted.

| Field                                                                    | Notes                                                          |
| ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| `id`                                                                     | UUID primary key                                               |
| `number`                                                                 | Unique `INV-YYYY-####`                                         |
| `clientId`                                                               | FK to `Client` (restrict on delete); immutable after create    |
| `titleAr`, `titleEn`                                                     | Bilingual invoice title (max 200)                              |
| `notesAr`, `notesEn`                                                     | Optional long text                                             |
| `status`                                                                 | `DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `VOID` |
| `currency`                                                               | ISO 4217, default `EGP`                                        |
| `subtotalMinor`, `discountMinor`, `taxRateBps`, `taxMinor`, `totalMinor` | Server-computed totals (bigint minor units, bps tax)           |
| `issueDate`, `dueDate`                                                   | Billing schedule; due date cannot precede issue date           |
| `issuedAt`, `paidAt`, `voidedAt`                                         | Lifecycle timestamps                                           |
| `createdById`, `createdAt`, `updatedAt`, `deletedAt`                     | Audit timestamps                                               |

Indexes: `(status, createdAt)`, `(clientId, createdAt)`, `(dueDate, status)`, `(deletedAt)`.

#### InvoiceItem

Line item. Fields: `invoiceId` (cascade delete), `descriptionAr/En` (max 300), `quantity` (default
1), `unitPriceMinor`, `totalMinor`, `sortOrder`. Index: `(invoiceId, sortOrder)`.

#### Transaction

Append-only ledger. `amountMinor` is signed: payments positive, refunds and reversals negative, and
adjustments either. There is no update or delete path.

| Field                      | Notes                                                              |
| -------------------------- | ------------------------------------------------------------------ |
| `id`                       | UUID primary key                                                   |
| `invoiceId`                | FK to `Invoice` (restrict on delete)                               |
| `type`                     | `PAYMENT`, `REFUND`, `REVERSAL`, `ADJUSTMENT`                      |
| `method`                   | `CASH`, `BANK_TRANSFER`, `CARD`, `WALLET`, `OTHER` (nullable)      |
| `amountMinor`              | Signed integer minor units                                         |
| `currency`                 | ISO 4217, default `EGP`                                            |
| `occurredAt`               | Business date of the movement                                      |
| `reference`, `note`        | Optional external reference and free text                          |
| `reversesTransactionId`    | Unique FK to the reversed `PAYMENT`; set only on reversals         |
| `idempotencyKey`           | Unique optional key (8–120 characters) protecting retried requests |
| `createdById`, `createdAt` | Actor and creation time; rows are never edited                     |

Indexes: `(invoiceId, occurredAt)`, `(type, occurredAt)`, `(createdAt)`.

#### ExpenseCategory

Soft-deleted lookup for expense grouping. Fields: `nameAr/En` (max 120), optional `color`,
`isActive` flag, `createdAt`, `updatedAt`, `deletedAt`. Deactivating keeps the category attached to
older expenses; deleting sets `expense.categoryId` to null.

#### Expense

Business cost. Soft-deleted via `deletedAt`.

| Field                                                | Notes                                                |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `id`                                                 | UUID primary key                                     |
| `categoryId`                                         | Optional FK to `ExpenseCategory`, set null on delete |
| `description`                                        | Max 300                                              |
| `vendor`                                             | Optional, max 160                                    |
| `amountMinor`, `currency`                            | Positive integer minor units, default `EGP`          |
| `incurredAt`                                         | Business date used by reports                        |
| `notes`                                              | Optional long text                                   |
| `createdById`, `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps                                     |

Indexes: `(incurredAt)`, `(categoryId, incurredAt)`, `(deletedAt)`.

#### Finance audit actions

`invoice.created`, `invoice.updated`, `invoice.issued`, `invoice.overdue`, `invoice.voided`,
`invoice.deleted`, `invoice.payment_recorded`, `invoice.refund_recorded`,
`invoice.reversal_recorded`, `invoice.adjustment_recorded`, `expense_category.created`,
`expense_category.updated`, `expense_category.deleted`, `expense.created`, `expense.updated`, and
`expense.deleted` are written to `ActivityLog`. Automatic overdue transitions record a null actor.

### Tasks and calendar (Phase 7)

#### Task

Operational to-do item. Soft-deleted via `deletedAt`; links are optional and `SetNull` on deletion.

| Field                                                | Notes                                                 |
| ---------------------------------------------------- | ----------------------------------------------------- |
| `id`                                                 | UUID primary key                                      |
| `titleAr`, `titleEn`                                 | Bilingual title (max 200)                             |
| `descriptionAr`, `descriptionEn`                     | Optional long text                                    |
| `status`                                             | `TODO`, `IN_PROGRESS`, `BLOCKED`, `DONE`, `CANCELLED` |
| `priority`                                           | `LOW`, `MEDIUM`, `HIGH`, `URGENT` (default `MEDIUM`)  |
| `dueAt`, `reminderAt`, `completedAt`                 | Timestamped schedule and completion markers           |
| `assigneeId`                                         | Optional FK to `User` (`SetNull`)                     |
| `clientId`                                           | Optional FK to `Client` (`SetNull`)                   |
| `projectId`                                          | Optional FK to `DeliveryProject` (`SetNull`)          |
| `leadId`                                             | Optional FK to `Lead` (`SetNull`)                     |
| `sortOrder`                                          | Integer position inside its status column             |
| `createdById`, `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps                                      |

Indexes: `(status, dueAt)`, `(assigneeId, status)`, `(clientId)`, `(projectId)`, `(leadId)`,
`(reminderAt)`, `(deletedAt)`.

#### CalendarEvent

Calendar entry that is not a task: meeting, call, deadline, reminder, or other.

| Field                                                | Notes                                              |
| ---------------------------------------------------- | -------------------------------------------------- |
| `id`                                                 | UUID primary key                                   |
| `titleAr`, `titleEn`                                 | Bilingual title (max 200)                          |
| `descriptionAr`, `descriptionEn`                     | Optional long text                                 |
| `type`                                               | `MEETING`, `CALL`, `DEADLINE`, `REMINDER`, `OTHER` |
| `startsAt`, `endsAt`                                 | Start is required; end must not precede it         |
| `allDay`                                             | Boolean flag used to sort all-day entries first    |
| `location`                                           | Optional, max 200                                  |
| `clientId`                                           | Optional FK to `Client` (`SetNull`)                |
| `projectId`                                          | Optional FK to `DeliveryProject` (`SetNull`)       |
| `createdById`, `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps                                   |

Indexes: `(startsAt)`, `(clientId, startsAt)`, `(projectId, startsAt)`, `(deletedAt)`.

#### Task and calendar audit actions

`task.created`, `task.updated`, `task.status_changed`, `task.deleted`, `calendar_event.created`,
`calendar_event.updated`, and `calendar_event.deleted` are written to `ActivityLog`.

### Blog and media (Phase 8)

#### ArticleCategory

Bilingual blog category. Soft-deleted when no live article uses it.

| Field                                 | Notes                                 |
| ------------------------------------- | ------------------------------------- |
| `id`                                  | UUID primary key                      |
| `slug`                                | Unique, lowercase kebab-case, max 120 |
| `nameAr`, `nameEn`                    | Bilingual display names (max 160)     |
| `descriptionAr`, `descriptionEn`      | Optional long descriptions            |
| `sortOrder`                           | Integer ordering, default `0`         |
| `isActive`                            | Hidden from public lists when false   |
| `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps                      |

Index: `(deletedAt)`.

#### Tag

Flat, bilingual tag. Hard-deleted only when no live article references it.

| Field                    | Notes                     |
| ------------------------ | ------------------------- |
| `id`                     | UUID primary key          |
| `slug`                   | Unique, max 120           |
| `nameAr`, `nameEn`       | Bilingual names (max 120) |
| `createdAt`, `updatedAt` | Audit timestamps          |

#### Article

Bilingual Markdown article with a four-state workflow.

| Field                                  | Notes                                         |
| -------------------------------------- | --------------------------------------------- |
| `id`                                   | UUID primary key                              |
| `slug`                                 | Unique, max 160                               |
| `titleAr`, `titleEn`                   | Required titles (max 200)                     |
| `excerptAr`, `excerptEn`               | Optional summaries (max 1000)                 |
| `contentAr`, `contentEn`               | Markdown bodies, stored verbatim              |
| `status`                               | `DRAFT`, `SCHEDULED`, `PUBLISHED`, `ARCHIVED` |
| `featured`                             | Promotes the article in public lists          |
| `readingMinutes`                       | Computed on write from both bodies            |
| `publishedAt`, `scheduledFor`          | Publication timestamps                        |
| `categoryId`                           | Optional FK to `ArticleCategory` (`SetNull`)  |
| `coverMediaId`                         | Optional FK to `Media` (`SetNull`)            |
| `seoTitleAr`, `seoTitleEn`             | Optional SEO titles (max 200)                 |
| `seoDescriptionAr`, `seoDescriptionEn` | Optional SEO descriptions (max 320)           |
| `authorId`, `createdById`              | Optional FKs to `User` (`SetNull`)            |
| `createdAt`, `updatedAt`, `deletedAt`  | Audit timestamps; soft delete only            |

Indexes: `(status, publishedAt)`, `(categoryId, status, publishedAt)`, `(deletedAt)`.

#### ArticleTag

Join table between articles and tags with a composite primary key `(articleId, tagId)`. Both FKs
cascade so tag removal never orphans rows.

#### ArticleRevision

Append-only full snapshot of an article. Rows are never updated or deleted while the article exists.

| Field                                          | Notes                                     |
| ---------------------------------------------- | ----------------------------------------- |
| `id`                                           | UUID primary key                          |
| `articleId`                                    | FK to `Article` (`Cascade`)               |
| `titleAr`, `titleEn`, `excerptAr`, `excerptEn` | Snapshot copy                             |
| `contentAr`, `contentEn`                       | Snapshot copy                             |
| `status`                                       | Article status at snapshot time           |
| `note`                                         | Short reason, e.g. `Created`, `Published` |
| `createdById`, `createdAt`                     | Author and timestamp                      |

Index: `(articleId, createdAt)`. The API returns the newest 50 revisions.

#### ArticlePreviewToken

Short-lived draft preview link. Only a SHA-256 hash is stored.

| Field                      | Notes                              |
| -------------------------- | ---------------------------------- |
| `id`                       | UUID primary key                   |
| `articleId`                | FK to `Article` (`Cascade`)        |
| `tokenHash`                | Unique SHA-256 hex digest (max 64) |
| `expiresAt`                | Default 72 hours, maximum 168      |
| `revokedAt`                | Set when a newer token is issued   |
| `createdById`, `createdAt` | Issuer and timestamp               |

Index: `(articleId, expiresAt)`.

#### Media

Uploaded image. The file on disk is always a metadata-free WebP; the row holds its identity and
bilingual accessibility text.

| Field                                 | Notes                                          |
| ------------------------------------- | ---------------------------------------------- |
| `id`                                  | UUID primary key                               |
| `storageKey`                          | Unique relative path (max 255)                 |
| `originalName`                        | Original file name (max 255)                   |
| `mimeType`                            | Always `image/webp` after processing           |
| `byteSize`                            | Stored file size in bytes                      |
| `width`, `height`                     | Nullable pixel dimensions                      |
| `altAr`, `altEn`                      | Optional alt text (max 300)                    |
| `captionAr`, `captionEn`              | Optional captions (max 300)                    |
| `checksum`                            | SHA-256 of the stored bytes, exposed as `ETag` |
| `uploadedById`                        | Optional FK to `User` (`SetNull`)              |
| `createdAt`, `updatedAt`, `deletedAt` | Audit timestamps; soft delete only             |

Index: `(deletedAt, createdAt)`. Deleting media is refused while it is the cover of a live article.

#### Blog and media audit actions

`article.created`, `article.updated`, `article.published`, `article.scheduled`, `article.unpublished`,
`article.archived`, `article.deleted`, `article.revision_restored`, `article.preview_token_created`,
`article_category.created|updated|deleted`, `tag.created|updated|deleted`,
`media.uploaded|updated|deleted` are written to `ActivityLog`.

#### Phase 9 audit actions

`settings.updated` records changes to SEO and finance defaults, with the changed sections in
`metadata`. Notification creation does not write to the audit log; the underlying business action
(lead, proposal, invoice) already does.

### Notifications (Phase 9)

#### NotificationType

Enum of business events that can create an in-app notification: `LEAD_CREATED`, `LEAD_CONVERTED`,
`PROPOSAL_SENT`, `PROPOSAL_ACCEPTED`, `PROPOSAL_REJECTED`, `INVOICE_ISSUED`, `INVOICE_PAID`,
`INVOICE_OVERDUE`, `TASK_REMINDER`, `ARTICLE_PUBLISHED`.

#### Notification

Per-user in-app notification row. The same business event fans out to every active user, so each
recipient gets an independent row and read state.

| Field                | Notes                                        |
| -------------------- | -------------------------------------------- |
| `id`                 | UUID primary key                             |
| `userId`             | FK to `User`; cascade on user deletion       |
| `type`               | `NotificationType`                           |
| `titleAr`, `titleEn` | Required bilingual titles (max 200)          |
| `bodyAr`, `bodyEn`   | Optional bilingual bodies (max 500)          |
| `link`               | Optional admin deep link (max 300)           |
| `metadata`           | Optional JSON context (ids, amounts, locale) |
| `readAt`             | Null until the recipient marks it read       |
| `createdAt`          | Immutable creation timestamp                 |

Indexes: `(userId, readAt, createdAt)` for inbox and unread queries, and `(createdAt)` for retention
scans.

Notifications are created by `NotificationsService.notify()` inside business services. The helper
never throws into the caller, so a notification failure cannot roll back a committed business action.

### Setting

Key/value application settings. The value is JSON for flexible, typed settings groups. Phase 9 uses
two keys:

| Key                | Contents                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `seo.defaults`     | Default bilingual title/description, Open Graph image URL, Twitter handle                             |
| `finance.defaults` | Currency, tax basis points, payment terms, proposal validity, invoice/proposal prefixes, fiscal start |

Rows are upserted on `PATCH /admin/settings`. Missing rows or partial JSON merge over the built-in
defaults, so older rows stay readable after new fields are added. Each update writes a
`settings.updated` activity entry with the changed sections.

### ActivityLog

Append-only audit trail.

| Field                    | Notes                                            |
| ------------------------ | ------------------------------------------------ |
| `actorId`                | Optional FK to `User`, set null on user deletion |
| `action`                 | Short action identifier                          |
| `entityType`, `entityId` | Target entity                                    |
| `metadata`               | Structured before/after or context               |
| `ipAddress`, `userAgent` | Request context                                  |
| `createdAt`              | Immutable timestamp                              |

Indexes: `(entityType, entityId)`, `(actorId, createdAt)`, `(createdAt)`.

## 5. Planned entities

All entities designed through Phase 9 are implemented. New tables are added only when a later phase
starts, and each one ships with its migration and documentation in the same change.

## 6. Financial modeling rules

- Store amounts as `BigInt` minor units (for example piastres) plus an ISO 4217 currency code.
- Store tax and discount rates as integer basis points.
- Calculate line totals, discounts, tax, and totals on the server with integer arithmetic only.
- Round explicitly (half-up for monetary totals) and test the policy. Proposal and invoice tax use
  `(taxableMinor × taxRateBps + 5000) / 10000` with integer division; both share
  `computeDocumentTotals`.
- Proposals and invoices store the computed `subtotalMinor`, `discountMinor`, `taxMinor`, and
  `totalMinor`; the client never supplies totals. Line `totalMinor` is `unitPriceMinor × quantity`.
- An invoice has `issueDate`, `dueDate`, `issuedAt`, and `status`; payment state is derived from
  transactions and recomputed after every ledger write.
- A transaction has a type (`PAYMENT`, `REFUND`, `REVERSAL`, `ADJUSTMENT`), signed amount, method,
  date, reference, optional reversal link, and optional idempotency key.
- Issuing an invoice and recording a payment are separate events.
- Corrections create compensating records; financial rows are never deleted. Voiding sets
  `voidedAt` and reports a zero balance while the ledger is preserved.
- Reports aggregate the transaction ledger, not invoice totals. Outstanding and overdue derive from
  live invoice balances.

## 7. Migration workflow

```bash
npm run db:migrate      # create/apply a development migration
npm run db:generate     # regenerate Prisma Client
npm run db:studio       # inspect data
```

The initial migration is `20261105000000_init`. Phase 2 added
`20261106000000_phase2_content_and_leads`; Phase 3 added `20261108000000_phase3_auth`; Phase 4 added
`20261110000000_phase4_crm`; Phase 5 added `20261110010000_phase5_proposals_delivery`; Phase 6 added
`20261114020000_phase6_finance`; Phase 7 added `20261119010000_phase7_tasks_calendar`; Phase 8 added
`20261122010000_phase8_blog_media`. The database is
kept in sync with `prisma migrate deploy` (the Prisma AI safety guard blocks `migrate reset`).

The first owner account is created out of band:

```bash
npm run auth:create-owner -w @karim/api -- --email owner@example.com --password "a-long-password" --name "Owner"
```

The script refuses to overwrite an existing email unless `--reset-password` is passed, and never
exposes a public registration endpoint.

When changing the schema in development:

1. Edit `apps/api/prisma/schema.prisma`.
2. Run `npm run db:migrate` and provide a descriptive migration name.
3. Review the generated SQL.
4. Regenerate the client.
5. Update this document and the API documentation if behavior changes.
6. Run a restore drill if the change affects foreign-key ordering.

## 8. Backup and restore

Local backups run daily at 02:00 via the Windows task `KarimPlatform-DB-Backup` and are written to
`C:\Users\karim\Backups\karim-platform` with 30-day retention. Each run is logged to `backup.log`
and produces a `.sha256` sidecar.

```bash
npm run db:backup
node apps/api/scripts/backup-db.mjs --verify "<archive>"
node apps/api/scripts/restore-db.mjs --file "<archive>" --force
```

The exporter prefers `pg_dump` custom format and falls back to a gzip-compressed JSON table export.
The restore path is destructive, requires `--force`, takes a safety backup, restores inside a
transaction in foreign-key order, and verifies per-table row counts. See
[docs/BACKUP.md](BACKUP.md) for the full runbook, limitations, and restore drill.

A backup on the same machine is not a disaster-recovery plan. Phase 10 adds encrypted offsite copies,
monitoring, and production restore testing.
