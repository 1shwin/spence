import { convert, type Currency, type MemberId } from '../money';
import type { SavedSettlement } from '../party/codec';
import { amountText, parseAmount, validRate, type AmountError } from './amount';

/** What is on the payment form. As on the expense form, the amount is the text a person typed. */
export interface PaymentDraft {
  id: string;
  created: number;
  date: string;
  notes: string;
  currency: Currency;
  rate: string;
  amount: string;
  from: MemberId | '';
  to: MemberId | '';
}

/** A finished form. The debts it clears are worked out when it is saved. */
export interface ReadyPayment extends Pick<SavedSettlement, 'id' | 'created' | 'date' | 'notes' | 'foreign'> {
  from: MemberId;
  to: MemberId;
  /** In the party's currency. */
  amount: number;
}

export interface PaymentEvaluation {
  amountError: AmountError | null;
  rateError: AmountError | null;
  /** In the party's currency, or null until it can be worked out. */
  amount: number | null;
  payment: ReadyPayment | null;
}

export const newPayment = (
  init: Pick<PaymentDraft, 'id' | 'created' | 'date' | 'currency' | 'from'>,
): PaymentDraft => ({ ...init, notes: '', rate: '', amount: '', to: '' });

export function editPayment(saved: SavedSettlement, partyCurrency: Currency): PaymentDraft {
  const { id, created, date, foreign, payment } = saved;
  const currency = foreign?.currency ?? partyCurrency;
  return {
    id, created, date, currency, notes: saved.notes ?? '', rate: foreign?.rate ?? '',
    amount: payment ? amountText(foreign?.amount ?? payment.amountPaid, currency) : '',
    from: payment?.from ?? '', to: payment?.to ?? '',
  };
}

/** Sets who paid or who was paid. If both would be the same person, they swap. */
export function setPerson(draft: PaymentDraft, role: 'from' | 'to', id: MemberId): PaymentDraft {
  const other = role === 'from' ? 'to' : 'from';
  const moved = draft[other] === id ? (draft[role] === id ? '' : draft[role]) : draft[other];
  return { ...draft, [role]: id, [other]: moved };
}

export function evaluatePayment(draft: PaymentDraft, partyCurrency: Currency): PaymentEvaluation {
  const result: PaymentEvaluation = { amountError: null, rateError: null, amount: null, payment: null };
  const foreign = draft.currency.code !== partyCurrency.code;
  if (foreign && draft.rate && !validRate(draft.rate)) result.rateError = 'invalid';
  if (!draft.amount.trim()) return result;
  const typed = parseAmount(draft.amount, draft.currency);
  if ('error' in typed) return { ...result, amountError: typed.error };
  if (foreign && (!draft.rate || result.rateError)) return result;

  try {
    result.amount = foreign ? convert(typed.value, draft.currency, partyCurrency, draft.rate) : typed.value;
  } catch {
    return { ...result, amountError: 'invalid' }; // too large
  }
  const { id, created, date, from, to } = draft;
  if (result.amount > 0 && from && to && from !== to && date) {
    result.payment = {
      id, created, date, from, to, amount: result.amount, notes: draft.notes.trim(),
      ...(foreign && { foreign: { amount: typed.value, currency: draft.currency, rate: draft.rate } }),
    };
  }
  return result;
}
