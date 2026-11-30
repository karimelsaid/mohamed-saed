# Deployment

Production topology and environment setup for the Karim Elsaid platform. Day-2 operations live in
[RUNBOOK.md](RUNBOOK.md).

## Topology

```text
                    ┌──────────────┐
   HTTPS ──────────▶│ Reverse proxy│
                    │  (nginx/Caddy)│
                    └──────┬───────┘
              /api/* ──────┼──────────▶ NestJS API  (apps/api/dist/main.js)
              /*     ──────┼──────────▶ Angular SSR (apps/web/dist/web/server/server.mjs)
                                   │
                                   ▼
                              PostgreSQL
                              (managed)
```

The SSR server does not proxy `/api`. Without the `/api/*` route, the admin health panel reports
the API as offline and all admin calls fail.

## nginx sketch

```nginx
server {
    listen 443 ssl;
    server_name example.com;

    # API
    location /api/ {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Web SSR
    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Set `CORS_ORIGINS=https://example.com` on the API so credentialed browser requests are allowed.

## Web SSR host allowlist

Angular SSR rejects unknown `Host` headers. Update
`apps/web/angular.json` → `projects.web.architect.build.options.security.allowedHosts` to include
the production domain (or `true` if the proxy always sets a trusted `Host`) before building.

## Process management

Run each process under a supervisor that restarts on crash and starts on boot — e.g. systemd units
or PM2 (`pm2 start apps/api/dist/main.js --name api`, `pm2 start apps/web/dist/web/server/server.mjs --name web`).
The web server also honours `process.env.pm_id`.

## Database

- Use a managed PostgreSQL (the local Prisma dev server is single-connection, development-only).
- Apply schema with `npx prisma migrate deploy` — never `migrate dev`/`db push` in production.
- Size `DATABASE_POOL_MAX` to the provider's connection limit.
- Schedule `apps/api/scripts/backup-db.mjs` daily and copy dumps offsite (see
  [RUNBOOK.md](RUNBOOK.md#backups)).

## Media storage

`MEDIA_STORAGE_DIR` defaults to `apps/api/storage/media` on local disk. For production either:

- point it at a persistent mounted volume and include it in backups, or
- plan the object-storage migration (open decision in DEVELOPMENT-PLAN.md).

## Checklist before launch

- [ ] `NODE_ENV=production`, real `JWT_ACCESS_SECRET`, `AUTH_COOKIE_SECURE` unset (defaults on)
- [ ] `CORS_ORIGINS` and `PUBLIC_SITE_URL` set to the real domain
- [ ] `angular.json` `allowedHosts` updated for the domain
- [ ] Migrations applied with `migrate deploy`; owner account created via CLI
- [ ] Sample content replaced with real projects/services/pricing/testimonials/articles
- [ ] Backups scheduled and an offsite copy configured
- [ ] Uptime monitor on `/api/v1/health/ready` and `/`
- [ ] Legal pages (privacy, terms, cookie notice) published — open decision
- [ ] `npm audit` re-run; dev-only `effect` advisory documented in RUNBOOK.md
