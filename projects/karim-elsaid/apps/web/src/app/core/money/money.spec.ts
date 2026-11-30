import { formatMinorUnits, parseEgpToMinor } from './money';

describe('formatMinorUnits', () => {
  it('returns null for a custom/undisclosed price', () => {
    expect(formatMinorUnits(null, 'EGP', 'en')).toBeNull();
  });

  it('formats whole amounts without decimals', () => {
    expect(formatMinorUnits('1500000', 'EGP', 'en')).toBe('15,000 EGP');
  });

  it('formats fractional amounts with two decimals', () => {
    expect(formatMinorUnits('1500050', 'EGP', 'en')).toBe('15,000.50 EGP');
  });

  it('keeps small amounts below one major unit', () => {
    expect(formatMinorUnits('99', 'EGP', 'en')).toBe('0.99 EGP');
  });

  it('keeps the sign for negative amounts', () => {
    expect(formatMinorUnits('-1500000', 'EGP', 'en')).toBe('-15,000 EGP');
  });

  it('uses Latin digits for Arabic so prices stay unambiguous', () => {
    expect(formatMinorUnits('1500000', 'EGP', 'ar')).toContain('15,000');
  });

  it('does not lose precision on large values', () => {
    expect(formatMinorUnits('9007199254740991', 'EGP', 'en')).toBe('90,071,992,547,409.91 EGP');
  });
});

describe('parseEgpToMinor', () => {
  it('parses whole pounds into piastres', () => {
    expect(parseEgpToMinor('15000')).toBe(1_500_000);
  });

  it('parses one decimal place as tens of piastres', () => {
    expect(parseEgpToMinor('15000.5')).toBe(1_500_050);
  });

  it('parses two decimal places exactly', () => {
    expect(parseEgpToMinor('15000.55')).toBe(1_500_055);
  });

  it('ignores thousands separators', () => {
    expect(parseEgpToMinor('15,000.55')).toBe(1_500_055);
  });

  it('rejects more than two decimals instead of rounding silently', () => {
    expect(parseEgpToMinor('15000.555')).toBeNull();
  });

  it('rejects non-numeric input', () => {
    expect(parseEgpToMinor('abc')).toBeNull();
    expect(parseEgpToMinor('')).toBeNull();
    expect(parseEgpToMinor('-100')).toBeNull();
  });

  it('rejects absurdly large input', () => {
    expect(parseEgpToMinor('1234567890123')).toBeNull();
  });
});
