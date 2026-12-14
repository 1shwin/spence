import { expect, it } from 'vitest';
import { evaluate, newDraft, setSubtotal } from '../form/draft';
import type { SavedSettlement } from './codec';
import { allowsExpense, allowsPayment, everything, partsOf, setDay, type Filter } from './filter';

const INR = { code: 'INR', decimals: 2 };
const expense = evaluate(setSubtotal(newDraft({
  id: 'e', created: 1, date: '2026-12-10', currency: INR, payer: 'a', members: ['b', 'c'],
}), '100'), INR).expense!;
const payment: SavedSettlement = {
  id: 'p', created: 1, date: '2026-12-10', clears: [{ from: 'b', to: 'a', amount: 5000 }],
  payment: { from: 'b', to: 'a', amountPaid: 5000, amountCleared: 5000 },
};

it.each<[Partial<Filter>, boolean, boolean]>([
  [{}, true, true],
  [{ kind: 'expense' }, true, false],
  [{ kind: 'payment' }, false, true],
  [{ from: '2026-12-10', to: '2026-12-10' }, true, true],
  [{ from: '2026-12-11' }, false, false],
  [{ to: '2026-12-09' }, false, false],
  [{ paidBy: ['a'] }, true, false],
  [{ paidBy: ['a', 'b'] }, true, true],
  [{ sharedBy: ['a'] }, false, true],
  [{ sharedBy: ['c', 'd'] }, true, false],
  [{ paidBy: ['b'], sharedBy: ['b'] }, false, false],
])('filters by %j', (part, ofExpense, ofPayment) => {
  const filter = { ...everything, ...part };
  expect([allowsExpense(filter, expense), allowsPayment(filter, payment)]).toEqual([ofExpense, ofPayment]);
});

it('finds debts that cancelled out by the people in them', () => {
  const loop: SavedSettlement = { ...payment, payment: null, clears: [{ from: 'a', to: 'b', amount: 1 }, { from: 'b', to: 'a', amount: 1 }] };
  expect(allowsPayment({ ...everything, paidBy: ['a'] }, loop)).toBe(true);
  expect(allowsPayment({ ...everything, paidBy: ['c'] }, loop)).toBe(false);
});

it('never has the days the wrong way round', () => {
  const filter = setDay(setDay(everything, 'from', '2026-12-05'), 'to', '2026-12-01');
  expect(filter).toMatchObject({ from: '2026-12-01', to: '2026-12-01' });
  expect(setDay(filter, 'from', '')).toMatchObject({ from: '', to: '2026-12-01' });
});

it('describes each part, and what is left without it', () => {
  const filter: Filter = { ...everything, kind: 'payment', paidBy: ['a', 'b'] };
  const parts = partsOf(filter, (id) => id.toUpperCase());
  expect(parts.map((part) => part.text)).toEqual(['Payments', 'Paid by A or B']);
  expect(parts[0]!.without).toEqual({ ...filter, kind: 'all' });
  expect(partsOf(everything, String)).toEqual([]);
});
