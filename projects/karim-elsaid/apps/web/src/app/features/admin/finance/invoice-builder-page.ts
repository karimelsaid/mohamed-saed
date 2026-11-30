import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormArray,
  FormControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ClientListItem,
  PricingPlan,
  InvoiceItemPayload,
  InvoicePayload,
  InvoiceUpdatePayload,
  Service,
} from '../../../core/api/content.models';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits, minorToEgpInput, parseEgpToMinor } from '../../../core/money/money';

const MAX_ITEMS = 50;
const MAX_DESCRIPTION = 300;

interface ItemFormValue {
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPrice: string;
}

interface CatalogueOption {
  id: string;
  label: string;
  descriptionAr: string;
  descriptionEn: string;
  priceMinor: string | null;
}

interface Estimate {
  subtotalMinor: number;
  discountMinor: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  discountExceedsSubtotal: boolean;
}

type BuilderError =
  'load' | 'save' | 'amount' | 'items' | 'discount' | 'draftOnly' | 'dates' | null;

@Component({
  selector: 'app-invoice-builder-page',
  imports: [ReactiveFormsModule, TranslocoPipe, RouterLink],
  templateUrl: './invoice-builder-page.html',
  styleUrl: './invoice-builder-page.scss',
})
export class InvoiceBuilderPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly language = inject(LanguageService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly clients = signal<ClientListItem[]>([]);
  protected readonly services = signal<Service[]>([]);
  protected readonly plans = signal<PricingPlan[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<BuilderError>(null);
  protected readonly editingId = signal<string | null>(null);
  protected readonly invoiceNumber = signal<string | null>(null);
  protected readonly catalogue = new FormControl('', { nonNullable: true });

  private readonly revision = signal(0);

  protected readonly form = this.fb.group({
    clientId: ['', [Validators.required]],
    titleAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    titleEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    notesAr: ['', [Validators.maxLength(10_000)]],
    notesEn: ['', [Validators.maxLength(10_000)]],
    currency: ['EGP', [Validators.required, Validators.pattern(/^[A-Z]{3}$/)]],
    discount: ['', [Validators.maxLength(14)]],
    taxRate: [14, [Validators.min(0), Validators.max(100)]],
    issueDate: [today()],
    dueDate: [addDays(14)],
    items: this.fb.array<FormGroup>([]),
  });

  protected readonly isEditing = computed(() => this.editingId() !== null);

  protected readonly serviceOptions = computed<CatalogueOption[]>(() =>
    this.services().map((service) => ({
      id: `service:${service.id}`,
      label: localize(service.titleAr, service.titleEn, this.language.current()),
      descriptionAr: truncate(service.descriptionAr, MAX_DESCRIPTION),
      descriptionEn: truncate(service.descriptionEn, MAX_DESCRIPTION),
      priceMinor: null,
    })),
  );

  protected readonly planOptions = computed<CatalogueOption[]>(() =>
    this.plans().map((plan) => ({
      id: `plan:${plan.id}`,
      label: localize(plan.nameAr, plan.nameEn, this.language.current()),
      descriptionAr: truncate(plan.descriptionAr, MAX_DESCRIPTION),
      descriptionEn: truncate(plan.descriptionEn, MAX_DESCRIPTION),
      priceMinor: plan.priceMinor,
    })),
  );

  protected readonly estimate = computed<Estimate>(() => {
    this.revision();

    let subtotalMinor = 0;

    for (const group of this.items.controls) {
      const value = group.getRawValue() as ItemFormValue;
      const price = parseEgpToMinor(value.unitPrice ?? '') ?? 0;
      const quantity = Number(value.quantity) || 0;
      subtotalMinor += price * quantity;
    }

    const discountInput = this.form.controls.discount.value.trim();
    const requestedDiscount = discountInput ? (parseEgpToMinor(discountInput) ?? 0) : 0;
    const discountMinor = Math.min(requestedDiscount, subtotalMinor);
    const taxRateBps = this.parseTaxBps(this.form.controls.taxRate.value);
    const taxable = subtotalMinor - discountMinor;
    const taxMinor = Math.round((taxable * taxRateBps) / 10_000);

    return {
      subtotalMinor,
      discountMinor,
      taxRateBps,
      taxMinor,
      totalMinor: taxable + taxMinor,
      discountExceedsSubtotal: requestedDiscount > subtotalMinor,
    };
  });

  constructor() {
    this.items.push(this.makeItem());
    this.revision.update((value) => value + 1);

    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.revision.update((value) => value + 1);
    });

    this.catalogue.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => {
      this.addFromCatalogue(value);
    });

    const id = this.route.snapshot.paramMap.get('id');

    this.loadCatalogue();
    this.loadClients();

    if (id) {
      this.loadInvoice(id);
    }
  }

  protected get items(): FormArray<FormGroup> {
    return this.form.controls.items;
  }

  protected loadCatalogue(): void {
    this.adminApi
      .getAdminServices()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (services) => this.services.set(services), error: () => undefined });

    this.adminApi
      .getAdminPricing()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (plans) => this.plans.set(plans), error: () => undefined });
  }

  protected loadClients(): void {
    this.adminApi
      .getClients({ pageSize: 100 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => this.clients.set(list.items),
        error: () => this.clients.set([]),
      });
  }

  protected addItem(): void {
    if (this.items.length >= MAX_ITEMS) {
      return;
    }

    this.items.push(this.makeItem());
  }

  protected removeItem(index: number): void {
    this.items.removeAt(index);
  }

  protected money(minor: number): string {
    return (
      formatMinorUnits(
        String(Math.max(0, Math.trunc(minor))),
        this.form.controls.currency.value,
        this.language.current(),
      ) ?? '—'
    );
  }

  protected lineTotalMinor(group: FormGroup): number {
    const value = group.getRawValue() as ItemFormValue;
    const price = parseEgpToMinor(value.unitPrice ?? '') ?? 0;

    return price * (Number(value.quantity) || 0);
  }

  protected clientLabel(client: ClientListItem): string {
    return client.company ? `${client.name} — ${client.company}` : client.name;
  }

  protected save(): void {
    if (this.saving()) {
      return;
    }

    this.error.set(null);

    if (this.form.invalid || this.items.length === 0) {
      this.form.markAllAsTouched();

      if (this.items.length === 0) {
        this.error.set('items');
      }

      return;
    }

    const raw = this.form.getRawValue();

    if (raw.issueDate && raw.dueDate && raw.dueDate < raw.issueDate) {
      this.error.set('dates');
      return;
    }

    const items: InvoiceItemPayload[] = [];
    let itemProblem = false;

    this.items.controls.forEach((group, index) => {
      const value = group.getRawValue() as ItemFormValue;
      const price = value.unitPrice.trim() ? parseEgpToMinor(value.unitPrice) : 0;
      const quantity = Number(value.quantity);

      if (price === null || !Number.isInteger(quantity) || quantity < 1) {
        itemProblem = true;
        return;
      }

      items.push({
        descriptionAr: value.descriptionAr.trim(),
        descriptionEn: value.descriptionEn.trim(),
        quantity,
        unitPriceMinor: price,
        sortOrder: index + 1,
      });
    });

    if (itemProblem) {
      this.error.set('amount');
      return;
    }

    const discountInput = raw.discount.trim();
    const discountMinor = discountInput ? parseEgpToMinor(discountInput) : 0;

    if (discountMinor === null) {
      this.error.set('amount');
      return;
    }

    if (this.estimate().discountExceedsSubtotal) {
      this.error.set('discount');
      return;
    }

    const payload: InvoicePayload = {
      clientId: raw.clientId,
      titleAr: raw.titleAr.trim(),
      titleEn: raw.titleEn.trim(),
      notesAr: raw.notesAr.trim() || null,
      notesEn: raw.notesEn.trim() || null,
      currency: raw.currency,
      discountMinor,
      taxRateBps: this.parseTaxBps(raw.taxRate),
      issueDate: raw.issueDate ? dateInputToIso(raw.issueDate) : null,
      dueDate: raw.dueDate ? dateInputToIso(raw.dueDate) : null,
      items,
    };

    const id = this.editingId();
    const request = id
      ? this.adminApi.updateInvoice(id, {
          titleAr: payload.titleAr,
          titleEn: payload.titleEn,
          notesAr: payload.notesAr,
          notesEn: payload.notesEn,
          currency: payload.currency,
          discountMinor: payload.discountMinor,
          taxRateBps: payload.taxRateBps,
          issueDate: payload.issueDate,
          dueDate: payload.dueDate,
          items: payload.items,
        } satisfies InvoiceUpdatePayload)
      : this.adminApi.createInvoice(payload);

    this.saving.set(true);

    request
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (invoice) => {
          void this.router.navigate(['/admin/invoices', invoice.id]);
        },
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 409) {
            this.error.set('draftOnly');
            return;
          }

          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  private loadInvoice(id: string): void {
    this.loading.set(true);

    this.adminApi
      .getInvoice(id)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (invoice) => {
          if (invoice.status !== 'DRAFT') {
            void this.router.navigate(['/admin/invoices', invoice.id]);
            return;
          }

          this.editingId.set(invoice.id);
          this.invoiceNumber.set(invoice.number);

          this.items.clear();

          for (const item of invoice.items) {
            this.items.push(
              this.makeItem(
                item.descriptionAr,
                item.descriptionEn,
                item.quantity,
                minorToEgpInput(item.unitPriceMinor),
              ),
            );
          }

          if (this.items.length === 0) {
            this.items.push(this.makeItem());
          }

          this.form.patchValue({
            clientId: invoice.client.id,
            titleAr: invoice.titleAr,
            titleEn: invoice.titleEn,
            notesAr: invoice.notesAr ?? '',
            notesEn: invoice.notesEn ?? '',
            currency: invoice.currency,
            discount: minorToEgpInput(invoice.discountMinor),
            taxRate: invoice.taxRateBps / 100,
            issueDate: toDateInput(invoice.issueDate),
            dueDate: toDateInput(invoice.dueDate),
          });

          // The client of an existing invoice is immutable.
          this.form.controls.clientId.disable();
        },
        error: () => this.error.set('load'),
      });
  }

  private addFromCatalogue(value: string): void {
    if (!value) {
      return;
    }

    const option = [...this.planOptions(), ...this.serviceOptions()].find(
      (candidate) => candidate.id === value,
    );

    this.catalogue.setValue('', { emitEvent: false });

    if (!option || this.items.length >= MAX_ITEMS) {
      return;
    }

    this.items.push(
      this.makeItem(
        option.descriptionAr,
        option.descriptionEn,
        1,
        option.priceMinor ? minorToEgpInput(option.priceMinor) : '',
      ),
    );
  }

  private makeItem(
    descriptionAr = '',
    descriptionEn = '',
    quantity = 1,
    unitPrice = '',
  ): FormGroup {
    return this.fb.group({
      descriptionAr: [descriptionAr, [Validators.required, Validators.maxLength(MAX_DESCRIPTION)]],
      descriptionEn: [descriptionEn, [Validators.required, Validators.maxLength(MAX_DESCRIPTION)]],
      quantity: [quantity, [Validators.required, Validators.min(1), Validators.max(100_000)]],
      unitPrice: [unitPrice],
    });
  }

  private parseTaxBps(value: number): number {
    const percent = Number(value) || 0;

    return Math.min(10_000, Math.max(0, Math.round(percent * 100)));
  }
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function toDateInput(value: string | null): string {
  if (!value) {
    return '';
  }

  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dateInputToIso(value: string): string {
  return new Date(`${value}T12:00:00`).toISOString();
}

function today(): string {
  return toDateInput(new Date().toISOString());
}

function addDays(days: number): string {
  return toDateInput(new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString());
}
