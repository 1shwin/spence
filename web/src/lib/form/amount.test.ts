import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { amountText, formatMoney, parseAmount, tidyTyping } from './amount';

const INR = { code: 'INR', decimals: 2 };
const USD = { code: 'USD', decimals: 2 };
const JPY = { code: 'JPY', decimals: 0 };
const KWD = { code: 'KWD', decimals: 3 };

describe('parseAmount', () => {
  it.each([
    ['1500', 1500_00], ['1,500', 1500_00], ['1,00,000', 100000_00], ['₹ 1,250.50', 1250_50],
    ['1.250,50', 1250_50], ['1.500.000', 1500000_00], ['12.5', 12_50], ['.5', 50], ['12.', 12_00], ['0', 0],
  ])('reads %s', (text, value) => expect(parseAmount(text, INR)).toEqual({ value }));

  it.each([
    ['1.500', 'unclear'], ['12,50', 'unclear'], ['1,5', 'unclear'], ['1,50,00', 'unclear'], ['1,2,3.4,5', 'unclear'],
    ['0.125', 'decimals'], ['12.3456', 'decimals'], ['abc', 'invalid'], ['-5', 'invalid'], ['1e5', 'invalid'], ['', 'invalid'],
  ])('refuses %s', (text, error) => expect(parseAmount(text, INR)).toEqual({ error }));

  it('follows the decimals of the currency', () => {
    expect(parseAmount('1.500', KWD)).toEqual({ value: 1500 });
    expect(parseAmount('12.5', JPY)).toEqual({ error: 'decimals' });
  });

  it('reads back every amount it writes', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1e12 }), fc.constantFrom(INR, USD, JPY, KWD), (value, currency) => {
      expect(parseAmount(amountText(value, currency), currency)).toEqual({ value });
    }));
  });
});

describe('typing', () => {
  function type(keys: string, currency = USD) {
    let state = { text: '', caret: 0 };
    for (const key of keys) {
      const text = state.text.slice(0, state.caret) + key + state.text.slice(state.caret);
      state = tidyTyping(text, key, state.caret + 1, currency);
    }
    return state.text;
  }
  it('adds separators', () => {
    expect(type('1234567')).toBe('1,234,567');
    expect(type('1234567.89', INR)).toBe('12,34,567.89');
    expect(type('007')).toBe('7');
  });
  it('treats a typed comma as the decimal point, never as nothing', () => {
    expect(type('12,50')).toBe('12.50');
    expect(parseAmount(type('1,500'), USD)).toEqual({ error: 'unclear' });
  });
  it('keeps the caret in place when editing the middle', () => {
    expect(tidyTyping('1,9234', '9', 3, USD)).toEqual({ text: '19,234', caret: 2 });
  });
});

it('formats money', () => {
  expect(formatMoney(150000_00, INR)).toBe('₹1,50,000');
  expect(formatMoney(-1250_50, USD)).toBe('−$1,250.50');
});
