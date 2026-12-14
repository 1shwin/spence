import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertSettlement, balances, breakDownExpense, calculateDebts, clearsForPayment, expenseDebts, paymentRoutes, suggestPlan,
  type Debt, type Expense, type RoundingMode, type Settlement,
} from '.';

const INR = { code: 'INR', decimals: 2 };
const debt = (from: string, to: string, amount: number): Debt => ({ from, to, amount });
const owes = (from: string, to: string, amount: number): Expense => ({
  id: `${from}-${to}`,
  currency: INR,
  split: { method: 'equal', subtotal: amount, members: [from] },
  payers: [{ member: to, amount }],
});

describe('debts', () => {
  it('nets debts between two people and keeps their sources', () => {
    expect(calculateDebts([owes('a', 'b', 30), owes('b', 'a', 50)], [], INR, 'off')).toEqual([
      {
        from: 'b', to: 'a', amount: 20,
        sources: [
          { recordId: 'a-b', type: 'expense', amount: -30 },
          { recordId: 'b-a', type: 'expense', amount: 50 },
        ],
      },
    ]);
  });

  it('turns an over-cleared debt around when an expense is edited later', () => {
    const paid: Settlement = {
      id: 's1',
      payment: { from: 'a', to: 'b', amountPaid: 100, amountCleared: 100 },
      clears: [debt('a', 'b', 100)],
    };
    expect(calculateDebts([owes('a', 'b', 60)], [paid], INR, 'off')).toMatchObject([debt('b', 'a', 40)]);
  });

  it('rejects settlements whose cleared debts do not match the payment', () => {
    const payment = { from: 'a', to: 'c', amountPaid: 10, amountCleared: 10 };
    const valid = { id: 's', payment, clears: [debt('a', 'b', 10), debt('b', 'c', 10)] };
    expect(() => assertSettlement(valid)).not.toThrow();
    expect(() => assertSettlement({ ...valid, clears: [debt('a', 'b', 10)] })).toThrow('do not match');
  });
});

describe('plan', () => {
  it('collapses a chain into one payment and explains it', () => {
    expect(suggestPlan([debt('a', 'b', 10), debt('b', 'c', 10)], INR, 'off')).toEqual({
      loops: [],
      payments: [{
        from: 'a', to: 'c', amountPaid: 10, amountCleared: 10,
        clears: [debt('a', 'b', 10), debt('b', 'c', 10)],
        routes: [{ people: ['a', 'b', 'c'], amount: 10 }],
      }],
    });
  });

  it('swaps who pays whom when that takes fewer payments', () => {
    // a owes 30 and b owes 10, while c is owed 10 and d is owed 30.
    const debts = [debt('a', 'c', 10), debt('a', 'd', 20), debt('b', 'd', 10)];
    const { payments } = suggestPlan(debts, INR, 'off');
    expect(payments).toMatchObject([
      { from: 'a', to: 'd', amountCleared: 30, routes: [{ people: ['a', 'd'], amount: 20 }, { people: ['a', 'c'], amount: 10 }] },
      { from: 'b', to: 'c', amountCleared: 10, routes: [{ people: ['b', 'd'], amount: 10 }] },
    ]);
    // Once a has paid, b owes c instead of d.
    expect(payments[0]!.clears).toEqual([
      debt('a', 'c', 10), debt('a', 'd', 20), debt('b', 'd', 10), { ...debt('c', 'b', 10), moved: true },
    ]);
  });

  it('settles a large group quickly, with fewer payments than people', () => {
    const debts = Array.from({ length: 40 }, (_, i) => debt(`p${i}`, `p${(i * 7 + 3) % 40}`, 100 + i * 13)).filter((d) => d.from !== d.to);
    const started = performance.now();
    expect(suggestPlan(debts, INR, 'off').payments.length).toBeLessThan(40);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('cancels loops without a payment', () => {
    const plan = suggestPlan([debt('a', 'b', 10), debt('b', 'c', 10), debt('c', 'a', 10)], INR, 'off');
    expect(plan.payments).toEqual([]);
    expect(plan.loops).toHaveLength(1);
  });

  it('clears loops along with the last payment', () => {
    const debts = [debt('a', 'b', 10), debt('b', 'c', 10), debt('c', 'a', 10), debt('d', 'a', 5)];
    const { payments } = suggestPlan(debts, INR, 'off');
    expect(payments).toMatchObject([{ from: 'd', to: 'a', amountCleared: 5, clears: debts }]);
    expect(clearsForPayment(debts, 'd', 'a', 5)).toEqual(debts);
    expect(clearsForPayment(debts, 'd', 'a', 4)).toEqual([debt('d', 'a', 4)]);
    // The loop is not part of how the payment is explained.
    expect(paymentRoutes(payments[0]!)).toEqual([{ people: ['d', 'a'], amount: 5 }]);
  });

  it('rounds only the amount paid', () => {
    const { payments } = suggestPlan([debt('a', 'b', 33_50), debt('c', 'b', 33_49)], INR, 'suggested-payments');
    expect(payments).toMatchObject([
      { amountPaid: 34_00, amountCleared: 33_50 },
      { amountPaid: 33_00, amountCleared: 33_49 },
    ]);
  });
});

describe('payments of any size', () => {
  it('clears the direct debt, then chains, then leaves credit', () => {
    const debts = [debt('a', 'b', 10), debt('a', 'c', 5), debt('b', 'c', 10)];
    expect(clearsForPayment(debts, 'a', 'c', 3)).toEqual([debt('a', 'c', 3)]);
    expect(clearsForPayment(debts, 'a', 'c', 20)).toEqual([
      debt('a', 'b', 10), debt('a', 'c', 10), debt('b', 'c', 10),
    ]);
  });
});

describe('for any set of expenses', () => {
  const member = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f');
  const weights = fc.uniqueArray(
    fc.record({ member, shares: fc.integer({ min: 1, max: 9 }) }),
    { selector: (entry) => entry.member, minLength: 1 },
  );
  const payers = fc.uniqueArray(
    fc.record({ member, amount: fc.integer({ min: 1, max: 500_00 }) }),
    { selector: (entry) => entry.member, minLength: 1 },
  );
  const expense = fc.record({ id: fc.uuid(), payers, weights }).map(({ id, payers, weights }): Expense => ({
    id,
    currency: INR,
    payers,
    split: { method: 'shares', subtotal: total(payers.map((p) => p.amount)), shares: weights },
  }));
  const expenses = fc.uniqueArray(expense, { selector: (e) => e.id, minLength: 1, maxLength: 12 });
  const rounding = fc.constantFrom<RoundingMode>('off', 'per-expense', 'suggested-payments');

  it('debts match every share and credit exactly', () => {
    fc.assert(fc.property(expense, rounding, (expense, rounding) => {
      const { shares, credits } = breakDownExpense(expense, INR, rounding);
      expect(total(shares.values())).toBe(total(credits.values()));
      const net = balances(expenseDebts(expense, INR, rounding));
      for (const id of new Set([...shares.keys(), ...credits.keys()])) {
        expect(net.get(id) ?? 0).toBe((credits.get(id) ?? 0) - (shares.get(id) ?? 0));
      }
    }));
  });

  it('the plan has the fewest payments possible', () => {
    fc.assert(fc.property(expenses, (expenses) => {
      const debts = calculateDebts(expenses, [], INR, 'off');
      expect(suggestPlan(debts, INR, 'off').payments.length).toBe(fewest([...balances(debts).values()]));
    }));
  });

  it('paying in any order settles everything, without changing the other payments', () => {
    fc.assert(fc.property(expenses, rounding, fc.infiniteStream(fc.nat()), (expenses, rounding, order) => {
      const settlements: Settlement[] = [];
      const unpaid = calculateDebts(expenses, [], INR, rounding);
      const planNow = () => {
        const debts = calculateDebts(expenses, settlements, INR, rounding);
        return { debts, plan: suggestPlan(debts, INR, rounding, unpaid) };
      };
      let { debts, plan } = planNow();
      for (const d of debts) expect(total(d.sources.map((s) => s.amount))).toBe(d.amount);

      while (plan.payments.length) {
        // Together, the routes stand for every debt exactly once.
        const covered = new Map<string, number>();
        for (const payment of plan.payments) {
          expect(total(payment.routes.map((route) => route.amount))).toBe(payment.amountCleared);
          for (const { people, amount } of payment.routes) {
            expect(people[0]).toBe(payment.from);
            people.slice(1).forEach((to, i) => covered.set(`${people[i]}>${to}`, (covered.get(`${people[i]}>${to}`) ?? 0) + amount));
          }
        }
        for (const d of plan.loops.flat()) covered.set(`${d.from}>${d.to}`, (covered.get(`${d.from}>${d.to}`) ?? 0) + d.amount);
        expect(covered).toEqual(new Map(debts.map((d) => [`${d.from}>${d.to}`, d.amount])));

        const chosen = order.next().value! % plan.payments.length;
        const { clears, routes: _, ...payment } = plan.payments[chosen]!;
        settlements.push({ id: `pay${settlements.length}`, payment, clears });
        const brief = (payments: typeof plan.payments) => payments.map(({ from, to, amountCleared }) => ({ from, to, amountCleared }));
        const others = brief(plan.payments.filter((_, i) => i !== chosen));
        ({ debts, plan } = planNow());
        expect(brief(plan.payments)).toEqual(others);
      }
      expect(debts).toEqual([]);
    }));
  });

  it('any payment changes only the two balances involved', () => {
    const amount = fc.integer({ min: 0, max: 1000_00 });
    fc.assert(fc.property(expenses, member, member, amount, (expenses, from, to, amount) => {
      fc.pre(from !== to);
      const debts = calculateDebts(expenses, [], INR, 'off');
      const settlement: Settlement = {
        id: 's',
        payment: { from, to, amountPaid: amount, amountCleared: amount },
        clears: clearsForPayment(debts, from, to, amount),
      };
      const before = balances(debts);
      const after = balances(calculateDebts(expenses, [settlement], INR, 'off'));
      for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
        const change = id === from ? amount : id === to ? -amount : 0;
        expect(after.get(id) ?? 0).toBe((before.get(id) ?? 0) + change);
      }
    }));
  });
});

/** The fewest payments that settle these balances, by trying every way to pair people up. */
function fewest(net: number[]): number {
  const i = net.findIndex((amount) => amount !== 0);
  if (i === -1) return 0;
  // Someone pays or is paid in full by one other person, or takes on their whole balance.
  return Math.min(...net.flatMap((other, j) => {
    if (j <= i || other * net[i]! >= 0) return [];
    return [1 + fewest(net.map((amount, k) => (k === i ? 0 : k === j ? amount + net[i]! : amount)))];
  }));
}

function total(values: Iterable<number>): number {
  return [...values].reduce((sum, value) => sum + value, 0);
}
