import { AppLanguage } from '../i18n/translations';

/**
 * Formats integer minor units (for example piastres) without converting through
 * floating point. Returns `null` when the caller should show a custom price.
 */
export function formatMinorUnits(
  minor: string | null,
  currency: string,
  language: AppLanguage,
): string | null {
  if (minor === null) {
    return null;
  }

  const negative = minor.startsWith('-');
  const digits = (negative ? minor.slice(1) : minor).padStart(3, '0');
  const major = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  const locale = language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG';
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(BigInt(major));
  const decimals = fraction === '00' ? '' : `.${fraction}`;

  return `${negative ? '-' : ''}${grouped}${decimals} ${currency}`;
}

/**
 * Parses a user-entered EGP amount ("15000" or "15000.50") into integer piastres.
 * Returns null for invalid input instead of silently rounding a float.
 */
export function parseEgpToMinor(value: string): number | null {
  const normalized = value.trim().replaceAll(',', '');

  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const [major, fraction = ''] = normalized.split('.');
  return Number(major) * 100 + Number(fraction.padEnd(2, '0'));
}

/**
 * Converts integer minor units back to a plain decimal edit value
 * ("15000" or "15000.50") so forms never round-trip through a float.
 */
export function minorToEgpInput(minor: string | null): string {
  if (!minor) {
    return '';
  }

  const negative = minor.startsWith('-');
  const digits = (negative ? minor.slice(1) : minor).padStart(3, '0');
  const major = digits.slice(0, -2);
  const fraction = digits.slice(-2);

  return `${negative ? '-' : ''}${major}${fraction === '00' ? '' : `.${fraction}`}`;
}
