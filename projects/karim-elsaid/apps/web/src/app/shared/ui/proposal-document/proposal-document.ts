import { Component, computed, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { SiteProfile } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits } from '../../../core/money/money';

export interface ProposalDocumentItem {
  id: string;
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: string;
  totalMinor: string;
}

/**
 * Minimal shape shared by the public proposal payload and the admin detail
 * payload, so both screens render exactly the same document.
 */
export interface ProposalDocumentData {
  number: string;
  titleAr: string;
  titleEn: string;
  summaryAr: string | null;
  summaryEn: string | null;
  termsAr: string | null;
  termsEn: string | null;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  validUntil: string | null;
  sentAt: string | null;
  createdAt?: string;
  client: { name: string; company: string | null };
  items: ProposalDocumentItem[];
}

@Component({
  selector: 'app-proposal-document',
  imports: [TranslocoPipe],
  templateUrl: './proposal-document.html',
  styleUrl: './proposal-document.scss',
})
export class ProposalDocumentComponent {
  private readonly language = inject(LanguageService);

  readonly proposal = input.required<ProposalDocumentData>();
  readonly site = input<SiteProfile | null>(null);

  protected readonly title = computed(() =>
    this.text(this.proposal().titleAr, this.proposal().titleEn),
  );

  protected readonly summary = computed(() => {
    const proposal = this.proposal();
    const value = this.text(proposal.summaryAr, proposal.summaryEn).trim();

    return value.length > 0 ? value : null;
  });

  protected readonly terms = computed(() => {
    const proposal = this.proposal();
    const value = this.text(proposal.termsAr, proposal.termsEn).trim();

    return value.length > 0 ? value : null;
  });

  protected readonly issuedAt = computed(() => {
    const proposal = this.proposal();

    return proposal.sentAt ?? proposal.createdAt ?? null;
  });

  protected text(ar: string | null | undefined, en: string | null | undefined): string {
    return localize(ar, en, this.language.current());
  }

  protected money(minor: string | null): string {
    const proposal = this.proposal();

    return (
      formatMinorUnits(minor, proposal.currency, this.language.current()) ??
      this.text('حسب النطاق', 'Custom scope')
    );
  }

  protected quantity(value: number): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';

    return new Intl.NumberFormat(locale).format(value);
  }

  protected taxRate(): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';

    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
      this.proposal().taxRateBps / 100,
    );
  }

  protected hasDiscount(): boolean {
    return BigInt(this.proposal().discountMinor) > 0n;
  }

  protected formatDate(value: string | null | undefined): string {
    if (!value) {
      return '—';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }
}
