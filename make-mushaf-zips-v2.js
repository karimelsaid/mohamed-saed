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

// Zip the CONTENTS of <mushaf>/ so entries are "data/..." and "fonts/..."
async function makeZip(mushaf, sub, zipName) {
  const src = path.join(ROOT, mushaf, sub);
  if (!fs.existsSync(src)) { console.log(`skip ${mushaf}/${sub}: missing`); return; }
  const files = walk(src, path.join(ROOT, mushaf)); // rel = "data/..." or "fonts/..."
  const zip = new JSZip();
  for (const f of files) zip.file(f.rel, fs.readFileSync(f.full));
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const out = path.join(ROOT, mushaf, zipName);
  fs.writeFileSync(out, buf);
  console.log(`${mushaf}/${zipName}: ${files.length} files, ${(buf.length / 1024 / 1024).toFixed(1)} MB`);
}

(async () => {
  // Only font mushafs use data.zip/fonts.zip; warsh/tajweed download loose data files + image zips.
  for (const m of ['hafs_v2']) {
    await makeZip(m, 'data', 'data.zip');
    await makeZip(m, 'fonts', 'fonts.zip');
  }
})();
