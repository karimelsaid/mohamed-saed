/**
 * رفع ملف تثبيت الإصدار على Google Drive (Resumable Upload)
 *-upload متسامح مع انقطاع النت: يكمل من آخر بايت ناجح
 * ثم يحدّث dist/latest-release.json بلينك التحميل المباشر ويدفعه لـ GitHub
 *
 * Usage: node scripts/upload-release-to-drive.js [path-to-setup.exe]
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { execSync } = require('child_process');

const CLIENT_ID = '679489814728-vd1r6af36pr3ce06s7btundrikn1vc20.apps.googleusercontent.com';
const CLIENT_SECRET = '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';
const CHUNK = 8 * 1024 * 1024; // 8MB
const MAX_CHUNK_RETRIES = 30;

const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version;

function findSetupExe() {
  const distDir = path.join(rootDir, 'dist');
  const candidates = fs.readdirSync(distDir)
    .filter(f => f.toLowerCase().endsWith('.exe') && f.includes(`Setup ${version}`))
    .map(f => ({ f, t: fs.statSync(path.join(distDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!candidates.length) throw new Error(`لا يوجد ملف Setup ${version}.exe في dist/`);
  return path.join(distDir, candidates[0].f);
}

const exePath = process.argv[2] ? path.resolve(process.argv[2]) : findSetupExe();
const exeName = path.basename(exePath);
console.log(`📦 ملف التثبيت: ${exeName} (${(fs.statSync(exePath).size / 1048576).toFixed(1)} MB)`);

function getDriveAuth() {
  const dbPath = path.join(process.env.APPDATA || '', 'SuitStore', 'data', 'suit-store.db');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'google_drive_auth'").get();
    if (!row?.value) throw new Error('لا توجد بيانات اعتماد Google Drive في قاعدة البيانات.');
    const auth = JSON.parse(row.value);
    if (!auth.refresh_token) throw new Error('لا يوجد Refresh Token — أعد ربط Google Drive من الإعدادات.');
    return auth;
  } finally { db.close(); }
}

async function refreshAccessToken(refreshToken) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    }).toString()
  });
  if (!res.ok) throw new Error(`فشل تجديد التوكن: ${await res.text()}`);
  return (await res.json()).access_token;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function createResumableSession(accessToken, fileSize, fileName) {
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'application/octet-stream',
      'X-Upload-Content-Length': String(fileSize)
    },
    body: JSON.stringify({ name: fileName, description: `Suit Store installer v${version}` })
  });
  if (!res.ok) throw new Error(`فشل إنشاء جلسة الرفع: ${res.status} ${await res.text()}`);
  const loc = res.headers.get('location');
  if (!loc) throw new Error('لم يرجع Google رابط جلسة الرفع.');
  return loc;
}

// استعلام عن آخر بايت مستلم من السيرفر (للاستكمال بعد انقطاع)
async function queryReceivedBytes(sessionUri, fileSize, accessToken) {
  const res = await fetch(sessionUri, {
    method: 'PUT',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Length': '0',
      'Content-Range': `bytes */${fileSize}`
    }
  });
  if (res.status === 200 || res.status === 201) return fileSize; // اكتمل بالفعل
  if (res.status === 308) {
    const range = res.headers.get('range'); // bytes=0-N
    if (range) {
      const last = parseInt(range.split('=')[1].split('-')[1], 10);
      if (!isNaN(last)) return last + 1;
    }
    return 0;
  }
  if (res.status === 404 || res.status === 410) throw new Error('جلسة الرفع منتهية — ستُعاد من البداية.');
  throw new Error(`خطأ في استعلام التقدم: ${res.status}`);
}

async function uploadFileResumable(sessionUri, filePath, fileSize, accessToken) {
  const fileName = path.basename(filePath);
  const fd = fs.openSync(filePath, 'r');
  let offset = 0;
  try {
    // محاولة معرفة نقطة الاستئناف لو فيه جلسة سابقة
    try { offset = await queryReceivedBytes(sessionUri, fileSize, accessToken); } catch (_) { offset = 0; }
    if (offset > 0) console.log(`  ↩️ استئناف من البايت ${offset} (${(offset / 1048576).toFixed(1)} MB)`);

    const buf = Buffer.allocUnsafe(CHUNK);
    let lastLog = Date.now();
    while (offset < fileSize) {
      const chunkSize = Math.min(CHUNK, fileSize - offset);
      fs.readSync(fd, buf, 0, chunkSize, offset);
      const chunk = buf.subarray(0, chunkSize);
      const end = offset + chunkSize - 1;

      let uploaded = false;
      for (let attempt = 1; attempt <= MAX_CHUNK_RETRIES && !uploaded; attempt++) {
        try {
          const res = await fetch(sessionUri, {
            method: 'PUT',
            headers: {
              'Authorization': `Bearer ${accessToken}`,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${offset}-${end}/${fileSize}`
            },
            body: chunk
          });
          if (res.status === 200 || res.status === 201) {
            const json = await res.json();
            console.log(`  ✅ تم رفع ${fileName} بنجاح!`);
            return json;
          }
          if (res.status === 308) {
            offset = await queryReceivedBytes(sessionUri, fileSize, accessToken);
            uploaded = true; // أعد حساب offset وحلقة while تكمل
            break;
          }
          const errText = await res.text();
          if (res.status >= 500 || res.status === 429 || res.status === 403) {
            console.log(`  ⚠️ محاولة ${attempt}/${MAX_CHUNK_RETRIES} فشلت (${res.status}) — إعادة بعد 5 ثوانٍ...`);
            await sleep(5000);
            continue;
          }
          throw new Error(`فشل الرفع (${res.status}): ${errText.slice(0, 300)}`);
        } catch (e) {
          if (attempt >= MAX_CHUNK_RETRIES) throw e;
          console.log(`  ⚠️ انقطاع شبكة (${e.message}) — استئناف المحاولة ${attempt}/${MAX_CHUNK_RETRIES}...`);
          await sleep(4000);
          try { offset = await queryReceivedBytes(sessionUri, fileSize, accessToken); } catch (_) {}
        }
      }
      offset = end + 1;
      if (Date.now() - lastLog > 15000) {
        console.log(`  ⏳ تقدّم: ${(offset / 1048576).toFixed(1)} / ${(fileSize / 1048576).toFixed(1)} MB (${Math.round(offset / fileSize * 100)}%)`);
        lastLog = Date.now();
      }
    }
    throw new Error('انتهت حلقة الرفع بدون استجابة نهائية.');
  } finally { fs.closeSync(fd); }
}

async function setPublicRead(accessToken, fileId) {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'reader', type: 'anyone' })
  });
  if (!res.ok) {
    const t = await res.text();
    if (!t.includes('already exists')) console.log(`  ⚠️ تعذر ضبط الصلاحية العامة: ${t.slice(0, 200)}`);
  }
}

async function main() {
  const auth = getDriveAuth();
  console.log('🔑 جاري تجديد توكن Google Drive...');
  const accessToken = await refreshAccessToken(auth.refresh_token);

  const fileSize = fs.statSync(exePath).size;
  console.log('🚀 إنشاء جلسة رفع resumable...');
  const sessionUri = await createResumableSession(accessToken, fileSize, exeName);
  console.log('📤 بدء الرفع (قابل للاستئناف تلقائياً)...');
  const file = await uploadFileResumable(sessionUri, exePath, fileSize, accessToken);
  console.log(`  📄 File ID: ${file.id}`);

  await setPublicRead(accessToken, file.id);

  const downloadUrl = `https://drive.usercontent.google.com/download?id=${file.id}&export=download&confirm=t`;
  console.log(`  🔗 رابط التحميل: ${downloadUrl}`);

  // تحديث manifest
  const manifestPath = path.join(rootDir, 'dist', 'latest-release.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.downloadUrl = downloadUrl;
  manifest.fileSizeBytes = fileSize;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`  ✓ تم تحديث latest-release.json → ${manifestPath}`);

  // دفع التغيير لـ GitHub (نفس آلية publish-release)
  const repoRoot = path.resolve(rootDir, '..', '..');
  console.log('\n[git] رفع manifest المحدث...');
  try {
    execSync('git add projects/mohamed-saed/dist/latest-release.json', { cwd: repoRoot, stdio: 'pipe' });
    execSync(`git commit -m "fix(release): v${version} host installer on Google Drive (github upload throttled)"`, { cwd: repoRoot, stdio: 'pipe' });
    execSync('git push origin main', { cwd: repoRoot, stdio: 'pipe' });
    try { execSync('git branch -D release-mohamed-saed', { cwd: repoRoot, stdio: 'pipe' }); } catch (_) {}
    execSync('git subtree split --prefix=projects/mohamed-saed -b release-mohamed-saed', { cwd: repoRoot, stdio: 'pipe' });
    execSync('git push mohamed-saed release-mohamed-saed:master --tags -f', { cwd: repoRoot, stdio: 'pipe' });
    console.log('  ✓ تم نشر manifest الجديد على GitHub.');
  } catch (e) {
    console.error('  ⚠️ فشل دفع Git — ادفع يدوياً:', e.message);
  }

  console.log('\n========================================================');
  console.log(`🎉 تم رفع المثبت على Google Drive ونشر التحديث v${version}!`);
  console.log('========================================================\n');
}

main().catch(e => { console.error('❌', e.message || e); process.exit(1); });
