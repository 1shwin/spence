import { formatMoney } from '../form/amount';
import type { SavedExpense } from '../form/draft';
import { breakDownExpense, type Currency, type MemberId, type RoundingMode } from '../money';
import type { SavedSettlement } from './codec';

export const joinNames = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** Everyone who shares an expense. */
export function peopleIn({ split }: SavedExpense): MemberId[] {
  switch (split.method) {
    case 'equal': return split.members;
    case 'amounts': return split.amounts.map((entry) => entry.member);
    case 'shares': return split.shares.map((entry) => entry.member);
    case 'itemised': return [...new Set(split.items.flatMap((item) => item.sharedBy.map((share) => share.member)))];
  }
}

/** What each person bears, in the expense's own currency. */
export function sharesOf(expense: SavedExpense, party: Currency, rounding: RoundingMode): Map<MemberId, number> {
  const foreign = expense.currency.code !== party.code;
  return breakDownExpense(expense, expense.currency, foreign ? 'off' : rounding).shares;
}

export const percentOrAmount = (
  adjustment: SavedExpense['tax'], currency: Currency,
) => !adjustment ? 'None' : adjustment.type === 'percent' ? `${adjustment.percent}%` : formatMoney(adjustment.amount, currency);

/** What changed hands, in the currency it was paid in. */
export const paidText = ({ payment, foreign }: SavedSettlement, party: Currency) =>
  foreign ? formatMoney(foreign.amount, foreign.currency) : payment ? formatMoney(payment.amountPaid, party) : '';

/** The fields that are not the same in two versions: label, mine, theirs. */
export const differencesBetween = (mine: Record<string, string>, theirs: Record<string, string>): string[][] =>
  Object.keys(mine).filter((key) => mine[key] !== theirs[key]).map((key) => [key, mine[key]!, theirs[key]!]);

/** Such as "Today", "13 December" or "13 Dec 2025". */
export function dayName(date: string, month: 'long' | 'short' = 'long'): string {
  const now = new Date();
  const day = new Date(`${date}T00:00`);
  if (day.toDateString() === now.toDateString()) return 'Today';
  return day.toLocaleDateString(undefined, {
    day: 'numeric', month, ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}
export const shortDay = (date: string) => dayName(date, 'short');
