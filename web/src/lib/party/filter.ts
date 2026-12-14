import type { SavedExpense } from '../form/draft';
import type { MemberId } from '../money';
import type { SavedSettlement } from './codec';
import { peopleIn, shortDay } from './describe';

/** What to show in the history. Empty parts let everything through. */
export interface Filter {
  kind: 'all' | 'expense' | 'payment';
  /** First and last day, both included. */
  from: string;
  to: string;
  /** Any of these people paid. */
  paidBy: MemberId[];
  /** Any of these people shared the expense, or received the payment. */
  sharedBy: MemberId[];
}

export const everything: Filter = { kind: 'all', from: '', to: '', paidBy: [], sharedBy: [] };

/** Whether the parts other than the kind let something through. */
function allows({ from, to, paidBy, sharedBy }: Filter, date: string, payers: MemberId[], others: MemberId[]): boolean {
  const any = (wanted: MemberId[], present: MemberId[]) => !wanted.length || wanted.some((id) => present.includes(id));
  return (!from || date >= from) && (!to || date <= to) && any(paidBy, payers) && any(sharedBy, others);
}

export const allowsExpense = (filter: Filter, expense: SavedExpense) => filter.kind !== 'payment' &&
  allows(filter, expense.date, expense.payers.map((payer) => payer.member), peopleIn(expense));

export function allowsPayment(filter: Filter, { date, payment, clears }: SavedSettlement): boolean {
  const debts = payment ? [payment] : clears;
  return filter.kind !== 'expense' && allows(filter, date, debts.map((debt) => debt.from), debts.map((debt) => debt.to));
}

/** Sets the first or last day, moving the other if they would be the wrong way round. */
export function setDay(filter: Filter, end: 'from' | 'to', day: string): Filter {
  const next = { ...filter, [end]: day };
  return next.from && next.to && next.from > next.to ? { ...next, from: day, to: day } : next;
}

/** Such as "anyone", "you or Ben" or "4 people". */
export const anyOf = (ids: MemberId[], name: (id: MemberId) => string) =>
  !ids.length ? 'anyone' : ids.length > 3 ? `${ids.length} people` : ids.map(name).join(' or ');

export const daysText = ({ from, to }: Filter) =>
  !from && !to ? 'Any date' : !to ? `Since ${shortDay(from)}` : !from ? `Until ${shortDay(to)}`
    : from === to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`;

/** What the people who did not pay are called, which depends on what is shown. */
export const sharedText = ({ kind }: Filter) =>
  kind === 'expense' ? 'Shared by' : kind === 'payment' ? 'Paid to' : 'Shared by or paid to';

/** Each part in use as text, with what the filter is without it. */
export function partsOf(filter: Filter, name: (id: MemberId) => string): { text: string; without: Filter }[] {
  const { kind, from, to, paidBy, sharedBy } = filter;
  return [
    ...(kind === 'all' ? [] : [{ text: kind === 'expense' ? 'Expenses' : 'Payments', without: { ...filter, kind: 'all' as const } }]),
    ...(from || to ? [{ text: daysText(filter), without: { ...filter, from: '', to: '' } }] : []),
    ...(paidBy.length ? [{ text: `Paid by ${anyOf(paidBy, name)}`, without: { ...filter, paidBy: [] } }] : []),
    ...(sharedBy.length ? [{ text: `${sharedText(filter)} ${anyOf(sharedBy, name)}`, without: { ...filter, sharedBy: [] } }] : []),
  ];
}
