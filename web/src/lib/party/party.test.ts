import { describe, expect, it } from 'vitest';
import { evaluate, newDraft, setSubtotal } from '../form/draft';
import { decodeEntry, decodeMember, decodeParty, encode } from './codec';
import { nextColour } from './colours';
import { likelyCurrency } from './currencies';
import { readLink } from './device';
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
