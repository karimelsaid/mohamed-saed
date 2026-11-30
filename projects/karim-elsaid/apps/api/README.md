# @karim/api

NestJS 12 REST API for the Karim Elsaid platform (CRM, business management, and public content).

Run commands from the repository root, not from this folder:

```bash
npm run db:dev                              # start local Prisma Postgres
npm run dev:api                             # watch mode on http://127.0.0.1:3100/api/v1
npm run test -w @karim/api                  # unit tests
npm run test:e2e -w @karim/api              # end-to-end tests (needs the local DB)
npm run lint -w @karim/api                  # Oxlint
npm run build -w @karim/api                 # production build
npm run auth:create-owner -w @karim/api -- --email owner@example.com --password "a-long-password" --name "Owner"
```

Authentication uses Argon2id passwords, short-lived JWT access tokens, and rotating hashed refresh
sessions delivered in an httpOnly cookie. Admin routes additionally enforce hierarchical roles
(`VIEWER` < `EDITOR` < `ADMIN` < `OWNER`). The owner account is created by the CLI above; there is no
public registration endpoint.

The `leads` module serves the pipeline (list, board, metrics, assignees), lead updates, notes, and
conversion with duplicate-email merge. The `clients` module owns client profiles, contacts, notes,
and soft deletion. Both write activity-log entries for every mutation.

The `proposals` module owns document numbering (`PR-YYYY-####`), server-side totals, draft-only
editing, public tokens and acceptance, rejection/expiry, and conversion into a delivery project.
`delivery` owns delivery projects (`PRJ-YYYY-####`), milestones, external file links, and archive.
Public proposal routes live under `/api/v1/public/proposals/:token`; everything else is under
`/api/v1/admin/*` behind the auth and role guards. Set `PUBLIC_SITE_URL` so generated acceptance links
point at the real frontend origin.

The `finance` module owns invoices (`INV-YYYY-####`), the append-only transaction ledger, expense
records, expense categories, and reports. Invoice status is derived from the ledger and due date;
voiding keeps history; transaction creation accepts an `Idempotency-Key`. Collected revenue comes from
the ledger, while outstanding and overdue come from live invoice balances.

The `tasks` module owns tasks and calendar events. Tasks expose a list, a five-column board
projection, live metrics, and in-app reminders; `completedAt` follows the status automatically and
column moves reassign `sortOrder`. Calendar ranges return events that overlap a window plus task
deadlines inside it. Both models link optionally to clients, projects, and users, are soft-deleted,
and write activity-log entries.

The `blog` module owns articles, categories, tags, append-only revisions, hashed preview tokens, and
the public blog read model. Markdown is rendered and sanitised on the server only. Scheduled articles
publish through a lazy sweep on the next blog read. The `media` module validates and re-encodes uploads
(magic-byte sniffing, 8 MB, 50 MP, WebP, metadata stripping, SHA-256) and blocks deletion while an
image is a live article cover. Uploaded files are stored under `MEDIA_STORAGE_DIR`.

The `notifications` module stores one in-app row per recipient and fans business events out to every
active user; read state is per user. The `activity` module exposes the audit trail with filters and a
CSV export. The `analytics` module aggregates leads, finance, delivery, tasks, and content for a date
range (366-day cap) and exports the summary as CSV. The `settings` module merges and audits the
`seo.defaults` and `finance.defaults` JSON rows and exposes the SEO defaults publicly. Both CSV
endpoints stream `text/csv` with a UTF-8 BOM and bypass the JSON envelope.

The e2e suite boots full Nest applications against the local Prisma Postgres server, which accepts a
single connection, so test files run sequentially (`fileParallelism: false`).

Swagger UI is available in development at `http://127.0.0.1:3100/api/docs`.

See the root [README](../../README.md) and [API specification](../../docs/API-SPEC.md).
