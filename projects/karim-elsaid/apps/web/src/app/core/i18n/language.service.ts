import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { afterNextRender, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { AppLanguage, DEFAULT_LANGUAGE } from './translations';

const LANGUAGE_STORAGE_KEY = 'karim-platform.language';

@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly transloco = inject(TranslocoService);
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);

  readonly current = signal<AppLanguage>(DEFAULT_LANGUAGE);

  constructor() {
    this.applyLanguage(DEFAULT_LANGUAGE, false);

    if (isPlatformBrowser(this.platformId)) {
      afterNextRender(() => {
        const storedLanguage = this.storage?.getItem(LANGUAGE_STORAGE_KEY);

        if (storedLanguage === 'ar' || storedLanguage === 'en') {
          this.applyLanguage(storedLanguage);
        }
      });
    }
  }

  setLanguage(language: AppLanguage): void {
    this.applyLanguage(language);
  }

  toggle(): void {
    this.applyLanguage(this.current() === 'ar' ? 'en' : 'ar');
  }

  private applyLanguage(language: AppLanguage, persist = true): void {
    this.current.set(language);
    this.transloco.setActiveLang(language);
    this.document.documentElement.lang = language;
    this.document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';

    if (persist) {
      this.storage?.setItem(LANGUAGE_STORAGE_KEY, language);
    }
  }

  private get storage(): Storage | null {
    if (!isPlatformBrowser(this.platformId) || typeof localStorage === 'undefined') {
      return null;
    }

    return localStorage;
  }
}
