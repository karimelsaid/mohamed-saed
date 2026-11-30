import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import sharp from 'sharp';
import { PrismaClient } from '../src/generated/prisma/client.js';

const sourcePath = process.argv[2];

if (!sourcePath) {
  console.error('Usage: tsx scripts/set-avatar.ts <image-path>');
  process.exit(1);
}

const connectionString =
  process.env['DATABASE_URL'] ??
  'postgresql://postgres:postgres@localhost:51214/template1?sslmode=disable';
const root = resolve(process.env['MEDIA_STORAGE_DIR'] ?? join(process.cwd(), 'storage', 'media'));

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

try {
  const input = await readFile(sourcePath);
  const output = await sharp(input, { failOn: 'error', limitInputPixels: 50_000_000 })
    .rotate()
    .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  const now = new Date();
  const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const storageKey = `${folder}/${randomUUID()}.webp`;
  const absolute = resolve(root, storageKey);

  if (!absolute.startsWith(root + sep)) {
    throw new Error('Invalid storage path');
  }

  await mkdir(absolute.slice(0, absolute.lastIndexOf(sep)), { recursive: true });
  await writeFile(absolute, output.data);

  const uploader = await prisma.user.findFirst({
    where: { role: 'OWNER', deletedAt: null },
    select: { id: true },
  });

  const media = await prisma.media.create({
    data: {
      storageKey,
      originalName: sourcePath.split(/[\\/]/).pop()?.slice(0, 255) ?? 'avatar.webp',
      mimeType: 'image/webp',
      byteSize: output.data.length,
      width: output.info.width,
      height: output.info.height,
      checksum: createHash('sha256').update(output.data).digest('hex'),
      uploadedById: uploader?.id ?? null,
      altAr: 'الصورة الشخصية',
      altEn: 'Profile photo',
    },
  });

  const url = `/api/v1/public/media/${media.id}`;
  await prisma.siteProfile.update({ where: { id: 'main' }, data: { avatarUrl: url } });

  console.log(
    `Avatar set: ${url} (${output.info.width}x${output.info.height}, ${output.data.length} bytes)`,
  );
} finally {
  await prisma.$disconnect();
}
