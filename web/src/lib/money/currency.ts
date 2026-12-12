import { assertAmount, divideRounded, MoneyError, parseDecimal, toSafeNumber } from './number';

/**
 * Decimals are stored with the currency rather than looked up on each device,
 * so differing browser data cannot change what an amount means.
 */
export interface Currency {
  code: string;
  decimals: number;
}

/** Minor units in one major unit: 100 for INR, 1 for JPY, 1000 for KWD. */
export function minorPerMajor(currency: Currency): number {
  if (!Number.isInteger(currency.decimals) || currency.decimals < 0 || currency.decimals > 4) {
    throw new MoneyError(`Unsupported number of decimals for ${currency.code}`);
  }
  return 10 ** currency.decimals;
}

/** Converts an amount, where one major unit of `from` is worth `rate` major units of `to`. */
export function convert(amount: number, from: Currency, to: Currency, rate: string): number {
  assertAmount(amount, 'Amount');
  const { numerator, denominator } = parseDecimal(rate);
  if (numerator === 0n) throw new MoneyError('Exchange rate must be more than zero');
  return toSafeNumber(
    divideRounded(
      BigInt(amount) * numerator * BigInt(minorPerMajor(to)),
      denominator * BigInt(minorPerMajor(from)),
    ),
  );
}
