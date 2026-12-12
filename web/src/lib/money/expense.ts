import { allocate, type MemberId } from './allocate';
import { convert, minorPerMajor, type Currency } from './currency';
import { assertAmount, divideRounded, MoneyError, parseDecimal, toSafeNumber } from './number';

export type RoundingMode = 'off' | 'per-expense' | 'suggested-payments';

export interface MemberAmount {
  member: MemberId;
  amount: number;
}

/** Relative whole-number shares: 2 and 1 means the first person has twice as much. */
export interface MemberShare {
  member: MemberId;
  shares: number;
}

export interface Item {
  name: string;
  amount: number;
  sharedBy: MemberShare[];
}

export type Split =
  | { method: 'equal'; subtotal: number; members: MemberId[] }
  | { method: 'amounts'; amounts: MemberAmount[] }
  | { method: 'shares'; subtotal: number; shares: MemberShare[] }
  | { method: 'itemised'; items: Item[] };

/** A fixed amount in the expense's currency, or a percentage such as "12.5". */
export type Adjustment = { type: 'amount'; amount: number } | { type: 'percent'; percent: string };

export interface Expense {
  id: string;
  currency: Currency;
  /** Value of one major unit in the party's currency. Required when the currencies differ. */
  rate?: string;
  split: Split;
  discount?: Adjustment;
  tax?: Adjustment;
  /** Must add up to the total after discount and tax. */
  payers: MemberAmount[];
}

export interface Bill {
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

export interface ExpenseBreakdown {
  /** In the expense's own currency. */
  bill: Bill;
  /** What each person should bear, in the party's currency. */
  shares: Map<MemberId, number>;
  /** What each payer is credited with. Always adds up to the same total as `shares`. */
  credits: Map<MemberId, number>;
}

/** Works out the subtotal, discount, tax and total. Discount comes off before tax. */
export function calculateBill(expense: Pick<Expense, 'split' | 'discount' | 'tax'>): Bill {
  const subtotal = subtotalOf(expense.split);
  const discount = adjustmentAmount(expense.discount, subtotal, 'Discount');
  if (discount > subtotal) throw new MoneyError('Discount cannot be more than the bill');
  const tax = adjustmentAmount(expense.tax, subtotal - discount, 'Tax');
  return { subtotal, discount, tax, total: toSafeNumber(BigInt(subtotal - discount) + BigInt(tax)) };
}

export function breakDownExpense(
  expense: Expense,
  partyCurrency: Currency,
  rounding: RoundingMode,
): ExpenseBreakdown {
  const bill = calculateBill(expense);
  const paid = uniqueEntries(
    expense.payers.map(({ member, amount }) => {
      assertAmount(amount, 'Amount paid');
      return [member, BigInt(amount)] as const;
    }),
  );
  if (sum(paid.values()) !== BigInt(bill.total)) {
    throw new MoneyError('Amounts paid must add up to the total');
  }

  const total = toPartyCurrency(bill.total, expense, partyCurrency);
  const weights = splitWeights(expense.split);
  if (sum(weights.values()) === 0n) throw new MoneyError('The bill cannot be empty');

  if (total === 0) {
    const zero = (ids: Iterable<MemberId>) => new Map([...ids].map((id) => [id, 0]));
    return { bill, shares: zero(weights.keys()), credits: zero(paid.keys()) };
  }
  if (rounding !== 'per-expense') {
    return { bill, shares: allocate(total, weights), credits: allocate(total, paid) };
  }

  // Round exact shares, not ones already rounded to minor units, so people with
  // equal shares always owe the same. The difference from the total is written off.
  const unit = minorPerMajor(partyCurrency);
  const weightSum = sum(weights.values());
  const wholeShares = new Map(
    [...weights].map(([id, weight]) => [
      id,
      divideRounded(BigInt(total) * weight, weightSum * BigInt(unit)),
    ]),
  );
  const wholeCredits = allocate(toSafeNumber(sum(wholeShares.values())), paid);
  return {
    bill,
    shares: new Map([...wholeShares].map(([id, n]) => [id, toSafeNumber(n * BigInt(unit))])),
    credits: new Map([...wholeCredits].map(([id, n]) => [id, n * unit])),
  };
}

function subtotalOf(split: Split): number {
  switch (split.method) {
    case 'equal':
    case 'shares':
      assertAmount(split.subtotal, 'Amount');
      return split.subtotal;
    case 'amounts':
      return sumAmounts(split.amounts);
    case 'itemised':
      return sumAmounts(split.items);
  }
}

/**
 * Exact relative weights for each person. Discount and tax are proportional, so
 * these weights divide the final total as well as the subtotal.
 */
function splitWeights(split: Split): Map<MemberId, bigint> {
  switch (split.method) {
    case 'equal':
      return uniqueEntries(split.members.map((member) => [member, 1n] as const));
    case 'amounts':
      return uniqueEntries(
        split.amounts.map(({ member, amount }) => [member, BigInt(amount)] as const),
      );
    case 'shares':
      return shareWeights(split.shares);
    case 'itemised': {
      const items = split.items.map((item) => {
        const weights = shareWeights(item.sharedBy);
        const weightSum = sum(weights.values());
        if (weightSum === 0n) throw new MoneyError(`Nobody is sharing "${item.name}"`);
        return { amount: BigInt(item.amount), weights, weightSum };
      });
      // A common denominator keeps fractions of an item exact.
      const denominator = items.reduce((acc, item) => lcm(acc, item.weightSum), 1n);
      const result = new Map<MemberId, bigint>();
      for (const { amount, weights, weightSum } of items) {
        for (const [id, weight] of weights) {
          const part = (amount * weight * denominator) / weightSum;
          result.set(id, (result.get(id) ?? 0n) + part);
        }
      }
      return result;
    }
  }
}

function shareWeights(shares: MemberShare[]): Map<MemberId, bigint> {
  return uniqueEntries(
    shares.map(({ member, shares: count }) => {
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new MoneyError('Shares must be non-negative whole numbers');
      }
      return [member, BigInt(count)] as const;
    }),
  );
}

function adjustmentAmount(adjustment: Adjustment | undefined, base: number, label: string): number {
  if (!adjustment) return 0;
  if (adjustment.type === 'amount') {
    assertAmount(adjustment.amount, label);
    return adjustment.amount;
  }
  const { numerator, denominator } = parseDecimal(adjustment.percent);
  return toSafeNumber(divideRounded(BigInt(base) * numerator, denominator * 100n));
}

function toPartyCurrency(amount: number, expense: Expense, party: Currency): number {
  if (expense.currency.code === party.code) {
    if (expense.currency.decimals !== party.decimals) {
      throw new MoneyError(`Conflicting decimals for ${party.code}`);
    }
    return amount;
  }
  if (expense.rate === undefined) throw new MoneyError('An exchange rate is required');
  return convert(amount, expense.currency, party, expense.rate);
}

function uniqueEntries(entries: (readonly [MemberId, bigint])[]): Map<MemberId, bigint> {
  const map = new Map(entries);
  if (map.size !== entries.length) throw new MoneyError('A person is listed more than once');
  return map;
}

function sumAmounts(entries: { amount: number }[]): number {
  for (const { amount } of entries) assertAmount(amount, 'Amount');
  return toSafeNumber(entries.reduce((total, { amount }) => total + BigInt(amount), 0n));
}

function sum(values: Iterable<bigint>): bigint {
  let total = 0n;
  for (const value of values) total += value;
  return total;
}

function lcm(a: bigint, b: bigint): bigint {
  let [x, y] = [a, b];
  while (y !== 0n) [x, y] = [y, x % y];
  return (a / x) * b;
}
