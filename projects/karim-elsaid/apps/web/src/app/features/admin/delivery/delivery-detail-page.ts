import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ActivityEntry,
  DeliveryMilestone,
  DeliveryProjectDetail,
  DeliveryStatus,
  MilestoneStatus,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits, minorToEgpInput, parseEgpToMinor } from '../../../core/money/money';

const DELIVERY_STATUSES: DeliveryStatus[] = [
  'PLANNED',
  'ACTIVE',
  'ON_HOLD',
  'COMPLETED',
  'CANCELLED',
];

const MILESTONE_STATUSES: MilestoneStatus[] = ['PENDING', 'IN_PROGRESS', 'COMPLETED'];

type DeliveryError = 'load' | 'save' | 'action' | null;
type BusyAction = 'milestone' | 'file' | 'archive' | null;

@Component({
  selector: 'app-delivery-detail-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './delivery-detail-page.html',
  styleUrl: './delivery-detail-page.scss',
})
export class DeliveryDetailPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly statuses = DELIVERY_STATUSES;
  protected readonly milestoneStatuses = MILESTONE_STATUSES;

  protected readonly project = signal<DeliveryProjectDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<DeliveryError>(null);
  protected readonly notice = signal(false);
  protected readonly busy = signal<BusyAction>(null);
  protected readonly confirmMilestoneId = signal<string | null>(null);
  protected readonly confirmFileId = signal<string | null>(null);
  protected readonly confirmArchive = signal(false);

  protected readonly projectForm = this.fb.group({
    nameAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    nameEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    descriptionAr: ['', [Validators.maxLength(10_000)]],
    descriptionEn: ['', [Validators.maxLength(10_000)]],
    status: ['PLANNED' as DeliveryStatus, [Validators.required]],
    budget: ['', [Validators.maxLength(14)]],
    currency: ['EGP', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    startAt: [''],
    dueAt: [''],
  });

  protected readonly milestoneForm = this.fb.group({
    titleAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    titleEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    dueAt: [''],
  });

  protected readonly fileForm = this.fb.group({
    labelAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    labelEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    url: ['', [Validators.required, Validators.pattern(/^https?:\/\/\S+$/)]],
  });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canAdmin = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly progress = computed(() => {
    const project = this.project();

    if (!project || project.milestones.length === 0) {
      return { completed: 0, total: 0, percent: 0 };
    }

    const completed = project.milestones.filter(
      (milestone) => milestone.status === 'COMPLETED',
    ).length;

    return {
      completed,
      total: project.milestones.length,
      percent: Math.round((completed / project.milestones.length) * 100),
    };
  });

  protected readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  constructor() {
    this.load();
  }

  protected load(silent = false): void {
    if (!this.id) {
      this.error.set('load');
      this.loading.set(false);
      return;
    }

    if (!silent) {
      this.loading.set(true);
    }

    this.adminApi
      .getDeliveryProject(this.id)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (project) => {
          this.project.set(project);

          if (!silent) {
            this.applyProject(project);
          }

          this.error.set(null);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected save(): void {
    if (!this.canWrite() || this.saving()) {
      return;
    }

    if (this.projectForm.invalid) {
      this.projectForm.markAllAsTouched();
      return;
    }

    const raw = this.projectForm.getRawValue();
    const budgetInput = raw.budget.trim();
    const budgetMinor = budgetInput ? parseEgpToMinor(budgetInput) : null;

    if (budgetInput && budgetMinor === null) {
      this.error.set('save');
      return;
    }

    this.saving.set(true);
    this.error.set(null);
    this.notice.set(false);

    this.adminApi
      .updateDeliveryProject(this.id, {
        nameAr: raw.nameAr.trim(),
        nameEn: raw.nameEn.trim(),
        descriptionAr: raw.descriptionAr.trim() || null,
        descriptionEn: raw.descriptionEn.trim() || null,
        status: raw.status,
        budgetMinor,
        currency: raw.currency,
        startAt: raw.startAt ? dateInputToIso(raw.startAt) : null,
        dueAt: raw.dueAt ? dateInputToIso(raw.dueAt) : null,
      })
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (project) => {
          this.project.set(project);
          this.notice.set(true);
          this.error.set(null);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected addMilestone(): void {
    if (!this.canWrite() || this.busy()) {
      return;
    }

    if (this.milestoneForm.invalid) {
      this.milestoneForm.markAllAsTouched();
      return;
    }

    const raw = this.milestoneForm.getRawValue();

    this.busy.set('milestone');
    this.error.set(null);

    this.adminApi
      .addMilestone(this.id, {
        titleAr: raw.titleAr.trim(),
        titleEn: raw.titleEn.trim(),
        dueAt: raw.dueAt ? dateInputToIso(raw.dueAt) : null,
        sortOrder: (this.project()?.milestones.length ?? 0) + 1,
      })
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.milestoneForm.reset({ titleAr: '', titleEn: '', dueAt: '' });
          this.load(true);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected changeMilestoneStatus(milestone: DeliveryMilestone, value: string): void {
    if (!this.canWrite() || this.busy()) {
      return;
    }

    this.busy.set('milestone');
    this.error.set(null);

    this.adminApi
      .updateMilestone(this.id, milestone.id, { status: value as MilestoneStatus })
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => this.load(true),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected removeMilestone(id: string): void {
    if (!this.confirmMilestoneId() || this.busy()) {
      return;
    }

    this.busy.set('milestone');
    this.error.set(null);

    this.adminApi
      .removeMilestone(this.id, id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.confirmMilestoneId.set(null);
          this.load(true);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected addFile(): void {
    if (!this.canWrite() || this.busy()) {
      return;
    }

    if (this.fileForm.invalid) {
      this.fileForm.markAllAsTouched();
      return;
    }

    const raw = this.fileForm.getRawValue();

    this.busy.set('file');
    this.error.set(null);

    this.adminApi
      .addProjectFile(this.id, {
        labelAr: raw.labelAr.trim(),
        labelEn: raw.labelEn.trim(),
        url: raw.url.trim(),
      })
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.fileForm.reset({ labelAr: '', labelEn: '', url: '' });
          this.load(true);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected removeFile(id: string): void {
    if (!this.confirmFileId() || this.busy()) {
      return;
    }

    this.busy.set('file');
    this.error.set(null);

    this.adminApi
      .removeProjectFile(this.id, id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.confirmFileId.set(null);
          this.load(true);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected archive(): void {
    if (!this.canAdmin() || !this.confirmArchive() || this.busy()) {
      return;
    }

    this.busy.set('archive');
    this.error.set(null);

    this.adminApi
      .archiveDeliveryProject(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => void this.router.navigate(['/admin/delivery']),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected name(ar: string | null, en: string | null): string {
    return localize(ar, en, this.language.current());
  }

  protected money(minor: string | null, currency: string): string {
    return formatMinorUnits(minor, currency, this.language.current()) ?? '—';
  }

  protected statusKey(status: DeliveryStatus): string {
    return `admin.delivery.statuses.${status}`;
  }

  protected milestoneStatusKey(status: MilestoneStatus): string {
    return `admin.delivery.milestoneStatuses.${status}`;
  }

  protected statusClass(status: string): string {
    return status.toLowerCase().replaceAll('_', '-');
  }

  protected timelineKey(action: string): string {
    return `admin.delivery.timelineActions.${action.replaceAll('.', '_')}`;
  }

  protected timelineActor(entry: ActivityEntry): string {
    return entry.actor?.name ?? '';
  }

  protected formatDate(value: string | null | undefined): string {
    if (!value) {
      return '—';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }

  protected formatDateTime(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  private applyProject(project: DeliveryProjectDetail): void {
    this.projectForm.patchValue({
      nameAr: project.nameAr,
      nameEn: project.nameEn,
      descriptionAr: project.descriptionAr ?? '',
      descriptionEn: project.descriptionEn ?? '',
      status: project.status,
      budget: minorToEgpInput(project.budgetMinor),
      currency: project.currency,
      startAt: toDateInput(project.startAt),
      dueAt: toDateInput(project.dueAt),
    });
  }
}

function toDateInput(value: string | null): string {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dateInputToIso(value: string): string {
  return new Date(`${value}T00:00:00`).toISOString();
}
