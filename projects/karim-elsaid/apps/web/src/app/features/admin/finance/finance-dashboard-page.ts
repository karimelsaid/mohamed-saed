import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  FinanceMonthlyBucket,
  FinanceMonthlyReport,
  FinanceSummary,
} from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { formatMinorUnits } from '../../../core/money/money';

interface SummaryCard {
  labelKey: string;
  value: string;
  tone: 'neutral' | 'positive' | 'warning' | 'danger';
  hintKey?: string;
}

interface MonthRow {
  month: string;
  label: string;
  collected: string;
  expenses: string;
  net: string;
  collectedPercent: number;
  expensesPercent: number;
  negativeNet: boolean;
}

const MAX_BARS = 4;

@Component({
  selector: 'app-finance-dashboard-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './finance-dashboard-page.html',
  styleUrl: './finance-dashboard-page.scss',
})
export class FinanceDashboardPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly summary = signal<FinanceSummary | null>(null);
  protected readonly monthly = signal<FinanceMonthlyReport | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly year = signal(new Date().getFullYear());

  protected readonly from = new FormControl(startOfMonth(), { nonNullable: true });
  protected readonly to = new FormControl(today(), { nonNullable: true });

  protected readonly cards = computed<SummaryCard[]>(() => {
    const summary = this.summary();

    return [
      {
        labelKey: 'admin.finance.cards.collected',
        value: this.money(summary?.collectedMinor, summary?.currency),
        tone: 'positive',
        hintKey: 'admin.finance.cards.collectedHint',
      },
      {
        labelKey: 'admin.finance.cards.outstanding',
        value: this.money(summary?.outstandingMinor, summary?.currency),
        tone: 'warning',
        hintKey: 'admin.finance.cards.outstandingHint',
      },
      {
        labelKey: 'admin.finance.cards.overdue',
        value: this.money(summary?.overdueMinor, summary?.currency),
        tone: 'danger',
        hintKey: 'admin.finance.cards.overdueHint',
      },
      {
        labelKey: 'admin.finance.cards.expenses',
        value: this.money(summary?.expensesMinor, summary?.currency),
        tone: 'neutral',
        hintKey: 'admin.finance.cards.expensesHint',
      },
      {
        labelKey: 'admin.finance.cards.net',
        value: this.money(summary?.netMinor, summary?.currency),
        tone: 'neutral',
        hintKey: 'admin.finance.cards.netHint',
      },
    ];
  });

  protected readonly months = computed<MonthRow[]>(() => {
    const report = this.monthly();
    const language = this.language.current();

    if (!report) {
      return [];
    }

    const peak = report.months.reduce((max, bucket) => {
      const biggest = Math.max(
        Math.abs(Number(bucket.collectedMinor)),
        Math.abs(Number(bucket.expensesMinor)),
      );

      return Math.max(max, biggest);
    }, 1);

    return report.months.map((bucket) => this.toMonthRow(bucket, peak, language));
  });

  protected readonly yearOptions = computed(() => {
    const current = new Date().getFullYear();

    return [current, current - 1, current - 2];
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    if (!this.from.value || !this.to.value) {
      return;
    }

    this.loading.set(true);
    this.error.set(false);

    const from = new Date(`${this.from.value}T00:00:00`).toISOString();
    const to = new Date(`${this.to.value}T23:59:59`).toISOString();

    this.adminApi
      .getFinanceSummary(from, to)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (summary) => this.summary.set(summary),
        error: (error: unknown) => {
          this.summary.set(null);

          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(true);
          }
        },
      });

    this.adminApi
      .getFinanceMonthly(this.year())
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (report) => this.monthly.set(report),
        error: (error: unknown) => {
          this.monthly.set(null);

          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(true);
          }
        },
      });
  }

  protected setYear(year: number): void {
    this.year.set(year);
    this.load();
  }

  protected money(minor: string | null | undefined, currency?: string): string {
    if (minor === null || minor === undefined) {
      return '—';
    }

    return formatMinorUnits(minor, currency ?? 'EGP', this.language.current()) ?? '—';
  }

  private toMonthRow(bucket: FinanceMonthlyBucket, peak: number, language: string): MonthRow {
    const locale = language === 'ar' ? 'ar-EG' : 'en-GB';
    const date = new Date(`${bucket.month}-01T00:00:00Z`);
    const label = new Intl.DateTimeFormat(locale, {
      month: 'short',
      timeZone: 'UTC',
    }).format(date);
    const collected = Math.abs(Number(bucket.collectedMinor));
    const expenses = Math.abs(Number(bucket.expensesMinor));

    return {
      month: bucket.month,
      label,
      collected: this.money(bucket.collectedMinor),
      expenses: this.money(bucket.expensesMinor),
      net: this.money(bucket.netMinor),
      collectedPercent: bucketBar(collected, peak),
      expensesPercent: bucketBar(expenses, peak),
      negativeNet: bucket.netMinor.startsWith('-'),
    };
  }
}

function bucketBar(value: number, peak: number): number {
  if (value === 0) {
    return 0;
  }

  return Math.max(MAX_BARS, Math.round((value / peak) * 100));
}

function startOfMonth(): string {
  const now = new Date();

  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function today(): string {
  const now = new Date();

  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}
