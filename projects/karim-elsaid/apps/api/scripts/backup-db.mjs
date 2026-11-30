#!/usr/bin/env node
import { createWriteStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip, gunzipSync } from 'node:zlib';
import { Client } from 'pg';
import {
  backupDirectory,
  createFileStamp,
  createLogger,
  ensureDirectory,
  execFileAsync,
  findPostgresTool,
  formatBytes,
  loadEnvironment,
  pruneOldBackups,
  quoteIdentifier,
  sha256File,
} from './lib/backup-lib.mjs';

const JSON_FORMAT = 'json-gzip-v1';
const DEFAULT_RETENTION_DAYS = 30;

async function main() {
  const argumentsList = process.argv.slice(2);

  if (argumentsList.includes('--help') || argumentsList.includes('-h')) {
    printUsage();
    return;
  }

  const verifyIndex = argumentsList.indexOf('--verify');

  if (verifyIndex !== -1) {
    const file = argumentsList[verifyIndex + 1];

    if (!file) {
      throw new Error('Usage: node scripts/backup-db.mjs --verify <backup-file>');
    }

    await verifyBackup(file);
    return;
  }

  const databaseUrl = loadEnvironment();
  const directory = await ensureDirectory(backupDirectory());
  const log = createLogger(join(directory, 'backup.log'));
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS);
  const stamp = createFileStamp();
  const startedAt = Date.now();

  await log(`starting backup into ${directory}`);

  let file;
  let format;

  const pgDump = await findPostgresTool('pg_dump');

  if (pgDump) {
    const candidate = join(directory, `karim-platform-${stamp}.dump`);

    try {
      await execFileAsync(
        pgDump,
        [
          '--dbname',
          databaseUrl,
          '--format=custom',
          '--compress=9',
          '--no-owner',
          '--no-privileges',
          '--file',
          candidate,
        ],
        { windowsHide: true, timeout: 30 * 60 * 1000 },
      );

      file = candidate;
      format = 'pg_dump-custom';
    } catch (error) {
      await log(`pg_dump failed, falling back to a JSON export: ${error.message}`);
    }
  }

  if (!file) {
    file = join(directory, `karim-platform-${stamp}.json.gz`);
    await writeJsonBackup(databaseUrl, file);
    format = JSON_FORMAT;
  }

  const checksum = await sha256File(file);
  await writeFile(`${file}.sha256`, `${checksum}  ${basename(file)}\n`, 'utf8');

  const size = (await stat(file)).size;

  await log(
    `backup complete: ${basename(file)} (${format}, ${formatBytes(size)}, sha256 ${checksum.slice(0, 12)}…)`,
  );

  await pruneOldBackups(directory, retentionDays, log);
  await log(`finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
}

async function writeJsonBackup(databaseUrl, filePath) {
  const client = new Client({
    connectionString: databaseUrl,
    application_name: 'karim-platform-backup',
  });

  await client.connect();

  try {
    const databaseInfo = await client.query(
      'select current_database() as database, version() as server_version',
    );

    const tables = await client.query(`
      select table_name
      from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `);

    const data = {
      meta: {
        format: JSON_FORMAT,
        createdAt: new Date().toISOString(),
        database: databaseInfo.rows[0]?.database ?? null,
        serverVersion: databaseInfo.rows[0]?.server_version ?? null,
        tables: [],
      },
      tables: {},
    };

    for (const { table_name: tableName } of tables.rows) {
      const result = await client.query(`select * from "public".${quoteIdentifier(tableName)}`);

      data.tables[tableName] = result.rows;
      data.meta.tables.push({ name: tableName, rows: result.rowCount ?? result.rows.length });
    }

    const serialized = JSON.stringify(data, (key, value) => {
      if (typeof value === 'bigint') {
        return { $type: 'bigint', value: value.toString() };
      }

      if (Buffer.isBuffer(value)) {
        return { $type: 'buffer', base64: value.toString('base64') };
      }

      return value;
    });

    await pipeline(
      Readable.from([serialized]),
      createGzip({ level: 9 }),
      createWriteStream(filePath),
    );
  } finally {
    await client.end();
  }
}

async function verifyBackup(file) {
  const absolutePath = resolve(file);
  const info = await stat(absolutePath);

  const checksumPath = `${absolutePath}.sha256`;

  try {
    const expected = (await readFile(checksumPath, 'utf8')).split(/\s+/)[0];
    const actual = await sha256File(absolutePath);

    if (expected !== actual) {
      throw new Error(`Checksum mismatch for ${basename(absolutePath)}`);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }

  if (absolutePath.endsWith('.json.gz')) {
    const data = JSON.parse(gunzipSync(await readFile(absolutePath)).toString('utf8'));

    if (data?.meta?.format !== JSON_FORMAT) {
      throw new Error('Unsupported or corrupt JSON backup format');
    }

    const tables = Object.keys(data.tables ?? {});

    console.log(`OK ${basename(absolutePath)} (${formatBytes(info.size)})`);
    console.log(`  created: ${data.meta.createdAt}`);
    console.log(`  database: ${data.meta.database}`);
    console.log(`  tables: ${tables.length}`);

    for (const table of data.meta.tables ?? []) {
      console.log(`    ${table.name}: ${table.rows} rows`);
    }

    return;
  }

  if (absolutePath.endsWith('.dump')) {
    const pgRestore = await findPostgresTool('pg_restore');

    if (!pgRestore) {
      console.log(
        `OK ${basename(absolutePath)} checksum verified; install PostgreSQL client tools to list its contents.`,
      );
      return;
    }

    const { stdout } = await execFileAsync(pgRestore, ['--list', absolutePath], {
      windowsHide: true,
    });

    const entries = stdout.split(/\r?\n/).filter(Boolean).length;
    console.log(
      `OK ${basename(absolutePath)} (${formatBytes(info.size)}, ${entries} archive entries)`,
    );
    return;
  }

  throw new Error('Unknown backup format. Expected a .dump or .json.gz file.');
}

function printUsage() {
  console.log(`Karim platform database backup

Usage:
  node scripts/backup-db.mjs                 Create a backup in BACKUP_DIR
  node scripts/backup-db.mjs --verify FILE   Verify a backup file
  node scripts/backup-db.mjs --help          Show this message

Environment:
  DATABASE_URL             PostgreSQL connection string (required)
  BACKUP_DIR               Destination directory
  BACKUP_RETENTION_DAYS    Number of days to keep backups (default ${DEFAULT_RETENTION_DAYS})
  PG_DUMP_PATH             Optional explicit pg_dump path

If pg_dump is unavailable, the script writes a gzip-compressed JSON export.
`);
}

main().catch((error) => {
  console.error(`Backup failed: ${error.message}`);
  process.exitCode = 1;
});
