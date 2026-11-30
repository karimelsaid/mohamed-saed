import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { AnalyticsSeriesPoint, AnalyticsSummary } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { formatMinorUnits } from '../../../core/money/money';

interface AnalyticsCard {
  labelKey: string;
  value: string;
  tone: 'neutral' | 'positive' | 'warning' | 'danger';
  hintKey?: string;
}

interface SeriesBar {
  date: string;
  label: string;
  leads: number;
  collected: string;
  leadPercent: number;
  collectedPercent: number;
}

const MAX_BARS = 60;
const MAX_BAR_HEIGHT = 100;

@Component({
  selector: 'app-analytics-page',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  templateUrl: './analytics-page.html',
  styleUrl: './analytics-page.scss',
})
export class AnalyticsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly summary = signal<AnalyticsSummary | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly from = new FormControl(startOfMonth(), { nonNullable: true });
  protected readonly to = new FormControl(today(), { nonNullable: true });

  protected readonly cards = computed<AnalyticsCard[]>(() => {
    const summary = this.summary();

    return [
      {
        labelKey: 'admin.analytics.cards.collected',
        value: this.money(summary?.finance.collectedMinor, summary?.currency),
        tone: 'positive',
      },
      {
        labelKey: 'admin.analytics.cards.expenses',
        value: this.money(summary?.finance.expensesMinor, summary?.currency),
        tone: 'neutral',
      },
      {
        labelKey: 'admin.analytics.cards.net',
        value: this.money(summary?.finance.netMinor, summary?.currency),
        tone: 'neutral',
      },
      {
        labelKey: 'admin.analytics.cards.outstanding',
        value: this.money(summary?.finance.outstandingMinor, summary?.currency),
        tone: 'warning',
      },
      {
        labelKey: 'admin.analytics.cards.overdue',
        value: this.money(summary?.finance.overdueMinor, summary?.currency),
        tone: 'danger',
      },
      {
        labelKey: 'admin.analytics.cards.leads',
        value: String(summary?.leads.total ?? 0),
        tone: 'neutral',
        hintKey: 'admin.analytics.cards.leadsHint',
      },
      {
        labelKey: 'admin.analytics.cards.conversion',
        value: `${summary?.leads.conversionRate ?? 0}%`,
        tone: 'positive',
      },
      {
        labelKey: 'admin.analytics.cards.openTasks',
        value: String(summary?.tasks.open ?? 0),
        tone: summary && summary.tasks.overdue > 0 ? 'danger' : 'neutral',
        hintKey: 'admin.analytics.cards.openTasksHint',
      },
    ];
  });

  protected readonly sourceRows = computed(() => {
    const rows = this.summary()?.leads.bySource ?? [];
    const peak = rows.reduce((max, row) => Math.max(max, row.count), 1);

    return rows.map((row) => ({
      ...row,
      percent: row.count === 0 ? 0 : Math.max(4, Math.round((row.count / peak) * 100)),
    }));
  });

  protected readonly bars = computed<SeriesBar[]>(() => {
    const series = this.summary()?.series ?? [];
    const points = series.slice(-MAX_BARS);
    const peakLeads = points.reduce((max, point) => Math.max(max, point.leads), 1);
    const peakMoney = points.reduce((max, point) => Math.max(max, Number(point.collectedMinor)), 1);

    return points.map((point) => this.toBar(point, peakLeads, peakMoney));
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

    this.adminApi
      .getAnalytics(this.rangeFrom(), this.rangeTo())
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (summary) => this.summary.set(summary),
        error: (error: unknown) => {
          this.summary.set(null);

          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(true);
          }
        },
      });
  }

  protected applyPreset(days: number): void {
    const now = new Date();
    const from = new Date(now);
    from.setDate(from.getDate() - (days - 1));
    this.from.setValue(toDateInput(from));
    this.to.setValue(toDateInput(now));
    this.load();
  }

  protected setThisMonth(): void {
    this.from.setValue(startOfMonth());
    this.to.setValue(today());
    this.load();
  }

  protected setThisYear(): void {
    const now = new Date();
    this.from.setValue(`${now.getFullYear()}-01-01`);
    this.to.setValue(today());
    this.load();
  }

  protected downloadCsv(): void {
    this.adminApi
      .downloadAnalyticsCsv(this.rangeFrom(), this.rangeTo())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => saveBlob(blob, `analytics-${today()}.csv`),
      });
  }

  protected money(minor: string | null | undefined, currency?: string): string {
    if (minor === null || minor === undefined) {
      return '—';
    }

    return formatMinorUnits(minor, currency ?? 'EGP', this.language.current()) ?? '—';
  }

  private rangeFrom(): string {
    return new Date(`${this.from.value}T00:00:00`).toISOString();
  }

  private rangeTo(): string {
    return new Date(`${this.to.value}T23:59:59.999`).toISOString();
  }

  private toBar(point: AnalyticsSeriesPoint, peakLeads: number, peakMoney: number): SeriesBar {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';
    const date = new Date(`${point.date}T00:00:00Z`);
    const collected = Number(point.collectedMinor);

    return {
      date: point.date,
      label: new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(date),
      leads: point.leads,
      collected: this.money(point.collectedMinor),
      leadPercent: barHeight(point.leads, peakLeads),
      collectedPercent: barHeight(collected, peakMoney),
    };
  }
}

function barHeight(value: number, peak: number): number {
  if (value === 0) {
    return 0;
  }

  return Math.max(3, Math.round((value / peak) * MAX_BAR_HEIGHT));
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function toDateInput(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

function startOfMonth(): string {
  const now = new Date();

  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function today(): string {
  return toDateInput(new Date());
}
