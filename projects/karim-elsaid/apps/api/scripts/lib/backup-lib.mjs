import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, constants, createReadStream } from 'node:fs';
import { appendFile, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';

const execFileAsync = promisify(execFile);
const scriptsDirectory = dirname(fileURLToPath(import.meta.url));

export const API_DIRECTORY = resolve(scriptsDirectory, '..', '..');
export const BACKUP_FILE_PATTERN = /^karim-platform-\d{8}-\d{6}\.(dump|json\.gz)$/;

/**
 * Loads `apps/api/.env` regardless of the directory the script was started from.
 */
export function loadEnvironment() {
  dotenv.config({ path: join(API_DIRECTORY, '.env'), quiet: true });

  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. Create apps/api/.env from apps/api/.env.example.');
  }

  return databaseUrl;
}

export function backupDirectory() {
  return process.env.BACKUP_DIR?.trim() || join(homedir(), 'Backups', 'karim-platform');
}

export async function ensureDirectory(directory) {
  await mkdir(directory, { recursive: true });
  return directory;
}

export function createFileStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');

  return [
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`,
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`,
  ].join('-');
}

export function createLogger(logPath) {
  return async (message) => {
    const line = `[${new Date().toISOString()}] ${message}`;
    console.log(line);
    await appendFile(logPath, `${line}\n`, 'utf8');
  };
}

export async function sha256File(filePath) {
  const hash = createHash('sha256');

  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}

export async function pruneOldBackups(directory, retentionDays, log = async () => {}) {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
    return [];
  }

  const cutoff = Date.now() - retentionDays * 86_400_000;
  const removed = [];

  for (const name of await readdir(directory)) {
    if (!BACKUP_FILE_PATTERN.test(name)) {
      continue;
    }

    const filePath = join(directory, name);
    const info = await stat(filePath);

    if (info.mtimeMs >= cutoff) {
      continue;
    }

    await unlink(filePath).catch(() => undefined);
    await unlink(`${filePath}.sha256`).catch(() => undefined);
    removed.push(name);
    await log(`removed expired backup ${name}`);
  }

  return removed;
}

/**
 * Resolves a PostgreSQL client tool from PATH, an explicit environment variable, or the
 * standard Windows installation directories.
 */
export async function findPostgresTool(toolName) {
  const environmentName = `${toolName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_PATH`;
  const configured = process.env[environmentName];

  if (configured && (await canRun(configured))) {
    return configured;
  }

  if (await canRun(toolName)) {
    return toolName;
  }

  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
    .filter(Boolean)
    .map((root) => join(root, 'PostgreSQL'));

  for (const root of roots) {
    try {
      const versions = (await readdir(root)).sort().reverse();

      for (const version of versions) {
        const candidate = join(
          root,
          version,
          'bin',
          process.platform === 'win32' ? `${toolName}.exe` : toolName,
        );

        if (await canRun(candidate)) {
          return candidate;
        }
      }
    } catch {
      // The directory does not exist on this machine.
    }
  }

  return null;
}

export function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

export async function fileExists(filePath) {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export { execFileAsync };

async function canRun(command) {
  try {
    await execFileAsync(command, ['--version'], { windowsHide: true });
    return true;
  } catch {
    return false;
  }
}
