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
import { finalize, forkJoin } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  SettingsUpdatePayload,
  SiteProfile,
  SiteProfileUpdatePayload,
  SocialLink,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';

type SettingsTab = 'profile' | 'contact' | 'social' | 'seo' | 'finance';

@Component({
  selector: 'app-settings-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.scss',
})
export class SettingsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly tab = signal<SettingsTab>('profile');
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<'load' | 'save' | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly updatedAt = signal<{ seo: string | null; finance: string | null }>({
    seo: null,
    finance: null,
  });

  protected readonly avatarUrl = signal<string | null>(null);
  protected readonly avatarBusy = signal(false);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly profileForm = this.fb.group({
    brandNameAr: ['', [Validators.required, Validators.maxLength(120)]],
    brandNameEn: ['', [Validators.required, Validators.maxLength(120)]],
    roleAr: ['', [Validators.required, Validators.maxLength(160)]],
    roleEn: ['', [Validators.required, Validators.maxLength(160)]],
    headlineAr: ['', [Validators.required, Validators.maxLength(240)]],
    headlineEn: ['', [Validators.required, Validators.maxLength(240)]],
    introAr: ['', [Validators.required, Validators.maxLength(10_000)]],
    introEn: ['', [Validators.required, Validators.maxLength(10_000)]],
    aboutAr: ['', [Validators.required, Validators.maxLength(10_000)]],
    aboutEn: ['', [Validators.required, Validators.maxLength(10_000)]],
    yearsExperience: [0, [Validators.min(0), Validators.max(80)]],
    projectsCount: [0, [Validators.min(0), Validators.max(100_000)]],
    satisfaction: [0, [Validators.min(0), Validators.max(100)]],
    skills: [''],
  });

  protected readonly contactForm = this.fb.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(320)]],
    phone: ['', [Validators.maxLength(40)]],
    locationAr: ['', [Validators.required, Validators.maxLength(120)]],
    locationEn: ['', [Validators.required, Validators.maxLength(120)]],
    availabilityAr: ['', [Validators.required, Validators.maxLength(160)]],
    availabilityEn: ['', [Validators.required, Validators.maxLength(160)]],
  });

  protected readonly socialForm = this.fb.group({
    links: this.fb.array<FormGroup>([]),
  });

  protected readonly seoForm = this.fb.group({
    defaultTitleAr: ['', [Validators.maxLength(120)]],
    defaultTitleEn: ['', [Validators.maxLength(120)]],
    defaultDescriptionAr: ['', [Validators.maxLength(320)]],
    defaultDescriptionEn: ['', [Validators.maxLength(320)]],
    ogImageUrl: ['', [Validators.maxLength(500)]],
    twitterHandle: ['', [Validators.maxLength(16)]],
  });

  protected readonly financeForm = this.fb.group({
    currency: ['EGP', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    taxRatePercent: [14, [Validators.min(0), Validators.max(100)]],
    paymentTermsDays: [14, [Validators.min(0), Validators.max(365)]],
    proposalValidityDays: [14, [Validators.min(1), Validators.max(365)]],
    invoicePrefix: ['INV', [Validators.required, Validators.pattern(/^[A-Z]{2,10}$/)]],
    proposalPrefix: ['PROP', [Validators.required, Validators.pattern(/^[A-Z]{2,10}$/)]],
    fiscalYearStartMonth: [1, [Validators.min(1), Validators.max(12)]],
  });

  constructor() {
    this.load();
  }

  protected get socialRows(): FormArray<FormGroup> {
    return this.socialForm.controls.links;
  }

  protected setTab(tab: SettingsTab): void {
    this.tab.set(tab);
    this.notice.set(null);
    this.error.set(null);
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      site: this.adminApi.getSiteProfile(),
      settings: this.adminApi.getSettings(),
    })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ site, settings }) => {
          this.applySite(site);
          this.seoForm.patchValue({
            defaultTitleAr: settings.seo.defaultTitleAr ?? '',
            defaultTitleEn: settings.seo.defaultTitleEn ?? '',
            defaultDescriptionAr: settings.seo.defaultDescriptionAr ?? '',
            defaultDescriptionEn: settings.seo.defaultDescriptionEn ?? '',
            ogImageUrl: settings.seo.ogImageUrl ?? '',
            twitterHandle: settings.seo.twitterHandle ?? '',
          });
          this.financeForm.patchValue({
            currency: settings.finance.currency,
            taxRatePercent: settings.finance.taxRateBps / 100,
            paymentTermsDays: settings.finance.paymentTermsDays,
            proposalValidityDays: settings.finance.proposalValidityDays,
            invoicePrefix: settings.finance.invoicePrefix,
            proposalPrefix: settings.finance.proposalPrefix,
            fiscalYearStartMonth: settings.finance.fiscalYearStartMonth,
          });
          this.updatedAt.set(settings.updatedAt);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected addSocialLink(): void {
    this.socialRows.push(this.socialRow());
  }

  protected removeSocialLink(index: number): void {
    this.socialRows.removeAt(index);
  }

  protected onAvatarFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';

    if (!file || !this.canWrite() || this.avatarBusy()) {
      return;
    }

    this.avatarBusy.set(true);
    this.error.set(null);
    this.notice.set(null);

    this.adminApi
      .uploadMedia(file)
      .pipe(
        finalize(() => this.avatarBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (media) => this.persistAvatar(media.url),
        error: () => this.error.set('save'),
      });
  }

  protected removeAvatar(): void {
    if (!this.canWrite() || this.avatarBusy() || !this.avatarUrl()) {
      return;
    }

    this.persistAvatar(null);
  }

  private persistAvatar(url: string | null): void {
    this.avatarBusy.set(true);
    this.error.set(null);
    this.notice.set(null);

    this.adminApi
      .updateSiteProfile({ avatarUrl: url })
      .pipe(
        finalize(() => this.avatarBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (site) => {
          this.avatarUrl.set(site.avatarUrl);
          this.notice.set('admin.settings.savedSite');
        },
        error: (error: unknown) => this.handleSaveError(error),
      });
  }

  protected saveSite(): void {
    if (!this.canWrite() || this.profileForm.invalid || this.contactForm.invalid) {
      this.profileForm.markAllAsTouched();
      this.contactForm.markAllAsTouched();
      return;
    }

    const profile = this.profileForm.getRawValue();
    const contact = this.contactForm.getRawValue();
    const links = this.socialRows.controls
      .map((row) => row.getRawValue() as SocialLink)
      .map((link) => ({
        platform: link.platform.trim(),
        label: link.label.trim(),
        url: link.url.trim(),
      }))
      .filter((link) => link.platform && link.label && link.url);

    const payload: SiteProfileUpdatePayload = {
      brandNameAr: profile.brandNameAr.trim(),
      brandNameEn: profile.brandNameEn.trim(),
      roleAr: profile.roleAr.trim(),
      roleEn: profile.roleEn.trim(),
      headlineAr: profile.headlineAr.trim(),
      headlineEn: profile.headlineEn.trim(),
      introAr: profile.introAr.trim(),
      introEn: profile.introEn.trim(),
      aboutAr: profile.aboutAr.trim(),
      aboutEn: profile.aboutEn.trim(),
      yearsExperience: profile.yearsExperience,
      projectsCount: profile.projectsCount,
      satisfaction: profile.satisfaction,
      skills: profile.skills
        .split(',')
        .map((skill) => skill.trim())
        .filter(Boolean)
        .slice(0, 50),
      email: contact.email.trim(),
      phone: contact.phone.trim() || null,
      locationAr: contact.locationAr.trim(),
      locationEn: contact.locationEn.trim(),
      availabilityAr: contact.availabilityAr.trim(),
      availabilityEn: contact.availabilityEn.trim(),
      socialLinks: links.length > 0 ? links : null,
    };

    this.saveSiteProfile(payload);
  }

  protected saveSeo(): void {
    if (!this.canWrite() || this.seoForm.invalid) {
      this.seoForm.markAllAsTouched();
      return;
    }

    const value = this.seoForm.getRawValue();

    this.saveSettings(
      {
        seo: {
          defaultTitleAr: value.defaultTitleAr.trim() || null,
          defaultTitleEn: value.defaultTitleEn.trim() || null,
          defaultDescriptionAr: value.defaultDescriptionAr.trim() || null,
          defaultDescriptionEn: value.defaultDescriptionEn.trim() || null,
          ogImageUrl: value.ogImageUrl.trim() || null,
          twitterHandle: value.twitterHandle.trim() || null,
        },
      },
      'admin.settings.savedSeo',
      'seo',
    );
  }

  protected saveFinance(): void {
    if (!this.canWrite() || this.financeForm.invalid) {
      this.financeForm.markAllAsTouched();
      return;
    }

    const value = this.financeForm.getRawValue();

    this.saveSettings(
      {
        finance: {
          currency: value.currency.trim().toUpperCase(),
          taxRateBps: Math.round(value.taxRatePercent * 100),
          paymentTermsDays: Math.round(value.paymentTermsDays),
          proposalValidityDays: Math.round(value.proposalValidityDays),
          invoicePrefix: value.invoicePrefix.trim().toUpperCase(),
          proposalPrefix: value.proposalPrefix.trim().toUpperCase(),
          fiscalYearStartMonth: Math.round(value.fiscalYearStartMonth),
        },
      },
      'admin.settings.savedFinance',
      'finance',
    );
  }

  protected updatedLabel(value: string | null): string {
    if (!value) {
      return '—';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  private saveSiteProfile(payload: SiteProfileUpdatePayload): void {
    this.beginSave();

    this.adminApi
      .updateSiteProfile(payload)
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => this.notice.set('admin.settings.savedSite'),
        error: (error: unknown) => this.handleSaveError(error),
      });
  }

  private saveSettings(
    payload: SettingsUpdatePayload,
    noticeKey: string,
    section: 'seo' | 'finance',
  ): void {
    this.beginSave();

    this.adminApi
      .updateSettings(payload)
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (settings) => {
          this.updatedAt.update((current) => ({
            ...current,
            [section]: settings.updatedAt[section],
          }));
          this.notice.set(noticeKey);
        },
        error: (error: unknown) => this.handleSaveError(error),
      });
  }

  private beginSave(): void {
    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);
  }

  private handleSaveError(error: unknown): void {
    if (!(error instanceof HttpErrorResponse && error.status === 401)) {
      this.error.set('save');
    }
  }

  private applySite(site: SiteProfile): void {
    this.avatarUrl.set(site.avatarUrl);
    this.profileForm.patchValue({
      brandNameAr: site.brandNameAr,
      brandNameEn: site.brandNameEn,
      roleAr: site.roleAr,
      roleEn: site.roleEn,
      headlineAr: site.headlineAr,
      headlineEn: site.headlineEn,
      introAr: site.introAr,
      introEn: site.introEn,
      aboutAr: site.aboutAr,
      aboutEn: site.aboutEn,
      yearsExperience: site.yearsExperience,
      projectsCount: site.projectsCount,
      satisfaction: site.satisfaction,
      skills: site.skills.join(', '),
    });
    this.contactForm.patchValue({
      email: site.email,
      phone: site.phone ?? '',
      locationAr: site.locationAr,
      locationEn: site.locationEn,
      availabilityAr: site.availabilityAr,
      availabilityEn: site.availabilityEn,
    });

    this.socialRows.clear();

    for (const link of site.socialLinks ?? []) {
      this.socialRows.push(this.socialRow(link));
    }
  }

  private socialRow(link?: SocialLink): FormGroup {
    return this.fb.group({
      platform: [link?.platform ?? '', [Validators.required, Validators.maxLength(40)]],
      label: [link?.label ?? '', [Validators.required, Validators.maxLength(60)]],
      url: [link?.url ?? '', [Validators.required, Validators.maxLength(500)]],
    });
  }
}
