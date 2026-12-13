/**
 * أمر واحد لرفع كل التعديلات إلى GitHub:
 *   npm run push                 → كوميت تلقائي + push على origin/main
 *   npm run push -- "رسالة"      → كوميت برسالة مخصصة + push
 *
 * ملاحظة: مستودع Git هو مجلد Kenouz الرئيسي (projects/mohamed-saed جواه)،
 * فالرفع بيشمل كل تعديلات المشروع مش بس مجلد mohamed-saed.
 */
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(rootDir, '..', '..');

function git(cmd) {
  return execSync(`git ${cmd}`, { cwd: repoRoot, encoding: 'utf8' }).trim();
}

// 1. فحص لو فيه تغييرات أصلاً
const status = git('status --porcelain');
if (!status) {
  console.log('✅ مفيش تغييرات جديدة — كل حاجة مرفوعة بالفعل.');
  process.exit(0);
}

// 2. كوميت كل التغييرات
const customMsg = process.argv.slice(2).join(' ').trim();
const defaultMsg = `chore: sync project updates ${new Date().toISOString().slice(0, 10)}`;
const msg = customMsg || defaultMsg;

git('add -A');
try {
  git(`commit -m "${msg.replace(/"/g, '\\"')}"`);
  console.log(`📝 تم إنشاء الكوميت: ${msg}`);
} catch (err) {
  console.log('ℹ️ مفيش كوميت جديد (التغييرات كانت متسجلة بالفعل).');
}

// 3. رفع على origin/main
git('push origin main');
console.log('🚀 تم رفع كل التحديثات إلى GitHub بنجاح (origin/main) ✅');
