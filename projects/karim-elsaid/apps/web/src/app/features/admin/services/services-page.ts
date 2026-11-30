import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormArray,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  BillingPeriod,
  PricingPlan,
  PricingPlanPayload,
  Service,
  ServicePayload,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { formatMinorUnits, parseEgpToMinor } from '../../../core/money/money';

const BILLING_PERIODS: BillingPeriod[] = ['ONE_OFF', 'MONTHLY', 'QUARTERLY', 'YEARLY', 'CUSTOM'];
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface FeatureFormValue {
  labelAr: string;
  labelEn: string;
  isIncluded: boolean;
}

@Component({
  selector: 'app-services-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './services-page.html',
  styleUrl: './services-page.scss',
})
export class ServicesPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly periods = BILLING_PERIODS;

  protected readonly services = signal<Service[]>([]);
  protected readonly plans = signal<PricingPlan[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<'load' | 'save' | 'price' | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly savingService = signal(false);
  protected readonly savingPlan = signal(false);
  protected readonly editingServiceId = signal<string | null>(null);
  protected readonly editingPlanId = signal<string | null>(null);
  protected readonly removeServiceId = signal<string | null>(null);
  protected readonly removePlanId = signal<string | null>(null);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canAdmin = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly serviceForm = this.fb.group({
    slug: ['', [Validators.required, Validators.pattern(SLUG_PATTERN)]],
    titleAr: ['', [Validators.required, Validators.maxLength(180)]],
    titleEn: ['', [Validators.required, Validators.maxLength(180)]],
    descriptionAr: ['', [Validators.required, Validators.maxLength(400)]],
    descriptionEn: ['', [Validators.required, Validators.maxLength(400)]],
    detailsAr: [''],
    detailsEn: [''],
    icon: [''],
    sortOrder: [0, [Validators.min(0), Validators.max(10_000)]],
    isPublished: false,
  });

  protected readonly pricingForm = this.fb.group({
    slug: ['', [Validators.required, Validators.pattern(SLUG_PATTERN)]],
    nameAr: ['', [Validators.required, Validators.maxLength(180)]],
    nameEn: ['', [Validators.required, Validators.maxLength(180)]],
    descriptionAr: ['', [Validators.required, Validators.maxLength(400)]],
    descriptionEn: ['', [Validators.required, Validators.maxLength(400)]],
    price: [''],
    currency: ['EGP', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    billingPeriod: ['ONE_OFF' as BillingPeriod],
    isFeatured: false,
    sortOrder: [0, [Validators.min(0), Validators.max(10_000)]],
    isPublished: false,
    features: this.fb.array<FormGroup>([]),
  });

  constructor() {
    this.load();
  }

  protected get featureRows(): FormArray<FormGroup> {
    return this.pricingForm.controls.features;
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getAdminServices()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (services) => this.services.set(services),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });

    this.adminApi
      .getAdminPricing()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plans) => this.plans.set(plans),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected newService(): void {
    this.editingServiceId.set(null);
    this.removeServiceId.set(null);
    this.serviceForm.reset({
      slug: '',
      titleAr: '',
      titleEn: '',
      descriptionAr: '',
      descriptionEn: '',
      detailsAr: '',
      detailsEn: '',
      icon: '',
      sortOrder: 0,
      isPublished: false,
    });
  }

  protected editService(service: Service): void {
    this.editingServiceId.set(service.id);
    this.removeServiceId.set(null);
    this.serviceForm.reset({
      slug: service.slug,
      titleAr: service.titleAr,
      titleEn: service.titleEn,
      descriptionAr: service.descriptionAr,
      descriptionEn: service.descriptionEn,
      detailsAr: service.detailsAr ?? '',
      detailsEn: service.detailsEn ?? '',
      icon: service.icon ?? '',
      sortOrder: service.sortOrder,
      isPublished: service.isPublished,
    });
  }

  protected saveService(): void {
    if (!this.canWrite() || this.savingService()) {
      return;
    }

    if (this.serviceForm.invalid) {
      this.serviceForm.markAllAsTouched();
      return;
    }

    const raw = this.serviceForm.getRawValue();
    const payload: ServicePayload = {
      slug: raw.slug.trim(),
      titleAr: raw.titleAr.trim(),
      titleEn: raw.titleEn.trim(),
      descriptionAr: raw.descriptionAr.trim(),
      descriptionEn: raw.descriptionEn.trim(),
      detailsAr: raw.detailsAr.trim() || null,
      detailsEn: raw.detailsEn.trim() || null,
      icon: raw.icon.trim() || null,
      sortOrder: Number(raw.sortOrder) || 0,
      isPublished: raw.isPublished,
    };

    const editedId = this.editingServiceId();
    this.savingService.set(true);
    this.error.set(null);
    this.notice.set(null);

    const request = editedId
      ? this.adminApi.updateService(editedId, payload)
      : this.adminApi.createService(payload);

    request
      .pipe(
        finalize(() => this.savingService.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (service) => {
          this.editingServiceId.set(service.id);
          this.notice.set('admin.servicesPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected confirmRemoveService(id: string): void {
    this.removeServiceId.set(this.removeServiceId() === id ? null : id);
  }

  protected removeService(id: string): void {
    if (!this.canAdmin()) {
      return;
    }

    this.adminApi
      .deleteService(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.removeServiceId.set(null);
          if (this.editingServiceId() === id) {
            this.newService();
          }
          this.notice.set('admin.servicesPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected newPlan(): void {
    this.editingPlanId.set(null);
    this.removePlanId.set(null);
    this.featureRows.clear();
    this.pricingForm.reset({
      slug: '',
      nameAr: '',
      nameEn: '',
      descriptionAr: '',
      descriptionEn: '',
      price: '',
      currency: 'EGP',
      billingPeriod: 'ONE_OFF',
      isFeatured: false,
      sortOrder: 0,
      isPublished: false,
    });
  }

  protected editPlan(plan: PricingPlan): void {
    this.editingPlanId.set(plan.id);
    this.removePlanId.set(null);
    this.featureRows.clear();

    for (const feature of plan.features) {
      this.featureRows.push(this.makeFeature(feature.labelAr, feature.labelEn, feature.isIncluded));
    }

    this.pricingForm.reset({
      slug: plan.slug,
      nameAr: plan.nameAr,
      nameEn: plan.nameEn,
      descriptionAr: plan.descriptionAr,
      descriptionEn: plan.descriptionEn,
      price: minorToEgpInput(plan.priceMinor),
      currency: plan.currency,
      billingPeriod: plan.billingPeriod,
      isFeatured: plan.isFeatured,
      sortOrder: plan.sortOrder,
      isPublished: plan.isPublished,
    });
  }

  protected addFeature(): void {
    this.featureRows.push(this.makeFeature());
  }

  protected removeFeature(index: number): void {
    this.featureRows.removeAt(index);
  }

  protected savePlan(): void {
    if (!this.canWrite() || this.savingPlan()) {
      return;
    }

    if (this.pricingForm.invalid) {
      this.pricingForm.markAllAsTouched();
      return;
    }

    const raw = this.pricingForm.getRawValue();
    const priceInput = raw.price.trim();
    const priceMinor = priceInput ? parseEgpToMinor(priceInput) : null;

    if (priceInput && priceMinor === null) {
      this.error.set('price');
      return;
    }

    const payload: PricingPlanPayload = {
      slug: raw.slug.trim(),
      nameAr: raw.nameAr.trim(),
      nameEn: raw.nameEn.trim(),
      descriptionAr: raw.descriptionAr.trim(),
      descriptionEn: raw.descriptionEn.trim(),
      priceMinor,
      currency: raw.currency,
      billingPeriod: raw.billingPeriod,
      isFeatured: raw.isFeatured,
      sortOrder: Number(raw.sortOrder) || 0,
      isPublished: raw.isPublished,
      features: this.featureRows.controls
        .map((group) => group.getRawValue() as FeatureFormValue)
        .filter((feature) => feature.labelAr.trim() && feature.labelEn.trim())
        .map((feature, index) => ({
          labelAr: feature.labelAr.trim(),
          labelEn: feature.labelEn.trim(),
          isIncluded: feature.isIncluded,
          sortOrder: index + 1,
        })),
    };

    const editedId = this.editingPlanId();
    this.savingPlan.set(true);
    this.error.set(null);
    this.notice.set(null);

    const request = editedId
      ? this.adminApi.updatePricingPlan(editedId, payload)
      : this.adminApi.createPricingPlan(payload);

    request
      .pipe(
        finalize(() => this.savingPlan.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (plan) => {
          this.editingPlanId.set(plan.id);
          this.notice.set('admin.servicesPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected confirmRemovePlan(id: string): void {
    this.removePlanId.set(this.removePlanId() === id ? null : id);
  }

  protected removePlan(id: string): void {
    if (!this.canAdmin()) {
      return;
    }

    this.adminApi
      .deletePricingPlan(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.removePlanId.set(null);
          if (this.editingPlanId() === id) {
            this.newPlan();
          }
          this.notice.set('admin.servicesPage.saved');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected priceLabel(plan: PricingPlan): string {
    const formatted = formatMinorUnits(plan.priceMinor, plan.currency, this.language.current());

    return formatted ?? this.periodKey(plan.billingPeriod);
  }

  protected periodKey(period: BillingPeriod): string {
    return `admin.servicesPage.periods.${period}`;
  }

  private makeFeature(labelAr = '', labelEn = '', isIncluded = true): FormGroup {
    return this.fb.group({
      labelAr: [labelAr, [Validators.required, Validators.maxLength(200)]],
      labelEn: [labelEn, [Validators.required, Validators.maxLength(200)]],
      isIncluded,
    });
  }
}

function minorToEgpInput(minor: string | null): string {
  if (!minor) {
    return '';
  }

  const negative = minor.startsWith('-');
  const digits = (negative ? minor.slice(1) : minor).padStart(3, '0');
  const major = digits.slice(0, -2);
  const fraction = digits.slice(-2);

  return `${negative ? '-' : ''}${major}${fraction === '00' ? '' : `.${fraction}`}`;
}
