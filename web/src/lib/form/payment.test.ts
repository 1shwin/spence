import { describe, expect, it } from 'vitest';
import { decodeEntry, encode, type SavedSettlement } from '../party/codec';
import { editPayment, evaluatePayment, newPayment, setPerson } from './payment';

const INR = { code: 'INR', decimals: 2 };
const USD = { code: 'USD', decimals: 2 };
const base = { ...newPayment({ id: 'p', created: 1, date: '2026-12-13', currency: INR, from: 'a' }), to: 'b' };

describe('payments', () => {
  it('needs an amount and two people', () => {
    expect(evaluatePayment(base, INR).payment).toBeNull();
    expect(evaluatePayment({ ...base, amount: '0' }, INR).payment).toBeNull();
    expect(evaluatePayment({ ...base, amount: '50', to: '' }, INR).payment).toBeNull();
    expect(evaluatePayment({ ...base, amount: '1.500' }, INR).amountError).toBe('unclear');
    expect(evaluatePayment({ ...base, amount: '50' }, INR).payment).toMatchObject({ from: 'a', to: 'b', amount: 50_00 });
  });

  it('converts other currencies, once there is a rate', () => {
    const draft = { ...base, currency: USD, amount: '12.50' };
    expect(evaluatePayment(draft, INR).payment).toBeNull();
    expect(evaluatePayment({ ...draft, rate: '0' }, INR).rateError).toBe('invalid');
    expect(evaluatePayment({ ...draft, rate: '83.25' }, INR).payment).toMatchObject({
      amount: 1040_63, foreign: { amount: 12_50, currency: USD, rate: '83.25' },
    });
  });

  it('never has the same person on both sides', () => {
    expect(setPerson(base, 'from', 'b')).toMatchObject({ from: 'b', to: 'a' });
    expect(setPerson(base, 'to', 'a')).toMatchObject({ from: 'b', to: 'a' });
    expect(setPerson({ ...base, to: '' }, 'to', 'a')).toMatchObject({ from: '', to: 'a' });
  });

  it('opens a saved payment as it was typed, and refuses one whose amounts disagree', () => {
    const saved: SavedSettlement = {
      id: 'p', created: 1, date: '2026-12-13', notes: 'cash', foreign: { amount: 12_50, currency: USD, rate: '83.25' },
      payment: { from: 'a', to: 'b', amountPaid: 1040_63, amountCleared: 1040_63 },
      clears: [{ from: 'a', to: 'b', amount: 1040_63 }],
    };
    const draft = editPayment(saved, INR);
    expect(draft).toMatchObject({ amount: '12.50', currency: USD, rate: '83.25', notes: 'cash' });
    expect(evaluatePayment(draft, INR).payment).toMatchObject({ amount: 1040_63, foreign: saved.foreign });

    const read = (settlement: SavedSettlement) => decodeEntry('p', encode({ type: 'settlement', settlement }), INR);
    expect(read(saved)).toEqual({ type: 'settlement', settlement: saved });
    expect(() => read({ ...saved, foreign: { ...saved.foreign!, amount: 99_00 } })).toThrow();
  });
});
