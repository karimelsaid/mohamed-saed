import { Component, computed, effect, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { ServicesResolved } from '../../../core/api/content.resolvers';
import { BillingPeriod } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits } from '../../../core/money/money';
import { SeoService } from '../../../core/seo/seo.service';

const BILLING_KEYS: Record<BillingPeriod, string> = {
  ONE_OFF: 'pricing.oneOff',
  MONTHLY: 'pricing.monthly',
  QUARTERLY: 'pricing.quarterly',
  YEARLY: 'pricing.yearly',
  CUSTOM: 'pricing.custom',
};

@Component({
  selector: 'app-services-page',
  imports: [TranslocoPipe, RouterLink],
  templateUrl: './services-page.html',
  styleUrl: './services-page.scss',
})
export class ServicesPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly transloco = inject(TranslocoService);

  protected readonly data = this.route.snapshot.data['services'] as ServicesResolved;

  protected readonly services = computed(() => {
    const language = this.language.current();

    return this.data.services.map((service, index) => ({
      slug: service.slug,
      index: String(index + 1).padStart(2, '0'),
      title: localize(service.titleAr, service.titleEn, language),
      description: localize(service.descriptionAr, service.descriptionEn, language),
      details: localize(service.detailsAr, service.detailsEn, language),
    }));
  });

  protected readonly plans = computed(() => {
    const language = this.language.current();

    return this.data.plans.map((plan) => ({
      id: plan.id,
      name: localize(plan.nameAr, plan.nameEn, language),
      description: localize(plan.descriptionAr, plan.descriptionEn, language),
      price: formatMinorUnits(plan.priceMinor, plan.currency, language),
      periodKey: BILLING_KEYS[plan.billingPeriod],
      isFeatured: plan.isFeatured,
      isSample: plan.isSample,
      features: plan.features.map((feature) => ({
        id: feature.id,
        label: localize(feature.labelAr, feature.labelEn, language),
        isIncluded: feature.isIncluded,
      })),
    }));
  });

  protected readonly hasSamplePricing = computed(() => this.plans().some((plan) => plan.isSample));

  constructor() {
    effect(() => {
      const language = this.language.current();

      this.seo.apply({
        title: `${this.transloco.translate('services.title')} — ${this.transloco.translate('common.brand')}`,
        description: this.transloco.translate('services.description'),
        path: '/services',
        locale: language,
      });
    });
  }
}
