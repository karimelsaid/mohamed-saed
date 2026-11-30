import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { debounceTime, finalize, forkJoin } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  DuplicateClientCandidate,
  Lead,
  LeadBoard,
  LeadBoardColumn,
  LeadDetail,
  LeadFollowUpFilter,
  LeadMetrics,
  LeadSource,
  LeadStatus,
  LeadUpdatePayload,
  TeamMember,
  TimelineEntry,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { formatMinorUnits } from '../../../core/money/money';

const LEAD_STATUSES: LeadStatus[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST'];
const LEAD_SOURCES: LeadSource[] = ['WEBSITE', 'REFERRAL', 'SOCIAL', 'EMAIL', 'OTHER'];
const FOLLOW_UP_FILTERS: LeadFollowUpFilter[] = ['overdue', 'today', 'upcoming', 'none'];
const UNASSIGNED_FILTER = 'unassigned';

type ViewMode = 'board' | 'table';
type LoadError = 'load' | 'save' | null;
type ConversionError = 'duplicate' | 'already' | 'generic' | null;

@Component({
  selector: 'app-leads-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './leads-page.html',
  styleUrl: './leads-page.scss',
})
export class LeadsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);

  protected readonly statuses = LEAD_STATUSES;
  protected readonly sources = LEAD_SOURCES;
  protected readonly followUpFilters = FOLLOW_UP_FILTERS;
  protected readonly unassignedFilter = UNASSIGNED_FILTER;

  protected readonly filters = this.fb.group({
    search: '',
    source: '' as LeadSource | '',
    assignedToId: '',
    followUp: '' as LeadFollowUpFilter | '',
  });

  protected readonly statusFilter = new FormControl<LeadStatus | ''>('', { nonNullable: true });

  protected readonly leadForm = this.fb.group({
    status: 'NEW' as LeadStatus,
    source: 'WEBSITE' as LeadSource,
    assignedToId: '',
    followUpAt: '',
  });

  protected readonly noteForm = this.fb.group({
    body: ['', [Validators.required, Validators.maxLength(5000)]],
  });

  protected readonly mode = signal<ViewMode>('board');
  protected readonly loading = signal(false);
  protected readonly error = signal<LoadError>(null);
  protected readonly assignees = signal<TeamMember[]>([]);
  protected readonly metrics = signal<LeadMetrics | null>(null);
  protected readonly board = signal<LeadBoard | null>(null);
  protected readonly leads = signal<Lead[]>([]);
  protected readonly page = signal(1);
  protected readonly totalPages = signal(1);
  protected readonly total = signal(0);

  protected readonly selected = signal<LeadDetail | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly saving = signal(false);
  protected readonly noteSaving = signal(false);
  protected readonly converting = signal(false);
  protected readonly mergeCandidate = signal<DuplicateClientCandidate | null>(null);
  protected readonly conversionError = signal<ConversionError>(null);
  protected readonly convertedClientId = signal<string | null>(null);
  protected readonly showConvertConfirm = signal(false);
  protected readonly draggingId = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canAdmin = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  constructor() {
    this.filters.valueChanges
      .pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(1);
        this.load();
      });

    this.statusFilter.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.page.set(1);
      this.load();
    });

    this.loadAssignees();
    this.load();
  }

  protected setMode(mode: ViewMode): void {
    if (this.mode() === mode) {
      return;
    }

    this.mode.set(mode);
    this.page.set(1);
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    const params = this.buildParams();

    if (this.mode() === 'board') {
      forkJoin({
        board: this.adminApi.getLeadBoard(params),
        metrics: this.adminApi.getLeadMetrics(),
      })
        .pipe(
          finalize(() => this.loading.set(false)),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe({
          next: ({ board, metrics }) => {
            this.board.set(board);
            this.metrics.set(metrics);
          },
          error: (error: unknown) => this.handleLoadError(error),
        });

      return;
    }

    forkJoin({
      list: this.adminApi.getLeads({
        ...params,
        status: this.statusFilter.value,
        page: this.page(),
        pageSize: 20,
      }),
      metrics: this.adminApi.getLeadMetrics(),
    })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ list, metrics }) => {
          this.leads.set(list.items);
          this.total.set(list.total);
          this.totalPages.set(list.totalPages);
          this.metrics.set(metrics);
        },
        error: (error: unknown) => this.handleLoadError(error),
      });
  }

  protected loadAssignees(): void {
    this.adminApi
      .getAssignees()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (assignees) => this.assignees.set(assignees),
        error: () => this.assignees.set([]),
      });
  }

  protected clearFilters(): void {
    this.filters.reset({ search: '', source: '', assignedToId: '', followUp: '' });
    this.statusFilter.setValue('');
    this.load();
  }

  protected hasFilters(): boolean {
    const value = this.filters.getRawValue();

    return Boolean(
      value.search ||
      value.source ||
      value.assignedToId ||
      value.followUp ||
      this.statusFilter.value,
    );
  }

  // ---------------------------------------------------------------- drawer

  private detailRequest = 0;

  protected openLead(id: string): void {
    const request = ++this.detailRequest;
    this.detailLoading.set(true);
    this.noteForm.reset();
    this.mergeCandidate.set(null);
    this.conversionError.set(null);
    this.convertedClientId.set(null);
    this.showConvertConfirm.set(false);
    this.notice.set(null);

    this.adminApi
      .getLead(id)
      .pipe(
        finalize(() => {
          if (request === this.detailRequest) {
            this.detailLoading.set(false);
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (lead) => {
          if (request !== this.detailRequest) {
            return;
          }
          this.applyDetail(lead);
        },
        error: (error: unknown) => {
          if (request === this.detailRequest) {
            this.handleLoadError(error);
          }
        },
      });
  }

  protected closeLead(): void {
    this.detailRequest += 1;
    this.selected.set(null);
    this.detailLoading.set(false);
    this.showConvertConfirm.set(false);
    this.mergeCandidate.set(null);
    this.conversionError.set(null);
  }

  protected saveLead(): void {
    const lead = this.selected();

    if (!lead || !this.canWrite() || this.saving()) {
      return;
    }

    const value = this.leadForm.getRawValue();
    const payload: LeadUpdatePayload = {
      status: value.status,
      source: value.source,
      assignedToId: value.assignedToId || null,
      followUpAt: value.followUpAt ? new Date(value.followUpAt).toISOString() : null,
    };

    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    this.adminApi
      .updateLead(lead.id, payload)
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (updated) => {
          this.applyDetail(updated);
          this.notice.set('admin.leads.saved');
          this.load();
        },
        error: (error: unknown) => this.handleSaveError(error),
      });
  }

  protected addNote(): void {
    const lead = this.selected();

    if (!lead || !this.canWrite() || this.noteForm.invalid || this.noteSaving()) {
      this.noteForm.markAllAsTouched();
      return;
    }

    this.noteSaving.set(true);

    this.adminApi
      .addLeadNote(lead.id, this.noteForm.controls.body.value.trim())
      .pipe(
        finalize(() => this.noteSaving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (note) => {
          const entry: TimelineEntry = {
            id: `note:${note.id}`,
            kind: 'note',
            action: 'lead.note_added',
            body: note.body,
            actor: note.author,
            metadata: null,
            createdAt: note.createdAt,
          };

          this.selected.set({
            ...lead,
            notes: [note, ...lead.notes],
            timeline: [entry, ...lead.timeline],
          });
          this.noteForm.reset();
        },
        error: (error: unknown) => this.handleSaveError(error),
      });
  }

  protected requestConversion(): void {
    if (!this.canWrite()) {
      return;
    }

    this.conversionError.set(null);
    this.mergeCandidate.set(null);
    this.showConvertConfirm.set(true);
  }

  protected cancelConversion(): void {
    this.showConvertConfirm.set(false);
    this.mergeCandidate.set(null);
    this.conversionError.set(null);
  }

  protected confirmConversion(): void {
    this.runConversion();
  }

  protected mergeConversion(): void {
    const candidate = this.mergeCandidate();

    if (!candidate) {
      return;
    }

    this.runConversion(candidate.id);
  }

  // ------------------------------------------------------------- drag/drop

  protected onDragStart(lead: Lead, event: DragEvent): void {
    if (!this.canWrite()) {
      return;
    }

    this.draggingId.set(lead.id);

    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', lead.id);
    }
  }

  protected onDragEnd(): void {
    this.draggingId.set(null);
  }

  protected onDrop(status: LeadStatus, event: DragEvent): void {
    event.preventDefault();

    const id = this.draggingId() ?? event.dataTransfer?.getData('text/plain') ?? '';
    this.draggingId.set(null);

    if (!id || !this.canWrite()) {
      return;
    }

    const current = this.board();
    const lead = current?.columns.flatMap((column) => column.items).find((item) => item.id === id);

    if (!current || !lead || lead.status === status) {
      return;
    }

    const previous = current;

    this.board.set({
      ...current,
      columns: current.columns.map((column) => ({
        ...column,
        total: column.status === status ? column.total + 1 : column.total,
        items:
          column.status === status
            ? [{ ...lead, status }, ...column.items]
            : column.items.filter((item) => item.id !== id),
      })),
    });

    this.adminApi
      .updateLead(id, { status })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          if (this.selected()?.id === updated.id) {
            this.selected.set(updated);
          }
          this.load();
        },
        error: (error: unknown) => {
          this.board.set(previous);
          this.handleSaveError(error);
        },
      });
  }

  // --------------------------------------------------------------- helpers

  protected statusKey(status: LeadStatus): string {
    return `admin.leads.statuses.${status}`;
  }

  protected sourceKey(source: LeadSource): string {
    return `admin.leads.sources.${source}`;
  }

  protected statusClass(status: LeadStatus): string {
    return status.toLowerCase();
  }

  protected followUpKey(filter: LeadFollowUpFilter): string {
    return `admin.leads.filters.${filter}`;
  }

  protected assigneeLabel(lead: Lead): string {
    return lead.assignedTo?.name ?? this.transloco.translate('admin.leads.unassigned');
  }

  protected assigneeInitials(lead: Lead): string {
    const name = lead.assignedTo?.name?.trim();

    if (!name) {
      return '—';
    }

    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  }

  protected formatDate(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }

  protected formatDateTime(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  protected formatFollowUp(lead: Lead): string {
    return lead.followUpAt
      ? this.formatDate(lead.followUpAt)
      : this.transloco.translate('admin.leads.noFollowUp');
  }

  protected followUpTone(lead: Lead): 'overdue' | 'today' | 'upcoming' | 'none' {
    if (!lead.followUpAt) {
      return 'none';
    }

    const due = new Date(lead.followUpAt);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfTomorrow = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);

    if (due < startOfToday) {
      return 'overdue';
    }

    return due < startOfTomorrow ? 'today' : 'upcoming';
  }

  protected formatBudget(lead: Lead): string {
    return (
      formatMinorUnits(lead.budgetMinor, lead.budgetCurrency, this.language.current()) ??
      this.transloco.translate('admin.leads.noBudget')
    );
  }

  protected formatPercent(value: number): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';

    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)}%`;
  }

  protected timelineKey(action: string): string {
    return `admin.leads.timelineActions.${action.replaceAll('.', '_')}`;
  }

  protected timelineDetail(entry: TimelineEntry): string {
    const metadata = entry.metadata ?? {};

    if (entry.action === 'lead.status_changed') {
      return `${this.statusLabel(metadata['from'])} → ${this.statusLabel(metadata['to'])}`;
    }

    if (entry.action === 'lead.source_changed') {
      return `${this.sourceLabel(metadata['from'])} → ${this.sourceLabel(metadata['to'])}`;
    }

    if (entry.action === 'lead.follow_up_scheduled' && typeof metadata['to'] === 'string') {
      return this.formatDateTime(metadata['to']);
    }

    if (entry.action === 'lead.assigned' && typeof metadata['to'] === 'string') {
      return (
        this.assignees().find((assignee) => assignee.id === metadata['to'])?.name ??
        this.transloco.translate('admin.leads.assignedTo')
      );
    }

    return '';
  }

  protected goToPage(target: number): void {
    const page = Math.min(Math.max(1, target), this.totalPages());

    if (page === this.page()) {
      return;
    }

    this.page.set(page);
    this.load();
  }

  protected columnLabel(column: LeadBoardColumn): string {
    return this.statusKey(column.status);
  }

  private runConversion(mergeIntoClientId?: string): void {
    const lead = this.selected();

    if (!lead || this.converting()) {
      return;
    }

    this.converting.set(true);
    this.conversionError.set(null);
    this.notice.set(null);

    this.adminApi
      .convertLead(lead.id, mergeIntoClientId)
      .pipe(
        finalize(() => this.converting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.showConvertConfirm.set(false);
          this.mergeCandidate.set(null);
          this.convertedClientId.set(result.client.id);
          this.notice.set('admin.leads.conversion.success');
          this.load();
          this.refreshDetail(lead.id);
        },
        error: (error: unknown) => this.handleConversionError(error),
      });
  }

  private refreshDetail(id: string): void {
    this.adminApi
      .getLead(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lead) => {
          if (this.selected()?.id === id) {
            this.applyDetail(lead);
          }
        },
        error: () => undefined,
      });
  }

  private applyDetail(lead: LeadDetail): void {
    this.selected.set(lead);
    this.leadForm.reset({
      status: lead.status,
      source: lead.source,
      assignedToId: lead.assignedToId ?? '',
      followUpAt: lead.followUpAt ? this.toDateTimeLocal(lead.followUpAt) : '',
    });
  }

  private toDateTimeLocal(value: string): string {
    const date = new Date(value);
    const pad = (part: number) => String(part).padStart(2, '0');

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}`;
  }

  private buildParams() {
    const value = this.filters.getRawValue();
    const unassigned = value.assignedToId === UNASSIGNED_FILTER;

    return {
      search: value.search,
      source: value.source,
      followUp: value.followUp,
      ...(unassigned
        ? { assignment: 'unassigned' as const }
        : value.assignedToId
          ? { assignedToId: value.assignedToId }
          : {}),
    };
  }

  private statusLabel(value: unknown): string {
    return typeof value === 'string'
      ? this.transloco.translate(`admin.leads.statuses.${value}`)
      : '—';
  }

  private sourceLabel(value: unknown): string {
    return typeof value === 'string'
      ? this.transloco.translate(`admin.leads.sources.${value}`)
      : '—';
  }

  private handleLoadError(error: unknown): void {
    this.error.set(error instanceof HttpErrorResponse && error.status === 401 ? null : 'load');
  }

  private handleSaveError(error: unknown): void {
    this.error.set(error instanceof HttpErrorResponse && error.status === 401 ? null : 'save');
  }

  private handleConversionError(error: unknown): void {
    if (!(error instanceof HttpErrorResponse)) {
      this.conversionError.set('generic');
      return;
    }

    const details = (
      error.error as {
        details?: {
          reason?: string;
          client?: DuplicateClientCandidate;
        };
      } | null
    )?.details;

    if (error.status === 409 && details?.reason === 'duplicate_email' && details.client) {
      this.mergeCandidate.set(details.client);
      this.showConvertConfirm.set(false);
      return;
    }

    if (error.status === 409 && details?.reason === 'already_converted') {
      this.conversionError.set('already');
      this.showConvertConfirm.set(false);
      return;
    }

    this.conversionError.set(error.status === 401 ? null : 'generic');
  }
}
