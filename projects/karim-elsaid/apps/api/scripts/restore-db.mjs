#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Client } from 'pg';
import {
  API_DIRECTORY,
  execFileAsync,
  findPostgresTool,
  loadEnvironment,
  quoteIdentifier,
} from './lib/backup-lib.mjs';

const JSON_FORMAT = 'json-gzip-v1';
const MAX_PARAMETERS = 60_000;

async function main() {
  const options = parseArguments(process.argv.slice(2));

  if (options.help) {
    printUsage();
    return;
  }

  if (!options.file) {
    throw new Error('Missing --file. Run with --help for usage.');
  }

  if (!options.force) {
    throw new Error(
      'Restore is destructive. Re-run with --force after confirming the target database is correct.',
    );
  }

  const databaseUrl = loadEnvironment();
  const file = resolve(options.file);

  const fileInfo = await stat(file).catch(() => null);

  if (!fileInfo?.isFile()) {
    throw new Error(`Backup file not found: ${file}`);
  }

  if (process.env.NODE_ENV === 'production' && !options.allowProduction) {
    throw new Error(
      'Refusing to restore into NODE_ENV=production. Pass --allow-production only for a verified disaster recovery.',
    );
  }

  if (!options.skipSafetyBackup) {
    console.log('Creating a safety backup before restoring…');
    await execFileAsync(process.execPath, [join(API_DIRECTORY, 'scripts', 'backup-db.mjs')], {
      cwd: API_DIRECTORY,
      windowsHide: true,
      timeout: 30 * 60 * 1000,
    });
  }

  if (file.endsWith('.dump')) {
    await restoreCustomDump(databaseUrl, file);
    return;
  }

  if (file.endsWith('.json.gz')) {
    await restoreJsonBackup(databaseUrl, file);
    return;
  }

  throw new Error('Unknown backup format. Expected a .dump or .json.gz file.');
}

async function restoreCustomDump(databaseUrl, file) {
  const pgRestore = await findPostgresTool('pg_restore');

  if (!pgRestore) {
    throw new Error(
      'pg_restore is required to restore .dump files. Install PostgreSQL client tools or restore the JSON backup instead.',
    );
  }

  await execFileAsync(
    pgRestore,
    [
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
      '--dbname',
      databaseUrl,
      file,
    ],
    { windowsHide: true, timeout: 60 * 60 * 1000 },
  );

  console.log(`Restore complete from ${file}`);
}

async function restoreJsonBackup(databaseUrl, file) {
  const data = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'), reviveValue);

  if (data?.meta?.format !== JSON_FORMAT) {
    throw new Error('Unsupported or corrupt JSON backup format');
  }

  const tableNames = Object.keys(data.tables ?? {});

  if (tableNames.length === 0) {
    throw new Error('The backup does not contain any tables');
  }

  const client = new Client({
    connectionString: databaseUrl,
    application_name: 'karim-platform-restore',
  });

  await client.connect();

  try {
    const insertOrder = await getInsertOrder(client, tableNames);

    await client.query('BEGIN');

    try {
      await client.query(
        `TRUNCATE TABLE ${insertOrder
          .map((table) => `"public".${quoteIdentifier(table)}`)
          .join(', ')} CASCADE`,
      );

      for (const table of insertOrder) {
        await insertRows(client, table, data.tables[table] ?? []);
      }

      for (const table of tableNames) {
        const expected = data.tables[table]?.length ?? 0;
        const result = await client.query(
          `select count(*)::int as count from "public".${quoteIdentifier(table)}`,
        );
        const actual = result.rows[0]?.count ?? 0;

        if (actual !== expected) {
          throw new Error(`Row count mismatch for ${table}: expected ${expected}, found ${actual}`);
        }
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    console.log(`Restore complete from ${file}`);
    console.log(`  database: ${data.meta.database}`);
    console.log(`  tables: ${tableNames.length}`);

    for (const table of data.meta.tables ?? []) {
      console.log(`    ${table.name}: ${table.rows} rows`);
    }
  } finally {
    await client.end();
  }
}

/**
 * Orders tables so that parents are inserted before children, based on foreign keys.
 */
async function getInsertOrder(client, tableNames) {
  const result = await client.query(`
    select tc.table_name as child, ccu.table_name as parent
    from information_schema.table_constraints tc
    join information_schema.constraint_column_usage ccu
      on ccu.constraint_name = tc.constraint_name
     and ccu.constraint_schema = tc.constraint_schema
    where tc.constraint_type = 'FOREIGN KEY'
      and tc.table_schema = 'public'
  `);

  const tables = new Set(tableNames);
  const edges = new Map();

  for (const row of result.rows) {
    if (row.child === row.parent || !tables.has(row.child) || !tables.has(row.parent)) {
      continue;
    }

    if (!edges.has(row.parent)) {
      edges.set(row.parent, new Set());
    }

    edges.get(row.parent).add(row.child);
  }

  const inDegree = new Map(tableNames.map((table) => [table, 0]));

  for (const children of edges.values()) {
    for (const child of children) {
      inDegree.set(child, (inDegree.get(child) ?? 0) + 1);
    }
  }

  const queue = tableNames.filter((table) => inDegree.get(table) === 0);
  const order = [];

  while (queue.length > 0) {
    const table = queue.shift();
    order.push(table);

    for (const child of edges.get(table) ?? []) {
      inDegree.set(child, inDegree.get(child) - 1);

      if (inDegree.get(child) === 0) {
        queue.push(child);
      }
    }
  }

  if (order.length !== tableNames.length) {
    throw new Error(
      'Cannot determine a safe insert order: the backup contains a circular foreign key',
    );
  }

  return order;
}

async function insertRows(client, table, rows) {
  if (rows.length === 0) {
    return;
  }

  const columns = Object.keys(rows[0]);

  if (columns.length === 0) {
    return;
  }

  const batchSize = Math.max(1, Math.floor(MAX_PARAMETERS / columns.length));
  const columnList = columns.map(quoteIdentifier).join(', ');

  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const values = [];
    const tuples = batch.map((row) => {
      const placeholders = columns.map((column) => {
        values.push(row[column] ?? null);
        return `$${values.length}`;
      });

      return `(${placeholders.join(', ')})`;
    });

    await client.query(
      `insert into "public".${quoteIdentifier(table)} (${columnList}) values ${tuples.join(', ')}`,
      values,
    );
  }
}

function reviveValue(key, value) {
  if (value && typeof value === 'object' && value.$type === 'bigint') {
    return value.value;
  }

  if (value && typeof value === 'object' && value.$type === 'buffer') {
    return Buffer.from(value.base64, 'base64');
  }

  return value;
}

function parseArguments(argv) {
  const options = {
    file: null,
    force: false,
    allowProduction: false,
    skipSafetyBackup: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    switch (argument) {
      case '--file':
      case '-f':
        options.file = argv[index + 1];
        index += 1;
        break;
      case '--force':
        options.force = true;
        break;
      case '--allow-production':
        options.allowProduction = true;
        break;
      case '--skip-safety-backup':
        options.skipSafetyBackup = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${argument}`);
    }
  }

  return options;
}

function printUsage() {
  console.log(`Karim platform database restore

Usage:
  node scripts/restore-db.mjs --file <backup> --force [options]

Options:
  --file, -f <path>        Backup file (.dump or .json.gz)
  --force                  Required acknowledgement that the restore is destructive
  --allow-production       Allow restore when NODE_ENV=production
  --skip-safety-backup     Do not create a backup before restoring
  --help, -h               Show this message

The script truncates the public schema tables and restores the backup inside a transaction.
`);
}

main().catch((error) => {
  console.error(`Restore failed: ${error.message}`);
  process.exitCode = 1;
});
