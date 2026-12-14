import { expect, it } from 'vitest';
import { places } from './places';

const keyOf = (text: string, char: string) => places(text).find((place) => place.char === char)?.key;

it('keeps each digit in its place when the number of digits changes', () => {
  expect(keyOf('₹900', '9')).toBe(keyOf('+₹12,945.50', '9'));
  expect(keyOf('₹7', '7')).toBe(keyOf('₹1,237.25', '7'));
  expect(keyOf('₹1,237', '₹')).toBe(keyOf('−₹7', '₹'));
  expect(keyOf('₹1,237', ',')).toBe(places('₹1,12,237').findLast((place) => place.char === ',')?.key);
});

it('never uses a key twice', () => {
  for (const text of ['₹0', '+₹1,12,94,500.25', '−CHF 1,000,000', '₹0.05']) {
    expect(new Set(places(text).map(({ key }) => key)).size).toBe([...text].length);
  }
});
