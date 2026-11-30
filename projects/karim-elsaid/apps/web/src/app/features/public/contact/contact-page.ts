import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { ContactResolved } from '../../../core/api/content.resolvers';
import { LeadApiService } from '../../../core/api/lead-api.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { parseEgpToMinor } from '../../../core/money/money';
import { SeoService } from '../../../core/seo/seo.service';

type ContactField =
  | 'name'
  | 'email'
  | 'phone'
  | 'company'
  | 'projectType'
  | 'budget'
  | 'message'
  | 'consent'
  | 'website';

@Component({
  selector: 'app-contact-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './contact-page.html',
  styleUrl: './contact-page.scss',
})
export class ContactPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly seo = inject(SeoService);
  private readonly leadApi = inject(LeadApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);

  protected readonly data = this.route.snapshot.data['contact'] as ContactResolved;

  protected readonly submitting = signal(false);
  protected readonly success = signal(false);
  protected readonly errorKey = signal<string | null>(null);

  protected readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(320)]],
    phone: ['', [Validators.maxLength(40)]],
    company: ['', [Validators.maxLength(160)]],
    projectType: [''],
    budget: ['', [Validators.pattern(/^$|^\d{1,12}(?:\.\d{1,2})?$/)]],
    message: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(5000)]],
    consent: [false, [Validators.requiredTrue]],
    website: [''],
  });

  protected readonly site = this.data.site;

  protected readonly services = computed(() => {
    const language = this.language.current();

    return this.data.services.map((service) => ({
      slug: service.slug,
      title: localize(service.titleAr, service.titleEn, language),
    }));
  });

  constructor() {
    const plan = this.route.snapshot.queryParamMap.get('plan');

    if (plan) {
      this.form.controls.message.setValue(`${plan}\n`);
    }

    effect(() => {
      const language = this.language.current();

      this.seo.apply({
        title: `${this.transloco.translate('contact.title')} — ${this.transloco.translate('common.brand')}`,
        description: this.transloco.translate('contact.description'),
        path: '/contact',
        locale: language,
      });
    });
  }

  protected invalid(field: ContactField): boolean {
    const control = this.form.controls[field];

    return control.invalid && (control.touched || control.dirty);
  }

  protected fieldError(field: ContactField): string | null {
    if (!this.invalid(field)) {
      return null;
    }

    if (field === 'consent') {
      return 'form.errors.consent';
    }

    const control = this.form.controls[field];

    if (control.hasError('required')) {
      return 'form.errors.required';
    }

    if (control.hasError('email')) {
      return 'form.errors.email';
    }

    if (control.hasError('minlength')) {
      return 'form.errors.minMessage';
    }

    if (control.hasError('maxlength')) {
      return 'form.errors.maxMessage';
    }

    if (control.hasError('pattern')) {
      return 'form.errors.budget';
    }

    return 'form.errors.generic';
  }

  protected submit(): void {
    if (this.submitting()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const value = this.form.getRawValue();
    const budgetMinor = value.budget ? parseEgpToMinor(value.budget) : null;

    this.submitting.set(true);
    this.errorKey.set(null);

    this.leadApi
      .submit({
        name: value.name.trim(),
        email: value.email.trim(),
        phone: value.phone.trim() || undefined,
        company: value.company.trim() || undefined,
        projectType: value.projectType || undefined,
        budgetMinor: budgetMinor ?? undefined,
        budgetCurrency: 'EGP',
        message: value.message.trim(),
        locale: this.language.current(),
        consent: value.consent,
        website: value.website || undefined,
      })
      .pipe(
        finalize(() => this.submitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.success.set(true);
          this.form.reset();
        },
        error: (error: unknown) => {
          const status = error instanceof HttpErrorResponse ? error.status : 0;
          this.errorKey.set(status === 429 ? 'form.errors.rateLimited' : 'form.errors.generic');
        },
      });
  }

  protected sendAnother(): void {
    this.success.set(false);
    this.errorKey.set(null);
  }

  protected text(ar: string, en: string): string {
    return localize(ar, en, this.language.current());
  }
}
