import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { InvoiceListItem, InvoiceStatus } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { formatMinorUnits } from '../../../core/money/money';

const INVOICE_STATUSES: InvoiceStatus[] = [
  'DRAFT',
  'ISSUED',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'VOID',
];

@Component({
  selector: 'app-invoices-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './invoices-page.html',
  styleUrl: './invoices-page.scss',
})
export class InvoicesPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly statuses = INVOICE_STATUSES;
  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly statusFilter = new FormControl<InvoiceStatus | ''>('', { nonNullable: true });

  protected readonly invoices = signal<InvoiceListItem[]>([]);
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
      .getInvoices({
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
          this.invoices.set(list.items);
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

  protected open(invoice: InvoiceListItem): void {
    void this.router.navigate(['/admin/invoices', invoice.id]);
  }

  protected statusKey(status: InvoiceStatus): string {
    return `admin.finance.statuses.${status}`;
  }

  protected statusClass(status: InvoiceStatus): string {
    return status.toLowerCase().replaceAll('_', '-');
  }

  protected totalLabel(invoice: InvoiceListItem): string {
    return formatMinorUnits(invoice.totalMinor, invoice.currency, this.language.current()) ?? '—';
  }

  protected paidLabel(invoice: InvoiceListItem): string {
    return formatMinorUnits(invoice.paidMinor, invoice.currency, this.language.current()) ?? '—';
  }

  protected balanceLabel(invoice: InvoiceListItem): string {
    return formatMinorUnits(invoice.balanceMinor, invoice.currency, this.language.current()) ?? '—';
  }

  protected formatDate(value: string | null): string {
    if (!value) {
      return '—';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }
}
