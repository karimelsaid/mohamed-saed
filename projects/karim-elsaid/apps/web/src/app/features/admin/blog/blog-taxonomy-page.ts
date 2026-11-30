import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { ArticleCategory, Tag } from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';

type PageError = 'load' | 'save' | null;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

@Component({
  selector: 'app-blog-taxonomy-page',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  templateUrl: './blog-taxonomy-page.html',
  styleUrl: './blog-taxonomy-page.scss',
})
export class BlogTaxonomyPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly language = inject(LanguageService);

  protected readonly categories = signal<ArticleCategory[]>([]);
  protected readonly tags = signal<Tag[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly editingCategoryId = signal<string | null>(null);
  protected readonly editingTagId = signal<string | null>(null);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly categoryForm = this.fb.group({
    slug: ['', [Validators.required, Validators.pattern(SLUG_PATTERN), Validators.maxLength(120)]],
    nameAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    nameEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(160)]],
    descriptionAr: ['', [Validators.maxLength(2_000)]],
    descriptionEn: ['', [Validators.maxLength(2_000)]],
    sortOrder: [0],
    isActive: [true],
  });

  protected readonly tagForm = this.fb.group({
    slug: ['', [Validators.required, Validators.pattern(SLUG_PATTERN), Validators.maxLength(120)]],
    nameAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    nameEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    this.adminApi
      .getArticleCategories()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (categories) => this.categories.set(categories),
        error: () => this.error.set('load'),
      });

    this.adminApi
      .getTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tags) => this.tags.set(tags),
        error: () => this.error.set('load'),
      });
  }

  protected editCategory(category: ArticleCategory): void {
    this.editingCategoryId.set(category.id);
    this.categoryForm.setValue({
      slug: category.slug,
      nameAr: category.nameAr,
      nameEn: category.nameEn,
      descriptionAr: category.descriptionAr ?? '',
      descriptionEn: category.descriptionEn ?? '',
      sortOrder: category.sortOrder,
      isActive: category.isActive,
    });
  }

  protected cancelCategory(): void {
    this.editingCategoryId.set(null);
    this.categoryForm.reset({
      slug: '',
      nameAr: '',
      nameEn: '',
      descriptionAr: '',
      descriptionEn: '',
      sortOrder: 0,
      isActive: true,
    });
  }

  protected saveCategory(): void {
    if (!this.canWrite() || this.saving()) {
      return;
    }

    this.categoryForm.markAllAsTouched();

    if (this.categoryForm.invalid) {
      this.error.set('save');
      return;
    }

    const value = this.categoryForm.getRawValue();
    const payload = {
      slug: value.slug.trim(),
      nameAr: value.nameAr.trim(),
      nameEn: value.nameEn.trim(),
      descriptionAr: value.descriptionAr.trim() || null,
      descriptionEn: value.descriptionEn.trim() || null,
      sortOrder: Number(value.sortOrder) || 0,
      isActive: value.isActive,
    };
    const id = this.editingCategoryId();
    const request = id
      ? this.adminApi.updateArticleCategory(id, payload)
      : this.adminApi.createArticleCategory(payload);

    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    request
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.cancelCategory();
          this.notice.set('admin.blog.taxonomy.saveDone');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected deleteCategory(category: ArticleCategory): void {
    if (!this.canDelete()) {
      return;
    }

    this.adminApi
      .deleteArticleCategory(category.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notice.set('admin.blog.taxonomy.deleteDone');
          this.load();
        },
        error: () => this.notice.set('admin.blog.taxonomy.usedError'),
      });
  }

  protected editTag(tag: Tag): void {
    this.editingTagId.set(tag.id);
    this.tagForm.setValue({ slug: tag.slug, nameAr: tag.nameAr, nameEn: tag.nameEn });
  }

  protected cancelTag(): void {
    this.editingTagId.set(null);
    this.tagForm.reset({ slug: '', nameAr: '', nameEn: '' });
  }

  protected saveTag(): void {
    if (!this.canWrite() || this.saving()) {
      return;
    }

    this.tagForm.markAllAsTouched();

    if (this.tagForm.invalid) {
      this.error.set('save');
      return;
    }

    const value = this.tagForm.getRawValue();
    const payload = {
      slug: value.slug.trim(),
      nameAr: value.nameAr.trim(),
      nameEn: value.nameEn.trim(),
    };
    const id = this.editingTagId();
    const request = id ? this.adminApi.updateTag(id, payload) : this.adminApi.createTag(payload);

    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    request
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.cancelTag();
          this.notice.set('admin.blog.taxonomy.saveDone');
          this.load();
        },
        error: () => this.error.set('save'),
      });
  }

  protected deleteTag(tag: Tag): void {
    if (!this.canDelete()) {
      return;
    }

    this.adminApi
      .deleteTag(tag.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notice.set('admin.blog.taxonomy.deleteDone');
          this.load();
        },
        error: () => this.notice.set('admin.blog.taxonomy.usedError'),
      });
  }
}
