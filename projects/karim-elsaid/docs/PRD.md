# Product Requirements Document

## 1. Product

**Karim Elsaid — Personal Business Platform** is an integrated personal brand, portfolio, CRM, and
business management system.

It has two surfaces:

1. **Public website** — establishes credibility, presents work and services, publishes articles, and
   converts visitors into leads.
2. **Private admin dashboard** — runs the business: projects, leads, clients, services, proposals,
   invoices, payments, expenses, tasks, content, analytics, and settings.

A client portal is a possible future extension. It is not in the current scope.

## 2. Goals

- Present Karim Elsaid as a premium, trustworthy technical partner.
- Convert qualified visitors into project requests and leads.
- Replace scattered spreadsheets and documents with one consistent business system.
- Keep financial data accurate, auditable, and free of floating-point arithmetic.
- Manage all public content from the dashboard.
- Support Arabic and English from the start, with correct RTL/LTR behavior.
- Maintain a codebase that can grow without accumulating inconsistent patterns.

## 3. Users

| User                  | Needs                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| Prospective client    | Understand services, trust the work, review pricing, contact Karim, request a project |
| Existing client       | Follow project progress (future portal), receive proposals and invoices               |
| Karim (owner)         | Manage the business pipeline, delivery, finances, content, and reporting              |
| Collaborator / editor | Manage content or projects with limited permissions                                   |
| Viewer                | Read-only access to business data if granted                                          |

## 4. Public website scope

Required pages:

1. Home
2. About
3. Projects
4. Project details / case study
5. Services
6. Pricing
7. Testimonials
8. Blog
9. Blog details
10. Contact
11. Request a project
12. 404

Home sections: hero, personal introduction, featured projects, skills and technologies, services,
work process, testimonials, pricing overview, latest articles, and contact CTA.

All business content must eventually come from the API and be editable in the dashboard. Components
must not contain hardcoded portfolio content.

## 5. Admin scope

Modules: Dashboard, Projects, Leads/CRM, Clients, Services & Pricing, Proposals, Finance
(invoices, payments, transactions, expenses, reports), Tasks, Calendar, Blog, Media Library,
Analytics, Settings, Users & Permissions, Activity Logs.

### CRM requirements

- Requests submitted on the public site become leads with source, budget, and contact details.
- Leads move through `NEW → CONTACTED → QUALIFIED → WON/LOST`, with assignment, follow-up dates,
  internal notes, and an activity timeline.
- A lead can be converted into a client; duplicate client emails are detected and the lead can be
  merged into the existing client instead of creating a second record.
- Clients have contacts (one primary), internal notes, linked leads, status (`ACTIVE`, `ON_HOLD`,
  `ARCHIVED`), and soft deletion only.
- CRM mutations are audited; leads and clients are never hard-deleted from the UI.

### Proposal and delivery requirements

- Proposals are numbered `PR-YYYY-####`, priced in integer minor units, and computed server-side only.
  The builder shows a live estimate, but stored totals always come from the API.
- Line items, discount, tax in basis points, validity, terms, and bilingual copy are editable while a
  proposal is a draft. The client of an existing proposal cannot change.
- Sending generates an opaque, expiring public link. The raw token is shown once; only its hash is
  stored. Re-sending rotates the link. Rejected and expired links return a clear unavailable state.
- Clients accept from the public page by typing their name; acceptance is recorded with time, name,
  and IP address, and repeat acceptance is idempotent.
- Only accepted proposals convert, and a proposal produces at most one delivery project.
- Delivery projects track status, budget, schedule, milestones, and external file links. Progress is
  derived from completed milestones. Archiving is a soft delete.

### Financial requirements

- Money is stored in integer minor units with an ISO currency code.
- No floating-point arithmetic is used for financial calculations.
- Issued invoices do not count as collected revenue.
- Payments are recorded as separate, immutable transactions.
- Financial records are voided or reversed, never hard-deleted.
- Every financial mutation is auditable.
- Partial payments, refunds, reversals, and adjustments are supported; overpayment and over-refund are
  rejected.
- Retried payment requests are safe through an idempotency key.
- Expense records and categories feed net-income reporting.

### Task and calendar requirements

- Tasks carry a bilingual title, optional description, status (`TODO`, `IN_PROGRESS`, `BLOCKED`,
  `DONE`, `CANCELLED`), priority (`LOW`, `MEDIUM`, `HIGH`, `URGENT`), due date, reminder time, and
  optional links to an assignee, client, delivery project, and lead.
- The admin tasks page offers a five-column board and a filterable list. Dragging moves a task between
  columns; a status select on every card provides the keyboard-accessible path.
- Moving into `DONE` stamps `completedAt`; moving out clears it. Deletes are soft and audited.
- Metrics and dashboard widgets cover open, due today, overdue, and completed this week. Reminders are
  in-app only and appear in the dashboard and tasks page while the task remains open.
- Calendar events carry a type (`MEETING`, `CALL`, `DEADLINE`, `REMINDER`, `OTHER`), start/end times,
  an all-day flag, location, and optional client/project links. Events cannot end before they start.
- The calendar shows a Saturday-start month grid in both languages, task deadlines on their due dates,
  and a selected-day panel. Events are soft-deleted and audited.

### Blog, media, and content requirements

- Articles are bilingual Markdown with category, tags, optional cover, featured flag, and bilingual SEO
  fields. Publishing requires both language titles and both content bodies.
- Workflow: `DRAFT → SCHEDULED → PUBLISHED`, with `ARCHIVED` available from any state and unpublish
  returning to draft. Scheduling requires a future timestamp; due articles are published on the next
  blog read.
- Every write snapshots the full article into append-only revision history. Restoring a revision
  creates a new draft; history is never rewritten.
- Preview links are opaque, expiring, and stored only as hashes. Preview pages are excluded from
  search engines and structured data.
- Markdown is rendered and sanitised on the server. Raw HTML is disabled and external links are safe.
- The media library accepts JPEG, PNG, WebP, and AVIF up to 8 MB, re-encodes every upload to WebP,
  strips metadata, and stores bilingual alt text and captions.
- An image cannot be deleted while it is the cover of a live article.
- The public blog is Arabic-first with an English LTR mode, category/tag/search filters, a featured
  card, reading time, related articles, and SEO/structured data.

### Operational visibility requirements

- Analytics summarises leads, finance, delivery, tasks, and content for a selectable date range, with
  a per-day series and a CSV export. Ranges are capped at 366 days.
- Notifications are per-user and in-app. Business events (new lead, lead converted, proposal accepted,
  invoice fully paid) fan out to every active user with bilingual copy and a deep link. Each user has
  an independent read state and an unread badge.
- Settings cover SEO defaults (bilingual titles and descriptions, Open Graph image, Twitter handle)
  and finance defaults (currency, tax rate, payment terms, proposal validity, document prefixes,
  fiscal-year start). Changes are validated, merged, and audited.
- The audit log is queryable by actor, action, entity type, free-text search, and date range, and can
  be exported as CSV.
- CSV exports are UTF-8 with a BOM so Arabic renders correctly in spreadsheet tools.

## 6. Current phase scope

**Implemented (Phases 1–9):** repository foundation, design tokens, public and admin shells, Arabic
and English runtime i18n, API foundation, local PostgreSQL and Prisma baseline, health endpoints,
response/error conventions, API-driven public content and lead capture, authenticated admin access
with role-based authorization, CRM (lead pipeline plus clients, contacts, notes, and conversion),
service and pricing management, proposals with public acceptance, delivery projects with milestones
and file links, finance (invoices, an append-only payment ledger, expenses, and reports), tasks and
calendar, the blog with a media library, revisions, scheduling, and preview links, and operational
visibility (analytics, per-user notifications, SEO and finance settings, and the audit viewer with
CSV exports).

**Not implemented yet:** project/site/testimonial editing screens, PDF generation, email delivery,
and production deployment.

## 7. Success criteria

- Public site is responsive, accessible, fast, and indexable in both languages.
- A visitor can submit a project request; the request becomes a lead.
- Karim can move a lead through the pipeline and convert it into a client.
- A proposal can be created, sent, accepted, and converted into a project.
- An invoice can be issued, paid in one or more transactions, and reconciled.
- Tasks can be planned on a board, linked to clients/projects, and surfaced with today's and overdue
  work on the dashboard and calendar.
- An article can be written in both languages, previewed safely, scheduled, published, archived, and
  restored without a code change, with a cover image managed from the media library.
- Revenue reports are based on recorded payments, not invoice totals.
- No financial record can be deleted from the UI.
- All privileged actions are authorized and audited.

## 8. Non-goals (current)

- Multi-tenant SaaS operation.
- Public client self-registration.
- Payroll, inventory, or full accounting ledgers.
- Automated tax filing.
- Native mobile applications.

## 9. Content dependencies

Before public launch, Karim must provide approved biography text, professional photo, services and
pricing, project case studies (with permission to publish), testimonials, articles, contact details,
and social links. Until then, the public site uses clearly marked preview data and sample articles
authored in the dashboard are labelled as samples.
