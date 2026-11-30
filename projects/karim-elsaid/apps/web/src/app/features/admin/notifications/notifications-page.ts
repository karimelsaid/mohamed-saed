import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { AdminNotification, NotificationList } from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';

@Component({
  selector: 'app-notifications-page',
  imports: [TranslocoPipe],
  templateUrl: './notifications-page.html',
  styleUrl: './notifications-page.scss',
})
export class NotificationsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly data = signal<NotificationList | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly unreadOnly = signal(false);
  protected readonly page = signal(1);

  protected readonly unread = computed(() => this.data()?.unread ?? 0);
  protected readonly pageLabel = computed(() => {
    const list = this.data();

    return list ? `${list.page} / ${Math.max(list.totalPages, 1)}` : '';
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(false);

    this.adminApi
      .getNotifications({
        unread: this.unreadOnly() || undefined,
        page: this.page(),
        pageSize: 20,
      })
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

  protected toggleUnread(): void {
    this.unreadOnly.update((value) => !value);
    this.page.set(1);
    this.load();
  }

  protected markAllRead(): void {
    this.adminApi
      .markAllNotificationsRead()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: () => this.load() });
  }

  protected open(notification: AdminNotification): void {
    if (!notification.readAt) {
      this.adminApi
        .markNotificationRead(notification.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: () => this.load(), error: () => this.load() });
    }

    if (notification.link) {
      void this.router.navigateByUrl(notification.link);
    }
  }

  protected markRead(event: Event, notification: AdminNotification): void {
    event.stopPropagation();

    this.adminApi
      .markNotificationRead(notification.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: () => this.load() });
  }

  protected title(notification: AdminNotification): string {
    return this.language.current() === 'ar' ? notification.titleAr : notification.titleEn;
  }

  protected body(notification: AdminNotification): string | null {
    return this.language.current() === 'ar' ? notification.bodyAr : notification.bodyEn;
  }

  protected typeKey(notification: AdminNotification): string {
    return `admin.notifications.types.${notification.type}`;
  }

  protected date(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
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
}
