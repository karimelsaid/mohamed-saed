import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UpdateSettingsDto } from './dto/settings.dto.js';

const SEO_KEY = 'seo.defaults';
const FINANCE_KEY = 'finance.defaults';

export interface SeoDefaults {
  defaultTitleAr: string | null;
  defaultTitleEn: string | null;
  defaultDescriptionAr: string | null;
  defaultDescriptionEn: string | null;
  ogImageUrl: string | null;
  twitterHandle: string | null;
}

export interface FinanceDefaults {
  currency: string;
  taxRateBps: number;
  paymentTermsDays: number;
  proposalValidityDays: number;
  invoicePrefix: string;
  proposalPrefix: string;
  fiscalYearStartMonth: number;
}

export const SEO_DEFAULTS: SeoDefaults = {
  defaultTitleAr: 'كريم السعيد — مهندس برمجيات ومنتجات رقمية',
  defaultTitleEn: 'Karim Elsaid — Software engineer and digital products',
  defaultDescriptionAr:
    'أبني منتجات رقمية وتجارب ويب متكاملة بجودة عالية، من الفكرة الأولى حتى الإطلاق والنمو.',
  defaultDescriptionEn:
    'I build digital products and end-to-end web experiences, from the first idea through launch and growth.',
  ogImageUrl: null,
  twitterHandle: null,
};

export const FINANCE_DEFAULTS: FinanceDefaults = {
  currency: 'EGP',
  taxRateBps: 1400,
  paymentTermsDays: 14,
  proposalValidityDays: 14,
  invoicePrefix: 'INV',
  proposalPrefix: 'PROP',
  fiscalYearStartMonth: 1,
};

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get() {
    const rows = await this.prisma.setting.findMany({
      where: { key: { in: [SEO_KEY, FINANCE_KEY] } },
    });

    const seoRow = rows.find((row) => row.key === SEO_KEY);
    const financeRow = rows.find((row) => row.key === FINANCE_KEY);

    return {
      seo: mergeSeo(seoRow?.value),
      finance: mergeFinance(financeRow?.value),
      updatedAt: {
        seo: seoRow?.updatedAt ?? null,
        finance: financeRow?.updatedAt ?? null,
      },
    };
  }

  async publicSeo() {
    const { seo } = await this.get();

    return { seo };
  }

  async update(dto: UpdateSettingsDto, actorId: string) {
    const current = await this.get();
    const sections: string[] = [];

    if (dto.seo) {
      const seo = { ...current.seo, ...dto.seo };

      await this.prisma.setting.upsert({
        where: { key: SEO_KEY },
        create: { key: SEO_KEY, value: seo as unknown as Prisma.InputJsonValue },
        update: { value: seo as unknown as Prisma.InputJsonValue },
      });
      sections.push('seo');
    }

    if (dto.finance) {
      const finance = { ...current.finance, ...dto.finance };

      await this.prisma.setting.upsert({
        where: { key: FINANCE_KEY },
        create: { key: FINANCE_KEY, value: finance as unknown as Prisma.InputJsonValue },
        update: { value: finance as unknown as Prisma.InputJsonValue },
      });
      sections.push('finance');
    }

    await this.prisma.activityLog.create({
      data: {
        action: 'settings.updated',
        entityType: 'Setting',
        actorId,
        metadata: { sections },
      },
    });

    return this.get();
  }
}

function mergeSeo(value: Prisma.JsonValue | undefined): SeoDefaults {
  const input = isRecord(value) ? value : {};

  return {
    defaultTitleAr: stringOr(input.defaultTitleAr, SEO_DEFAULTS.defaultTitleAr),
    defaultTitleEn: stringOr(input.defaultTitleEn, SEO_DEFAULTS.defaultTitleEn),
    defaultDescriptionAr: stringOr(input.defaultDescriptionAr, SEO_DEFAULTS.defaultDescriptionAr),
    defaultDescriptionEn: stringOr(input.defaultDescriptionEn, SEO_DEFAULTS.defaultDescriptionEn),
    ogImageUrl: nullableString(input.ogImageUrl),
    twitterHandle: nullableString(input.twitterHandle),
  };
}

function mergeFinance(value: Prisma.JsonValue | undefined): FinanceDefaults {
  const input = isRecord(value) ? value : {};

  return {
    currency: typeof input.currency === 'string' ? input.currency : FINANCE_DEFAULTS.currency,
    taxRateBps: numberOr(input.taxRateBps, FINANCE_DEFAULTS.taxRateBps),
    paymentTermsDays: numberOr(input.paymentTermsDays, FINANCE_DEFAULTS.paymentTermsDays),
    proposalValidityDays: numberOr(
      input.proposalValidityDays,
      FINANCE_DEFAULTS.proposalValidityDays,
    ),
    invoicePrefix:
      typeof input.invoicePrefix === 'string'
        ? input.invoicePrefix
        : FINANCE_DEFAULTS.invoicePrefix,
    proposalPrefix:
      typeof input.proposalPrefix === 'string'
        ? input.proposalPrefix
        : FINANCE_DEFAULTS.proposalPrefix,
    fiscalYearStartMonth: numberOr(
      input.fiscalYearStartMonth,
      FINANCE_DEFAULTS.fiscalYearStartMonth,
    ),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOr(value: unknown, fallback: string | null): string | null {
  return typeof value === 'string' ? value : fallback;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
