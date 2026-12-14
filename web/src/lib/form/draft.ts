import {
  allocateEvenly, breakDownExpense, calculateBill, MoneyError,
  type Adjustment, type Bill, type Currency, type Expense, type MemberId, type RoundingMode, type Split,
} from '../money';
import { amountText, parseAmount, validRate, type AmountError } from './amount';

/** An expense as it is stored in a party. */
export interface SavedExpense extends Expense {
  title: string;
  notes: string;
  /** YYYY-MM-DD */
  date: string;
  /** When it was added, for ordering. Milliseconds since 1970. */
  created: number;
}

export type Method = Split['method'];

/**
 * What is on the expense form. Amounts are the text a person typed; an empty
 * string means "calculate this". No function here changes a typed amount except
 * the one that sets it, and the two that a person has to choose by name:
 * `matchTotalToAmounts` and `scaleAmountsToTotal`.
 *
 * Fields for every split method are kept, so switching back restores them.
 */
export interface Draft {
  id: string;
  created: number;
  title: string;
  notes: string;
  date: string;
  currency: Currency;
  rate: string;
  method: Method;
  /** The bill before discount and tax. If empty, `fillSubtotal` works it out. */
  subtotal: string;
  /** The split method `subtotal` was carried over from, or null if it was typed. */
  subtotalFrom: Method | null;
  members: MemberId[];
  amounts: Record<MemberId, string>;
  shares: Record<MemberId, number>;
  items: DraftItem[];
  discount: DraftAdjustment | null;
  tax: DraftAdjustment | null;
  payers: { member: MemberId; amount: string }[];
}

export interface DraftItem {
  name: string;
  amount: string;
  sharedBy: { member: MemberId; shares: number }[];
}

export type DraftAdjustment = { type: 'amount' | 'percent'; text: string };

export type Issue =
  | { code: 'no-amount' }
  | { code: 'bad-amount'; field: string; reason: AmountError }
  | { code: 'nobody' }
  | { code: 'item-nobody'; item: number }
  | { code: 'item-no-amount'; item: number }
  /** Positive when some of the bill is not assigned, negative when too much is. */
  | { code: 'unassigned'; amount: number }
  | { code: 'unpaid'; amount: number }
  | { code: 'no-rate' }
  | { code: 'invalid'; message: string };

export interface Evaluation {
  issues: Issue[];
  bill: Bill | null;
  /** Includes calculated amounts, before discount and tax. */
  split: Split | null;
  /** What each person bears, in the expense's currency. Empty until the split is valid. */
  shares: Map<MemberId, number>;
  paid: Map<MemberId, number>;
  /** Ready to save, or null if there are issues. Holds exactly what is shown. */
  expense: SavedExpense | null;
}

export function newDraft(init: {
  id: string; created: number; date: string; currency: Currency; payer: MemberId; members: MemberId[];
}): Draft {
  return {
    id: init.id, created: init.created, title: '', notes: '', date: init.date,
    currency: init.currency, rate: '', method: 'equal', subtotal: '', subtotalFrom: null,
    members: [...init.members], amounts: {}, shares: {}, items: [], discount: null, tax: null,
    payers: [{ member: init.payer, amount: '' }],
  };
}

/** Opens a saved expense. Everything counts as typed, except a lone payer's amount. */
export function editDraft(expense: SavedExpense): Draft {
  const { split, currency } = expense;
  const text = (amount: number) => amountText(amount, currency);
  const adjustment = (saved: Adjustment | undefined): DraftAdjustment | null =>
    !saved ? null
      : saved.type === 'percent' ? { type: 'percent', text: saved.percent }
        : { type: 'amount', text: text(saved.amount) };
  const draft: Draft = {
    ...newDraft({
      id: expense.id, created: expense.created, date: expense.date, currency, payer: '', members: [],
    }),
    title: expense.title,
    notes: expense.notes,
    rate: expense.rate ?? '',
    method: split.method,
    discount: adjustment(expense.discount),
    tax: adjustment(expense.tax),
    payers: expense.payers.map(({ member, amount }) => ({
      member,
      amount: expense.payers.length === 1 ? '' : text(amount),
    })),
  };
  switch (split.method) {
    case 'equal':
      return { ...draft, subtotal: text(split.subtotal), members: [...split.members] };
    case 'amounts':
      return {
        ...draft,
        subtotal: text(split.amounts.reduce((sum, entry) => sum + entry.amount, 0)),
        members: split.amounts.map((entry) => entry.member),
        amounts: Object.fromEntries(split.amounts.map((entry) => [entry.member, text(entry.amount)])),
      };
    case 'shares':
      return {
        ...draft,
        subtotal: text(split.subtotal),
        members: split.shares.map((entry) => entry.member),
        shares: Object.fromEntries(split.shares.map((entry) => [entry.member, entry.shares])),
      };
    case 'itemised':
      return {
        ...draft,
        members: [...new Set(split.items.flatMap((item) => item.sharedBy.map((s) => s.member)))],
        items: split.items.map((item) => ({
          name: item.name,
          amount: text(item.amount),
          sharedBy: item.sharedBy.map((share) => ({ ...share })),
        })),
      };
  }
}

/** Copies an expense into a new one. `rate` is the party's current rate, if needed. */
export function duplicateDraft(
  expense: SavedExpense,
  init: { id: string; created: number; date: string; rate: string | undefined },
): Draft {
  const draft = editDraft(expense);
  return { ...draft, ...init, rate: expense.rate === undefined ? '' : (init.rate ?? expense.rate) };
}

export function setSubtotal(draft: Draft, subtotal: string): Draft {
  return { ...draft, subtotal, subtotalFrom: null };
}

/** Adds or removes someone. A typed amount stays with them in case they come back. */
export function toggleMember(draft: Draft, member: MemberId): Draft {
  const members = draft.members.includes(member)
    ? draft.members.filter((id) => id !== member)
    : [...draft.members, member];
  return { ...draft, members };
}

export function setAmount(draft: Draft, member: MemberId, amount: string): Draft {
  return { ...draft, amounts: { ...draft.amounts, [member]: amount } };
}

export function setShares(draft: Draft, member: MemberId, shares: number): Draft {
  return { ...draft, shares: { ...draft.shares, [member]: shares } };
}

/** Replaces all payers with one, whose amount follows the total. */
export function setPayer(draft: Draft, member: MemberId): Draft {
  return { ...draft, payers: [{ member, amount: '' }] };
}

/** Adds or removes one of several payers. The last one cannot be removed. */
export function togglePayer(draft: Draft, member: MemberId): Draft {
  const others = draft.payers.filter((payer) => payer.member !== member);
  if (others.length === draft.payers.length) {
    return { ...draft, payers: [...others, { member, amount: '' }] };
  }
  return others.length ? { ...draft, payers: others } : draft;
}

export function setPaid(draft: Draft, member: MemberId, amount: string): Draft {
  return {
    ...draft,
    payers: draft.payers.map((payer) => (payer.member === member ? { member, amount } : payer)),
  };
}

/**
 * Changes how the bill is split. The bill before discount and tax carries over, so
 * tax is never charged on top of a total that already includes it.
 */
export function setMethod(draft: Draft, method: Method): Draft {
  if (method === draft.method) return draft;
  // Items add up on their own, and so does a split that the figure came from.
  if (draft.subtotalFrom && (method === 'itemised' || method === draft.subtotalFrom)) {
    return { ...draft, method, subtotal: '', subtotalFrom: null };
  }
  const sum = method === 'itemised' || (draft.subtotal && !draft.subtotalFrom) ? null : splitTotal(draft);
  return sum ? { ...draft, method, subtotal: amountText(sum, draft.currency), subtotalFrom: draft.method } : { ...draft, method };
}

export const blankItem = (): DraftItem => ({ name: '', amount: '', sharedBy: [] });
const isBlank = (item: DraftItem) => !item.name.trim() && !item.amount.trim() && !item.sharedBy.length;

/** What the typed item amounts add up to, leaving out any that cannot be read. */
export function itemsTotal(draft: Draft): number {
  return draft.items.reduce((sum, item) => {
    const amount = parseAmount(item.amount, draft.currency);
    return sum + ('value' in amount ? amount.value : 0);
  }, 0);
}

/** What the split adds up to, or null unless every amount in it is typed. */
function splitTotal(draft: Draft): number | null {
  if (draft.method === 'amounts') return addUp(draft.members.map((member) => draft.amounts[member] ?? ''), draft.currency);
  if (draft.method !== 'itemised') return null;
  return addUp(draft.items.filter((item) => !isBlank(item)).map((item) => item.amount), draft.currency);
}

/** Adds up typed amounts, or returns null if there are none or one is missing. */
function addUp(texts: string[], currency: Currency): number | null {
  let sum = 0;
  for (const text of texts) {
    const amount = parseAmount(text, currency);
    if (!('value' in amount)) return null;
    sum += amount.value;
  }
  return texts.length ? sum : null;
}

/**
 * Works out the subtotal if nobody typed it, from what each person paid or from the
 * split. If both are complete but disagree, it stays empty. A typed one is returned as it is.
 */
export function fillSubtotal(draft: Draft): Draft {
  if (draft.subtotal.trim() && !draft.subtotalFrom) return draft;
  const fill = (amount: number) => ({ ...draft, subtotal: amountText(amount, draft.currency) });
  const split = splitTotal(draft);
  // A lone payer's amount follows the total, so it says nothing about it.
  const paid = draft.payers.length > 1 ? addUp(draft.payers.map((payer) => payer.amount), draft.currency) : null;
  const totalOf = paid && billTotals(draft);
  if (!totalOf) return split === null ? draft : fill(split);
  if (split !== null) {
    const total = totalOf(split);
    if (total === paid) return fill(split);
    // More items may still be added, but amounts are already complete.
    if (draft.method !== 'itemised' || total > paid) return { ...draft, subtotal: '' };
  }
  const subtotal = subtotalFor(paid, totalOf);
  return subtotal === null ? draft : fill(subtotal);
}

/** Gives the total after discount and tax for a subtotal, or null if those cannot be read. */
function billTotals(draft: Draft): ((subtotal: number) => number) | null {
  const issues: Issue[] = [];
  const read: Read = (text, field) => {
    const amount = parseAmount(text, draft.currency);
    if ('value' in amount) return amount.value;
    issues.push({ code: 'bad-amount', field, reason: amount.error });
    return null;
  };
  const discount = readAdjustment(draft.discount, 'discount', read, issues);
  const tax = readAdjustment(draft.tax, 'tax', read, issues);
  if (issues.length) return null;
  return (subtotal) => {
    try {
      return calculateBill({
        split: { method: 'equal', subtotal, members: [''] }, ...(discount && { discount }), ...(tax && { tax }),
      }).total;
    } catch (error) {
      if (error instanceof MoneyError) return -1; // less than a fixed discount
      throw error;
    }
  };
}

/** Finds the subtotal that comes to `total`. With a percentage there may be none, or several. */
function subtotalFor(total: number, totalOf: (subtotal: number) => number): number | null {
  let [low, high] = [0, 1e13];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (totalOf(middle) < total) low = middle + 1;
    else high = middle;
  }
  // Of several, a round number is the likeliest to be on the bill.
  return [100, 10, 1].map((unit) => Math.ceil(low / unit) * unit).find((subtotal) => totalOf(subtotal) === total) ?? null;
}

/** If the bill's amount is known and one item has no amount, that item takes the rest. */
export function restForItem(draft: Draft): { item: number; amount: number } | null {
  const total = parseAmount(draft.subtotal, draft.currency);
  const empty = draft.items.flatMap((item, index) => (!isBlank(item) && !item.amount.trim() ? [index] : []));
  if (!('value' in total) || empty.length !== 1) return null;
  const amount = total.value - itemsTotal(draft);
  return amount > 0 ? { item: empty[0]!, amount } : null;
}

export function setItem(draft: Draft, index: number, change: Partial<DraftItem>): Draft {
  return { ...draft, items: draft.items.map((item, i) => (i === index ? { ...item, ...change } : item)) };
}

export function removeItem(draft: Draft, index: number): Draft {
  return { ...draft, items: draft.items.filter((_, i) => i !== index) };
}

/** Adds or removes someone from an item. Nobody else is added in their place. */
export function toggleItemMember(draft: Draft, index: number, member: MemberId): Draft {
  const { sharedBy } = draft.items[index]!;
  return setItem(draft, index, {
    sharedBy: sharedBy.some((share) => share.member === member)
      ? sharedBy.filter((share) => share.member !== member)
      : [...sharedBy, { member, shares: 1 }],
  });
}

/** Switches between a percentage and an amount. The typed text is never converted. */
export function setAdjustment(draft: Draft, kind: 'discount' | 'tax', change: Partial<DraftAdjustment> | null): Draft {
  return { ...draft, [kind]: change && { ...(draft[kind] ?? { type: 'percent', text: '' }), ...change } };
}

/** Changes the currency without touching any digits. `rate` is the party's rate for it. */
export function setCurrency<T extends { currency: Currency; rate: string }>(draft: T, currency: Currency, rate: string | undefined): T {
  if (currency.code === draft.currency.code) return draft;
  return { ...draft, currency, rate: rate ?? '' };
}

/** Makes the total equal to the typed amounts. Only for when every amount is typed. */
export function matchTotalToAmounts(draft: Draft): Draft {
  const typed = typedAmounts(draft);
  if (!typed) return draft;
  const sum = [...typed.values()].reduce((total, amount) => total + amount, 0);
  return setSubtotal(draft, amountText(sum, draft.currency));
}

/** Scales typed amounts to fit the total. Show the result before applying it. */
export function scaleAmountsToTotal(draft: Draft): Draft {
  const typed = typedAmounts(draft);
  const total = parseAmount(draft.subtotal, draft.currency);
  if (!typed || !('value' in total) || ![...typed.values()].some((amount) => amount > 0)) return draft;
  const { shares } = breakDownExpense(
    {
      id: '', currency: draft.currency,
      split: {
        method: 'shares', subtotal: total.value,
        shares: [...typed].map(([member, shares]) => ({ member, shares })),
      },
      payers: [{ member: draft.members[0]!, amount: total.value }],
    },
    draft.currency, 'off',
  );
  const amounts = { ...draft.amounts };
  for (const [member, amount] of shares) amounts[member] = amountText(amount, draft.currency);
  return { ...draft, amounts };
}

function typedAmounts(draft: Draft): Map<MemberId, number> | null {
  const result = new Map<MemberId, number>();
  for (const member of draft.members) {
    const parsed = parseAmount(draft.amounts[member] ?? '', draft.currency);
    if (!('value' in parsed)) return null;
    result.set(member, parsed.value);
  }
  return result.size ? result : null;
}

/** Works out everything the form shows, and the expense that would be saved. */
export function evaluate(form: Draft, partyCurrency: Currency, rounding: RoundingMode = 'off'): Evaluation {
  const draft = fillSubtotal(form);
  const issues: Issue[] = [];
  const result: Evaluation = { issues, bill: null, split: null, shares: new Map(), paid: new Map(), expense: null };

  /** Returns undefined for an empty field, and null after reporting a bad one. */
  function read(text: string, field: string): number | undefined | null {
    if (!text.trim()) return undefined;
    const parsed = parseAmount(text, draft.currency);
    if ('value' in parsed) return parsed.value;
    issues.push({ code: 'bad-amount', field, reason: parsed.error });
    return null;
  }

  const split = readSplit(draft, read, issues);
  const discount = readAdjustment(draft.discount, 'discount', read, issues);
  const tax = readAdjustment(draft.tax, 'tax', read, issues);
  const foreign = draft.currency.code !== partyCurrency.code;
  if (foreign && !draft.rate) issues.push({ code: 'no-rate' });
  else if (foreign && !validRate(draft.rate)) {
    issues.push({ code: 'bad-amount', field: 'rate', reason: 'invalid' });
  }
  result.split = split;
  if (!split || issues.some((issue) => issue.code === 'bad-amount' && issue.field !== 'rate')) return result;

  const base = { split, ...(discount && { discount }), ...(tax && { tax }) };
  try {
    const bill = (result.bill = calculateBill(base));
    if (bill.subtotal === 0) {
      issues.push({ code: 'no-amount' });
      return result;
    }
    // Shares do not depend on who paid, so show them even while that is unfinished.
    result.shares = breakDownExpense(
      { ...base, id: draft.id, currency: draft.currency, payers: [{ member: '', amount: bill.total }] },
      draft.currency, foreign ? 'off' : rounding,
    ).shares;
    const paid = draft.payers.map((payer) => ({
      member: payer.member,
      // A lone payer always pays the whole bill.
      amount: draft.payers.length === 1 ? undefined : read(payer.amount, `paid:${payer.member}`),
    }));
    if (paid.some((payer) => payer.amount === null)) return result;
    const left = bill.total - paid.reduce((sum, payer) => sum + (payer.amount ?? 0), 0);
    const blank = paid.filter((payer) => payer.amount === undefined).map((payer) => payer.member);
    if (left < 0 || (left > 0 && !blank.length)) {
      issues.push({ code: 'unpaid', amount: left });
      return result;
    }
    const rest = blank.length ? allocateEvenly(left, blank) : new Map<MemberId, number>();
    const payers = paid.map(({ member, amount }) => ({ member, amount: amount ?? rest.get(member)! }));
    result.paid = new Map(payers.map((payer) => [payer.member, payer.amount]));

    const expense: SavedExpense = {
      id: draft.id, currency: draft.currency, ...(foreign && { rate: draft.rate }), ...base, payers,
      title: draft.title.trim(), notes: draft.notes.trim(), date: draft.date, created: draft.created,
    };
    if (!issues.length) {
      breakDownExpense(expense, partyCurrency, 'off'); // also checks the rate
      result.expense = expense;
    }
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
    issues.push({ code: 'invalid', message: error.message });
  }
  return result;
}

type Read = (text: string, field: string) => number | undefined | null;

function readSplit(draft: Draft, read: Read, issues: Issue[]): Split | null {
  if (draft.method === 'itemised') {
    // An untouched row at the end is not a mistake.
    const total = read(draft.subtotal, 'total');
    const rest = restForItem(draft);
    const items = draft.items.flatMap((item, index) => {
      if (isBlank(item)) return [];
      const amount = rest?.item === index ? rest.amount : read(item.amount, `item:${index}`);
      if (amount === undefined) issues.push({ code: 'item-no-amount', item: index });
      if (!item.sharedBy.some((share) => share.shares > 0)) issues.push({ code: 'item-nobody', item: index });
      return [{ name: item.name.trim(), amount: amount ?? 0, sharedBy: item.sharedBy }];
    });
    if (total === undefined && !items.length) issues.push({ code: 'no-amount' });
    const left = (total ?? 0) - items.reduce((sum, item) => sum + item.amount, 0);
    if (total != null && left !== 0) issues.push({ code: 'unassigned', amount: left });
    return issues.length ? null : { method: 'itemised', items };
  }

  const subtotal = read(draft.subtotal, 'total');
  if (!draft.members.length) issues.push({ code: 'nobody' });
  if (draft.method === 'amounts') {
    const entries = draft.members.map((member) => ({
      member, amount: read(draft.amounts[member] ?? '', `amount:${member}`),
    }));
    if (issues.length) return null;
    const blank = entries.filter((entry) => entry.amount === undefined).map((entry) => entry.member);
    if (subtotal === undefined && blank.length) {
      issues.push({ code: 'no-amount' });
      return null;
    }
    const typed = entries.reduce((sum, entry) => sum + (entry.amount ?? 0), 0);
    const left = (subtotal ?? typed) - typed;
    if (left < 0 || (left > 0 && !blank.length)) {
      issues.push({ code: 'unassigned', amount: left });
      return null;
    }
    const rest = blank.length ? allocateEvenly(left, blank) : new Map<MemberId, number>();
    return {
      method: 'amounts',
      amounts: entries.map(({ member, amount }) => ({ member, amount: amount ?? rest.get(member)! })),
    };
  }
  if (subtotal === undefined) issues.push({ code: 'no-amount' });
  if (issues.length || subtotal == null) return null;
  return draft.method === 'equal'
    ? { method: 'equal', subtotal, members: draft.members }
    : {
        method: 'shares', subtotal,
        shares: draft.members.map((member) => ({ member, shares: draft.shares[member] ?? 1 })),
      };
}

function readAdjustment(
  draft: DraftAdjustment | null, field: string, read: Read, issues: Issue[],
): Adjustment | null {
  if (!draft || !draft.text.trim()) return null;
  if (draft.type === 'percent') {
    const percent = draft.text.replace(/[\s%]/g, '');
    if (/^\d{1,3}(\.\d{1,4})?$/.test(percent)) return { type: 'percent', percent };
    issues.push({ code: 'bad-amount', field, reason: 'invalid' });
    return null;
  }
  const amount = read(draft.text, field);
  return amount == null ? null : { type: 'amount', amount };
}
