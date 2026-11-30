import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { debounceTime, finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ClientContact,
  ClientContactPayload,
  ClientDetail,
  ClientListItem,
  ClientStatus,
  ClientUpdatePayload,
  TimelineEntry,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';

const CLIENT_STATUSES: ClientStatus[] = ['ACTIVE', 'ON_HOLD', 'ARCHIVED'];

@Component({
  selector: 'app-clients-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './clients-page.html',
  styleUrl: './clients-page.scss',
})
export class ClientsPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly transloco = inject(TranslocoService);

  protected readonly statuses = CLIENT_STATUSES;

  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly statusFilter = new FormControl<ClientStatus | ''>('', { nonNullable: true });

  protected readonly clientForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(160)]],
    company: '',
    email: ['', [Validators.required, Validators.email, Validators.maxLength(320)]],
    phone: '',
    website: '',
    status: 'ACTIVE' as ClientStatus,
  });

  protected readonly contactForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(160)]],
    email: ['', [Validators.email, Validators.maxLength(320)]],
    phone: ['', [Validators.maxLength(40)]],
    role: ['', [Validators.maxLength(120)]],
    isPrimary: false,
  });

  protected readonly noteForm = this.fb.group({
    body: ['', [Validators.required, Validators.maxLength(5000)]],
  });

  protected readonly loading = signal(false);
  protected readonly error = signal<'load' | 'save' | 'detail' | null>(null);
  protected readonly clients = signal<ClientListItem[]>([]);
  protected readonly page = signal(1);
  protected readonly totalPages = signal(1);
  protected readonly total = signal(0);

  protected readonly selected = signal<ClientDetail | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly saving = signal(false);
  protected readonly noteSaving = signal(false);
  protected readonly contactSaving = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected readonly showContactForm = signal(false);
  protected readonly editingContactId = signal<string | null>(null);
  protected readonly removeCandidate = signal<ClientContact | null>(null);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canAdmin = computed(() => {
    const role = this.auth.user()?.role;
    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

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

    const requestedClient = this.route.snapshot.queryParamMap.get('client');

    if (requestedClient) {
      this.openClient(requestedClient);
    }
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getClients({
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
          this.clients.set(list.items);
          this.total.set(list.total);
          this.totalPages.set(list.totalPages);
        },
        error: (error: unknown) => {
          this.error.set(
            error instanceof HttpErrorResponse && error.status === 401 ? null : 'load',
          );
        },
      });
  }

  private detailRequest = 0;

  protected openClient(id: string): void {
    const request = ++this.detailRequest;
    this.detailLoading.set(true);
    this.notice.set(null);
    this.error.set(null);
    this.showContactForm.set(false);
    this.removeCandidate.set(null);

    this.adminApi
      .getClient(id)
      .pipe(
        finalize(() => {
          if (request === this.detailRequest) {
            this.detailLoading.set(false);
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (client) => {
          if (request !== this.detailRequest) {
            return;
          }
          this.applyDetail(client);
        },
        error: (error: unknown) => {
          if (request === this.detailRequest) {
            this.error.set(
              error instanceof HttpErrorResponse && error.status === 401 ? null : 'detail',
            );
          }
        },
      });
  }

  protected closeClient(): void {
    this.detailRequest += 1;
    this.selected.set(null);
    this.detailLoading.set(false);
    this.notice.set(null);
    this.showContactForm.set(false);
    this.editContact(null);
    this.removeCandidate.set(null);
  }

  protected saveClient(): void {
    const client = this.selected();

    if (!client || !this.canWrite() || this.clientForm.invalid || this.saving()) {
      this.clientForm.markAllAsTouched();
      return;
    }

    const value = this.clientForm.getRawValue();
    const payload: ClientUpdatePayload = {
      name: value.name.trim(),
      company: value.company.trim() || null,
      email: value.email.trim(),
      phone: value.phone.trim() || null,
      website: value.website.trim() || null,
      status: value.status,
    };

    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    this.adminApi
      .updateClient(client.id, payload)
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set('admin.clients.saved');
          this.load();
          this.refreshDetail(client.id);
        },
        error: (error: unknown) => this.handleError(error),
      });
  }

  protected startAddContact(): void {
    this.showContactForm.set(true);
    this.editContact(null);
    this.contactForm.reset({
      name: '',
      email: '',
      phone: '',
      role: '',
      isPrimary: false,
    });
  }

  protected startEditContact(contact: ClientContact): void {
    this.showContactForm.set(true);
    this.editContact(contact.id);
    this.contactForm.reset({
      name: contact.name,
      email: contact.email ?? '',
      phone: contact.phone ?? '',
      role: contact.role ?? '',
      isPrimary: contact.isPrimary,
    });
  }

  protected cancelContact(): void {
    this.showContactForm.set(false);
    this.editContact(null);
    this.contactForm.reset();
  }

  protected saveContact(): void {
    const client = this.selected();

    if (!client || !this.canWrite() || this.contactForm.invalid || this.contactSaving()) {
      this.contactForm.markAllAsTouched();
      return;
    }

    const value = this.contactForm.getRawValue();
    const payload: ClientContactPayload = {
      name: value.name.trim(),
      email: value.email.trim() || null,
      phone: value.phone.trim() || null,
      role: value.role.trim() || null,
      isPrimary: value.isPrimary,
    };

    const editingId = this.editingContactId();
    this.contactSaving.set(true);

    const request$ = editingId
      ? this.adminApi.updateClientContact(client.id, editingId, payload)
      : this.adminApi.addClientContact(client.id, payload);

    request$
      .pipe(
        finalize(() => this.contactSaving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.cancelContact();
          this.refreshDetail(client.id);
        },
        error: (error: unknown) => this.handleError(error),
      });
  }

  protected requestRemoveContact(contact: ClientContact): void {
    if (!this.canAdmin()) {
      return;
    }

    this.removeCandidate.set(contact);
  }

  protected cancelRemoveContact(): void {
    this.removeCandidate.set(null);
  }

  protected confirmRemoveContact(): void {
    const client = this.selected();
    const contact = this.removeCandidate();

    if (!client || !contact || !this.canAdmin() || this.contactSaving()) {
      return;
    }

    this.contactSaving.set(true);

    this.adminApi
      .removeClientContact(client.id, contact.id)
      .pipe(
        finalize(() => this.contactSaving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.removeCandidate.set(null);
          this.refreshDetail(client.id);
        },
        error: (error: unknown) => this.handleError(error),
      });
  }

  protected addNote(): void {
    const client = this.selected();

    if (!client || !this.canWrite() || this.noteForm.invalid || this.noteSaving()) {
      this.noteForm.markAllAsTouched();
      return;
    }

    this.noteSaving.set(true);

    this.adminApi
      .addClientNote(client.id, this.noteForm.controls.body.value.trim())
      .pipe(
        finalize(() => this.noteSaving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (note) => {
          const entry: TimelineEntry = {
            id: `note:${note.id}`,
            kind: 'note',
            action: 'client.note_added',
            body: note.body,
            actor: note.author,
            metadata: null,
            createdAt: note.createdAt,
          };

          this.selected.set({
            ...client,
            notes: [note, ...client.notes],
            timeline: [entry, ...client.timeline],
          });
          this.noteForm.reset();
        },
        error: (error: unknown) => this.handleError(error),
      });
  }

  protected clearFilters(): void {
    this.search.setValue('');
    this.statusFilter.setValue('');
    this.load();
  }

  protected hasFilters(): boolean {
    return Boolean(this.search.value || this.statusFilter.value);
  }

  protected goToPage(target: number): void {
    const page = Math.min(Math.max(1, target), this.totalPages());

    if (page === this.page()) {
      return;
    }

    this.page.set(page);
    this.load();
  }

  protected statusKey(status: ClientStatus): string {
    return `admin.clients.statuses.${status}`;
  }

  protected statusClass(status: ClientStatus): string {
    return status.toLowerCase().replace('_', '-');
  }

  protected sourceKey(source: string): string {
    return `admin.clients.sources.${source}`;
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

  protected timelineKey(action: string): string {
    return `admin.clients.timelineActions.${action.replaceAll('.', '_')}`;
  }

  protected timelineDetail(entry: TimelineEntry): string {
    const metadata = entry.metadata ?? {};

    if (
      (entry.action === 'client.contact_added' ||
        entry.action === 'client.contact_updated' ||
        entry.action === 'client.contact_removed') &&
      typeof metadata['name'] === 'string'
    ) {
      return metadata['name'];
    }

    if (entry.action === 'client.created_from_lead') {
      return this.transloco.translate('admin.leads.details');
    }

    return '';
  }

  protected primaryContact(client: ClientDetail): ClientContact | null {
    return client.contacts.find((contact) => contact.isPrimary) ?? null;
  }

  private editContact(id: string | null): void {
    this.editingContactId.set(id);
  }

  private refreshDetail(id: string): void {
    this.adminApi
      .getClient(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (client) => {
          if (this.selected()?.id === id) {
            this.applyDetail(client);
          }
        },
        error: () => undefined,
      });
  }

  private applyDetail(client: ClientDetail): void {
    this.selected.set(client);
    this.clientForm.reset({
      name: client.name,
      company: client.company ?? '',
      email: client.email,
      phone: client.phone ?? '',
      website: client.website ?? '',
      status: client.status,
    });
  }

  private handleError(error: unknown): void {
    this.error.set(error instanceof HttpErrorResponse && error.status === 401 ? null : 'save');
  }
}
