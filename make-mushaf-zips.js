const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const ROOT = path.join(__dirname, 'Backend', 'uploads', 'mushaf_assets');

function walk(dir, base, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (fs.statSync(full).isDirectory()) walk(full, base, out);
    else out.push({ full, rel });
  }
  return out;
}

async function makeZip(folder, zipName) {
  const src = path.join(ROOT, folder);
  const files = walk(src, ROOT); // rel paths already include 'data/' or 'fonts/'
  const zip = new JSZip();
  for (const f of files) {
    zip.file(f.rel, fs.readFileSync(f.full));
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const out = path.join(ROOT, zipName);
  fs.writeFileSync(out, buf);
  console.log(`${zipName}: ${files.length} files, ${(buf.length / 1024 / 1024).toFixed(1)} MB`);
}

(async () => {
  await makeZip('data', 'data.zip');
  await makeZip('fonts', 'fonts.zip');
})();
