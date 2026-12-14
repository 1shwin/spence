import { expect, it } from 'vitest';
import { evaluate, newDraft, setSubtotal } from '../form/draft';
import type { Entry } from './codec';
import { fileName, readFile, writeFile } from './file';
import { newId } from './ids';

const INR = { code: 'INR', decimals: 2 };
const [anna, ben] = [newId(), newId()];
const expense = evaluate(setSubtotal(newDraft({
  id: newId(), created: 1, date: '2026-12-13', currency: INR, payer: anna, members: [anna, ben],
}), '100'), INR).expense!;
const settlement = {
  id: newId(), date: '2026-12-14', created: 2, payment: { from: ben, to: anna, amountPaid: 5000, amountCleared: 5000 },
  clears: [{ from: ben, to: anna, amount: 5000 }],
};
const entries: Entry[] = [{ type: 'expense', expense }, { type: 'settlement', settlement }];
const content = {
  party: { name: 'Goa', currency: INR, rates: { USD: '83' }, rounding: 'off' as const }, retentionDays: 180,
  members: [{ id: anna, name: 'Anna', colour: 0 }, { id: ben, name: 'Ben', colour: 1, removed: true as const }],
};

it('reads back what it writes', () => {
  expect(readFile(writeFile({ ...content, entries }))).toEqual({
    ...content, entries: [{ id: expense.id, entry: entries[0] }, { id: settlement.id, entry: entries[1] }],
  });
});

it('refuses files that are something else, or are damaged', () => {
  const change = (edit: (file: any) => void) => {
    const file = JSON.parse(writeFile({ ...content, entries }));
    edit(file);
    return () => readFile(JSON.stringify(file));
  };
  expect(change(() => {})).not.toThrow();
  expect(() => readFile('hello')).toThrow();
  expect(() => readFile('null')).toThrow();
  expect(change((file) => (file.format = 2))).toThrow();
  expect(change((file) => delete file.payments)).toThrow();
  expect(change((file) => (file.expenses[0].payers[0].amount = 1))).toThrow();
  expect(change((file) => (file.expenses[0] = null))).toThrow();
  expect(change((file) => file.expenses.push(file.expenses[0]))).toThrow();
  expect(change((file) => (file.members[0].id = '../x'))).toThrow();
});

it('makes safe file names', () => {
  expect(fileName('Goa: 2026/27!', '2026-12-14')).toBe('Goa-2026-27-2026-12-14.json');
  expect(fileName('गोवा', '2026-12-14')).toBe('गोवा-2026-12-14.json');
});
