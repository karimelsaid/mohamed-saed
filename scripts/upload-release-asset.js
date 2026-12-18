const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

function getGitToken() {
  const argToken = (process.argv.slice(2).find(a => !a.startsWith('--'))) || '';
  if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || argToken) {
    return process.env.GITHUB_TOKEN || process.env.GH_TOKEN || argToken;
  }
  try {
    const cp = require('child_process');
    const out = cp.execSync('git credential fill', { input: 'protocol=https\nhost=github.com\n\n', stdio: ['pipe', 'pipe', 'ignore'] }).toString();
    const match = out.match(/^password=(.+)$/m);
    if (match && match[1]) return match[1].trim();
  } catch (_) {}
  return '';
}

const TOKEN = getGitToken();
const REPO = 'karimelsaid/mohamed-saed';
const pkgPath = path.resolve(__dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const TAG = `v${pkg.version}`;
const distDir = path.resolve(__dirname, '..', 'dist');
// اسم ملف التثبيت بيتولّد من اسم المتجر — ندوّر على أحدث Setup بالإصدار الحالي
const setupCandidates = fs.readdirSync(distDir)
  .filter(f => f.toLowerCase().endsWith('.exe') && f.includes(`Setup ${pkg.version}`))
  .map(f => ({ f, t: fs.statSync(path.join(distDir, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t);
const EXE_PATH = setupCandidates.length ? path.join(distDir, setupCandidates[0].f) : null;

if (!EXE_PATH || !fs.existsSync(EXE_PATH)) {
  console.error(`Installer EXE not found for version ${pkg.version} in:`, distDir);
  process.exit(1);
}
console.log('Using installer:', path.basename(EXE_PATH));

function githubRequest(url, options = {}, data = null) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const reqOptions = {
      hostname: parsed.hostname,
      port: 443,
      path: parsed.pathname + parsed.search,
      method: options.method || 'GET',
      headers: {
        'User-Agent': 'SuitStoreUploader',
        'Authorization': `Bearer ${TOKEN}`,
        'Accept': 'application/vnd.github.v3+json',
        ...(options.headers || {})
      }
    };

    const req = https.request(reqOptions, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const parsedBody = body ? JSON.parse(body) : {};
          resolve({ status: res.statusCode, headers: res.headers, data: parsedBody });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, data: body });
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(10 * 60 * 1000, () => {
      req.destroy(new Error('انتهت مهلة الاتصال (10 دقائق) — تحقق من الإنترنت وحاول مجدداً'));
    });
    if (options.onUploadProgress) {
      let sent = 0;
      const timer = setInterval(() => {
        const written = req.socket ? req.socket.bytesWritten : sent;
        if (written > sent) {
          sent = written;
          options.onUploadProgress(sent);
        }
      }, 1000);
      req.on('close', () => clearInterval(timer));
    }
    if (data) {
      if (Buffer.isBuffer(data)) {
        req.write(data);
      } else if (typeof data === 'string') {
        req.write(data);
      } else {
        req.write(JSON.stringify(data));
      }
    }
    req.end();
  });
}

// حذف الإصدارات القديمة على GitHub — الاحتفاظ بآخر إصدار فقط لتوفير مساحة الـ Releases
async function pruneOldReleases(keepTag) {
  console.log('\n3. تنظيف إصدارات GitHub القديمة (الاحتفاظ بآخر إصدار فقط)...');
  const listRes = await githubRequest(`https://api.github.com/repos/${REPO}/releases?per_page=100`);
  if (listRes.status !== 200 || !Array.isArray(listRes.data)) {
    console.warn('  ⚠️ تعذر جلب قائمة الإصدارات:', listRes.status);
    return;
  }
  const stale = listRes.data.filter(r =>
    r.tag_name !== keepTag && /^v\d+\.\d+\.\d+$/.test(r.tag_name || '')
  );
  if (stale.length === 0) {
    console.log('  ✓ لا توجد إصدارات قديمة للحذف.');
    return;
  }
  for (const rel of stale) {
    const delRes = await githubRequest(`https://api.github.com/repos/${REPO}/releases/${rel.id}`, { method: 'DELETE' });
    if (delRes.status === 204) {
      console.log(`  🗑️ تم حذف الإصدار القديم: ${rel.tag_name}`);
    } else {
      console.warn(`  ⚠️ فشل حذف ${rel.tag_name}:`, delRes.status);
    }
  }
  console.log(`  ✓ تم حذف ${stale.length} إصدار قديم من GitHub.`);
}

// رفع الـ asset عبر curl.exe — أستقر من https.request للملفات الكبيرة ( + retry)
function curlAvailable() {
  try {
    const r = spawnSync('curl.exe', ['--version'], { stdio: 'ignore' });
    return r.status === 0;
  } catch (_) { return false; }
}

function curlUploadAsset(filePath, url) {
  return new Promise((resolve, reject) => {
    const p = spawn('curl.exe', [
      '--fail-with-body', '-X', 'POST',
      '-H', `Authorization: Bearer ${TOKEN}`,
      '-H', 'Content-Type: application/octet-stream',
      '-H', 'Accept: application/vnd.github.v3+json',
      '--data-binary', `@${filePath}`,
      '--retry', '2', '--retry-all-errors', '--connect-timeout', '30',
      '-o', '-', '-w', '\n__HTTP_CODE__:%{http_code}',
      url
    ]);
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.pipe(process.stderr); // شريط تقدم curl الحقيقي
    p.on('error', reject);
    p.on('close', (code) => {
      const m = out.match(/__HTTP_CODE__:(\d{3})/);
      const status = m ? Number(m[1]) : (code === 0 ? 201 : 0);
      const body = out.replace(/__HTTP_CODE__:\d{3}\s*$/, '');
      let data; try { data = JSON.parse(body); } catch (_) { data = body; }
      resolve({ status, data });
    });
  });
}

async function main() {
  // وضع التنظيف فقط: node scripts/upload-release-asset.js --prune-only
  if (process.argv.includes('--prune-only')) {
    await pruneOldReleases(TAG);
    return;
  }

  console.log(`1. Creating or getting release for tag ${TAG} on ${REPO}...`);

  // Check if release exists
  let release = null;
  const getRes = await githubRequest(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`);
  if (getRes.status === 200 && getRes.data?.id) {
    release = getRes.data;
    console.log(`  ✓ Release exists (ID: ${release.id})`);
  } else {
    // Create release
    let releaseNotes = `تحديث رسمي جديد للإصدار ${TAG}`;
    try {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'dist', 'latest-release.json'), 'utf8'));
      if (manifest.releaseNotes) releaseNotes = manifest.releaseNotes;
    } catch (_) {}
    const createRes = await githubRequest(`https://api.github.com/repos/${REPO}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      tag_name: TAG,
      name: `Release ${TAG} - نظام إدارة محلات البدل`,
      body: releaseNotes,
      draft: false,
      prerelease: false
    });

    if (createRes.status === 201 && createRes.data?.id) {
      release = createRes.data;
      console.log(`  ✓ Created release successfully (ID: ${release.id})`);
    } else {
      console.error('Failed to create release:', createRes.status, createRes.data);
      process.exit(1);
    }
  }

  // Upload Asset
  console.log('\n2. Uploading installer asset to release...');
  const stats = fs.statSync(EXE_PATH);
  const fileSizeMb = (stats.size / 1024 / 1024).toFixed(1);
  console.log(`  File size: ${fileSizeMb} MB`);

  const assetName = `suit-store-update-${pkg.version}.exe`;
  const uploadUrl = release.upload_url.replace('{?name,label}', `?name=${encodeURIComponent(assetName)}`);

  console.log(`  Uploading ${assetName} to ${uploadUrl}...`);

  let uploadOk = false;
  let uploadErr = null;
  if (curlAvailable()) {
    console.log('  (رفع عبر curl.exe مع شريط تقدم حقيقي)');
    try {
      const r = await curlUploadAsset(EXE_PATH, uploadUrl);
      uploadOk = r.status === 201;
      if (!uploadOk) uploadErr = r.data;
    } catch (e) {
      uploadErr = e.message;
    }
  } else {
    const fileBuffer = fs.readFileSync(EXE_PATH);
    const totalBytes = fileBuffer.length;
    let lastPct = -1;
    const uploadRes = await githubRequest(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': totalBytes
      },
      onUploadProgress: (sent) => {
        const pct = Math.min(99, Math.floor((sent / totalBytes) * 100));
        if (pct !== lastPct) {
          lastPct = pct;
          process.stdout.write(`\r  ⬆️  ${pct}% (${(sent / 1048576).toFixed(1)} / ${fileSizeMb} MB)   `);
        }
      }
    }, fileBuffer).catch(e => ({ status: 0, data: e.message }));
    process.stdout.write('\n');
    uploadOk = uploadRes.status === 201;
    if (!uploadOk) uploadErr = uploadRes.data;
  }

  if (uploadOk) {
    console.log(`\n========================================================`);
    console.log(`✅ Asset uploaded successfully to GitHub Release!`);
    console.log(`Download URL: https://github.com/${REPO}/releases/download/${TAG}/${assetName}`);
    console.log(`========================================================\n`);
  } else {
    console.error('Asset upload failed:', uploadErr);
  }

  await pruneOldReleases(TAG);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
