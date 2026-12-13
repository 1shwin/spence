import type { Currency } from '../money';

export type AmountError = 'unclear' | 'decimals' | 'invalid';
export type ParsedAmount = { value: number } | { error: AmountError };

/**
 * Reads an amount someone typed or pasted into minor units. Text that could mean
 * two different amounts, such as "1.500" or "12,50", is an error and never a guess.
 */
export function parseAmount(text: string, currency: Currency): ParsedAmount {
  const { decimals } = currency;
  const clean = text.replace(/[\s\p{Sc}]/gu, '');
  if (!/^[\d.,]*\d[\d.,]*$/.test(clean)) return { error: 'invalid' };

  const dots = clean.split('.').length - 1;
  const commas = clean.split(',').length - 1;
  let whole = clean;
  let fraction = '';
  if (dots && commas) {
    const point = Math.max(clean.lastIndexOf('.'), clean.lastIndexOf(','));
    if (clean.split(clean[point]!).length > 2) return { error: 'unclear' };
    whole = clean.slice(0, point);
    fraction = clean.slice(point + 1);
  } else if (dots === 1) {
    [whole, fraction] = clean.split('.') as [string, string];
    // "1.500" is one thousand five hundred in much of the world.
    if (fraction.length === 3 && decimals !== 3 && /^[1-9]\d{0,2}$/.test(whole)) {
      return { error: 'unclear' };
    }
  }
  if (/[.,]/.test(whole)) {
    const separator = whole.includes(',') ? ',' : '.';
    const groups = whole.split(separator);
    const last = groups.pop()!;
    const first = groups.shift()!;
    // Groups of two allow Indian separators, as in 1,00,000.
    if (!/^\d{1,3}$/.test(first) || last.length !== 3 || !groups.every((g) => /^\d{2,3}$/.test(g))) {
      return { error: 'unclear' };
    }
    whole = whole.replaceAll(separator, '');
  }
  if (fraction.length > decimals) return { error: 'decimals' };
  const value = Number((whole || '0') + fraction.padEnd(decimals, '0'));
  return value <= 1e13 ? { value } : { error: 'invalid' };
}

/** Writes minor units the way the amount field shows them, such as "1,250.50". */
export function amountText(value: number, currency: Currency): string {
  const digits = String(value).padStart(currency.decimals + 1, '0');
  const split = digits.length - currency.decimals;
  const fraction = digits.slice(split);
  return group(digits.slice(0, split), currency) + (/[1-9]/.test(fraction) ? `.${fraction}` : '');
}

/**
 * Adds separators while someone types. `inserted` is the character just typed, or
 * null after deleting. Pasted text must not come here, as its separators matter.
 */
export function tidyTyping(text: string, inserted: string | null, caret: number, currency: Currency) {
  // A comma is the decimal key on many phone keyboards.
  if (inserted === ',' && caret > 0) text = `${text.slice(0, caret - 1)}.${text.slice(caret)}`;
  const before = text.slice(0, caret).replaceAll(',', '').length;
  const plain = text.replaceAll(',', '');
  const match = /^(\d*)(\.\d*)?$/.exec(plain);
  if (!match) return { text, caret };
  const whole = match[1]!.replace(/^0+(?=\d)/, '');
  const result = group(whole, currency) + (match[2] ?? '');
  let left = Math.max(0, before - (match[1]!.length - whole.length));
  let position = 0;
  while (left > 0 && position < result.length) if (result[position++] !== ',') left--;
  return { text: result, caret: position };
}

function group(digits: string, currency: Currency): string {
  return currency.code === 'INR'
    ? digits.replace(/(\d)(?=(\d\d)+\d$)/g, '$1,')
    : digits.replace(/(\d)(?=(\d{3})+$)/g, '$1,');
}

/** Explains why an amount could not be read. */
export function amountProblem(error: AmountError, currency: Currency): string {
  if (error === 'decimals') return `${currency.code} amounts have ${currency.decimals || 'no'} decimals.`;
  if (error === 'unclear') return 'This amount could be read two ways. Type it without separators.';
  return 'This is not an amount.';
}

export const validRate = (text: string) => /^\d{1,9}(\.\d{1,9})?$/.test(text) && Number(text) > 0;

/** The symbol that goes before an amount, with a space if it is made of letters. */
export function symbolOf(currency: Currency): string {
  const symbol =
    new Intl.NumberFormat('en', { style: 'currency', currency: currency.code, currencyDisplay: 'narrowSymbol' })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? currency.code;
  return /[A-Za-z]$/.test(symbol) ? `${symbol} ` : symbol;
}

export function formatMoney(value: number, currency: Currency): string {
  return (value < 0 ? '−' : '') + symbolOf(currency) + amountText(Math.abs(value), currency);
}
