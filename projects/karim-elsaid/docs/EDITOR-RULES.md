# Editor Rules

Conventions every contributor (human or AI) follows when changing this repository. When a rule and a
convenient shortcut conflict, the rule wins. If a rule is wrong for a case, change the rule in this
file in the same pull request and explain why.

## 1. General

- Work from the repository root. Use the root workspace scripts; do not run bare `ng` or `nest`
  from inside an app unless diagnosing a problem.
- Keep changes scoped. Do not reformat unrelated files or rename things opportunistically.
- Do not commit secrets, `.env` files, generated Prisma client code, build output, or uploads.
- Do not add a dependency without checking maintenance status, license, bundle impact, and whether
  the platform already provides the capability.
- Prefer the platform: Angular signals and built-in control flow, NestJS modules and guards, Prisma
  queries. Do not introduce a second pattern for something already solved.

## 2. TypeScript

- Strict mode is mandatory. Do not weaken tsconfig to make an error disappear.
- Never use `any`. Use `unknown` at boundaries and narrow it. `@typescript-eslint/no-explicit-any` is
  an error in the web app.
- Prefer `interface` for object shapes and `type` for unions and aliases.
- Use `readonly` for values that do not change and `as const` for literal tables.
- Model invalid states out of existence where practical (discriminated unions for status).
- Handle every promise: no floating promises and no swallowed errors.
- Public functions and non-obvious logic get a short comment explaining intent, not mechanics.
- Avoid `enum` in new frontend code; use string literal unions. Database enums remain in Prisma.
- Do not use non-null assertions to silence the compiler. Prove the value exists.

## 3. Angular

- Standalone components only. No NgModules in application code.
- Use signals for component and shared state. Use RxJS for HTTP and event streams; convert with
  `toSignal` where a template consumes the value.
- Use `input()`, `output()`, `computed()`, `inject()`. Do not use constructor parameter injection in
  new components.
- Use built-in control flow (`@if`, `@for`, `@switch`). Always provide `track` in `@for`.
- Components are presentational. Business logic belongs in services or the API.
- Every feature route is lazy-loaded with `loadComponent` or `loadChildren`.
- Use `ChangeDetectionStrategy.OnPush` on new components unless there is a documented reason not to.
- Unsubscribe with `takeUntilDestroyed` or use signals; do not leak subscriptions.
- Do not access `document`, `window`, or `localStorage` directly during SSR. Guard with
  `isPlatformBrowser` or inject `DOCUMENT`.
- Templates must not call methods that do expensive work on every change detection cycle.
- All user-facing text goes through Transloco. No literal copy in templates, except brand names,
  technology names, and data values.

### Styling

- Use the design tokens in `src/styles/_tokens.scss`. Do not hardcode colors, spacing, radii, or
  font sizes that already have a token.
- Component styles are SCSS and scoped. Global styles belong in `src/styles/`.
- Use logical properties (`margin-inline`, `inset-inline-start`, `padding-block`) so RTL works.
- Mobile-first, then progressive enhancement. Test at 360 px, 768 px, and 1440 px.
- Respect `prefers-reduced-motion`.
- Do not use `!important` to win specificity battles; fix the specificity.

### Accessibility

- One `h1` per page, then a sensible heading order.
- Interactive elements are real `button` or `a` elements. Do not attach click handlers to `div`.
- Every form control has a label. Errors are announced and associated with the field.
- Icon-only buttons need an accessible name.
- Maintain visible focus styles. Do not remove outlines.
- Images need meaningful `alt` text, or empty `alt` when decorative.

## 4. NestJS

- One module per business capability. Controllers stay thin; services own logic.
- Public routes live under `/public/*`; authenticated management routes under `/admin/*`.
- Every request body, query, and param is validated by a DTO with class-validator.
- Use the global response envelope and exception filter; do not hand-roll response shapes.
- Throw semantic `HttpException` subclasses. Do not return error objects with 200.
- Never leak internal error details, stack traces, SQL, or provider messages to clients.
- Use guards for authorization, interceptors for cross-cutting concerns, pipes for validation.
- Long-running work belongs in a job/queue, not in a request handler.
- Controllers must declare Swagger metadata (`@ApiTags`, `@ApiOperation`, response types).
- Use the injected `PrismaService`; do not construct Prisma clients ad hoc.

## 5. Database and Prisma

- PostgreSQL is the system of record. Prisma migrations are the only schema change mechanism.
- Every schema change ships with a reviewed migration. Never edit an applied migration.
- Use UUID primary keys, `timestamptz(3)` timestamps, and explicit `@map` names in `snake_case`.
- Add indexes for columns used in filters, joins, and ordering. Justify each new index.
- Use soft deletion (`deletedAt`) for recoverable business records.
- Financial records are never hard-deleted. Use void, reversal, or credit records.
- Multi-row writes that must stay consistent use `prisma.$transaction`.
- Do not run `prisma migrate reset` against anything but a disposable development database, and only
  with explicit user approval.
- Query only the fields needed in list endpoints. Avoid unbounded `findMany`.

## 6. Money

These rules are non-negotiable.

- Store amounts as integer minor units (`BigInt` for database columns and API payloads serialised as
  strings) plus an ISO 4217 currency code.
- Never use JavaScript floating point for money. No `number` arithmetic on amounts.
- Do not mix currencies in a calculation.
- Tax, discount, and percentage rates are integer basis points (for example `1400` = 14%).
- Round explicitly and consistently (half-up for monetary totals). Test the rounding policy.
- Calculate totals on the server. Client-calculated totals are display-only.
- Invoice totals are not revenue. Revenue comes from recorded transactions.
- Issuing an invoice and recording a payment are separate events.
- Payment creation is idempotent via `Idempotency-Key`.
- Every financial mutation writes an audit entry with actor, before/after, and request context.

## 7. API contract

- Base path `/api/v1`. Plural resource nouns. Consistent envelope for success and error.
- Pagination: `page` (1-based) and `limit` (default 20, maximum 100), with `meta` totals.
- Sorting: `sort=field` / `sort=-field`, restricted to an allowlist.
- Dates are ISO 8601 UTC strings. Money is a string of minor units plus currency.
- Return `201` on create, `409` on state conflicts, `422` on business rule violations.
- Breaking changes require a version bump or an additive migration path. Document deprecations.

## 8. Security

- Assume every input is hostile. Validate on the server even when the UI validates.
- Never trust client-supplied prices, roles, ownership, or totals.
- Authorize on the server for every admin action, including read.
- Passwords use Argon2id. Never log passwords, tokens, cookies, or full card data.
- Refresh tokens are stored hashed and rotated on use. Old tokens are revoked.
- Cookies are `httpOnly`, `Secure`, `SameSite=Strict`, and path-scoped.
- Uploads are validated by content, not extension, with size limits and re-encoding for images.
- Do not add `eval`, dynamic `Function`, or unchecked HTML injection. Sanitize any rich text.
- Keep dependencies audited; address high and critical advisories before release.

## 9. Internationalization

- Arabic is the default language; English is the fallback. Both must be complete before a feature
  ships.
- UI copy lives in `src/app/core/i18n/translations.ts` (or split files as it grows), never inline.
- Business content stored in the database uses per-language fields (`titleAr`, `titleEn`).
- Use logical CSS properties. Test both directions after every layout change.
- Format numbers, dates, and currency with locale-aware formatters, not string concatenation.
- Do not translate technology names, brand names, or data values.

## 10. Testing

- Every bug fix gets a regression test.
- Business rules, money math, and authorization get unit tests.
- Critical flows (login, refresh rotation, lead conversion, proposal acceptance, payment recording)
  get integration or e2e tests.
- Test behavior through public interfaces, not private methods.
- Tests must be deterministic: no real clock, network, or shared mutable state.
- Do not delete or skip a failing test to make the suite green. Fix the cause or document the reason.

## 11. Git and review

- Commit messages follow Conventional Commits: `feat:`, `fix:`, `refactor:`, `docs:`, `test:`,
  `chore:`, `build:`, `perf:`, `ci:`. Scope optional: `feat(api): ...`.
- One logical change per commit. Do not mix formatting with behavior.
- A change is ready when lint, tests, and build pass locally from the root.
- Pull requests state what changed, why, how it was verified, and any follow-up or limitation.
- Never commit generated code, secrets, or commented-out blocks of old implementation.

## 12. Working with AI assistance

- Verify claims against the repository; do not assume a feature exists because a doc says so.
- Do not report a task complete without running the relevant checks.
- Do not run destructive database or filesystem commands without explicit user approval.
- Prefer small, reviewable edits over broad rewrites.
- When a decision is ambiguous and expensive to reverse, ask instead of guessing.
