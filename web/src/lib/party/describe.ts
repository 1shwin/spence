import { formatMoney } from '../form/amount';
import type { SavedExpense } from '../form/draft';
import type { PaymentDraft } from '../form/payment';
import { breakDownExpense, calculateBill, type Currency, type MemberId, type RoundingMode } from '../money';
import type { PartyInfo, SavedSettlement } from './codec';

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

type NameOf = (member: MemberId) => string;

/** Every field of an expense as text, for comparing two versions. */
export function expenseFields(expense: SavedExpense, info: PartyInfo, nameOf: NameOf): Record<string, string> {
  const amount = (value: number) => formatMoney(value, expense.currency);
  const { split } = expense;
  return {
    Title: expense.title || 'None',
    Total: amount(calculateBill(expense).total),
    'Exchange rate': expense.rate ?? 'None',
    Items: split.method === 'itemised' ? split.items.map((item) => `${item.name || 'Item'} ${amount(item.amount)}`).join(', ') : 'None',
    Discount: percentOrAmount(expense.discount, expense.currency),
    Tax: percentOrAmount(expense.tax, expense.currency),
    'Paid by': expense.payers.map((payer) => `${nameOf(payer.member)} ${amount(payer.amount)}`).join(', '),
    Shares: [...sharesOf(expense, info.currency, info.rounding)].map(([id, share]) => `${nameOf(id)} ${amount(share)}`).sort().join(', '),
    Date: expense.date,
    Note: expense.notes || 'None',
  };
}

export const paymentFields = (payment: PaymentDraft, nameOf: NameOf): Record<string, string> => ({
  Amount: `${payment.amount} ${payment.currency.code}`,
  'Exchange rate': payment.rate || 'None',
  'Paid by': payment.from && nameOf(payment.from),
  'Paid to': payment.to && nameOf(payment.to),
  Date: payment.date,
  Note: payment.notes.trim() || 'None',
});

/** The fields that are not the same in two versions: label, mine, theirs. */
export const differencesBetween = (mine: Record<string, string>, theirs: Record<string, string>): string[][] =>
  Object.keys(mine).filter((key) => mine[key] !== theirs[key]).map((key) => [key, mine[key]!, theirs[key]!]);

/** Such as "Today", "Yesterday", "Sunday", "6 December" or "6 Dec 2025". */
export function dayName(date: string, month: 'long' | 'short' = 'long'): string {
  const now = new Date();
  const day = new Date(`${date}T00:00`);
  const ago = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - day.getTime()) / 86_400_000);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago > 1 && ago < 7 && month === 'long') return day.toLocaleDateString(undefined, { weekday: 'long' });
  return day.toLocaleDateString(undefined, {
    day: 'numeric', month, ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}
export const shortDay = (date: string) => dayName(date, 'short');
/** The same, within a sentence. */
export const dayInText = (date: string) => dayName(date).replace(/^(Today|Yesterday)$/, (word) => word.toLowerCase());
