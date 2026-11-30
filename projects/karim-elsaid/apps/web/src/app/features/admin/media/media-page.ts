import { isPlatformBrowser } from '@angular/common';
import { Component, computed, DestroyRef, inject, PLATFORM_ID, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { debounceTime, finalize } from 'rxjs';
import { AdminApiService } from '../../../core/api/admin-api.service';
import { MediaAsset } from '../../../core/api/content.models';
import { ROLE_RANK } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { LanguageService } from '../../../core/i18n/language.service';
import { localize } from '../../../core/i18n/localize';

type PageError = 'load' | 'upload' | 'save' | null;

@Component({
  selector: 'app-media-page',
  imports: [ReactiveFormsModule, TranslocoPipe],
  templateUrl: './media-page.html',
  styleUrl: './media-page.scss',
})
export class MediaPageComponent {
  private readonly adminApi = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly platformId = inject(PLATFORM_ID);
  protected readonly language = inject(LanguageService);

  protected readonly items = signal<MediaAsset[]>([]);
  protected readonly loading = signal(false);
  protected readonly uploading = signal(false);
  protected readonly savingId = signal<string | null>(null);
  protected readonly deletingId = signal<string | null>(null);
  protected readonly error = signal<PageError>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly editingId = signal<string | null>(null);
  protected readonly confirmId = signal<string | null>(null);
  protected readonly page = signal(1);
  protected readonly pageSize = signal(24);
  protected readonly total = signal(0);
  protected readonly totalPages = signal(1);

  protected readonly search = new FormControl('', { nonNullable: true });

  protected readonly editForm = this.fb.group({
    altAr: [''],
    altEn: [''],
    captionAr: [''],
    captionEn: [''],
  });

  protected readonly canWrite = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.EDITOR : false;
  });

  protected readonly canDelete = computed(() => {
    const role = this.auth.user()?.role;

    return role ? ROLE_RANK[role] >= ROLE_RANK.ADMIN : false;
  });

  constructor() {
    this.search.valueChanges
      .pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(1);
        this.load();
      });

    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);

    const search = this.search.value.trim();

    this.adminApi
      .getMedia({
        page: this.page(),
        pageSize: this.pageSize(),
        ...(search ? { search } : {}),
      })
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.items.set(result.items);
          this.total.set(result.total);
          this.totalPages.set(result.totalPages);
          this.page.set(result.page);
        },
        error: () => this.error.set('load'),
      });
  }

  protected reload(): void {
    this.load();
  }

  protected goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.page()) {
      return;
    }

    this.page.set(page);
    this.load();
  }

  protected upload(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);

    if (files.length === 0) {
      return;
    }

    this.uploading.set(true);
    this.error.set(null);
    this.notice.set(null);

    const uploads = files.map((file) =>
      this.adminApi.uploadMedia(file).pipe(finalize(() => undefined)),
    );

    let remaining = uploads.length;

    for (const upload of uploads) {
      upload.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => {
          remaining -= 1;

          if (remaining === 0) {
            this.uploading.set(false);
            this.notice.set('admin.media.uploadDone');
            this.load();
          }
        },
        error: () => {
          remaining -= 1;
          this.uploading.set(false);
          this.error.set('upload');
        },
      });
    }

    input.value = '';
  }

  protected startEdit(item: MediaAsset): void {
    this.editingId.set(item.id);
    this.editForm.setValue({
      altAr: item.altAr ?? '',
      altEn: item.altEn ?? '',
      captionAr: item.captionAr ?? '',
      captionEn: item.captionEn ?? '',
    });
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
    this.editForm.reset({ altAr: '', altEn: '', captionAr: '', captionEn: '' });
  }

  protected saveEdit(item: MediaAsset): void {
    if (this.savingId()) {
      return;
    }

    const value = this.editForm.getRawValue();

    this.savingId.set(item.id);
    this.error.set(null);

    this.adminApi
      .updateMedia(item.id, {
        altAr: value.altAr.trim() || null,
        altEn: value.altEn.trim() || null,
        captionAr: value.captionAr.trim() || null,
        captionEn: value.captionEn.trim() || null,
      })
      .pipe(
        finalize(() => this.savingId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (updated) => {
          this.items.update((items) =>
            items.map((entry) => (entry.id === updated.id ? updated : entry)),
          );
          this.cancelEdit();
        },
        error: () => this.error.set('save'),
      });
  }

  protected askDelete(item: MediaAsset): void {
    this.confirmId.set(item.id);
  }

  protected cancelDelete(): void {
    this.confirmId.set(null);
  }

  protected remove(item: MediaAsset): void {
    if (!this.canDelete() || this.deletingId()) {
      return;
    }

    this.confirmId.set(null);
    this.deletingId.set(item.id);
    this.error.set(null);
    this.notice.set(null);

    this.adminApi
      .deleteMedia(item.id)
      .pipe(
        finalize(() => this.deletingId.set(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.notice.set('admin.media.deleteDone');
          this.load();
        },
        error: () => this.notice.set('admin.media.usedError'),
      });
  }

  protected async copyUrl(item: MediaAsset): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    try {
      await navigator.clipboard.writeText(new URL(item.url, window.location.origin).toString());
      this.notice.set('admin.media.copied');
    } catch {
      this.notice.set(null);
    }
  }

  protected label(item: MediaAsset): string {
    return localize(item.altAr, item.altEn, this.language.current()) || item.originalName;
  }

  protected dimensions(item: MediaAsset): string {
    return item.width && item.height ? `${item.width}×${item.height}` : '';
  }

  protected sizeKb(item: MediaAsset): number {
    return Math.max(1, Math.round(item.byteSize / 1024));
  }

  protected createdLabel(item: MediaAsset): string {
    return new Intl.DateTimeFormat(this.language.current() === 'ar' ? 'ar-EG' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(item.createdAt));
  }
}
