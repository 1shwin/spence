import { formatMoney } from '../form/amount';
import type { SavedExpense } from '../form/draft';
import { breakDownExpense, type Currency, type MemberId, type RoundingMode } from '../money';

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
