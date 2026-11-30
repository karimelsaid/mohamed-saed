# Backup and restore

This document covers the local PostgreSQL backup and restore tooling delivered in Phase 1. It is
development-grade today and becomes part of the production runbook in Phase 10.

## 1. What is protected

The backup captures the application database: migrations history, users, refresh sessions, settings,
and activity logs. Business data added in later phases (leads, projects, invoices, payments) is
included automatically because the export reads every table in the `public` schema.

Backups contain password hashes, session hashes, and client data. Treat every backup file as a
secret.

## 2. Where backups live

| Item             | Value                                                      |
| ---------------- | ---------------------------------------------------------- |
| Directory        | `C:\Users\karim\Backups\karim-platform`                    |
| Outside OneDrive | Yes - intentional, so a sync conflict cannot erase backups |
| Retention        | 30 days (`BACKUP_RETENTION_DAYS`)                          |
| Schedule         | Daily at 02:00 local time                                  |
| Task name        | `KarimPlatform-DB-Backup`                                  |
| Log              | `<backup dir>\backup.log`                                  |

`BACKUP_DIR` and `BACKUP_RETENTION_DAYS` are read from `apps/api/.env`. The directory is created on
first run. The wrapper restricts NTFS permissions to the current user, `SYSTEM`, and
`Administrators`, and removes inherited permission entries.

## 3. Formats

The script prefers a native PostgreSQL custom-format archive (`.dump`) when `pg_dump` is available.
On this machine the PostgreSQL client tools are not installed, so it writes a gzip-compressed JSON
export (`.json.gz`, format `json-gzip-v1`).

| Format     | Requires                | Contains                                          | Restore tool |
| ---------- | ----------------------- | ------------------------------------------------- | ------------ |
| `.dump`    | `pg_dump`, `pg_restore` | Full schema, data, sequences, constraints         | `pg_restore` |
| `.json.gz` | Node `pg` driver        | Table rows in the `public` schema plus row counts | Node script  |

Each backup has a `.sha256` sidecar. `--verify` checks the checksum and reads the archive contents.

### JSON fallback limitations

The JSON export restores table data only. It does **not** recreate extensions, enums, sequences,
functions, triggers, or non-public schemas, and it does not reset sequence values. For production,
install the PostgreSQL client tools so backups use `.dump`:

```powershell
# Example: PostgreSQL 17 client tools
winget install PostgreSQL.PostgreSQL.17
```

Then confirm `pg_dump --version` works in a new terminal. The script also accepts explicit paths:

```dotenv
PG_DUMP_PATH=C:\Program Files\PostgreSQL\17\bin\pg_dump.exe
PG_RESTORE_PATH=C:\Program Files\PostgreSQL\17\bin\pg_restore.exe
```

## 4. Commands

Run from the repository root.

```bash
# Create a backup now
npm run db:backup

# Verify the checksum and inspect a backup
node apps/api/scripts/backup-db.mjs --verify "C:\Users\karim\Backups\karim-platform\<file>.json.gz"

# Restore (destructive, requires --force)
node apps/api/scripts/restore-db.mjs --file "C:\Users\karim\Backups\karim-platform\<file>.json.gz" --force

# Restore without creating a safety backup first (not recommended)
node apps/api/scripts/restore-db.mjs --file "<file>" --force --skip-safety-backup

# Restore into a production-labeled environment (disaster recovery only)
node apps/api/scripts/restore-db.mjs --file "<file>" --force --allow-production
```

The Windows wrapper used by the scheduled task is `scripts/backup-db.ps1`. It loads
`apps/api/.env`, starts the local Prisma Postgres when `DATABASE_URL` points at
`localhost:51214`, applies the folder permissions, and then runs the Node script.

## 5. Schedule management

```powershell
# Register or update the daily 02:00 task
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/register-backup-task.ps1

# Run it immediately and check the result
Start-ScheduledTask -TaskName 'KarimPlatform-DB-Backup'
Get-ScheduledTaskInfo -TaskName 'KarimPlatform-DB-Backup'

# Inspect the registered action and trigger
(Get-ScheduledTask -TaskName 'KarimPlatform-DB-Backup').Actions
(Get-ScheduledTask -TaskName 'KarimPlatform-DB-Backup').Triggers
```

`LastTaskResult` is `0` on success. The task runs as the current interactive user; it does not run
while that user is signed out. For an always-on server, register the task with stored credentials or
run it as a service account and ensure Node.js is on that account's `PATH`.

If the repository moves, re-run `register-backup-task.ps1`: the task stores the absolute path to the
wrapper, and the current path contains non-ASCII characters.

## 6. Restore behavior

The restore script is deliberately guarded:

1. It refuses to run without `--force`.
2. It refuses to run when `NODE_ENV=production` unless `--allow-production` is also passed.
3. Unless `--skip-safety-backup` is set, it creates a fresh backup before touching data.
4. It truncates the tables present in the backup (`CASCADE`) and inserts rows in foreign-key
   dependency order inside a single transaction.
5. It compares row counts per table and rolls back on any mismatch.

Restore target is always the database in `DATABASE_URL`. Double-check that value before running a
restore, especially after copying a production `.env`.

## 7. Restore drill

Performed on 2026-11-05 against the local database:

1. Inserted a sentinel row into `settings`.
2. Created a backup containing the sentinel.
3. Deleted the sentinel to simulate data loss.
4. Restored the backup with `--force --skip-safety-backup`.
5. Confirmed the sentinel row was present again, then removed it and the test backup.

The scheduled task was also triggered manually: `LastTaskResult = 0`, a new verified backup
appeared, and the next run was scheduled for 02:00 the following day.

Repeat a restore drill after every schema change that affects restore ordering, and before relying on
backups for a production launch. Restore drills truncate the target database - never run them against
production.

## 8. Offsite and encryption

A backup on the same machine does not protect against disk failure, theft, or ransomware. Before
production:

- Copy backups to encrypted offsite storage (object storage with versioning and lifecycle rules).
- Encrypt archives at rest and protect the key separately from the data.
- Keep at least one monthly restore point beyond the 30-day rolling window.
- Monitor `backup.log` and alert when no backup has completed in 24 hours.
- Test restore on a separate database, not by overwriting the live one.

## 9. Troubleshooting

| Symptom                              | Likely cause                             | Fix                                                   |
| ------------------------------------ | ---------------------------------------- | ----------------------------------------------------- |
| `DATABASE_URL is not set`            | Missing `apps/api/.env`                  | Copy `.env.example` and fill it in                    |
| Connection refused                   | Local Prisma Postgres stopped            | `npm run db:dev`                                      |
| Backup is only a few hundred bytes   | Empty database (expected before Phase 2) | Check `--verify` row counts                           |
| `pg_dump failed, falling back`       | Client tools missing or version mismatch | Install PostgreSQL client tools or set `PG_DUMP_PATH` |
| Task exists but no new file          | User signed out, or path changed         | Sign in, check `LastTaskResult`, re-register the task |
| Restore reports a row-count mismatch | Conflicting writes during restore        | Stop the API, then retry                              |
