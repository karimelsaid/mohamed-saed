import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { ProposalListItem, ProposalStatus } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { formatMinorUnits } from '../../../core/money/money';

const PROPOSAL_STATUSES: ProposalStatus[] = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'];

@Component({
  selector: 'app-proposals-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './proposals-page.html',
  styleUrl: './proposals-page.scss',
})
export class ProposalsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly statuses = PROPOSAL_STATUSES;
  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly statusFilter = new FormControl<ProposalStatus | ''>('', { nonNullable: true });

  protected readonly proposals = signal<ProposalListItem[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly page = signal(1);
  protected readonly totalPages = signal(1);
  protected readonly total = signal(0);

  constructor() {
    this.search.valueChanges
      .pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(1);
        this.load();
      });

    this.statusFilter.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.page.set(1);
      this.load();
    });

    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(false);

    this.adminApi
      .getProposals({
        search: this.search.value,
        status: this.statusFilter.value,
        page: this.page(),
        pageSize: 20,
      })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (list) => {
          this.proposals.set(list.items);
          this.total.set(list.total);
          this.totalPages.set(list.totalPages);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(true);
          }
        },
      });
  }

  protected goToPage(page: number): void {
    if (page < 1 || page > this.totalPages()) {
      return;
    }

    this.page.set(page);
    this.load();
  }

  protected clearFilters(): void {
    this.search.setValue('');
    this.statusFilter.setValue('');
  }

  protected hasFilters(): boolean {
    return Boolean(this.search.value.trim() || this.statusFilter.value);
  }

  protected open(proposal: ProposalListItem): void {
    void this.router.navigate(['/admin/proposals', proposal.id]);
  }

  protected statusKey(status: ProposalStatus): string {
    return `admin.proposals.statuses.${status}`;
  }

  protected statusClass(status: ProposalStatus): string {
    return status.toLowerCase();
  }

  protected totalLabel(proposal: ProposalListItem): string {
    return formatMinorUnits(proposal.totalMinor, proposal.currency, this.language.current()) ?? '—';
  }

  protected formatDate(value: string | null): string {
    if (!value) {
      return '—';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }
}
