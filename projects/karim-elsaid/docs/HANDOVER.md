# Handover — Admin walkthrough and content entry

Guide for the site owner (Karim) to run the platform day to day. Technical operations are in
[RUNBOOK.md](RUNBOOK.md) and [DEPLOYMENT.md](DEPLOYMENT.md).

## Accounts and roles

Sign in at `/admin/login`. There is no public registration — the first owner account is created
via the `auth:create-owner` CLI, and further accounts are managed by an owner at
`/admin/users` (create with an initial password, change role, deactivate, reset password,
soft-delete).

Roles are hierarchical: **Viewer** (read only) < **Editor** (create/edit content, settings) <
**Admin** (deletes) < **Owner** (everything, including user management).

Each user has their own notification inbox; the bell in the top bar shows unread events.

## The business flow

1. **Requests** (`/admin/leads`) — public contact-form submissions arrive here. Work the pipeline
   on the board (drag between columns) or table. Set owner, follow-up date, and status. When a
   request is real, open the lead and **Convert** — it becomes a client (duplicate emails offer a
   merge instead of a duplicate record).
2. **Clients** (`/admin/clients`) — profile, contacts (one primary), internal notes, linked leads,
   and status. Clients are archived, never deleted.
3. **Proposals** (`/admin/proposals`) — build from the client + catalogue, send to get a public
   acceptance link (`/proposal/:token`), and when accepted, **Convert** to a delivery project.
   Totals are calculated by the server; the builder estimate is only a preview.
4. **Delivery** (`/admin/delivery`) — milestones, progress, external file links, and timeline per
   project.
5. **Finance** (`/admin/finance`, `/admin/invoices`, `/admin/expenses`) — invoices are numbered
   automatically, payments/refunds/reversals are recorded in an append-only ledger (never edited or
   deleted), and reports reconcile to that ledger. Record payments manually; there is no payment
   gateway yet.
6. **Tasks & Calendar** (`/admin/tasks`, `/admin/calendar`) — board or list, due dates and
   reminders appear on the dashboard's "Today and overdue" panel.
7. **Content** (`/admin/projects`, `/admin/services`, `/admin/blog`, `/admin/media`, site settings)
   — everything on the public site is editable without code: portfolio projects and testimonials,
   services and pricing, blog articles (Markdown, bilingual, draft/schedule/publish/archive with
   revision history), media library (auto-converted to WebP), and SEO/social settings.
8. **Users** (`/admin/users`, owner only) — add team members, assign roles
   (Viewer/Editor/Admin/Owner), deactivate accounts, reset passwords, and remove users.
   Deactivation, role loss, and deletion end all of that user's sessions immediately.
9. **Account** (`/admin/account`) — change your password (signs out all devices) and review or end
   active sessions.

## Content entry checklist

Before launch, replace all sample content (everything marked "sample" in the UI):

- [ ] Real portfolio projects with covers, in both Arabic and English
- [ ] Services, pricing plans, and testimonials
- [ ] About-page biography and photo
- [ ] At least one published blog article
- [ ] SEO defaults under `/admin/settings` (title, description, OG image)
- [ ] Contact details and social links under `/admin/settings` → site profile

## Day-to-day

- Check the dashboard each morning: overdue invoices, today's tasks, new leads.
- Notifications arrive for new leads, conversions, accepted proposals, and fully paid invoices.
- Every privileged action is recorded in `/admin/activity` — use it to audit who changed what.
- Export the audit trail or analytics as CSV when you need a report outside the app.

## Known limits to plan around

- No email sending: proposal links, notifications, and reminders are in-app/copy-link only.
- No PDF invoices — print from the browser.
- Media lives on the API server's disk; keep `MEDIA_STORAGE_DIR` persistent.
- Scheduled blog posts publish on the next blog read, not at the exact minute.
