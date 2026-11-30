import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter, finalize, timer } from 'rxjs';
import { AdminApiService } from '../../core/api/admin-api.service';
import { AdminNotification } from '../../core/api/content.models';
import { AuthService } from '../../core/auth/auth.service';
import { LanguageService } from '../../core/i18n/language.service';
import { LanguageSwitchComponent } from '../../shared/ui/language-switch/language-switch';

interface AdminNavItem {
  labelKey: string;
  route: string | null;
  available: boolean;
  exact?: boolean;
}

@Component({
  selector: 'app-admin-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslocoPipe, LanguageSwitchComponent],
  templateUrl: './admin-layout.html',
  styleUrl: './admin-layout.scss',
})
export class AdminLayoutComponent {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);

  protected readonly user = this.auth.user;
  protected readonly loggingOut = signal(false);
  protected readonly notificationsOpen = signal(false);
  protected readonly unreadNotifications = signal(0);
  protected readonly latestNotifications = signal<AdminNotification[]>([]);
  protected readonly roleKey = computed(() => {
    const user = this.user();

    return user ? `auth.roles.${user.role}` : '';
  });
  protected readonly initials = computed(() => {
    const name = this.user()?.name?.trim();

    if (!name) {
      return 'KE';
    }

    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  });

  protected readonly titleKey = signal('admin.nav.dashboard');

  protected readonly navItems: AdminNavItem[] = [
    { labelKey: 'admin.nav.dashboard', route: '/admin', available: true, exact: true },
    { labelKey: 'admin.nav.analytics', route: '/admin/analytics', available: true },
    { labelKey: 'admin.nav.leads', route: '/admin/leads', available: true },
    { labelKey: 'admin.nav.projects', route: '/admin/projects', available: true },
    { labelKey: 'admin.nav.clients', route: '/admin/clients', available: true },
    { labelKey: 'admin.nav.services', route: '/admin/services', available: true },
    { labelKey: 'admin.nav.proposals', route: '/admin/proposals', available: true },
    { labelKey: 'admin.nav.delivery', route: '/admin/delivery', available: true },
    { labelKey: 'admin.nav.finance', route: '/admin/finance', available: true },
    { labelKey: 'admin.nav.invoices', route: '/admin/invoices', available: true },
    { labelKey: 'admin.nav.expenses', route: '/admin/expenses', available: true },
    { labelKey: 'admin.nav.tasks', route: '/admin/tasks', available: true },
    { labelKey: 'admin.nav.calendar', route: '/admin/calendar', available: true },
    { labelKey: 'admin.nav.blog', route: '/admin/blog', available: true },
    { labelKey: 'admin.nav.media', route: '/admin/media', available: true },
    { labelKey: 'admin.nav.notifications', route: '/admin/notifications', available: true },
    { labelKey: 'admin.nav.activity', route: '/admin/activity', available: true },
    { labelKey: 'admin.nav.settings', route: '/admin/settings', available: true },
    { labelKey: 'admin.nav.users', route: '/admin/users', available: true },
    { labelKey: 'admin.nav.account', route: '/admin/account', available: true },
  ];

  constructor() {
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.updateTitle());

    timer(0, 60_000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshUnread());

    // The interceptor clears the session when a refresh fails; send the user to
    // the login page instead of leaving an empty admin shell on screen.
    effect(() => {
      if (!this.user() && !this.router.url.startsWith('/admin/login')) {
        void this.router.navigate(['/admin/login'], {
          queryParams: { redirectTo: this.router.url },
        });
      }
    });
  }

  protected logout(): void {
    if (this.loggingOut()) {
      return;
    }

    this.loggingOut.set(true);

    this.auth
      .logout()
      .pipe(
        finalize(() => this.loggingOut.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => void this.router.navigate(['/admin/login']),
        error: () => void this.router.navigate(['/admin/login']),
      });
  }

  private updateTitle(): void {
    this.notificationsOpen.set(false);
    this.refreshUnread();

    let route = this.router.routerState.snapshot.root;

    while (route.firstChild) {
      route = route.firstChild;
    }

    const titleKey = route.data['titleKey'];
    this.titleKey.set(typeof titleKey === 'string' ? titleKey : 'admin.nav.dashboard');
  }

  protected toggleNotifications(): void {
    const open = !this.notificationsOpen();
    this.notificationsOpen.set(open);

    if (open) {
      this.loadLatestNotifications();
    }
  }

  protected openNotification(notification: AdminNotification): void {
    this.notificationsOpen.set(false);

    if (!notification.readAt) {
      this.adminApi
        .markNotificationRead(notification.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: (result) => this.unreadNotifications.set(result.unread) });
    }

    if (notification.link) {
      void this.router.navigateByUrl(notification.link);
    }
  }

  protected markAllNotificationsRead(): void {
    this.adminApi
      .markAllNotificationsRead()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.unreadNotifications.set(0);
          this.latestNotifications.set([]);
        },
      });
  }

  protected notificationTitle(notification: AdminNotification): string {
    return this.language.current() === 'ar' ? notification.titleAr : notification.titleEn;
  }

  protected notificationTime(notification: AdminNotification): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(notification.createdAt));
  }

  private refreshUnread(): void {
    this.adminApi
      .getUnreadNotificationCount()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => this.unreadNotifications.set(result.unread),
        error: () => undefined,
      });
  }

  private loadLatestNotifications(): void {
    this.adminApi
      .getNotifications({ unread: true, pageSize: 5 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.latestNotifications.set(list.items);
          this.unreadNotifications.set(list.unread);
        },
        error: () => this.latestNotifications.set([]),
      });
  }
}
