import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, PLATFORM_ID, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { finalize, forkJoin } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import {
  ArticleCategory,
  ArticleDetail,
  ArticlePayload,
  ArticleRevision,
  MediaAsset,
  Tag,
} from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';
import { environment } from '../../../../environments/environment';

type PageError = 'load' | 'save' | 'action' | null;
type EditorTab = 'ar' | 'en';

@Component({
  selector: 'app-blog-editor-page',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  templateUrl: './blog-editor-page.html',
  styleUrl: './blog-editor-page.scss',
})
export class BlogEditorPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly platformId = inject(PLATFORM_ID);
  protected readonly language = inject(LanguageService);

  protected readonly articleId = this.route.snapshot.paramMap.get('id');
  protected readonly isCreate = !this.articleId;

  protected readonly article = signal<ArticleDetail | null>(null);
  protected readonly categories = signal<ArticleCategory[]>([]);
  protected readonly tags = signal<Tag[]>([]);
  protected readonly revisions = signal<ArticleRevision[]>([]);
  protected readonly media = signal<MediaAsset[]>([]);

  protected readonly loading = signal(!this.isCreate);
  protected readonly saving = signal(false);
  protected readonly actionBusy = signal(false);
  protected readonly uploading = signal(false);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly tab = signal<EditorTab>('ar');
  protected readonly previewHtml = signal<SafeHtml | null>(null);
  protected readonly previewLoading = signal(false);
  protected readonly previewError = signal(false);
  protected readonly previewToken = signal<string | null>(null);
  protected readonly pickerOpen = signal(false);
  protected readonly confirmDelete = signal(false);
  protected readonly scheduleOpen = signal(false);

  protected readonly form = this.fb.group({
    slug: ['', [Validators.pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), Validators.maxLength(160)]],
    titleAr: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    titleEn: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200)]],
    excerptAr: ['', [Validators.maxLength(1_000)]],
    excerptEn: ['', [Validators.maxLength(1_000)]],
    contentAr: ['', [Validators.maxLength(120_000)]],
    contentEn: ['', [Validators.maxLength(120_000)]],
    featured: [false],
    categoryId: [''],
    coverMediaId: [''],
    seoTitleAr: ['', [Validators.maxLength(200)]],
    seoTitleEn: ['', [Validators.maxLength(200)]],
    seoDescriptionAr: ['', [Validators.maxLength(320)]],
    seoDescriptionEn: ['', [Validators.maxLength(320)]],
    scheduledFor: [''],
  });

  protected readonly selectedTagIds = signal<string[]>([]);

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  protected readonly status = computed(() => this.article()?.status ?? 'DRAFT');
  protected readonly statusKey = computed(() => `admin.blog.statuses.${this.status()}`);
  protected readonly scheduledLabel = computed(() => {
    const value = this.article()?.scheduledFor;

    return value ? this.formatDate(value) : '';
  });

  protected cover(): MediaAsset | null {
    const id = this.form.controls.coverMediaId.value;

    if (!id) {
      return null;
    }

    return this.media().find((item) => item.id === id) ?? null;
  }

  protected coverUrl(): string | null {
    return this.cover()?.url ?? this.article()?.cover?.url ?? null;
  }

  constructor() {
    this.adminApi
      .getArticleCategories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (categories) => this.categories.set(categories),
        error: () => this.categories.set([]),
      });

    this.adminApi
      .getTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tags) => this.tags.set(tags),
        error: () => this.tags.set([]),
      });

    if (this.articleId) {
      this.loadArticle(this.articleId);
    }
  }

  protected selectedContent(): string {
    return this.tab() === 'ar'
      ? this.form.controls.contentAr.value
      : this.form.controls.contentEn.value;
  }

  protected previewTitle(): string {
    return localize(this.form.controls.titleAr.value, this.form.controls.titleEn.value, this.tab());
  }

  protected isTagSelected(id: string): boolean {
    return this.selectedTagIds().includes(id);
  }

  protected toggleTag(id: string): void {
    const current = this.selectedTagIds();

    this.selectedTagIds.set(
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  protected setTab(tab: EditorTab): void {
    if (this.tab() === tab) {
      return;
    }

    this.tab.set(tab);
    this.previewHtml.set(null);
    this.previewError.set(false);
  }

  protected generatePreview(): void {
    const content = this.selectedContent();

    if (!content.trim()) {
      this.previewHtml.set(null);
      this.notice.set('admin.blog.editor.previewEmpty');
      return;
    }

    this.previewLoading.set(true);
    this.previewError.set(false);

    this.adminApi
      .previewMarkdown(content)
      .pipe(
        finalize(() => this.previewLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.previewHtml.set(this.sanitizer.bypassSecurityTrustHtml(result.html));
        },
        error: () => this.previewError.set(true),
      });
  }

  protected save(): void {
    if (this.saving() || !this.canWrite()) {
      return;
    }

    this.form.markAllAsTouched();

    if (this.form.invalid) {
      this.error.set('save');
      return;
    }

    const payload = this.buildPayload();
    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    const request = this.articleId
      ? this.adminApi.updateArticle(this.articleId, payload)
      : this.adminApi.createArticle(payload);

    request
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (article) => {
          if (this.isCreate) {
            this.notice.set('admin.blog.editor.saved');
            void this.router.navigate(['/admin/blog', article.id]);
            return;
          }

          this.applyArticle(article);
          this.notice.set('admin.blog.editor.saved');
        },
        error: () => this.error.set('save'),
      });
  }

  protected publish(): void {
    const id = this.articleId;

    if (!id || this.actionBusy()) {
      return;
    }

    this.runArticleAction(() => this.adminApi.publishArticle(id), 'admin.blog.statuses.PUBLISHED');
  }

  protected unpublish(): void {
    const id = this.articleId;

    if (!id || this.actionBusy()) {
      return;
    }

    this.runArticleAction(() => this.adminApi.unpublishArticle(id));
  }

  protected archive(): void {
    const id = this.articleId;

    if (!id || this.actionBusy()) {
      return;
    }

    this.runArticleAction(() => this.adminApi.archiveArticle(id));
  }

  protected toggleSchedule(): void {
    this.scheduleOpen.set(!this.scheduleOpen());

    if (!this.scheduleOpen()) {
      return;
    }

    const current = this.article()?.scheduledFor;

    if (current) {
      this.form.controls.scheduledFor.setValue(this.toLocalInput(current));
    }
  }

  protected submitSchedule(): void {
    const id = this.articleId;
    const value = this.form.controls.scheduledFor.value;

    if (!id || !value) {
      this.error.set('action');
      return;
    }

    const when = new Date(value);

    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      this.notice.set('admin.blog.editor.scheduleError');
      return;
    }

    this.actionBusy.set(true);
    this.error.set(null);

    this.adminApi
      .scheduleArticle(id, when.toISOString())
      .pipe(
        finalize(() => this.actionBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (article) => {
          this.scheduleOpen.set(false);
          this.applyArticle(article);
          this.notice.set('admin.blog.statuses.SCHEDULED');
        },
        error: () => this.error.set('action'),
      });
  }

  protected deleteArticle(): void {
    const id = this.articleId;

    if (!id || this.actionBusy()) {
      return;
    }

    this.confirmDelete.set(false);
    this.actionBusy.set(true);

    this.adminApi
      .deleteArticle(id)
      .pipe(
        finalize(() => this.actionBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => void this.router.navigate(['/admin/blog']),
        error: () => this.error.set('action'),
      });
  }

  protected restoreRevision(revision: ArticleRevision): void {
    const id = this.articleId;

    if (!id || this.actionBusy()) {
      return;
    }

    this.actionBusy.set(true);

    this.adminApi
      .restoreArticleRevision(id, revision.id)
      .pipe(
        finalize(() => this.actionBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (article) => {
          this.applyArticle(article);
          this.loadRevisions(id);
          this.notice.set('admin.blog.editor.restoreDone');
        },
        error: () => this.error.set('action'),
      });
  }

  protected createPreviewLink(): void {
    const id = this.articleId;

    if (!id || this.actionBusy()) {
      return;
    }

    this.actionBusy.set(true);

    this.adminApi
      .createPreviewToken(id)
      .pipe(
        finalize(() => this.actionBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (token) => this.previewToken.set(`${environment.siteUrl}${token.path}`),
        error: () => this.error.set('action'),
      });
  }

  protected async copyPreviewLink(): Promise<void> {
    const link = this.previewToken();

    if (!link || !isPlatformBrowser(this.platformId)) {
      return;
    }

    try {
      await navigator.clipboard.writeText(link);
      this.notice.set('admin.blog.editor.copied');
    } catch {
      this.notice.set(null);
    }
  }

  protected openPicker(): void {
    this.pickerOpen.set(true);

    if (this.media().length === 0) {
      this.loadMedia();
    }
  }

  protected closePicker(): void {
    this.pickerOpen.set(false);
  }

  protected selectCover(media: MediaAsset): void {
    this.form.controls.coverMediaId.setValue(media.id);
    this.pickerOpen.set(false);
  }

  protected removeCover(): void {
    this.form.controls.coverMediaId.setValue('');
  }

  protected uploadCover(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    if (!file) {
      return;
    }

    this.uploading.set(true);
    this.error.set(null);

    this.adminApi
      .uploadMedia(file)
      .pipe(
        finalize(() => {
          this.uploading.set(false);
          input.value = '';
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (media) => {
          this.media.update((items) => [media, ...items]);
          this.form.controls.coverMediaId.setValue(media.id);
        },
        error: () => this.error.set('action'),
      });
  }

  protected mediaLabel(media: MediaAsset): string {
    return localize(media.altAr, media.altEn, this.language.current()) || media.originalName;
  }

  protected revisionLabel(revision: ArticleRevision): string {
    return `${this.formatDate(revision.createdAt)} · ${revision.note ?? ''}`;
  }

  protected formatDate(value: string): string {
    return new Intl.DateTimeFormat(this.language.current() === 'ar' ? 'ar-EG' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  }

  private loadArticle(id: string): void {
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      article: this.adminApi.getArticle(id),
      revisions: this.adminApi.getArticleRevisions(id),
    })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.applyArticle(result.article);
          this.revisions.set(result.revisions.items);
        },
        error: () => this.error.set('load'),
      });
  }

  private loadRevisions(id: string): void {
    this.adminApi
      .getArticleRevisions(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => this.revisions.set(result.items),
        error: () => this.revisions.set([]),
      });
  }

  private loadMedia(): void {
    this.adminApi
      .getMedia({ pageSize: 60 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => this.media.set(result.items),
        error: () => this.media.set([]),
      });
  }

  private applyArticle(article: ArticleDetail): void {
    this.article.set(article);
    this.form.patchValue({
      slug: article.slug,
      titleAr: article.titleAr,
      titleEn: article.titleEn,
      excerptAr: article.excerptAr ?? '',
      excerptEn: article.excerptEn ?? '',
      contentAr: article.contentAr,
      contentEn: article.contentEn,
      featured: article.featured,
      categoryId: article.categoryId ?? '',
      coverMediaId: article.coverMediaId ?? '',
      seoTitleAr: article.seoTitleAr ?? '',
      seoTitleEn: article.seoTitleEn ?? '',
      seoDescriptionAr: article.seoDescriptionAr ?? '',
      seoDescriptionEn: article.seoDescriptionEn ?? '',
      scheduledFor: article.scheduledFor ? this.toLocalInput(article.scheduledFor) : '',
    });
    this.selectedTagIds.set(article.tags.map((tag) => tag.id));
    this.previewHtml.set(null);
  }

  private runArticleAction(
    request: () => ReturnType<AdminApiService['publishArticle']>,
    noticeKey?: string,
  ): void {
    this.actionBusy.set(true);
    this.error.set(null);

    request()
      .pipe(
        finalize(() => this.actionBusy.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (article) => {
          this.applyArticle(article);
          this.loadRevisions(article.id);
          this.notice.set(noticeKey ?? `admin.blog.statuses.${article.status}`);
        },
        error: (error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 400) {
            this.notice.set('admin.blog.editor.publishBlocked');
          } else {
            this.error.set('action');
          }
        },
      });
  }

  private buildPayload(): ArticlePayload {
    const value = this.form.getRawValue();
    const payload: ArticlePayload = {
      titleAr: value.titleAr.trim(),
      titleEn: value.titleEn.trim(),
      excerptAr: value.excerptAr.trim() || null,
      excerptEn: value.excerptEn.trim() || null,
      contentAr: value.contentAr,
      contentEn: value.contentEn,
      featured: value.featured,
      categoryId: value.categoryId || null,
      coverMediaId: value.coverMediaId || null,
      tagIds: this.selectedTagIds(),
      seoTitleAr: value.seoTitleAr.trim() || null,
      seoTitleEn: value.seoTitleEn.trim() || null,
      seoDescriptionAr: value.seoDescriptionAr.trim() || null,
      seoDescriptionEn: value.seoDescriptionEn.trim() || null,
    };

    if (value.slug.trim()) {
      payload.slug = value.slug.trim();
    }

    return payload;
  }

  private toLocalInput(value: string): string {
    const date = new Date(value);
    const offset = date.getTimezoneOffset() * 60_000;

    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  }
}
