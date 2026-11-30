import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize, forkJoin } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  CalendarEvent,
  CalendarEventType,
  CalendarRange,
  ClientListItem,
  DeliveryProjectListItem,
  TaskSummary,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';

type PageError = 'load' | 'save' | null;
type CalendarItemKind = 'event' | 'task';

interface CalendarItem {
  kind: CalendarItemKind;
  id: string;
  titleAr: string;
  titleEn: string;
  startsAt: string | null;
  type: CalendarEventType | 'TASK';
  overdue: boolean;
  event?: CalendarEvent;
  task?: TaskSummary;
}

interface CalendarDay {
  key: string;
  date: Date;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  items: CalendarItem[];
  extra: number;
}

const EVENT_TYPES: CalendarEventType[] = ['MEETING', 'CALL', 'DEADLINE', 'REMINDER', 'OTHER'];

@Component({
  selector: 'app-calendar-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './calendar-page.html',
  styleUrl: './calendar-page.scss',
})
export class CalendarPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly eventTypes = EVENT_TYPES;
  protected readonly weekdays = computed(() => weekdayLabels(this.language.current()));

  protected readonly month = signal(startOfMonth(new Date()));
  protected readonly range = signal<CalendarRange | null>(null);
  protected readonly selectedKey = signal(dateKey(new Date()));
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);
  protected readonly confirmDeleteId = signal<string | null>(null);
  protected readonly clients = signal<ClientListItem[]>([]);
  protected readonly projects = signal<DeliveryProjectListItem[]>([]);

  protected readonly form = this.fb.group({
    titleAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    titleEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    descriptionAr: ['', [Validators.maxLength(5_000)]],
    descriptionEn: ['', [Validators.maxLength(5_000)]],
    type: ['MEETING'],
    startsAt: ['', [Validators.required]],
    endsAt: [''],
    allDay: [false],
    location: ['', [Validators.maxLength(200)]],
    clientId: [''],
    projectId: [''],
  });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly monthLabel = computed(() => {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';
    const month = this.month();

    return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(month);
  });

  private readonly itemsByKey = computed(() => {
    const map = new Map<string, CalendarItem[]>();
    const range = this.range();

    if (!range) {
      return map;
    }

    for (const event of range.events) {
      const item: CalendarItem = {
        kind: 'event',
        id: event.id,
        titleAr: event.titleAr,
        titleEn: event.titleEn,
        startsAt: event.startsAt,
        type: event.type,
        overdue: false,
        event,
      };

      pushItem(map, dateKey(new Date(event.startsAt)), item);
    }

    for (const task of range.tasks) {
      if (!task.dueAt) {
        continue;
      }

      const due = new Date(task.dueAt);
      const item: CalendarItem = {
        kind: 'task',
        id: task.id,
        titleAr: task.titleAr,
        titleEn: task.titleEn,
        startsAt: task.dueAt,
        type: 'TASK',
        overdue: isTaskOverdue(task),
        task,
      };

      pushItem(map, dateKey(due), item);
    }

    return map;
  });

  protected readonly days = computed<CalendarDay[]>(() => {
    const month = this.month();
    const itemsByKey = this.itemsByKey();
    const todayKey = dateKey(new Date());
    const offset = (month.getDay() - 6 + 7) % 7;
    const start = new Date(month.getFullYear(), month.getMonth(), 1 - offset);
    const days: CalendarDay[] = [];

    for (let index = 0; index < 42; index += 1) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const key = dateKey(date);
      const items = itemsByKey.get(key) ?? [];

      days.push({
        key,
        date,
        dayNumber: date.getDate(),
        inMonth: date.getMonth() === month.getMonth(),
        isToday: key === todayKey,
        items: items.slice(0, 3),
        extra: Math.max(0, items.length - 3),
      });
    }

    return days;
  });

  protected readonly selectedDay = computed(() => {
    const key = this.selectedKey();

    return this.days().find((day) => day.key === key) ?? null;
  });

  protected readonly selectedItems = computed(
    () => this.itemsByKey().get(this.selectedKey()) ?? [],
  );

  protected readonly selectedLabel = computed(() => {
    const day = this.selectedDay();

    if (!day) {
      return '';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(day.date);
  });

  constructor() {
    this.loadLookups();
    this.load();
  }

  protected load(): void {
    const month = this.month();
    const offset = (month.getDay() - 6 + 7) % 7;
    const start = new Date(month.getFullYear(), month.getMonth(), 1 - offset);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 41, 23, 59, 59);

    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getCalendar(start.toISOString(), end.toISOString())
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (range) => this.range.set(range),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected previousMonth(): void {
    const month = this.month();
    this.month.set(new Date(month.getFullYear(), month.getMonth() - 1, 1));
    this.load();
  }

  protected nextMonth(): void {
    const month = this.month();
    this.month.set(new Date(month.getFullYear(), month.getMonth() + 1, 1));
    this.load();
  }

  protected goToday(): void {
    const today = new Date();
    this.month.set(startOfMonth(today));
    this.selectedKey.set(dateKey(today));
    this.load();
  }

  protected selectDay(day: CalendarDay): void {
    this.selectedKey.set(day.key);
  }

  protected openEvent(item: CalendarItem): void {
    if (item.kind !== 'event' || !item.event) {
      return;
    }

    const event = item.event;
    this.notice.set(null);
    this.error.set(null);
    this.editingId.set(event.id);
    this.confirmDeleteId.set(null);
    this.form.reset({
      titleAr: event.titleAr,
      titleEn: event.titleEn,
      descriptionAr: event.descriptionAr ?? '',
      descriptionEn: event.descriptionEn ?? '',
      type: event.type,
      startsAt: toLocalInput(event.startsAt),
      endsAt: toLocalInput(event.endsAt),
      allDay: event.allDay,
      location: event.location ?? '',
      clientId: event.clientId ?? '',
      projectId: event.projectId ?? '',
    });
    this.editorOpen.set(true);
  }

  protected openTask(item: CalendarItem): void {
    if (item.kind !== 'task') {
      return;
    }

    void this.router.navigate(['/admin/tasks'], { queryParams: { task: item.id } });
  }

  protected openItem(item: CalendarItem): void {
    if (item.kind === 'event') {
      this.openEvent(item);
    } else {
      this.openTask(item);
    }
  }

  protected openCreate(): void {
    if (!this.canWrite()) {
      return;
    }

    const key = this.selectedKey();
    this.notice.set(null);
    this.error.set(null);
    this.editingId.set(null);
    this.confirmDeleteId.set(null);
    this.form.reset({
      titleAr: '',
      titleEn: '',
      descriptionAr: '',
      descriptionEn: '',
      type: 'MEETING',
      startsAt: `${key}T10:00`,
      endsAt: `${key}T11:00`,
      allDay: false,
      location: '',
      clientId: '',
      projectId: '',
    });
    this.editorOpen.set(true);
  }

  protected closeEditor(): void {
    if (this.saving()) {
      return;
    }

    this.editorOpen.set(false);
    this.editingId.set(null);
  }

  protected save(): void {
    if (this.saving() || !this.canWrite()) {
      return;
    }

    this.error.set(null);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const raw = this.form.getRawValue();
    const startsAt = fromLocalInput(raw.startsAt);

    if (!startsAt) {
      this.form.controls.startsAt.markAsTouched();
      return;
    }

    const payload = {
      titleAr: raw.titleAr.trim(),
      titleEn: raw.titleEn.trim(),
      descriptionAr: raw.descriptionAr.trim() || null,
      descriptionEn: raw.descriptionEn.trim() || null,
      type: raw.type as CalendarEventType,
      startsAt,
      endsAt: fromLocalInput(raw.endsAt),
      allDay: raw.allDay,
      location: raw.location.trim() || null,
      clientId: raw.clientId || null,
      projectId: raw.projectId || null,
    };

    const id = this.editingId();
    this.saving.set(true);

    const request = id
      ? this.adminApi.updateCalendarEvent(id, payload)
      : this.adminApi.createCalendarEvent(payload);

    request
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set(id ? 'admin.calendar.notices.updated' : 'admin.calendar.notices.created');
          this.editorOpen.set(false);
          this.editingId.set(null);
          this.load();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected deleteEvent(): void {
    const id = this.editingId();

    if (!id || !this.canDelete()) {
      return;
    }

    this.confirmDeleteId.set(null);

    this.adminApi
      .deleteCalendarEvent(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notice.set('admin.calendar.notices.deleted');
          this.editorOpen.set(false);
          this.editingId.set(null);
          this.load();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected itemTitle(item: CalendarItem): string {
    return localize(item.titleAr, item.titleEn, this.language.current());
  }

  protected itemTime(item: CalendarItem): string {
    if (!item.startsAt || item.event?.allDay) {
      return '';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(item.startsAt));
  }

  protected itemTypeKey(item: CalendarItem): string {
    return item.type === 'TASK' ? 'admin.calendar.taskBadge' : `admin.calendar.types.${item.type}`;
  }

  protected typeKey(type: CalendarEventType): string {
    return `admin.calendar.types.${type}`;
  }

  protected clientName(client: { name: string; company: string | null }): string {
    return client.company || client.name;
  }

  protected projectName(project: { nameAr: string; nameEn: string }): string {
    return localize(project.nameAr, project.nameEn, this.language.current());
  }

  private loadLookups(): void {
    forkJoin({
      clients: this.adminApi.getClients({ pageSize: 100 }),
      projects: this.adminApi.getDeliveryProjects({ pageSize: 100 }),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ clients, projects }) => {
          this.clients.set(clients.items);
          this.projects.set(projects.items);
        },
        error: () => {
          this.clients.set([]);
          this.projects.set([]);
        },
      });
  }
}

function pushItem(map: Map<string, CalendarItem[]>, key: string, item: CalendarItem): void {
  const list = map.get(key);

  if (list) {
    list.push(item);
  } else {
    map.set(key, [item]);
  }
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function dateKey(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function isTaskOverdue(task: TaskSummary): boolean {
  if (!task.dueAt || task.status === 'DONE' || task.status === 'CANCELLED') {
    return false;
  }

  return new Date(task.dueAt).getTime() < Date.now();
}

function weekdayLabels(language: 'ar' | 'en'): string[] {
  const locale = language === 'ar' ? 'ar-EG' : 'en-GB';
  const formatter = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  // 2024-01-06 is a Saturday; the grid starts on Saturday.
  const saturday = new Date(2024, 0, 6);

  return Array.from({ length: 7 }, (_, index) =>
    formatter.format(
      new Date(saturday.getFullYear(), saturday.getMonth(), saturday.getDate() + index),
    ),
  );
}

function toLocalInput(value: string | null): string {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
