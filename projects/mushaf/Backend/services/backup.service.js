const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const mongoose = require('mongoose');
const { google } = require('googleapis');
const { auth } = require('../config/drive');

const BACKUP_DIR = path.join(__dirname, '..', 'backups');
const MANIFEST_PATH = path.join(BACKUP_DIR, 'manifest.json');
const DRIVE_FOLDER_NAME = 'Karamawy-Backups';

function ensureBackupDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function readManifest() {
  try {
    if (fs.existsSync(MANIFEST_PATH)) {
      return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    }
  } catch (e) {
    console.error('Error reading backup manifest:', e.message);
  }
  return { backups: [] };
}

function writeManifest(manifest) {
  ensureBackupDir();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
}

async function getDriveClient() {
  return google.drive({ version: 'v3', auth });
}

async function getOrCreateBackupFolder(drive) {
  const res = await drive.files.list({
    q: `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fields: 'files(id, name)',
    spaces: 'drive'
  });
  if (res.data.files && res.data.files.length > 0) {
    return res.data.files[0].id;
  }
  const created = await drive.files.create({
    requestBody: {
      name: DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder'
    },
    fields: 'id'
  });
  return created.data.id;
}

async function dumpDatabase() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database not connected');

  const collections = await db.listCollections().toArray();
  const dump = {};
  let totalDocs = 0;

  for (const col of collections) {
    const name = col.name;
    if (name.startsWith('system.')) continue;
    try {
      const docs = await db.collection(name).find({}).toArray();
      dump[name] = docs;
      totalDocs += docs.length;
    } catch (e) {
      console.error(`Backup: failed to dump collection ${name}:`, e.message);
      dump[name] = { __error: e.message };
    }
  }

  return { dump, totalDocs, collectionCount: Object.keys(dump).length };
}

async function uploadToDrive(filePath, fileName) {
  const drive = await getDriveClient();
  const folderId = await getOrCreateBackupFolder(drive);

  const fileSize = fs.statSync(filePath).size;
  const res = await drive.files.create({
    requestBody: {
      name: fileName,
      parents: [folderId]
    },
    media: {
      mimeType: 'application/gzip',
      body: fs.createReadStream(filePath)
    },
    fields: 'id, name, size, webViewLink, createdTime'
  });

  return {
    driveFileId: res.data.id,
    driveName: res.data.name,
    driveSize: Number(res.data.size) || fileSize,
    driveLink: res.data.webViewLink,
    driveCreatedAt: res.data.createdTime
  };
}

async function runBackup(options = {}) {
  const { uploadToGoogleDrive = true } = options;
  ensureBackupDir();

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `kenouz-backup-${timestamp}.json.gz`;
  const filePath = path.join(BACKUP_DIR, fileName);

  console.log('🗄️ [Backup] Starting database dump...');
  const { dump, totalDocs, collectionCount } = await dumpDatabase();
  console.log(`🗄️ [Backup] Dumped ${totalDocs} documents from ${collectionCount} collections`);

  const jsonStr = JSON.stringify({
    app: 'karamawy',
    createdAt: new Date().toISOString(),
    mongoUri: mongoose.connection.host,
    dbName: mongoose.connection.name,
    collectionCount,
    totalDocs,
    data: dump
  });

  const compressed = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'), { level: 6 });
  fs.writeFileSync(filePath, compressed);
  const sizeBytes = fs.statSync(filePath).size;
  console.log(`🗄️ [Backup] Local file written: ${fileName} (${(sizeBytes / 1024 / 1024).toFixed(2)} MB)`);

  const entry = {
    file: fileName,
    sizeBytes,
    createdAt: new Date().toISOString(),
    collectionCount,
    totalDocs,
    driveUploaded: false,
    driveLink: null
  };

  if (uploadToGoogleDrive) {
    try {
      const driveInfo = await uploadToDrive(filePath, fileName);
      entry.driveUploaded = true;
      entry.driveFileId = driveInfo.driveFileId;
      entry.driveLink = driveInfo.driveLink;
      console.log(`☁️ [Backup] Uploaded to Google Drive: ${driveInfo.driveLink}`);
    } catch (driveErr) {
      console.error('❌ [Backup] Google Drive upload failed:', driveErr.message);
      entry.driveError = driveErr.message;
    }
  }

  const manifest = readManifest();
  manifest.backups.unshift(entry);
  manifest.backups = manifest.backups.slice(0, 100); // keep last 100
  writeManifest(manifest);

  return entry;
}

function listBackups() {
  const manifest = readManifest();
  return manifest.backups || [];
}

function getBackupFilePath(fileName) {
  const safe = path.basename(fileName);
  const filePath = path.join(BACKUP_DIR, safe);
  return fs.existsSync(filePath) ? filePath : null;
}

function deleteOldBackups(keepCount = 14) {
  const manifest = readManifest();
  const backups = manifest.backups || [];
  const toDelete = backups.slice(keepCount);
  toDelete.forEach(b => {
    const p = getBackupFilePath(b.file);
    if (p) fs.unlinkSync(p);
  });
  manifest.backups = backups.slice(0, keepCount);
  writeManifest(manifest);
  return toDelete.length;
}

module.exports = { runBackup, listBackups, getBackupFilePath, deleteOldBackups, BACKUP_DIR };
