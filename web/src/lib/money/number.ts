/** Thrown when input cannot describe a valid expense or settlement. */
export class MoneyError extends Error {
  override name = 'MoneyError';
}

/** Amounts are whole numbers of minor units (paise, cents) and never negative. */
export function assertAmount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MoneyError(`${label} must be a non-negative whole number of minor units`);
  }
}

export function toSafeNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new MoneyError('Amount is too large');
  return result;
}

/** Divides non-negative integers, rounding halves up. */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  return (2n * numerator + denominator) / (2n * denominator);
}

/** Parses a non-negative decimal such as "83.25" without going through a float. */
export function parseDecimal(text: string): { numerator: bigint; denominator: bigint } {
  const match = /^(\d{1,15})(?:\.(\d{1,12}))?$/.exec(text);
  if (!match) throw new MoneyError(`"${text}" is not a valid decimal number`);
  const fraction = match[2] ?? '';
  return {
    numerator: BigInt(match[1]! + fraction),
    denominator: 10n ** BigInt(fraction.length),
  };
}

/** IDs are compared by code unit so every device orders them the same way. */
export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
