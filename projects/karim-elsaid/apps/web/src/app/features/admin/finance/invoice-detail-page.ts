import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ActivityEntry,
  InvoiceDetail,
  InvoiceStatus,
  InvoiceTransaction,
  PaymentMethod,
  TransactionPayload,
  TransactionType,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits, parseEgpToMinor } from '../../../core/money/money';

const TRANSACTION_TYPES: TransactionType[] = ['PAYMENT', 'REFUND', 'REVERSAL', 'ADJUSTMENT'];
const PAYMENT_METHODS: PaymentMethod[] = ['BANK_TRANSFER', 'CASH', 'CARD', 'WALLET', 'OTHER'];

type DetailError = 'load' | 'action' | 'amount' | 'reversal' | null;
type BusyAction = 'issue' | 'void' | 'delete' | 'transaction' | null;

@Component({
  selector: 'app-invoice-detail-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './invoice-detail-page.html',
  styleUrl: './invoice-detail-page.scss',
})
export class InvoiceDetailPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly transactionTypes = TRANSACTION_TYPES;
  protected readonly paymentMethods = PAYMENT_METHODS;

  protected readonly invoice = signal<InvoiceDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<DetailError>(null);
  protected readonly busy = signal<BusyAction>(null);
  protected readonly payOpen = signal(false);
  protected readonly confirmVoid = signal(false);
  protected readonly confirmDelete = signal(false);
  protected readonly transactionKey = signal<string | null>(null);

  protected readonly transactionForm = this.fb.group({
    type: ['PAYMENT' as TransactionType, [Validators.required]],
    method: ['BANK_TRANSFER' as PaymentMethod, [Validators.required]],
    amount: ['', [Validators.maxLength(14)]],
    occurredAt: [today()],
    reference: ['', [Validators.maxLength(160)]],
    note: ['', [Validators.maxLength(2_000)]],
    reversesTransactionId: [''],
  });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly status = computed<InvoiceStatus | null>(() => this.invoice()?.status ?? null);

  protected readonly transactionType = toSignal(this.transactionForm.controls.type.valueChanges, {
    initialValue: this.transactionForm.controls.type.value,
  });

  /** Payments that have not already been reversed by another ledger entry. */
  protected readonly unreversedPayments = computed<InvoiceTransaction[]>(() => {
    const invoice = this.invoice();

    if (!invoice) {
      return [];
    }

    const reversed = new Set(
      invoice.transactions
        .filter((transaction) => transaction.reversesTransactionId)
        .map((transaction) => transaction.reversesTransactionId as string),
    );

    return invoice.transactions.filter(
      (transaction) => transaction.type === 'PAYMENT' && !reversed.has(transaction.id),
    );
  });

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  constructor() {
    this.load();
  }

  protected load(): void {
    if (!this.id) {
      this.error.set('load');
      this.loading.set(false);
      return;
    }

    this.loading.set(true);

    this.adminApi
      .getInvoice(this.id)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (invoice) => {
          this.invoice.set(invoice);
          this.error.set(null);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected togglePaymentPanel(): void {
    this.error.set(null);
    const open = !this.payOpen();
    this.payOpen.set(open);

    if (open) {
      this.transactionForm.reset({
        type: 'PAYMENT',
        method: 'BANK_TRANSFER',
        amount: '',
        occurredAt: today(),
        reference: '',
        note: '',
        reversesTransactionId: '',
      });
      this.transactionKey.set(makeKey());
    }
  }

  protected issue(): void {
    if (this.busy()) {
      return;
    }

    this.busy.set('issue');
    this.error.set(null);

    this.adminApi
      .issueInvoice(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (invoice) => this.invoice.set(invoice),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected voidInvoice(): void {
    if (this.busy() || !this.confirmVoid()) {
      return;
    }

    this.busy.set('void');
    this.error.set(null);

    this.adminApi
      .voidInvoice(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (invoice) => {
          this.confirmVoid.set(false);
          this.invoice.set(invoice);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected remove(): void {
    if (this.busy() || !this.confirmDelete()) {
      return;
    }

    this.busy.set('delete');
    this.error.set(null);

    this.adminApi
      .deleteInvoice(this.id)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => void this.router.navigate(['/admin/invoices']),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('action');
          }
        },
      });
  }

  protected recordTransaction(): void {
    if (this.busy()) {
      return;
    }

    this.error.set(null);

    const raw = this.transactionForm.getRawValue();
    const payload: TransactionPayload = {
      type: raw.type,
      occurredAt: raw.occurredAt ? new Date(`${raw.occurredAt}T12:00:00`).toISOString() : undefined,
      reference: raw.reference.trim() || null,
      note: raw.note.trim() || null,
    };

    if (raw.type === 'REVERSAL') {
      if (!raw.reversesTransactionId) {
        this.error.set('reversal');
        return;
      }

      payload.reversesTransactionId = raw.reversesTransactionId;
    } else {
      const amount = parseSignedAmount(raw.amount);

      if (amount === null || amount === 0) {
        this.error.set('amount');
        return;
      }

      if (raw.type !== 'ADJUSTMENT' && amount < 0) {
        this.error.set('amount');
        return;
      }

      payload.amountMinor = amount;
      payload.method = raw.method;
    }

    this.busy.set('transaction');

    this.adminApi
      .recordTransaction(this.id, payload, this.transactionKey() ?? undefined)
      .pipe(
        finalize(() => this.busy.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (invoice) => {
          this.invoice.set(invoice);
          this.payOpen.set(false);
          this.transactionKey.set(null);
        },
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 401) {
            return;
          }

          this.error.set('action');
        },
      });
  }

  protected title(invoice: InvoiceDetail): string {
    return localize(invoice.titleAr, invoice.titleEn, this.language.current());
  }

  protected notes(invoice: InvoiceDetail): string {
    return localize(invoice.notesAr, invoice.notesEn, this.language.current());
  }

  protected itemDescription(ar: string, en: string): string {
    return localize(ar, en, this.language.current());
  }

  protected money(minor: string | null, currency: string): string {
    return formatMinorUnits(minor, currency, this.language.current()) ?? '—';
  }

  protected statusKey(status: InvoiceStatus): string {
    return `admin.finance.statuses.${status}`;
  }

  protected statusClass(status: InvoiceStatus): string {
    return status.toLowerCase().replaceAll('_', '-');
  }

  protected typeKey(type: TransactionType): string {
    return `admin.finance.transactionTypes.${type}`;
  }

  protected methodKey(method: PaymentMethod | null): string {
    return method ? `admin.finance.paymentMethods.${method}` : '—';
  }

  protected transactionTone(transaction: InvoiceTransaction): string {
    return transaction.amountMinor.startsWith('-') ? 'negative' : 'positive';
  }

  protected paymentOptionLabel(transaction: InvoiceTransaction): string {
    const date = this.formatDate(transaction.occurredAt);

    return `${date} · ${this.money(transaction.amountMinor, transaction.currency)}${
      transaction.reference ? ` · ${transaction.reference}` : ''
    }`;
  }

  protected timelineKey(action: string): string {
    return `admin.finance.timelineActions.${action.replaceAll('.', '_')}`;
  }

  protected formatDate(value: string | null | undefined): string {
    if (!value) {
      return '—';
    }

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

  protected timelineMeta(entry: ActivityEntry): string {
    const method = entry.metadata?.['method'];
    const reference = entry.metadata?.['reference'];
    const parts = [
      entry.actor?.name ?? null,
      typeof method === 'string'
        ? this.transloco.translate(this.methodKey(method as PaymentMethod))
        : null,
      typeof reference === 'string' && reference.length > 0 ? reference : null,
    ].filter((part): part is string => Boolean(part));

    return parts.join(' · ');
  }
}

function parseSignedAmount(value: string): number | null {
  const trimmed = value.trim();

  if (!trimmed.startsWith('-')) {
    return parseEgpToMinor(trimmed);
  }

  const parsed = parseEgpToMinor(trimmed.slice(1));

  return parsed === null ? null : -parsed;
}

function makeKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tx-${crypto.randomUUID()}`;
  }

  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function today(): string {
  const now = new Date();
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
