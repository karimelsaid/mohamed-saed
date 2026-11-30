import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { ActivityEntry, ProposalDetail, ProposalStatus } from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits } from '../../../core/money/money';

type DetailError = 'load' | 'action' | null;
type BusyAction = 'send' | 'reject' | 'convert' | 'delete' | null;

@Component({
  selector: 'app-proposal-detail-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './proposal-detail-page.html',
  styleUrl: './proposal-detail-page.scss',
})
export class ProposalDetailPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly proposal = signal<ProposalDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<DetailError>(null);
  protected readonly busy = signal<BusyAction>(null);
  protected readonly sendOpen = signal(false);
  protected readonly confirmReject = signal(false);
  protected readonly confirmDelete = signal(false);
  protected readonly publicUrl = signal<string | null>(null);
  protected readonly copied = signal(false);

  protected readonly validUntil = new FormControl(defaultValidity(), { nonNullable: true });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly status = computed<ProposalStatus | null>(
    () => this.proposal()?.status ?? null,
  );

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  constructor() {
    this.load();
  }

  protected load(): void {
    if (!this.id) {
      this.error.set('load');
      this.loading.set(false);
      return;
    }

    this.loading.set(true);

    this.adminApi
      .getProposal(this.id)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (proposal) => {
          this.proposal.set(proposal);
          this.error.set(null);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected toggleSend(): void {
    this.error.set(null);
    this.sendOpen.update((open) => !open);

    if (this.sendOpen()) {
      const proposal = this.proposal();
      const validUntil = proposal?.validUntil
        ? toDateInput(proposal.validUntil)
        : defaultValidity();

      this.validUntil.setValue(validUntil);
    }
  }

  protected send(): void {
    if (this.busy()) {
      return;
    }

    this.busy.set('send');
    this.error.set(null);

    this.adminApi
      .sendProposal(this.id, {
        validUntil: this.validUntil.value ? dateInputToIso(this.validUntil.value) : undefined,
      })
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.publicUrl.set(result.publicUrl);
          this.sendOpen.set(false);
          this.copied.set(false);
          this.load();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected async copyLink(): Promise<void> {
    const url = this.publicUrl();

    if (!url || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }

    try {
      await navigator.clipboard.writeText(url);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  protected reject(): void {
    if (this.busy() || !this.confirmReject()) {
      return;
    }

    this.busy.set('reject');
    this.error.set(null);

    this.adminApi
      .rejectProposal(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (proposal) => {
          this.confirmReject.set(false);
          this.publicUrl.set(null);
          this.proposal.set({ ...proposal, timeline: this.proposal()?.timeline ?? [] });
          this.load();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected convert(): void {
    if (this.busy()) {
      return;
    }

    this.busy.set('convert');
    this.error.set(null);

    this.adminApi
      .convertProposal(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (project) => void this.router.navigate(['/admin/delivery', project.id]),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected remove(): void {
    if (this.busy() || !this.confirmDelete()) {
      return;
    }

    this.busy.set('delete');
    this.error.set(null);

    this.adminApi
      .deleteProposal(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => void this.router.navigate(['/admin/proposals']),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected title(proposal: ProposalDetail): string {
    return localize(proposal.titleAr, proposal.titleEn, this.language.current());
  }

  protected description(ar: string | null, en: string | null): string {
    return localize(ar, en, this.language.current());
  }

  protected money(minor: string | null, currency: string): string {
    return formatMinorUnits(minor, currency, this.language.current()) ?? '—';
  }

  protected statusKey(status: ProposalStatus): string {
    return `admin.proposals.statuses.${status}`;
  }

  protected timelineKey(action: string): string {
    return `admin.proposals.timelineActions.${action.replaceAll('.', '_')}`;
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

  protected timelineMeta(entry: ActivityEntry): string {
    const acceptedBy = entry.metadata?.['acceptedByName'];
    const parts = [
      entry.actor?.name ?? null,
      typeof acceptedBy === 'string' && acceptedBy.length > 0 ? acceptedBy : null,
    ].filter((part): part is string => Boolean(part));

    return parts.join(' · ');
  }
}

function defaultValidity(): string {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toDateInput(value: string): string {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dateInputToIso(value: string): string {
  return new Date(`${value}T23:59:59`).toISOString();
}
