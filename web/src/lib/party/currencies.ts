import type { Currency } from '../money';

const DECIMALS: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, KWD: 3, BHD: 3, OMR: 3 };
const CODES = [
  'AED', 'AUD', 'BDT', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'IDR', 'ILS', 'INR', 'JPY',
  'KRW', 'KWD', 'LKR', 'MXN', 'MYR', 'NOK', 'NPR', 'NZD', 'OMR', 'PHP', 'PKR', 'PLN', 'SAR', 'SEK', 'SGD', 'THB',
  'TRY', 'USD', 'VND', 'ZAR',
];
const REGIONS: Record<string, string> = {
  AE: 'AED', AU: 'AUD', BD: 'BDT', BR: 'BRL', CA: 'CAD', CH: 'CHF', CN: 'CNY', CZ: 'CZK', DK: 'DKK', GB: 'GBP',
  HK: 'HKD', ID: 'IDR', IL: 'ILS', IN: 'INR', JP: 'JPY', KR: 'KRW', KW: 'KWD', LK: 'LKR', MX: 'MXN', MY: 'MYR',
  NO: 'NOK', NP: 'NPR', NZ: 'NZD', OM: 'OMR', PH: 'PHP', PK: 'PKR', PL: 'PLN', SA: 'SAR', SE: 'SEK', SG: 'SGD',
  TH: 'THB', TR: 'TRY', US: 'USD', VN: 'VND', ZA: 'ZAR',
  ...Object.fromEntries(['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'NL', 'PT'].map((r) => [r, 'EUR'])),
};

export const currencies: Currency[] = CODES.map((code) => ({ code, decimals: DECIMALS[code] ?? 2 }));
export const currencyName = (code: string) => new Intl.DisplayNames('en', { type: 'currency' }).of(code) ?? code;

/** A guess from the device's language, such as INR for en-IN. Shown for checking. */
export function likelyCurrency(language: string): string {
  return REGIONS[new Intl.Locale(language).maximize().region ?? ''] ?? 'USD';
}
