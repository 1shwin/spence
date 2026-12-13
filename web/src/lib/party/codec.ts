import type { SavedExpense } from '../form/draft';
import {
  assertSettlement, breakDownExpense, convert, minorPerMajor, type Currency, type MemberId, type RoundingMode, type Settlement,
} from '../money';

/**
 * The only place that reads and writes payloads. The server stores them without
 * looking inside, so anything read here may be wrong or malicious and is checked.
 * Encryption will be added here.
 */

export interface PartyInfo {
  name: string;
  currency: Currency;
  /** Value of one unit of each foreign currency in the party's currency. */
  rates: Record<string, string>;
  rounding: RoundingMode;
}

export interface MemberInfo {
  name: string;
  /** Position in the colour palette, also used to order people. */
  colour: number;
  /** No longer in the party, but still named in past expenses. */
  removed?: boolean;
}

export interface SavedSettlement extends Settlement {
  date: string;
  created: number;
  notes?: string;
  /** What changed hands, if it was not in the party's currency. */
  foreign?: { amount: number; currency: Currency; rate: string };
}

export type Entry = { type: 'expense'; expense: SavedExpense } | { type: 'settlement'; settlement: SavedSettlement };

export const encode = (value: PartyInfo | MemberInfo | Entry): string => JSON.stringify({ v: 1, ...value });

export function decodeParty(payload: string): PartyInfo {
  const value = open(payload);
  const { currency, rounding } = value;
  check(isText(value.name) && isCurrency(currency) && isObject(value.rates ?? {}));
  check(Object.entries(value.rates ?? {}).every(([code, rate]) => /^[A-Z]{3}$/.test(code) && isText(rate)));
  check(rounding === 'off' || rounding === 'per-expense' || rounding === 'suggested-payments');
  return { name: value.name, currency, rounding, rates: (value.rates ?? {}) as Record<string, string> };
}

export function decodeMember(payload: string): MemberInfo {
  const value = open(payload);
  check(isText(value.name) && isCount(value.colour));
  return { name: value.name, colour: value.colour, ...(value.removed === true && { removed: true }) };
}

export function decodeEntry(id: string, payload: string, partyCurrency: Currency): Entry {
  const value = open(payload);
  if (value.type === 'expense') {
    const expense = value.expense as SavedExpense;
    check(isObject(expense) && expense.id === id && isCurrency(expense.currency));
    check(isText(expense.title) && isText(expense.notes) && isDate(expense.date) && isCount(expense.created));
    check(isList(expense.payers, isMemberAmount) && isSplit(expense.split));
    check(expense.rate === undefined || isText(expense.rate));
    breakDownExpense(expense, partyCurrency, 'off'); // throws if the numbers do not work
    return { type: 'expense', expense };
  }
  check(value.type === 'settlement');
  const settlement = value.settlement as SavedSettlement;
  check(isObject(settlement) && settlement.id === id && isDate(settlement.date) && isCount(settlement.created));
  const { payment, notes, foreign } = settlement;
  check(notes === undefined || isText(notes));
  check(payment === null || (isObject(payment) && isText(payment.from) && isText(payment.to)));
  check(isList(settlement.clears, (d) => isObject(d) && isText(d.from) && isText(d.to) && isCount(d.amount)));
  if (foreign !== undefined) {
    check(payment !== null && isObject(foreign) && isCount(foreign.amount) && isCurrency(foreign.currency) && isText(foreign.rate));
    // The amount shown must be the amount counted.
    check(convert(foreign.amount, foreign.currency, partyCurrency, foreign.rate) === payment.amountPaid);
  }
  assertSettlement(settlement);
  return { type: 'settlement', settlement };
}

function open(payload: string): Record<string, unknown> {
  const value: unknown = JSON.parse(payload);
  check(isObject(value) && value.v === 1);
  return value;
}

function check(condition: boolean): asserts condition {
  if (!condition) throw new Error('This data cannot be read');
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= 5000;
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isDate = (value: unknown) => isText(value) && /^\d{4}-\d\d-\d\d$/.test(value);
const isList = (value: unknown, each: (item: unknown) => boolean) => Array.isArray(value) && value.every(each);
const isMember = (value: unknown): value is MemberId => isText(value);
const isMemberAmount = (value: unknown) => isObject(value) && isMember(value.member) && isCount(value.amount);
const isMemberShare = (value: unknown) => isObject(value) && isMember(value.member) && isCount(value.shares);

function isCurrency(value: unknown): value is Currency {
  if (!isObject(value) || !isText(value.code) || !/^[A-Z]{3}$/.test(value.code)) return false;
  minorPerMajor(value as unknown as Currency);
  return true;
}

function isSplit(value: unknown): boolean {
  if (!isObject(value)) return false;
  switch (value.method) {
    case 'equal': return isCount(value.subtotal) && isList(value.members, isMember);
    case 'amounts': return isList(value.amounts, isMemberAmount);
    case 'shares': return isCount(value.subtotal) && isList(value.shares, isMemberShare);
    case 'itemised':
      return isList(value.items, (item) =>
        isObject(item) && isText(item.name) && isCount(item.amount) && isList(item.sharedBy, isMemberShare));
    default: return false;
  }
}
