import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, finalize, forkJoin } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ClientListItem,
  DeliveryProjectListItem,
  Lead,
  TaskBoard,
  TaskDueFilter,
  TaskPriority,
  TaskStatus,
  TaskSummary,
  TeamMember,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';

type PageError = 'load' | 'save' | null;
type TaskView = 'board' | 'list';

const STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'CANCELLED'];
const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const DUE_FILTERS: TaskDueFilter[] = ['today', 'overdue', 'week'];

@Component({
  selector: 'app-tasks-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './tasks-page.html',
  styleUrl: './tasks-page.scss',
})
export class TasksPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  protected readonly language = inject(LanguageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly statuses = STATUSES;
  protected readonly priorities = PRIORITIES;
  protected readonly dueFilters = DUE_FILTERS;

  protected readonly view = signal<TaskView>('board');
  protected readonly board = signal<TaskBoard | null>(null);
  protected readonly tasks = signal<TaskSummary[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly page = signal(1);
  protected readonly totalPages = signal(1);
  protected readonly total = signal(0);
  protected readonly movingId = signal<string | null>(null);
  protected readonly dragTaskId = signal<string | null>(null);
  protected readonly dragOverStatus = signal<TaskStatus | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);
  protected readonly confirmDeleteId = signal<string | null>(null);

  protected readonly team = signal<TeamMember[]>([]);
  protected readonly clients = signal<ClientListItem[]>([]);
  protected readonly projects = signal<DeliveryProjectListItem[]>([]);
  protected readonly leads = signal<Lead[]>([]);

  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly priorityFilter = new FormControl<TaskPriority | ''>('', {
    nonNullable: true,
  });
  protected readonly assigneeFilter = new FormControl('', { nonNullable: true });
  protected readonly dueFilter = new FormControl<TaskDueFilter | ''>('', { nonNullable: true });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly columns = computed(() => this.board()?.columns ?? []);
  protected readonly metrics = computed(() => this.board()?.metrics ?? null);

  protected readonly editorForm = this.fb.group({
    titleAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    titleEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    descriptionAr: ['', [Validators.maxLength(5_000)]],
    descriptionEn: ['', [Validators.maxLength(5_000)]],
    status: ['TODO'],
    priority: ['MEDIUM'],
    dueAt: [''],
    reminderAt: [''],
    assigneeId: [''],
    clientId: [''],
    projectId: [''],
    leadId: [''],
  });

  constructor() {
    const query = this.route.snapshot.queryParamMap;
    const due = query.get('due');

    if (due === 'today' || due === 'overdue' || due === 'week') {
      this.dueFilter.setValue(due);
      this.view.set('list');
    }

    this.search.valueChanges
      .pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(1);
        this.reload();
      });

    for (const control of [this.priorityFilter, this.assigneeFilter, this.dueFilter]) {
      control.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        this.page.set(1);
        this.reload();
      });
    }

    this.loadLookups();
    this.reload();

    const taskId = query.get('task');

    if (taskId) {
      this.loadTaskForEditing(taskId);
    }
  }

  protected setView(view: TaskView): void {
    if (this.view() === view) {
      return;
    }

    this.view.set(view);
    this.reload();
  }

  protected reload(): void {
    if (this.view() === 'board') {
      this.loadBoard();
    } else {
      this.loadList();
    }
  }

  protected loadBoard(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getTaskBoard({
        search: this.search.value,
        priority: this.priorityFilter.value,
        assigneeId: this.assigneeFilter.value || undefined,
      })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (board) => this.board.set(board),
        error: (error: unknown) => this.handleLoadError(error),
      });
  }

  protected loadList(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getTasks({
        search: this.search.value,
        priority: this.priorityFilter.value,
        assigneeId: this.assigneeFilter.value || undefined,
        due: this.dueFilter.value,
        page: this.page(),
        pageSize: 20,
      })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (list) => {
          this.tasks.set(list.items);
          this.total.set(list.total);
          this.totalPages.set(list.totalPages);
        },
        error: (error: unknown) => this.handleLoadError(error),
      });
  }

  protected goToPage(page: number): void {
    if (page < 1 || page > this.totalPages()) {
      return;
    }

    this.page.set(page);
    this.loadList();
  }

  protected clearFilters(): void {
    this.search.setValue('');
    this.priorityFilter.setValue('');
    this.assigneeFilter.setValue('');
    this.dueFilter.setValue('');
  }

  protected hasFilters(): boolean {
    return Boolean(
      this.search.value.trim() ||
      this.priorityFilter.value ||
      this.assigneeFilter.value ||
      this.dueFilter.value,
    );
  }

  protected openCreate(): void {
    if (!this.canWrite()) {
      return;
    }

    this.notice.set(null);
    this.error.set(null);
    this.editingId.set(null);
    this.confirmDeleteId.set(null);
    this.editorForm.reset({
      titleAr: '',
      titleEn: '',
      descriptionAr: '',
      descriptionEn: '',
      status: 'TODO',
      priority: 'MEDIUM',
      dueAt: '',
      reminderAt: '',
      assigneeId: '',
      clientId: '',
      projectId: '',
      leadId: '',
    });
    this.editorOpen.set(true);
  }

  protected openEdit(task: TaskSummary): void {
    this.notice.set(null);
    this.error.set(null);
    this.editingId.set(task.id);
    this.confirmDeleteId.set(null);
    this.editorForm.reset({
      titleAr: task.titleAr,
      titleEn: task.titleEn,
      descriptionAr: task.descriptionAr ?? '',
      descriptionEn: task.descriptionEn ?? '',
      status: task.status,
      priority: task.priority,
      dueAt: toLocalInput(task.dueAt),
      reminderAt: toLocalInput(task.reminderAt),
      assigneeId: task.assigneeId ?? '',
      clientId: task.clientId ?? '',
      projectId: task.projectId ?? '',
      leadId: task.leadId ?? '',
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

    if (this.editorForm.invalid) {
      this.editorForm.markAllAsTouched();
      return;
    }

    const raw = this.editorForm.getRawValue();
    const payload = {
      titleAr: raw.titleAr.trim(),
      titleEn: raw.titleEn.trim(),
      descriptionAr: raw.descriptionAr.trim() || null,
      descriptionEn: raw.descriptionEn.trim() || null,
      status: raw.status as TaskStatus,
      priority: raw.priority as TaskPriority,
      dueAt: fromLocalInput(raw.dueAt),
      reminderAt: fromLocalInput(raw.reminderAt),
      assigneeId: raw.assigneeId || null,
      clientId: raw.clientId || null,
      projectId: raw.projectId || null,
      leadId: raw.leadId || null,
    };

    const id = this.editingId();
    this.saving.set(true);

    const request = id ? this.adminApi.updateTask(id, payload) : this.adminApi.createTask(payload);

    request
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set(id ? 'admin.tasks.notices.updated' : 'admin.tasks.notices.created');
          this.editorOpen.set(false);
          this.editingId.set(null);
          this.reload();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected changeStatus(task: TaskSummary, status: TaskStatus): void {
    if (!this.canWrite() || this.movingId() === task.id || task.status === status) {
      return;
    }

    this.movingId.set(task.id);
    this.error.set(null);
    this.notice.set(null);

    this.adminApi
      .updateTask(task.id, { status })
      .pipe(
        finalize(() => this.movingId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set('admin.tasks.notices.updated');
          this.reload();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected onDragStart(task: TaskSummary): void {
    if (!this.canWrite()) {
      return;
    }

    this.dragTaskId.set(task.id);
  }

  protected onDragEnd(): void {
    this.dragTaskId.set(null);
    this.dragOverStatus.set(null);
  }

  protected onDragOver(event: DragEvent, status: TaskStatus): void {
    if (!this.canWrite()) {
      return;
    }

    event.preventDefault();
    this.dragOverStatus.set(status);
  }

  protected onDrop(event: DragEvent, status: TaskStatus): void {
    event.preventDefault();

    const taskId = this.dragTaskId();
    this.dragTaskId.set(null);
    this.dragOverStatus.set(null);

    if (!taskId) {
      return;
    }

    const task = this.findTask(taskId);

    if (task) {
      this.changeStatus(task, status);
    }
  }

  protected deleteTask(task: TaskSummary): void {
    if (!this.canDelete() || this.confirmDeleteId() !== task.id) {
      return;
    }

    this.removeTask(task.id);
  }

  protected deleteEditingTask(): void {
    const id = this.editingId();

    if (!id || !this.canDelete()) {
      return;
    }

    this.removeTask(id);
  }

  private removeTask(id: string): void {
    this.confirmDeleteId.set(null);

    this.adminApi
      .deleteTask(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notice.set('admin.tasks.notices.deleted');
          this.editorOpen.set(false);
          this.editingId.set(null);
          this.reload();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected openCalendar(): void {
    void this.router.navigate(['/admin/calendar']);
  }

  protected title(task: TaskSummary): string {
    return localize(task.titleAr, task.titleEn, this.language.current());
  }

  protected clientLabel(task: TaskSummary): string {
    return task.client ? task.client.company || task.client.name : '';
  }

  protected projectLabel(task: TaskSummary): string {
    return task.project ? this.projectName(task.project) : '';
  }

  protected projectName(project: { nameAr: string; nameEn: string }): string {
    return localize(project.nameAr, project.nameEn, this.language.current());
  }

  protected description(task: TaskSummary): string {
    return this.language.current() === 'ar'
      ? (task.descriptionAr ?? task.descriptionEn ?? '')
      : (task.descriptionEn ?? task.descriptionAr ?? '');
  }

  protected assigneeName(task: TaskSummary): string {
    return task.assignee?.name ?? '';
  }

  protected statusKey(status: TaskStatus): string {
    return `admin.tasks.statuses.${status}`;
  }

  protected statusClass(status: TaskStatus): string {
    return status.toLowerCase().replaceAll('_', '-');
  }

  protected priorityKey(priority: TaskPriority): string {
    return `admin.tasks.priorities.${priority}`;
  }

  protected priorityClass(priority: TaskPriority): string {
    return priority.toLowerCase();
  }

  protected formatDue(value: string | null): string {
    if (!value) {
      return '';
    }

    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  protected isOverdue(task: TaskSummary): boolean {
    if (!task.dueAt) {
      return false;
    }

    if (task.status === 'DONE' || task.status === 'CANCELLED') {
      return false;
    }

    return new Date(task.dueAt).getTime() < Date.now();
  }

  protected isDueToday(task: TaskSummary): boolean {
    if (!task.dueAt) {
      return false;
    }

    const due = new Date(task.dueAt);
    const now = new Date();

    return (
      due.getFullYear() === now.getFullYear() &&
      due.getMonth() === now.getMonth() &&
      due.getDate() === now.getDate()
    );
  }

  private loadLookups(): void {
    forkJoin({
      team: this.adminApi.getAssignees(),
      clients: this.adminApi.getClients({ pageSize: 100 }),
      projects: this.adminApi.getDeliveryProjects({ pageSize: 100 }),
      leads: this.adminApi.getLeads({ pageSize: 100 }),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ team, clients, projects, leads }) => {
          this.team.set(team);
          this.clients.set(clients.items);
          this.projects.set(projects.items);
          this.leads.set(leads.items);
        },
        error: () => {
          this.team.set([]);
          this.clients.set([]);
          this.projects.set([]);
          this.leads.set([]);
        },
      });
  }

  private loadTaskForEditing(id: string): void {
    this.adminApi
      .getTask(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (task) => this.openEdit(task),
        error: () => this.error.set('load'),
      });
  }

  private findTask(id: string): TaskSummary | undefined {
    const columnTask = this.columns()
      .flatMap((column) => column.items)
      .find((task) => task.id === id);

    return columnTask ?? this.tasks().find((task) => task.id === id);
  }

  private handleLoadError(error: unknown): void {
    if (!(error instanceof HttpErrorResponse && error.status === 401)) {
      this.error.set('load');
    }
  }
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
