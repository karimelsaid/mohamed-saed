import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ArticleCategory,
  ArticleListParams,
  ArticleStatus,
  ArticleSummary,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';

type PageError = 'load' | 'action' | null;

const STATUSES: ArticleStatus[] = ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'];

@Component({
  selector: 'app-blog-list-page',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  templateUrl: './blog-list-page.html',
  styleUrl: './blog-list-page.scss',
})
export class BlogListPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  protected readonly language = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly statuses = STATUSES;
  protected readonly articles = signal<ArticleSummary[]>([]);
  protected readonly categories = signal<ArticleCategory[]>([]);
  protected readonly loading = signal(false);
  protected readonly busyId = signal<string | null>(null);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly page = signal(1);
  protected readonly pageSize = signal(20);
  protected readonly total = signal(0);
  protected readonly totalPages = signal(1);
  protected readonly confirmDeleteId = signal<string | null>(null);

  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly statusFilter = new FormControl<ArticleStatus | ''>('', { nonNullable: true });
  protected readonly categoryFilter = new FormControl('', { nonNullable: true });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly hasFilters = computed(
    () =>
      Boolean(this.search.value.trim()) ||
      Boolean(this.statusFilter.value) ||
      Boolean(this.categoryFilter.value),
  );

  constructor() {
    this.adminApi
      .getArticleCategories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (categories) => this.categories.set(categories),
        error: () => this.categories.set([]),
      });

    this.search.valueChanges
      .pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyFilters());

    this.statusFilter.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyFilters());

    this.categoryFilter.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyFilters());

    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    const params: ArticleListParams = {
      page: this.page(),
      pageSize: this.pageSize(),
      sort: 'updated',
    };

    const status = this.statusFilter.value;
    const search = this.search.value.trim();
    const categoryId = this.categoryFilter.value;

    if (status) {
      params.status = status;
    }
    if (search) {
      params.search = search;
    }
    if (categoryId) {
      params.categoryId = categoryId;
    }

    this.adminApi
      .getArticles(params)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.articles.set(result.items);
          this.total.set(result.total);
          this.totalPages.set(result.totalPages);
          this.page.set(result.page);
        },
        error: () => {
          this.error.set('load');
          this.articles.set([]);
        },
      });
  }

  protected reload(): void {
    this.load();
  }

  protected applyFilters(): void {
    this.page.set(1);
    this.load();
  }

  protected clearFilters(): void {
    this.search.setValue('', { emitEvent: false });
    this.statusFilter.setValue('', { emitEvent: false });
    this.categoryFilter.setValue('', { emitEvent: false });
    this.applyFilters();
  }

  protected goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.page()) {
      return;
    }

    this.page.set(page);
    this.load();
  }

  protected statusKey(status: ArticleStatus): string {
    return `admin.blog.statuses.${status}`;
  }

  protected categoryLabel(article: ArticleSummary): string {
    return article.category
      ? localize(article.category.nameAr, article.category.nameEn, this.language.current())
      : '';
  }

  protected titleOf(article: ArticleSummary): string {
    return localize(article.titleAr, article.titleEn, this.language.current());
  }

  protected updatedLabel(article: ArticleSummary): string {
    return this.formatDate(article.updatedAt);
  }

  protected publishedLabel(article: ArticleSummary): string {
    return article.publishedAt ? this.formatDate(article.publishedAt) : '';
  }

  protected publish(article: ArticleSummary): void {
    this.runAction(article.id, () => this.adminApi.publishArticle(article.id));
  }

  protected unpublish(article: ArticleSummary): void {
    this.runAction(article.id, () => this.adminApi.unpublishArticle(article.id));
  }

  protected archive(article: ArticleSummary): void {
    this.runAction(article.id, () => this.adminApi.archiveArticle(article.id));
  }

  protected askDelete(article: ArticleSummary): void {
    this.confirmDeleteId.set(article.id);
  }

  protected cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  protected confirmDelete(article: ArticleSummary): void {
    this.confirmDeleteId.set(null);
    this.busyId.set(article.id);
    this.error.set(null);

    this.adminApi
      .deleteArticle(article.id)
      .pipe(
        finalize(() => this.busyId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set('admin.blog.deleteDone');
          this.load();
        },
        error: () => this.error.set('action'),
      });
  }

  private runAction(
    id: string,
    request: () => ReturnType<AdminApiService['publishArticle']>,
  ): void {
    if (this.busyId()) {
      return;
    }

    this.busyId.set(id);
    this.error.set(null);

    request()
      .pipe(
        finalize(() => this.busyId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => this.load(),
        error: (error: unknown) => {
          this.error.set('action');

          if (error instanceof HttpErrorResponse && error.status === 400) {
            this.notice.set('admin.blog.editor.publishBlocked');
          }
        },
      });
  }

  private formatDate(value: string): string {
    return new Intl.DateTimeFormat(this.language.current() === 'ar' ? 'ar-EG' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(value));
  }
}
