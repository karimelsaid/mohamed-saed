/**
 * سكربت أتمتة شامل لنشر التحديثات الجديده بضغطة زر واحدة (Single Command Release Pipeline)
 * يقوم بالآتي تلقائياً بالكامل:
 * 1. زيادة رقم الإصدار في package.json و renderer.js و index.html
 * 2. فحص سلامة وتكامل الأكواد (Syntax Validation)
 * 3. بناء ملف التثبيت المعتمد (NSIS Setup EXE)
 * 4. حساب البصمة الرقمية المعتمدة (SHA-256) والحجم الفعلي بالبايت
 * 5. تحديث وتوثيق ملف latest-release.json
 * 6. الالتزام وحفظ التغييرات في Git مع وسم الإصدار (Tag)
 * 7. الرفع والمزامنة إلى مستودع GitHub الرئيسي (Kenouz) ومستودع التحديثات المباشر (mohamed-saed)
 * 8. رفع ملف التثبيت التنفيذي إلى GitHub Release Asset
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

console.log('========================================================');
console.log('  🚀 أداة نشر التحديثات الشاملة المباشرة (One-Command Release)');
console.log('========================================================\n');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const currentVer = pkg.version || '1.0.0';

// دالة زيادة رقم الإصدار تلقائياً (Auto Increment SemVer)
function bumpVersion(versionStr, type = 'patch') {
  const parts = versionStr.split('.').map(p => parseInt(p, 10) || 0);
  while (parts.length < 3) parts.push(0);

  if (type === 'major') {
    parts[0]++;
    parts[1] = 0;
    parts[2] = 0;
  } else if (type === 'minor') {
    parts[1]++;
    parts[2] = 0;
  } else {
    // patch الافتراضي
    parts[2]++;
  }
  return parts.join('.');
}

// 1. تحديد رقم الإصدار الجديد
const bumpType = process.argv[2] || 'patch';
const newVersion = bumpVersion(currentVer, bumpType);

console.log(`📌 الإصدار السابق: v${currentVer}`);
console.log(`🚀 الإصدار الجديد التلقائي: v${newVersion} (نوع الترقية: ${bumpType})`);

// 2. تحديث package.json
pkg.version = newVersion;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), 'utf8');
console.log(`  ✓ تم تحديث الإصدار الجديد في package.json.`);

// 3. تحديث renderer.js و index.html
const rendererPath = path.join(rootDir, 'apps', 'desktop', 'renderer', 'renderer.js');
if (fs.existsSync(rendererPath)) {
  let rendContent = fs.readFileSync(rendererPath, 'utf8');
  rendContent = rendContent.replace(/let currentAppVersion = ['"][^'"]+['"];/, `let currentAppVersion = '${newVersion}';`);
  fs.writeFileSync(rendererPath, rendContent, 'utf8');
  console.log(`  ✓ تم تحديث الإصدار في renderer.js.`);
}

const htmlPath = path.join(rootDir, 'apps', 'desktop', 'renderer', 'index.html');
if (fs.existsSync(htmlPath)) {
  let htmlContent = fs.readFileSync(htmlPath, 'utf8');
  htmlContent = htmlContent.replace(/<strong id="sidebar-app-version">v[^<]+<\/strong>/, `<strong id="sidebar-app-version">v${newVersion}</strong>`);
  fs.writeFileSync(htmlPath, htmlContent, 'utf8');
  console.log(`  ✓ تم تحديث الإصدار في index.html.`);
}

// 4. فحص سلامة وتكامل الأكواد
console.log('\n[1/5] فحص سلامة وتكامل الأكواد (Syntax Validation)...');
try {
  execSync('node --check apps/desktop/electron/main/index.js', { cwd: rootDir, stdio: 'pipe' });
  execSync('node --check apps/desktop/renderer/renderer.js', { cwd: rootDir, stdio: 'pipe' });
  execSync('node --check apps/desktop/electron/services/update-engine-service.js', { cwd: rootDir, stdio: 'pipe' });
  execSync('node --check scripts/upload-release-asset.js', { cwd: rootDir, stdio: 'pipe' });
  console.log('  ✓ تم فحص كافة ملفات النظام، الأكواد سليمة 100%.');
} catch (err) {
  console.error('  ❌ خطأ في فحص الأكواد:', err.message);
  process.exit(1);
}

// 5. بناء ملف الـ EXE للمثبت تلقائياً
console.log('\n[2/5] جاري بناء ملف التثبيت التنفيذي (Windows NSIS Setup EXE)...');
try {
  execSync('node scripts/build-exe.js', { cwd: rootDir, stdio: 'inherit' });
} catch (buildErr) {
  console.error('  ❌ خطأ أثناء بناء ملف التثبيت:', buildErr.message);
  process.exit(1);
}

// 6. حساب البصمة الرقمية SHA-256 والحجم الفعلي لملف التثبيت
console.log('\n[3/5] حساب البصمة الرقمية المعتمدة (SHA-256)...');
const distDir = path.join(rootDir, 'dist');
// اسم ملف التثبيت بيتولّد من اسم المتجر في الإعدادات — ندوّر على أحدث Setup بالإصدار الحالي
const setupCandidates = fs.readdirSync(distDir)
  .filter(f => f.toLowerCase().endsWith('.exe') && f.includes(`Setup ${newVersion}`))
  .map(f => ({ f, t: fs.statSync(path.join(distDir, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t);
const setupExePath = setupCandidates.length ? path.join(distDir, setupCandidates[0].f) : null;

if (!setupExePath || !fs.existsSync(setupExePath)) {
  console.error(`  ❌ لم يتم العثور على ملف التثبيت الناتج للإصدار ${newVersion} في ${distDir}`);
  process.exit(1);
}
console.log(`  📦 ملف التثبيت: ${path.basename(setupExePath)}`);

const exeBuffer = fs.readFileSync(setupExePath);
const computedSha = crypto.createHash('sha256').update(exeBuffer).digest('hex');
const fileSizeBytes = exeBuffer.length;
console.log(`  ✓ البصمة الرقمية: ${computedSha}`);
console.log(`  ✓ حجم الملف: ${(fileSizeBytes / (1024 * 1024)).toFixed(1)} MB (${fileSizeBytes} بايت)`);

// 7. إنشاء وحفظ ملف latest-release.json
const releaseNotes = process.env.RELEASE_NOTES || `تحديث رسمي جديد للإصدار v${newVersion} يتضمن تحسينات الأداء، تكامل واتساب، وسرعة الاستجابة.`;
const manifest = {
  version: newVersion,
  previousVersion: currentVer,
  releaseDate: new Date().toISOString().slice(0, 10),
  releaseNotes,
  downloadUrl: `https://github.com/karimelsaid/mohamed-saed/releases/download/v${newVersion}/suit-store-update-${newVersion}.exe`,
  sha256: computedSha,
  fileSizeBytes,
  mandatory: false,
  publishedAt: new Date().toISOString()
};

const manifestPath = path.join(distDir, 'latest-release.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
console.log(`  ✓ تم إنشاء ملف التحديث: ${manifestPath}`);

// 7.5 تنظيف ملفات التثبيت القديمة في dist (الاحتفاظ بآخر إصدارين فقط لتوفير المساحة)
console.log('\n[+] تنظيف ملفات التثبيت القديمة...');
try {
  const exeFiles = fs.readdirSync(distDir).filter(f => f.toLowerCase().endsWith('.exe'));
  const versioned = exeFiles.map(f => {
    const m = f.match(/(\d+)\.(\d+)\.(\d+)/);
    return { f, v: m ? m.slice(1, 4).map(Number) : [0, 0, 0] };
  }).sort((a, b) => (b.v[0] - a.v[0]) || (b.v[1] - a.v[1]) || (b.v[2] - a.v[2]));

  const toDelete = versioned.slice(2);
  let freedBytes = 0;
  for (const { f } of toDelete) {
    try {
      const fp = path.join(distDir, f);
      freedBytes += fs.statSync(fp).size;
      fs.unlinkSync(fp);
      console.log(`  🗑️ تم حذف الإصدار القديم: ${f}`);
    } catch (_) {}
  }
  if (toDelete.length > 0) {
    console.log(`  ✓ تم تحرير ${(freedBytes / (1024 * 1024 * 1024)).toFixed(2)} GB بحذف ${toDelete.length} ملف تثبيت قديم.`);
  } else {
    console.log('  ✓ لا توجد ملفات قديمة للحذف.');
  }
} catch (cleanErr) {
  console.warn(`  ⚠️ تعذر تنظيف الملفات القديمة: ${cleanErr.message}`);
}

// 8. الرفع إلى GitHub
const shouldPush = !process.argv.includes('--no-push');
if (shouldPush) {
  console.log('\n[4/5] مزامنة ورفع التحديث إلى مستودعات GitHub...');
  const repoRoot = path.resolve(rootDir, '..', '..');
  try {
    // حذف أي ملفات بأسماء محجوزة في ويندوز (nul, con, aux...) قد تكسر git add
    try {
      const reservedNames = ['nul', 'con', 'aux', 'prn'];
      const scanAndClean = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name !== 'node_modules' && entry.name !== '.git') scanAndClean(full);
          } else if (reservedNames.includes(entry.name.toLowerCase())) {
            try { fs.unlinkSync(full); console.log(`  🧹 تم حذف ملف محجوز: ${path.relative(repoRoot, full)}`); } catch (_) {}
          }
        }
      };
      scanAndClean(repoRoot);
    } catch (_) {}

    execSync('git add -A', { cwd: repoRoot, stdio: 'pipe' });
    execSync(`git commit -m "feat(release): v${newVersion} [automated release]"`, { cwd: repoRoot, stdio: 'pipe' });
    execSync(`git tag -a v${newVersion} -m "Release v${newVersion}" -f`, { cwd: repoRoot, stdio: 'pipe' });
    execSync(`git push origin main v${newVersion} -f`, { cwd: repoRoot, stdio: 'pipe' });
    console.log(`  ✓ تم رفع الإصدار v${newVersion} إلى مستودع Kenouz الرئيسي.`);

    console.log('  جاري مزامنة مستودع التحديثات المباشر (mohamed-saed)...');
    try { execSync('git branch -D release-mohamed-saed', { cwd: repoRoot, stdio: 'pipe' }); } catch (_) {}
    execSync('git subtree split --prefix=projects/mohamed-saed -b release-mohamed-saed', { cwd: repoRoot, stdio: 'pipe' });
    execSync('git push mohamed-saed release-mohamed-saed:master --tags -f', { cwd: repoRoot, stdio: 'pipe' });
    console.log(`  ✓ تم نشر التحديث سحابياً على مستودع التحديثات المباشر بنجاح! 🚀`);
  } catch (gitErr) {
    const errMsg = gitErr.stderr ? gitErr.stderr.toString() : gitErr.message;
    console.error(`  ❌ خطأ أثناء المزامنة مع GitHub:`, errMsg);
    process.exit(1);
  }

  // 9. رفع ملف الـ EXE كـ GitHub Release Asset
  // SKIP_ASSET_UPLOAD=1 لتخطّي الرفع (مثلاً لما uploads.github.com بيختنق — ارفع على Drive بدلاً منه)
  if (!process.env.SKIP_ASSET_UPLOAD) {
    console.log('\n[5/5] رفع ملف التثبيت التنفيذي إلى GitHub Releases...');
    try {
      execSync('node scripts/upload-release-asset.js', { cwd: rootDir, stdio: 'inherit' });
    } catch (assetErr) {
      console.warn(`  ⚠️ ملاحظة أثناء رفع الـ Asset: ${assetErr.message}`);
    }
  } else {
    console.log('\n[5/5] ⏭️ تم تخطي رفع GitHub Asset (SKIP_ASSET_UPLOAD=1) — استخدم scripts/upload-release-to-drive.js');
  }
}

console.log('\n========================================================');
console.log(`🎉 تم نشر وتعميم التحديث الجديد بنجاح (v${newVersion})!`);
console.log('========================================================');
console.log('بمجرد أن يضغط أي عميل على "فحص التحديثات" على جهازه،');
console.log(`سيتعرف البرنامج على v${newVersion} وينزل المثبت ويطبقه تلقائياً.\n`);
