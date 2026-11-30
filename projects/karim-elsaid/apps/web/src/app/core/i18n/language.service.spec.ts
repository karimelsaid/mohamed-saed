import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageService } from './language.service';
import { AppTranslocoLoader } from './transloco.loader';

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length(): number {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe('LanguageService', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    TestBed.configureTestingModule({
      providers: [
        provideTransloco({
          config: {
            availableLangs: ['ar', 'en'],
            defaultLang: 'ar',
          },
          loader: AppTranslocoLoader,
        }),
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to Arabic and applies RTL', () => {
    const service = TestBed.inject(LanguageService);

    expect(service.current()).toBe('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('switches to English and applies LTR', () => {
    const service = TestBed.inject(LanguageService);

    service.setLanguage('en');

    expect(service.current()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('toggles between Arabic and English', () => {
    const service = TestBed.inject(LanguageService);

    service.toggle();
    expect(service.current()).toBe('en');

    service.toggle();
    expect(service.current()).toBe('ar');
  });

  it('persists the selected language', () => {
    const service = TestBed.inject(LanguageService);

    service.setLanguage('en');

    expect(localStorage.getItem('karim-platform.language')).toBe('en');
  });

  it('does not overwrite a stored language while initializing', () => {
    localStorage.setItem('karim-platform.language', 'en');

    TestBed.inject(LanguageService);

    expect(localStorage.getItem('karim-platform.language')).toBe('en');
  });
});
