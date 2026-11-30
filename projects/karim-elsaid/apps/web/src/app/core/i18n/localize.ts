import { AppLanguage } from './translations';

/**
 * Picks the value that matches the active language.
 * Every content record keeps both Arabic and English fields side by side.
 */
export function localize(
  ar: string | null | undefined,
  en: string | null | undefined,
  language: AppLanguage,
): string {
  const value = language === 'ar' ? ar : en;

  return value ?? (language === 'ar' ? (en ?? '') : (ar ?? ''));
}
