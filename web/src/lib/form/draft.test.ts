import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  blankItem, duplicateDraft, editDraft, evaluate, fillSubtotal, matchTotalToAmounts, newDraft, setAdjustment, setItem, toggleItemMember, scaleAmountsToTotal, setAmount, setCurrency,
  setMethod, setPaid, setPayer, setShares, setSubtotal, toggleMember, togglePayer, type Draft, type SavedExpense,
} from './draft';

const INR = { code: 'INR', decimals: 2 };
const USD = { code: 'USD', decimals: 2 };
const JPY = { code: 'JPY', decimals: 0 };
const base = newDraft({ id: 'e', created: 1, date: '2026-12-13', currency: INR, payer: 'a', members: ['a', 'b', 'c'] });
const shares = (draft: Draft) => Object.fromEntries(evaluate(draft, INR).shares);
const issues = (draft: Draft) => evaluate(draft, INR).issues;

describe('changing the total', () => {
  it('recalculates equal shares and what a lone payer paid', () => {
    const draft = setSubtotal(setSubtotal(base, '300'), '600');
    expect(shares(draft)).toEqual({ a: 200_00, b: 200_00, c: 200_00 });
    expect(evaluate(draft, INR).expense?.payers).toEqual([{ member: 'a', amount: 600_00 }]);
  });

  it('keeps typed amounts and shares the rest between empty ones', () => {
    let draft = setAmount(setMethod(setSubtotal(base, '300'), 'amounts'), 'a', '50');
    expect(shares(draft)).toEqual({ a: 50_00, b: 125_00, c: 125_00 });
    draft = setSubtotal(draft, '400');
    expect(shares(draft)).toEqual({ a: 50_00, b: 175_00, c: 175_00 });
    expect(issues(setSubtotal(draft, '40'))).toEqual([{ code: 'unassigned', amount: -10_00 }]);
  });

  it('reports a difference when every amount is typed, and fixes it only when asked', () => {
    let draft = setMethod(setSubtotal(base, '300'), 'amounts');
    for (const id of ['a', 'b', 'c']) draft = setAmount(draft, id, '100');
    draft = setSubtotal(draft, '500');
    expect(issues(draft)).toEqual([{ code: 'unassigned', amount: 200_00 }]);
    expect(evaluate(draft, INR).expense).toBeNull();
    expect(matchTotalToAmounts(draft).subtotal).toBe('300');
    expect(shares(scaleAmountsToTotal(draft))).toEqual({ a: 166_67, b: 166_67, c: 166_66 });
  });
});

describe('people', () => {
  it('leaves a removed person\'s typed amount unassigned, and restores it', () => {
    let draft = setMethod(setSubtotal(base, '300'), 'amounts');
    for (const id of ['a', 'b', 'c']) draft = setAmount(draft, id, '100');
    const without = toggleMember(draft, 'c');
    expect(issues(without)).toEqual([{ code: 'unassigned', amount: 100_00 }]);
    expect(shares(toggleMember(without, 'c'))).toEqual({ a: 100_00, b: 100_00, c: 100_00 });
  });

  it('needs somebody in the split', () => {
    const empty = ['a', 'b', 'c'].reduce(toggleMember, setSubtotal(base, '300'));
    expect(issues(empty)).toEqual([{ code: 'nobody' }]);
  });

  it('does not change the split when the payer changes', () => {
    const draft = setSubtotal(base, '100');
    expect(shares(setPayer(draft, 'b'))).toEqual(shares(draft));
  });
});

describe('several payers', () => {
  it('lets one empty payment take the rest and never scales the others', () => {
    let draft = setPaid(togglePayer(setSubtotal(base, '300'), 'b'), 'b', '100');
    expect(Object.fromEntries(evaluate(draft, INR).paid)).toEqual({ a: 200_00, b: 100_00 });
    draft = setPaid(draft, 'a', '150');
    expect(issues(draft)).toEqual([{ code: 'unpaid', amount: 50_00 }]);
  });
});

describe('an amount nobody typed', () => {
  const total = (draft: Draft) => fillSubtotal(draft).subtotal;
  const paid = (draft: Draft, a: string, b: string) => setPaid(setPaid(togglePayer(draft, 'b'), 'a', a), 'b', b);
  const split = (draft: Draft, ...amounts: string[]) =>
    amounts.reduce((d, amount, i) => setAmount(d, 'abc'[i]!, amount), setMethod(draft, 'amounts'));
  const item = (amount: string) => ({ name: 'x', amount, sharedBy: [{ member: 'a', shares: 1 }] });

  it('follows the payments once all are typed', () => {
    expect(total(paid(base, '200', ''))).toBe('');
    const draft = paid(base, '200', '100');
    expect(total(draft)).toBe('300');
    expect(draft.subtotal).toBe('');
    expect(shares(draft)).toEqual({ a: 100_00, b: 100_00, c: 100_00 });
    expect(evaluate(draft, INR).expense?.payers).toEqual([{ member: 'a', amount: 200_00 }, { member: 'b', amount: 100_00 }]);
    expect(total(setPaid(draft, 'b', '250'))).toBe('450');
  });

  it('follows the split once all of it is typed', () => {
    expect(total(split(base, '100', '50'))).toBe('');
    expect(total(split(base, '100', '50', '30'))).toBe('180');
    expect(evaluate(split(base, '100', '50', '30'), INR).expense).not.toBeNull();
  });

  it('is filled in only if payments and split agree', () => {
    expect(total(paid(split(base, '100', '50', '30'), '80', '100'))).toBe('180');
    const apart = paid(split(base, '100', '50', '30'), '80', '90');
    expect(total(apart)).toBe('');
    expect(issues(apart)).toEqual([{ code: 'unpaid', amount: 10_00 }]);
    // The payments say what is left for those without an amount.
    expect(shares(paid(split(base, '100'), '80', '120'))).toEqual({ a: 100_00, b: 50_00, c: 50_00 });
  });

  it('never replaces a typed one', () => {
    const draft = paid(setSubtotal(base, '500'), '200', '100');
    expect(total(draft)).toBe('500');
    expect(issues(draft)).toEqual([{ code: 'unpaid', amount: 200_00 }]);
  });

  it('says what is left to itemise when the payments come first', () => {
    const draft = paid({ ...base, method: 'itemised', items: [item('300')] }, '250', '250');
    expect(total(draft)).toBe('500');
    expect(issues(draft)).toEqual([{ code: 'unassigned', amount: 200_00 }]);
    expect(evaluate({ ...draft, items: [item('300'), item('')] }, INR).expense?.split).toMatchObject({ items: [{ amount: 300_00 }, { amount: 200_00 }] });
    expect(issues({ ...draft, items: [item('600')] })).toEqual([{ code: 'unpaid', amount: 100_00 }]);
  });

  it('leaves out tax and adds back a discount, as payments include both', () => {
    const taxed = setAdjustment(paid(base, '110', '220'), 'tax', { text: '10' });
    expect(total(taxed)).toBe('300');
    expect(total(setAdjustment(taxed, 'tax', { type: 'amount' }))).toBe('320');
    expect(total(setAdjustment(paid(base, '100', '50'), 'discount', { text: '50' }))).toBe('300');
    // No bill comes to exactly 500 with 10% on top.
    expect(total(setAdjustment(paid(base, '250', '250'), 'tax', { text: '10' }))).toBe('');
    expect(total(setAdjustment(paid(base, '250', '250'), 'tax', { text: 'x' }))).toBe('');
  });

  it('matches any payments and adjustments that a real bill could have', () => {
    const percent = fc.integer({ min: 0, max: 99 }).map(String);
    fc.assert(fc.property(fc.integer({ min: 2, max: 1e9 }), percent, percent, (subtotal, discount, tax) => {
      const adjusted = setAdjustment(setAdjustment(base, 'discount', { text: discount }), 'tax', { text: tax });
      const bill = evaluate(setSubtotal(adjusted, (subtotal / 100).toFixed(2)), INR).bill!;
      fc.pre(bill.total > 0);
      const draft = paid(adjusted, (bill.total / 100).toFixed(2), '0');
      expect(evaluate(draft, INR).bill?.total).toBe(bill.total);
    }));
  });

  it('stays when the split method changes, and goes back to following', () => {
    const typed = split(base, '100', '50', '30');
    const equal = setMethod(typed, 'equal');
    expect(shares(equal)).toEqual({ a: 60_00, b: 60_00, c: 60_00 });
    expect(setMethod(equal, 'amounts')).toEqual(typed);
    expect(total(paid(equal, '100', '140'))).toBe('240');
    expect(setMethod(equal, 'itemised').subtotal).toBe('');
  });
});

describe('split method', () => {
  it('does not charge tax twice when leaving an itemised bill', () => {
    const itemised: Draft = {
      ...base, method: 'itemised', tax: { type: 'percent', text: '10' },
      items: [{ name: 'Thali', amount: '200', sharedBy: [{ member: 'a', shares: 1 }] }],
    };
    expect(evaluate(itemised, INR).bill?.total).toBe(220_00);
    const equal = setMethod(itemised, 'equal');
    expect(evaluate(equal, INR).bill?.total).toBe(220_00);

    // Going back, changing an item and returning must not use the old figure.
    const back = setMethod(equal, 'itemised');
    const changed = { ...back, items: [{ ...back.items[0]!, amount: '300' }] };
    expect(evaluate(setMethod(changed, 'equal'), INR).bill?.total).toBe(330_00);
  });

  it('restores what was there when switching back', () => {
    const amounts = setAmount(setMethod(setSubtotal(base, '300'), 'amounts'), 'a', '50');
    expect(setMethod(setMethod(amounts, 'shares'), 'amounts')).toEqual(amounts);
  });
});

describe('itemised bills', () => {
  const bill: Draft = { ...base, method: 'itemised', items: [blankItem()] };

  it('needs an amount and at least one person for each item', () => {
    expect(issues(bill)).toEqual([{ code: 'no-amount' }]);
    const named = setItem(bill, 0, { name: 'Naan' });
    expect(issues(named)).toEqual([{ code: 'item-no-amount', item: 0 }, { code: 'item-nobody', item: 0 }]);
    const shared = toggleItemMember(setItem(named, 0, { amount: '90' }), 0, 'b');
    expect(shares(shared)).toEqual({ b: 90_00 });
    expect(issues(toggleItemMember(shared, 0, 'b'))).toEqual([{ code: 'item-nobody', item: 0 }]);
  });

  it('accepts a typed amount, which the items have to match', () => {
    const item = (amount: string) => ({ name: 'x', amount, sharedBy: [{ member: 'a', shares: 1 }] });
    const typed = setSubtotal(bill, '400');
    expect(issues(typed)).toEqual([{ code: 'unassigned', amount: 400_00 }]);
    expect(issues({ ...typed, items: [item('300')] })).toEqual([{ code: 'unassigned', amount: 100_00 }]);
    expect(issues({ ...typed, items: [item('300'), item('150')] })).toEqual([{ code: 'unassigned', amount: -50_00 }]);
    expect(shares({ ...typed, items: [item('300'), item('100')] })).toEqual({ a: 400_00 });
  });

  it('gives the rest of a typed amount to one item without an amount', () => {
    const item = (amount: string) => ({ name: 'x', amount, sharedBy: [{ member: 'a', shares: 1 }] });
    const typed = setSubtotal(bill, '400');
    const draft = { ...typed, items: [item('300'), item('')] };
    expect(evaluate(draft, INR).expense?.split).toMatchObject({ items: [{ amount: 300_00 }, { amount: 100_00 }] });
    expect(draft.items[1]!.amount).toBe('');
    expect(issues({ ...typed, items: [item(''), item('')] }).map((issue) => issue.code))
      .toEqual(['item-no-amount', 'item-no-amount', 'unassigned']);
    expect(evaluate({ ...typed, items: [item('400'), item('')] }, INR).expense).toBeNull();
  });

  it('keeps a typed amount when changing to items, but not one that came from them', () => {
    expect(setMethod(setSubtotal(base, '400'), 'itemised').subtotal).toBe('400');
    const items = [{ name: 'x', amount: '90', sharedBy: [{ member: 'a', shares: 1 }] }];
    const equal = setMethod({ ...bill, items }, 'equal');
    expect(equal.subtotal).toBe('90');
    expect(setMethod(equal, 'itemised').subtotal).toBe('');
  });

  it('ignores an untouched row', () => {
    const item = { name: '', amount: '90', sharedBy: [{ member: 'a', shares: 1 }] };
    const draft = { ...bill, items: [item, blankItem()] };
    expect(evaluate(draft, INR).expense?.split).toMatchObject({ items: [{ amount: 90_00 }] });
  });

  it('never turns a percentage into an amount', () => {
    const draft = setAdjustment(setSubtotal(base, '300'), 'tax', { text: '10' });
    expect(evaluate(draft, INR).bill).toMatchObject({ tax: 30_00, total: 330_00 });
    expect(evaluate(setAdjustment(draft, 'tax', { type: 'amount' }), INR).bill).toMatchObject({ tax: 10_00 });
  });
});

it('still shows shares while the payments are unfinished', () => {
  const draft = setPaid(togglePayer(setPaid(togglePayer(setSubtotal(base, '300'), 'b'), 'b', '10'), 'c'), 'c', '5');
  expect(shares(setPaid(draft, 'a', '1'))).toEqual({ a: 100_00, b: 100_00, c: 100_00 });
});

it('shows rounded shares when the party rounds each expense', () => {
  expect(Object.fromEntries(evaluate(setSubtotal(base, '100'), INR, 'per-expense').shares)).toEqual({ a: 33_00, b: 33_00, c: 33_00 });
});

describe('currency', () => {
  it('keeps the digits and asks for a rate', () => {
    const draft = setCurrency(setSubtotal(base, '12.50'), USD, undefined);
    expect(draft.subtotal).toBe('12.50');
    expect(issues(draft)).toEqual([{ code: 'no-rate' }]);
    expect(issues({ ...draft, rate: '0' })).toEqual([{ code: 'bad-amount', field: 'rate', reason: 'invalid' }]);
    expect(evaluate({ ...draft, rate: '83.25' }, INR).expense?.rate).toBe('83.25');
  });
  it('asks for a corrected amount if the decimals do not fit', () => {
    const draft = setCurrency(setSubtotal(base, '12.50'), JPY, '0.55');
    expect(issues(draft)).toEqual([{ code: 'bad-amount', field: 'total', reason: 'decimals' }]);
  });
});

describe('saved expenses', () => {
  const id = fc.constantFrom('a', 'b', 'c', 'd');
  const ids = fc.uniqueArray(id, { minLength: 1 });
  const amount = fc.integer({ min: 1, max: 1e8 });
  const entries = <T>(value: fc.Arbitrary<T>) => ids.chain((list) => fc.tuple(...list.map((member) => value.map((v) => [member, v] as const))));
  const adjustment = fc.option(fc.oneof(
    fc.constantFrom('5', '12.5', '18').map((percent) => ({ type: 'percent' as const, percent })),
    fc.constant({ type: 'amount' as const, amount: 1 }),
  ), { nil: undefined });
  const split = fc.oneof(
    fc.record({ method: fc.constant('equal' as const), subtotal: amount, members: ids }),
    entries(amount).map((list) => ({ method: 'amounts' as const, amounts: list.map(([member, amount]) => ({ member, amount })) })),
    fc.tuple(amount, entries(fc.integer({ min: 1, max: 5 }))).map(([subtotal, list]) => ({
      method: 'shares' as const, subtotal, shares: list.map(([member, shares]) => ({ member, shares })),
    })),
    fc.array(fc.tuple(amount, entries(fc.integer({ min: 1, max: 3 }))), { minLength: 1, maxLength: 4 }).map((items) => ({
      method: 'itemised' as const,
      items: items.map(([amount, list], i) => ({ name: `Item ${i}`, amount, sharedBy: list.map(([member, shares]) => ({ member, shares })) })),
    })),
  );
  const saved = fc.record({ split, discount: adjustment, tax: adjustment, payers: ids, foreign: fc.boolean() })
    .map(({ split, discount, tax, payers, foreign }): SavedExpense => {
      const draft = evaluate({
        ...editDraft({
          id: 'e', created: 5, title: 'T', notes: 'N', date: '2026-01-02', currency: foreign ? USD : INR,
          ...(foreign && { rate: '83.25' }), split, payers: [{ member: 'a', amount: 0 }],
          ...(discount && { discount }), ...(tax && { tax }),
        }),
        payers: payers.map((member) => ({ member, amount: '' })),
      }, INR);
      return draft.expense!;
    });

  it('are identical after opening and saving without changes', () => {
    fc.assert(fc.property(saved, (expense) => {
      expect(evaluate(editDraft(expense), INR).expense).toEqual(expense);
    }));
  });

  it('keep every typed number through any other change', () => {
    const numbers = (d: Draft) => JSON.stringify([d.amounts, d.items, d.discount, d.tax, d.rate]);
    const change = fc.oneof(
      id.map((m) => (d: Draft) => toggleMember(d, m)),
      fc.constantFrom('equal', 'amounts', 'shares', 'itemised').map((m) => (d: Draft) => setMethod(d, m as Draft['method'])),
      fc.constantFrom('1', '250.75', '').map((t) => (d: Draft) => setSubtotal(d, t)),
      id.map((m) => (d: Draft) => setPayer(d, m)),
      id.map((m) => (d: Draft) => togglePayer(d, m)),
    );
    fc.assert(fc.property(saved, fc.array(change, { maxLength: 8 }), (expense, changes) => {
      const start = editDraft(expense);
      const end = changes.reduce((draft, apply) => apply(draft), start);
      expect(numbers(end)).toBe(numbers(start));
      const { expense: result, shares, bill } = evaluate(end, INR);
      if (result) expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(bill!.total);
    }));
  });

  it('keep their own rate and people when edited, but take today\'s rate when duplicated', () => {
    const draft = { ...setCurrency(setSubtotal(base, '10'), USD, '83.25'), members: ['a', 'b'] };
    const expense = evaluate(draft, INR).expense!;
    expect(editDraft(expense)).toMatchObject({ rate: '83.25', members: ['a', 'b'] });
    const copy = duplicateDraft(expense, { id: 'f', created: 9, date: '2027-01-01', rate: '84.10' });
    expect(copy).toMatchObject({ id: 'f', rate: '84.10', date: '2027-01-01', subtotal: '10' });
  });
});

it('supports unequal shares', () => {
  expect(shares(setShares(setMethod(setSubtotal(base, '400'), 'shares'), 'a', 2))).toEqual({ a: 200_00, b: 100_00, c: 100_00 });
});
