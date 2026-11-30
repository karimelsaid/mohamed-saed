import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, finalize, forkJoin } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { Expense, ExpenseCategory, ExpensePayload } from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { formatMinorUnits, parseEgpToMinor } from '../../../core/money/money';

type PageError = 'load' | 'save' | 'amount' | 'category' | null;

@Component({
  selector: 'app-expenses-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './expenses-page.html',
  styleUrl: './expenses-page.scss',
})
export class ExpensesPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly expenses = signal<Expense[]>([]);
  protected readonly categories = signal<ExpenseCategory[]>([]);
  protected readonly totalMinor = signal('0');
  protected readonly totalCount = signal(0);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly savingCategory = signal(false);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly confirmDeleteId = signal<string | null>(null);
  protected readonly confirmCategoryId = signal<string | null>(null);

  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly categoryFilter = new FormControl('', { nonNullable: true });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly expenseForm = this.fb.group({
    categoryId: [''],
    description: ['', [Validators.required, Validators.maxLength(300)]],
    vendor: ['', [Validators.maxLength(160)]],
    amount: ['', [Validators.required, Validators.maxLength(14)]],
    incurredAt: [today(), [Validators.required]],
    notes: ['', [Validators.maxLength(5_000)]],
  });

  protected readonly categoryForm = this.fb.group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: ['', [Validators.required, Validators.maxLength(120)]],
    color: ['#4f9cf9', [Validators.maxLength(20)]],
  });

  constructor() {
    this.search.valueChanges
      .pipe(debounceTime(250), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadExpenses());

    this.categoryFilter.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadExpenses());

    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      categories: this.adminApi.getExpenseCategories(),
      expenses: this.adminApi.getExpenses({
        search: this.search.value,
        categoryId: this.categoryFilter.value || undefined,
        pageSize: 100,
      }),
    })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ categories, expenses }) => {
          this.categories.set(categories);
          this.applyExpenses(expenses.items, expenses.total, expenses.totalMinor);
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected loadExpenses(): void {
    this.loading.set(true);

    this.adminApi
      .getExpenses({
        search: this.search.value,
        categoryId: this.categoryFilter.value || undefined,
        pageSize: 100,
      })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (expenses) => this.applyExpenses(expenses.items, expenses.total, expenses.totalMinor),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('load');
          }
        },
      });
  }

  protected createExpense(): void {
    if (this.saving() || !this.canWrite()) {
      return;
    }

    this.error.set(null);
    this.notice.set(null);

    if (this.expenseForm.invalid) {
      this.expenseForm.markAllAsTouched();
      return;
    }

    const raw = this.expenseForm.getRawValue();
    const amountMinor = parseEgpToMinor(raw.amount);

    if (amountMinor === null || amountMinor <= 0) {
      this.error.set('amount');
      return;
    }

    const payload: ExpensePayload = {
      categoryId: raw.categoryId || null,
      description: raw.description.trim(),
      vendor: raw.vendor.trim() || null,
      amountMinor,
      currency: 'EGP',
      incurredAt: new Date(`${raw.incurredAt}T12:00:00`).toISOString(),
      notes: raw.notes.trim() || null,
    };

    this.saving.set(true);

    this.adminApi
      .createExpense(payload)
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set('admin.finance.expenses.saved');
          this.expenseForm.patchValue({
            description: '',
            vendor: '',
            amount: '',
            notes: '',
            incurredAt: today(),
          });
          this.loadExpenses();
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected deleteExpense(expense: Expense): void {
    if (!this.canDelete() || this.confirmDeleteId() !== expense.id) {
      return;
    }

    this.confirmDeleteId.set(null);

    this.adminApi
      .deleteExpense(expense.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.loadExpenses(),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('save');
          }
        },
      });
  }

  protected createCategory(): void {
    if (this.savingCategory() || !this.canWrite()) {
      return;
    }

    this.error.set(null);

    if (this.categoryForm.invalid) {
      this.categoryForm.markAllAsTouched();
      return;
    }

    const raw = this.categoryForm.getRawValue();

    this.savingCategory.set(true);

    this.adminApi
      .createExpenseCategory({
        nameAr: raw.nameAr.trim(),
        nameEn: raw.nameEn.trim(),
        color: raw.color.trim() || null,
      })
      .pipe(
        finalize(() => this.savingCategory.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (category) => {
          this.categories.update((list) => [...list, category]);
          this.categoryForm.reset({ nameAr: '', nameEn: '', color: '#4f9cf9' });
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('category');
          }
        },
      });
  }

  protected toggleCategory(category: ExpenseCategory): void {
    if (!this.canWrite()) {
      return;
    }

    this.adminApi
      .updateExpenseCategory(category.id, { isActive: !category.isActive })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) =>
          this.categories.update((list) =>
            list.map((item) => (item.id === updated.id ? updated : item)),
          ),
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('category');
          }
        },
      });
  }

  protected deleteCategory(category: ExpenseCategory): void {
    if (!this.canDelete() || this.confirmCategoryId() !== category.id) {
      return;
    }

    this.confirmCategoryId.set(null);

    this.adminApi
      .deleteExpenseCategory(category.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.categories.update((list) => list.filter((item) => item.id !== category.id));

          if (this.categoryFilter.value === category.id) {
            this.categoryFilter.setValue('');
          }
        },
        error: (error: unknown) => {
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set('category');
          }
        },
      });
  }

  protected categoryName(category: { nameAr: string; nameEn: string }): string {
    return localize(category.nameAr, category.nameEn, this.language.current());
  }

  protected amount(expense: Expense): string {
    return formatMinorUnits(expense.amountMinor, expense.currency, this.language.current()) ?? '—';
  }

  protected total(): string {
    return formatMinorUnits(this.totalMinor(), 'EGP', this.language.current()) ?? '—';
  }

  protected formatDate(value: string): string {
    const locale = this.language.current() === 'ar' ? 'ar-EG' : 'en-GB';

    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  }

  private applyExpenses(items: Expense[], total: number, totalMinor: string): void {
    this.expenses.set(items);
    this.totalCount.set(total);
    this.totalMinor.set(totalMinor);
  }
}

function today(): string {
  const now = new Date();
  const pad = (part: number) => String(part).padStart(2, '0');

  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
