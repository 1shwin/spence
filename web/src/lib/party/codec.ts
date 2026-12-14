import type { SavedExpense } from '../form/draft';
import {
  assertSettlement, breakDownExpense, convert, minorPerMajor, type Currency, type MemberId, type RoundingMode, type Settlement,
} from '../money';

/**
 * The only place that reads and writes what is inside payloads, once the vault has
 * decrypted them. Anyone with the link can write anything, so all of it is checked.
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
  /** How to pay them, such as a UPI ID, in their own words. */
  pay?: string;
}

export interface SavedSettlement extends Settlement {
  date: string;
  created: number;
  notes?: string;
  /** What changed hands, if it was not in the party's currency. */
  foreign?: { amount: number; currency: Currency; rate: string };
}

export type Entry = { type: 'expense'; expense: SavedExpense } | { type: 'settlement'; settlement: SavedSettlement };

export const idOf = (entry: Entry): string => (entry.type === 'expense' ? entry.expense.id : entry.settlement.id);

export type Settings = PartyInfo & { retentionDays: number };

export type Action =
  /** `before` is what it was, if the change replaced it. What came after is in the next one, or current. */
  | { type: 'add' | 'edit' | 'delete' | 'restore'; record: string; before?: Entry }
  | { type: 'member-add' | 'member-remove' | 'member-return'; member: MemberId }
  | { type: 'member-rename' | 'member-pay'; member: MemberId; before: string; after: string }
  | { type: 'settings'; before: Partial<Settings>; after: Partial<Settings> }
  | { type: 'reset' | 'party-delete' | 'party-keep' };

/** One line of the activity log. */
export interface Activity { id: string; by: MemberId; at: number; action: Action }
type LogEntry = { type: 'activity'; activity: Activity };

export const encode = (value: PartyInfo | MemberInfo | Entry | LogEntry): string => JSON.stringify({ v: 1, ...value });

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
  check(value.pay === undefined || isText(value.pay));
  return { name: value.name, colour: value.colour, ...(value.removed === true && { removed: true }), ...(value.pay && { pay: value.pay }) };
}

export function decodeRecord(id: string, payload: string, partyCurrency: Currency): Entry | LogEntry {
  const value = open(payload);
  return value.type === 'activity' ? { type: 'activity', activity: readActivity(id, value.activity, partyCurrency) } : readEntry(id, value, partyCurrency);
}

export const decodeEntry = (id: string, payload: string, partyCurrency: Currency): Entry =>
  readEntry(id, open(payload), partyCurrency);

function readActivity(id: string, value: unknown, partyCurrency: Currency): Activity {
  check(isObject(value) && value.id === id && isText(value.by) && isCount(value.at) && isObject(value.action));
  const action = value.action;
  switch (action.type) {
    case 'add': case 'edit': case 'delete': case 'restore':
      check(isText(action.record));
      if (action.before !== undefined) {
        check(isObject(action.before));
        readEntry(action.record, action.before, partyCurrency);
      }
      break;
    case 'member-add': case 'member-remove': case 'member-return':
      check(isText(action.member));
      break;
    case 'member-rename': case 'member-pay':
      check(isText(action.member) && isText(action.before) && isText(action.after));
      break;
    case 'settings':
      for (const side of [action.before, action.after]) {
        check(isObject(side));
        const { name, currency, rates, rounding, retentionDays } = side;
        check((name === undefined || isText(name)) && (currency === undefined || isCurrency(currency)));
        check(rates === undefined || (isObject(rates) && Object.values(rates).every(isText)));
        check((rounding === undefined || isText(rounding)) && (retentionDays === undefined || isCount(retentionDays)));
      }
      break;
    default: check(action.type === 'reset' || action.type === 'party-delete' || action.type === 'party-keep');
  }
  return value as unknown as Activity;
}

function readEntry(id: string, value: Record<string, unknown>, partyCurrency: Currency): Entry {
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
  check(isList(settlement.clears, (d) => isObject(d) && isText(d.from) && isText(d.to) && isCount(d.amount) && (d.moved === undefined || d.moved === true)));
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
