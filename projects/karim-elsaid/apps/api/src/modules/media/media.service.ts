import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import sharp, { type OutputInfo } from 'sharp';
import { Media, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ListMediaQueryDto, UpdateMediaDto } from './dto/media.dto.js';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;
const MAX_EDGE = 2_000;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

@Injectable()
export class MediaService {
  private readonly root: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.root = resolve(
      config.get<string>('MEDIA_STORAGE_DIR') ?? join(process.cwd(), 'storage', 'media'),
    );
  }

  async list(query: ListMediaQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 24;
    const where: Prisma.MediaWhereInput = {
      deletedAt: null,
      ...(query.search
        ? {
            OR: [
              { originalName: { contains: query.search, mode: 'insensitive' } },
              { altAr: { contains: query.search, mode: 'insensitive' } },
              { altEn: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.media.count({ where }),
      this.prisma.media.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const usage = rows.length
      ? await this.prisma.article.groupBy({
          by: ['coverMediaId'],
          where: {
            coverMediaId: { in: rows.map((row) => row.id) },
            deletedAt: null,
          },
          _count: { _all: true },
        })
      : [];
    const usageByMedia = new Map(usage.map((row) => [row.coverMediaId, row._count._all]));

    return {
      items: rows.map((row) => this.toDto(row, usageByMedia.get(row.id) ?? 0)),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async upload(file: Express.Multer.File | undefined, actorId: string) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('An image file is required in the "file" field');
    }

    if (file.buffer.length > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('Images must be 8 MB or smaller');
    }

    if (!detectImage(file.buffer)) {
      throw new BadRequestException('Only JPEG, PNG, WebP, or AVIF images are accepted');
    }

    let output: { data: Buffer; info: OutputInfo };

    try {
      output = await sharp(file.buffer, {
        failOn: 'error',
        limitInputPixels: MAX_INPUT_PIXELS,
      })
        .rotate()
        .resize({
          width: MAX_EDGE,
          height: MAX_EDGE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 82, effort: 4 })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new BadRequestException('The image could not be processed');
    }

    const now = new Date();
    const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const storageKey = `${folder}/${randomUUID()}.webp`;
    const absolute = this.resolveStoragePath(storageKey);
    const directory = absolute.slice(0, absolute.lastIndexOf(sep));

    await mkdir(directory, { recursive: true });
    await writeFile(absolute, output.data);

    const checksum = createHash('sha256').update(output.data).digest('hex');
    const media = await this.prisma.media.create({
      data: {
        storageKey,
        originalName: file.originalname.slice(0, 255) || 'upload.webp',
        mimeType: 'image/webp',
        byteSize: output.data.length,
        width: output.info.width,
        height: output.info.height,
        checksum,
        uploadedById: actorId,
      },
    });

    await this.audit('media.uploaded', media.id, { storageKey, byteSize: media.byteSize }, actorId);

    return this.toDto(media, 0);
  }

  async update(id: string, dto: UpdateMediaDto, actorId: string) {
    await this.requireMedia(id);

    const media = await this.prisma.media.update({
      where: { id },
      data: {
        ...(dto.altAr !== undefined ? { altAr: dto.altAr } : {}),
        ...(dto.altEn !== undefined ? { altEn: dto.altEn } : {}),
        ...(dto.captionAr !== undefined ? { captionAr: dto.captionAr } : {}),
        ...(dto.captionEn !== undefined ? { captionEn: dto.captionEn } : {}),
      },
    });

    await this.audit('media.updated', id, {}, actorId);

    return this.toDto(media, await this.usageCount(id));
  }

  async remove(id: string, actorId: string) {
    const media = await this.requireMedia(id);
    const usage = await this.usageCount(id);

    if (usage > 0) {
      throw new ConflictException(
        `This image is used as the cover of ${usage} article(s). Replace it first.`,
      );
    }

    await this.prisma.media.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit('media.deleted', id, { storageKey: media.storageKey }, actorId);

    return { id, deleted: true };
  }

  async open(id: string) {
    const media = await this.requireMedia(id);
    const absolute = this.resolveStoragePath(media.storageKey);

    try {
      const info = await stat(absolute);
      return {
        media,
        stream: createReadStream(absolute),
        size: info.size,
      };
    } catch {
      throw new NotFoundException('The stored image file is missing');
    }
  }

  private async requireMedia(id: string) {
    const media = await this.prisma.media.findFirst({ where: { id, deletedAt: null } });

    if (!media) {
      throw new NotFoundException('Image not found');
    }

    return media;
  }

  private usageCount(id: string) {
    return this.prisma.article.count({ where: { coverMediaId: id, deletedAt: null } });
  }

  private toDto(media: Media, usageCount: number) {
    return {
      ...media,
      url: `/api/v1/public/media/${media.id}`,
      usageCount,
    };
  }

  private resolveStoragePath(storageKey: string) {
    const absolute = resolve(this.root, storageKey);

    if (!absolute.startsWith(this.root + sep)) {
      throw new BadRequestException('Invalid storage path');
    }

    return absolute;
  }

  private audit(
    action: string,
    entityId: string,
    metadata: Record<string, unknown>,
    actorId: string,
  ) {
    return this.prisma.activityLog.create({
      data: {
        action,
        entityType: 'Media',
        entityId,
        actorId,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
  }
}

type ImageKind = 'jpeg' | 'png' | 'webp' | 'avif';

function detectImage(buffer: Buffer): ImageKind | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }

  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'png';
  }

  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }

  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis') {
      return 'avif';
    }
  }

  return null;
}
