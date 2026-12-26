# Downloads mushaf page images and packs them into the ZIP batches
# expected by mushaf-asset.service.ts (pages_XXX_YYY.zip, entries "{page}.jpg").
import io, os, sys, zipfile, urllib.request, concurrent.futures
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Backend', 'uploads', 'mushaf_assets')
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.imgcache')
TOTAL_PAGES = 604
PER_ZIP = 20

SOURCES = {
    'warsh':   ('https://raw.githubusercontent.com/QuranHub/quran-pages-images/main/kfgqpc/warsh/{}.jpg', 'jpg'),
    'tajweed': ('https://raw.githubusercontent.com/QuranHub/quran-pages-images/main/ayat/tajweed/{}.png', 'png'),
}

def fetch(mushaf, page):
    url_tpl, kind = SOURCES[mushaf]
    dest = os.path.join(CACHE, mushaf, f'{page}.jpg')
    if os.path.exists(dest):
        return page, True
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    data = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url_tpl.format(page), headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            break
        except Exception as e:
            if attempt == 3:
                print(f'FAIL {mushaf} p{page}: {e}', flush=True)
                return page, False
    if kind == 'png':
        img = Image.open(io.BytesIO(data)).convert('RGB')
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=90)
        data = buf.getvalue()
    with open(dest, 'wb') as f:
        f.write(data)
    return page, True

def build_zips(mushaf):
    out_dir = os.path.join(ROOT, mushaf, 'images')
    os.makedirs(out_dir, exist_ok=True)
    groups = (TOTAL_PAGES + PER_ZIP - 1) // PER_ZIP
    for g in range(groups):
        start = g * PER_ZIP + 1
        end = min(start + PER_ZIP - 1, TOTAL_PAGES)
        name = f'pages_{start:03d}_{end:03d}.zip'
        path = os.path.join(out_dir, name)
        if os.path.exists(path):
            continue
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            for p in range(start, end + 1):
                fp = os.path.join(CACHE, mushaf, f'{p}.jpg')
                if os.path.exists(fp):
                    z.write(fp, f'{p}.jpg')
        print(f'{mushaf}: wrote {name}', flush=True)

def main():
    mushafs = sys.argv[1:] or ['warsh', 'tajweed']
    for m in mushafs:
        pages = list(range(1, TOTAL_PAGES + 1))
        ok = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
            for page, success in ex.map(lambda p: fetch(m, p), pages):
                ok += 1 if success else 0
                if page % 50 == 0:
                    print(f'{m}: {page}/{TOTAL_PAGES} fetched', flush=True)
        print(f'{m}: fetched {ok}/{TOTAL_PAGES}', flush=True)
        build_zips(m)
        print(f'{m}: DONE', flush=True)

if __name__ == '__main__':
    main()
