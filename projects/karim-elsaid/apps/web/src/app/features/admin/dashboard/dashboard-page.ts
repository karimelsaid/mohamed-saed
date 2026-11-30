import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize, forkJoin, timeout } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { AdminOverview, TaskSummary } from '../../../core/api/content.models';
import { HealthApiService } from '../../../core/api/health-api.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { ButtonComponent } from '../../../shared/ui/button/button';

type ApiStatus = 'checking' | 'online' | 'offline';

interface DashboardStat {
  labelKey: string;
  value: string;
}

@Component({
  selector: 'app-dashboard-page',
  imports: [TranslocoPipe, ButtonComponent, RouterLink],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
})
export class DashboardPageComponent {
  private readonly healthApi = inject(HealthApiService);
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly overview = signal<AdminOverview | null>(null);
  protected readonly overviewLoading = signal(false);

  protected readonly stats = computed<DashboardStat[]>(() => {
    const overview = this.overview();

    return [
      { labelKey: 'admin.dashboard.activeProjects', value: this.value(overview?.projects) },
      { labelKey: 'admin.dashboard.services', value: this.value(overview?.services) },
      { labelKey: 'admin.dashboard.leads', value: this.value(overview?.leads) },
      { labelKey: 'admin.dashboard.newLeads', value: this.value(overview?.newLeads) },
      { labelKey: 'admin.dashboard.clients', value: this.value(overview?.clients) },
      { labelKey: 'admin.dashboard.wonLeads', value: this.value(overview?.wonLeads) },
      { labelKey: 'admin.dashboard.proposals', value: this.value(overview?.proposals) },
      { labelKey: 'admin.dashboard.openProposals', value: this.value(overview?.openProposals) },
      {
        labelKey: 'admin.dashboard.deliveryProjects',
        value: this.value(overview?.deliveryProjects),
      },
      { labelKey: 'admin.dashboard.activeDelivery', value: this.value(overview?.activeProjects) },
      { labelKey: 'admin.dashboard.invoices', value: this.value(overview?.invoices) },
      { labelKey: 'admin.dashboard.openInvoices', value: this.value(overview?.openInvoices) },
      { labelKey: 'admin.dashboard.overdueInvoices', value: this.value(overview?.overdueInvoices) },
      { labelKey: 'admin.dashboard.expenses', value: this.value(overview?.expenses) },
      { labelKey: 'admin.dashboard.tasksOpen', value: this.value(overview?.tasksOpen) },
      { labelKey: 'admin.dashboard.tasksToday', value: this.value(overview?.tasksToday) },
      { labelKey: 'admin.dashboard.tasksOverdue', value: this.value(overview?.tasksOverdue) },
      { labelKey: 'admin.dashboard.articlesTotal', value: this.value(overview?.articles) },
      {
        labelKey: 'admin.dashboard.articlesPublished',
        value: this.value(overview?.publishedArticles),
      },
      { labelKey: 'admin.dashboard.articlesDrafts', value: this.value(overview?.drafts) },
      {
        labelKey: 'admin.dashboard.articlesScheduled',
        value: this.value(overview?.scheduledArticles),
      },
      { labelKey: 'admin.dashboard.mediaTotal', value: this.value(overview?.media) },
    ];
  });

  protected readonly todayTasks = signal<TaskSummary[]>([]);
  protected readonly overdueTasks = signal<TaskSummary[]>([]);
  protected readonly reminders = signal<TaskSummary[]>([]);
  protected readonly tasksLoading = signal(false);

  protected readonly status = signal<ApiStatus>('checking');
  protected readonly latency = signal<number | null>(null);
  protected readonly statusKey = computed(() => {
    const status = this.status();

    if (status === 'online') {
      return 'admin.status.online';
    }

    return status === 'offline' ? 'admin.status.offline' : 'admin.status.checking';
  });

  constructor() {
    this.refresh();
    this.loadOverview();
    this.loadTasks();
  }

  protected refresh(): void {
    this.status.set('checking');
    this.latency.set(null);

    this.healthApi
      .getReadiness()
      .pipe(timeout(5000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (health) => {
          this.status.set('online');
          this.latency.set(health.database.latencyMs);
        },
        error: () => {
          this.status.set('offline');
        },
      });
  }

  protected loadOverview(): void {
    this.overviewLoading.set(true);

    this.adminApi
      .getOverview()
      .pipe(
        finalize(() => this.overviewLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (overview) => this.overview.set(overview),
        error: () => this.overview.set(null),
      });
  }

  protected loadTasks(): void {
    this.tasksLoading.set(true);

    forkJoin({
      today: this.adminApi.getTasks({ due: 'today', pageSize: 5 }),
      overdue: this.adminApi.getTasks({ due: 'overdue', pageSize: 5 }),
      reminders: this.adminApi.getTaskReminders(),
    })
      .pipe(
        finalize(() => this.tasksLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ today, overdue, reminders }) => {
          this.todayTasks.set(today.items);
          this.overdueTasks.set(overdue.items);
          this.reminders.set(reminders.items);
        },
        error: () => {
          this.todayTasks.set([]);
          this.overdueTasks.set([]);
          this.reminders.set([]);
        },
      });
  }

  protected taskTitle(task: TaskSummary): string {
    return localize(task.titleAr, task.titleEn, this.language.current());
  }

  protected taskDue(task: TaskSummary): string {
    if (!task.dueAt) {
      return '';
    }

    return this.formatTime(task.dueAt);
  }

  protected taskReminder(task: TaskSummary): string {
    return task.reminderAt ? this.formatTime(task.reminderAt) : '';
  }

  private formatTime(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  }

  private value(count: number | undefined): string {
    return typeof count === 'number' ? String(count) : '—';
  }
}
