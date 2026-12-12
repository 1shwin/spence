import { describe, expect, it } from 'vitest';
import { breakDownExpense, calculateBill, convert, expenseDebts, type Expense, type RoundingMode } from '.';

const INR = { code: 'INR', decimals: 2 };
const USD = { code: 'USD', decimals: 2 };
const JPY = { code: 'JPY', decimals: 0 };
const KWD = { code: 'KWD', decimals: 3 };

const equal = (subtotal: number, members = ['a', 'b', 'c']): Expense => ({
  id: 'e1',
  currency: INR,
  split: { method: 'equal', subtotal, members },
  payers: [{ member: 'a', amount: subtotal }],
});
const shares = (expense: Expense, rounding: RoundingMode = 'off') =>
  Object.fromEntries(breakDownExpense(expense, INR, rounding).shares);

describe('splits', () => {
  it('gives leftover paise out by member ID, whatever the input order', () => {
    expect(shares(equal(100_00))).toEqual({ a: 33_34, b: 33_33, c: 33_33 });
    expect(shares(equal(100_00, ['c', 'b', 'a']))).toEqual({ a: 33_34, b: 33_33, c: 33_33 });
  });

  it('splits by shares', () => {
    const split: Expense['split'] = {
      method: 'shares', subtotal: 90_00,
      shares: [{ member: 'a', shares: 2 }, { member: 'b', shares: 1 }],
    };
    expect(shares({ ...equal(90_00), split })).toEqual({ a: 60_00, b: 30_00 });
  });

  it('applies discount before tax and splits both in proportion to items', () => {
    const expense: Expense = {
      id: 'e1',
      currency: INR,
      split: {
        method: 'itemised',
        items: [
          { name: 'Thali', amount: 300_00, sharedBy: [{ member: 'a', shares: 1 }] },
          { name: 'Naan', amount: 100_00, sharedBy: [{ member: 'a', shares: 1 }, { member: 'b', shares: 1 }] },
        ],
      },
      discount: { type: 'percent', percent: '10' },
      tax: { type: 'percent', percent: '5' },
      payers: [{ member: 'b', amount: 378_00 }],
    };
    expect(calculateBill(expense)).toEqual({ subtotal: 400_00, discount: 40_00, tax: 18_00, total: 378_00 });
    expect(shares(expense)).toEqual({ a: 330_75, b: 47_25 });
    expect(expenseDebts(expense, INR, 'off')).toEqual([{ from: 'a', to: 'b', amount: 330_75 }]);
  });

  it('applies tax to exact amounts in proportion', () => {
    const expense: Expense = {
      ...equal(0),
      split: { method: 'amounts', amounts: [{ member: 'a', amount: 100_00 }, { member: 'b', amount: 300_00 }] },
      tax: { type: 'amount', amount: 40_00 },
      payers: [{ member: 'a', amount: 440_00 }],
    };
    expect(shares(expense)).toEqual({ a: 110_00, b: 330_00 });
  });

  it('allows a fully discounted bill', () => {
    const expense: Expense = {
      ...equal(100), discount: { type: 'percent', percent: '100' }, payers: [],
    };
    expect(shares(expense)).toEqual({ a: 0, b: 0, c: 0 });
    expect(expenseDebts(expense, INR, 'off')).toEqual([]);
  });

  it('rejects invalid expenses', () => {
    const bad = (change: Partial<Expense>) => () => breakDownExpense({ ...equal(100), ...change }, INR, 'off');
    expect(bad({ payers: [{ member: 'a', amount: 99 }] })).toThrow('add up');
    expect(bad({ split: { method: 'equal', subtotal: 100, members: [] } })).toThrow();
    expect(bad({ split: { method: 'equal', subtotal: 100, members: ['a', 'a'] } })).toThrow('more than once');
    expect(bad({ split: { method: 'equal', subtotal: 1.5, members: ['a'] } })).toThrow('whole number');
    expect(bad({ discount: { type: 'amount', amount: 101 } })).toThrow('Discount');
    expect(bad({ currency: USD })).toThrow('exchange rate');
    expect(bad({ tax: { type: 'percent', percent: '1e2' } })).toThrow('decimal');
  });
});

describe('rounding per expense', () => {
  it('rounds shares to whole units and writes off the difference', () => {
    expect(shares(equal(100_00), 'per-expense')).toEqual({ a: 33_00, b: 33_00, c: 33_00 });
    expect(expenseDebts(equal(100_00), INR, 'per-expense')).toEqual([
      { from: 'b', to: 'a', amount: 33_00 },
      { from: 'c', to: 'a', amount: 33_00 },
    ]);
  });

  it('keeps equal shares equal at the halfway point', () => {
    expect(shares(equal(100_99, ['a', 'b']), 'per-expense')).toEqual({ a: 50_00, b: 50_00 });
    expect(shares(equal(101_00, ['a', 'b']), 'per-expense')).toEqual({ a: 51_00, b: 51_00 });
  });
});

describe('currencies', () => {
  it('converts between currencies with different decimals', () => {
    expect(convert(10_00, USD, INR, '83.25')).toBe(832_50);
    expect(convert(1000, JPY, INR, '0.555')).toBe(555_00);
    expect(convert(1_500, KWD, JPY, '480')).toBe(720);
    expect(() => convert(1, USD, INR, '0')).toThrow();
  });

  it('converts the total once so shares still add up', () => {
    const expense: Expense = { ...equal(10_00), currency: USD, rate: '83.33' };
    expect(shares(expense)).toEqual({ a: 277_77, b: 277_77, c: 277_76 });
  });
});

describe('multiple payers', () => {
  it('splits each debt in proportion to what the payers paid', () => {
    const expense: Expense = {
      ...equal(90_00),
      payers: [{ member: 'a', amount: 60_00 }, { member: 'b', amount: 30_00 }],
    };
    expect(expenseDebts(expense, INR, 'off')).toEqual([
      { from: 'a', to: 'b', amount: 10_00 },
      { from: 'b', to: 'a', amount: 20_00 },
      { from: 'c', to: 'a', amount: 20_00 },
      { from: 'c', to: 'b', amount: 10_00 },
    ]);
  });
});
