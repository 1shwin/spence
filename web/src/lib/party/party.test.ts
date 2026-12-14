import { describe, expect, it } from 'vitest';
import { evaluate, newDraft, setSubtotal } from '../form/draft';
import { decodeEntry, decodeMember, decodeParty, decodeRecord, encode, type Action } from './codec';
import { nextColour } from './colours';
import { likelyCurrency } from './currencies';
import { expiryOf, readLink } from './device';
import { newId, newSecret } from './ids';

const INR = { code: 'INR', decimals: 2 };
const expense = evaluate(setSubtotal(newDraft({
  id: 'e', created: 1, date: '2026-12-13', currency: INR, payer: 'a', members: ['a', 'b'],
}), '100'), INR).expense!;

describe('payloads', () => {
  it('reads back what it writes', () => {
    const info = { name: 'Goa', currency: INR, rates: { USD: '83' }, rounding: 'off' as const };
    expect(decodeParty(encode(info))).toEqual(info);
    expect(decodeMember(encode({ name: 'Priya', colour: 2 }))).toEqual({ name: 'Priya', colour: 2 });
    expect(decodeMember(encode({ name: 'Sam', colour: 3, removed: true }))).toEqual({ name: 'Sam', colour: 3, removed: true });
    expect(decodeEntry('e', encode({ type: 'expense', expense }), INR)).toEqual({ type: 'expense', expense });
  });

  it('reads back the log, and refuses one with a bad earlier version', () => {
    const entry = (action: Action) => encode({ type: 'activity', activity: { id: 'l', by: 'a', at: 5, action } });
    const read = (action: Action) => decodeRecord('l', entry(action), INR);
    const edit: Action = { type: 'edit', record: 'e', before: { type: 'expense', expense } };
    expect(read(edit)).toEqual({ type: 'activity', activity: { id: 'l', by: 'a', at: 5, action: edit } });
    expect(() => read({ ...edit, record: 'f' })).toThrow();
    expect(() => read({ type: 'explode' } as unknown as Action)).toThrow();
    expect(() => decodeEntry('l', entry(edit), INR)).toThrow();
  });

  it.each([
    ['another record\'s id', { ...expense, id: 'f' }],
    ['payments that do not add up', { ...expense, payers: [{ member: 'a', amount: 1 }] }],
    ['fractions of a paisa', { ...expense, split: { method: 'equal', subtotal: 1.5, members: ['a'] } }],
    ['an unknown split', { ...expense, split: { method: 'magic' } }],
    ['a missing title', { ...expense, title: undefined }],
  ])('refuses %s', (_, bad) => {
    expect(() => decodeEntry('e', JSON.stringify({ v: 1, type: 'expense', expense: bad }), INR)).toThrow();
  });
});

it('warns only when a party is close to being deleted', () => {
  const party = { id: '', secret: '', name: '', opened: '2026-01-01', keep: 90 }; // until 1 April
  const on = (day: string, keep = 90) => expiryOf({ ...party, keep }, new Date(`${day}T12:00Z`));
  expect(on('2026-03-17')).toBeNull();
  expect(on('2026-03-19')).toEqual({ date: '2026-04-01', passed: false });
  expect(on('2026-04-02')).toEqual({ date: '2026-04-01', passed: true });
  expect(on('2026-01-04', 7)).toBeNull();
  expect(expiryOf({ id: '', secret: '', name: '' })).toBeNull();
  expect(expiryOf({ ...party, deleteOn: '2026-01-08' }, new Date('2026-01-07T12:00Z'))).toEqual({ date: '2026-01-08', passed: false, chosen: true });
});

it('reads a pasted link', () => {
  const [id, secret] = [newId(), newSecret()];
  expect(readLink(`Join us: https://spence.example/p/${id}#${secret} !`)).toEqual({ host: 'spence.example', id, secret });
  expect(readLink(`https://spence.example/p/${id}`)).toBeNull();
  expect(readLink('hello')).toBeNull();
});

it('makes ids the server accepts', () => {
  expect(newId()).toMatch(/^[\w-]{16,64}$/);
});

it('picks sensible defaults', () => {
  expect(nextColour([0, 1, 3])).toBe(2);
  expect([likelyCurrency('en-IN'), likelyCurrency('de'), likelyCurrency('en')]).toEqual(['INR', 'EUR', 'USD']);
});
