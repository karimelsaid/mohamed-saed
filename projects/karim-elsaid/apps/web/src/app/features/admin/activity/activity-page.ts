import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ActivityList,
  ActivityListParams,
  ActivityLogItem,
} from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';

@Component({
  selector: 'app-activity-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './activity-page.html',
  styleUrl: './activity-page.scss',
})
export class ActivityPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly data = signal<ActivityList | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly page = signal(1);

  protected readonly actorId = new FormControl('', { nonNullable: true });
  protected readonly action = new FormControl('', { nonNullable: true });
  protected readonly entityType = new FormControl('', { nonNullable: true });
  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly from = new FormControl('', { nonNullable: true });
  protected readonly to = new FormControl('', { nonNullable: true });

  protected readonly pageLabel = computed(() => {
    const list = this.data();

    if (!list) {
      return '';
    }

    return `${list.page} / ${Math.max(list.totalPages, 1)}`;
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(false);

    this.adminApi
      .getActivity(this.params())
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (data) => this.data.set(data),
        error: (error: unknown) => {
          this.data.set(null);

          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(true);
          }
        },
      });
  }

  protected applyFilters(): void {
    this.page.set(1);
    this.load();
  }

  protected resetFilters(): void {
    this.actorId.setValue('');
    this.action.setValue('');
    this.entityType.setValue('');
    this.search.setValue('');
    this.from.setValue('');
    this.to.setValue('');
    this.applyFilters();
  }

  protected changePage(delta: number): void {
    const list = this.data();

    if (!list) {
      return;
    }

    const next = list.page + delta;

    if (next < 1 || (list.totalPages > 0 && next > list.totalPages)) {
      return;
    }

    this.page.set(next);
    this.load();
  }

  protected downloadCsv(): void {
    this.adminApi
      .downloadActivityCsv(this.params())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => saveBlob(blob, `activity-${new Date().toISOString().slice(0, 10)}.csv`),
      });
  }

  protected actorLabel(item: ActivityLogItem): string {
    return item.actor?.name ?? this.translocoFallback();
  }

  protected entityLabel(item: ActivityLogItem): string {
    return item.entityId ? `${item.entityType} · ${item.entityId.slice(0, 8)}` : item.entityType;
  }

  protected date(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  protected metadata(item: ActivityLogItem): string {
    if (!item.metadata) {
      return '—';
    }

    const text = JSON.stringify(item.metadata);

    return text.length > 120 ? `${text.slice(0, 117)}…` : text;
  }

  private params(): ActivityListParams {
    return {
      actorId: this.actorId.value || undefined,
      action: this.action.value || undefined,
      entityType: this.entityType.value || undefined,
      search: this.search.value.trim() || undefined,
      from: this.from.value ? new Date(`${this.from.value}T00:00:00`).toISOString() : undefined,
      to: this.to.value ? new Date(`${this.to.value}T23:59:59.999`).toISOString() : undefined,
      page: this.page(),
      pageSize: 25,
    };
  }

  private translocoFallback(): string {
    return this.language.current() === 'ar' ? 'النظام' : 'System';
  }
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
