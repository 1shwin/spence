import type { MemberId } from './allocate';
import { minorPerMajor, type Currency } from './currency';
import { breakDownExpense, type Expense, type RoundingMode } from './expense';
import { assertAmount, compareIds, MoneyError } from './number';

export interface Debt {
  from: MemberId;
  to: MemberId;
  amount: number;
}

export interface Payment {
  from: MemberId;
  to: MemberId;
  /** What changed hands, possibly rounded. */
  amountPaid: number;
  /** The exact debt this settles. */
  amountCleared: number;
}

/**
 * A debt that a payment removes. If it was `moved`, it did not exist, so removing it
 * makes one the other way around: `to` now owes `from`, instead of the person paid.
 */
export interface ClearedDebt extends Debt { moved?: true }

export interface Settlement {
  id: string;
  /** Null when a loop of debts is cancelled without anyone paying. */
  payment: Payment | null;
  /** The real debts this removes. */
  clears: ClearedDebt[];
}

/** One expense or settlement's effect on a debt. Negative amounts reduce it. */
export interface DebtSource {
  recordId: string;
  type: 'expense' | 'settlement';
  amount: number;
}

export interface SourcedDebt extends Debt {
  /** Adds up to `amount`. */
  sources: DebtSource[];
}

/** Who owes whom because of one expense. */
export function expenseDebts(
  expense: Expense,
  partyCurrency: Currency,
  rounding: RoundingMode,
): Debt[] {
  const { shares, credits } = breakDownExpense(expense, partyCurrency, rounding);
  const unit = rounding === 'per-expense' ? minorPerMajor(partyCurrency) : 1;
  const rows = sortedRemaining(shares, unit);
  const columns = sortedRemaining(credits, unit);
  const total = rows.reduce((sum, row) => sum + BigInt(row.left), 0n);
  if (total === 0n) return [];

  // Each person owes each payer in proportion to what that payer paid.
  const cells = rows.map((row) =>
    columns.map((column) => Number((BigInt(row.left) * BigInt(column.left)) / total)),
  );
  rows.forEach((row, r) => {
    columns.forEach((column, c) => {
      row.left -= cells[r]![c]!;
      column.left -= cells[r]![c]!;
    });
  });
  // Rounding down leaves a few units over. Hand them out so that every share and
  // every credit still adds up exactly.
  rows.forEach((row, r) => {
    columns.forEach((column, c) => {
      const extra = Math.min(row.left, column.left);
      cells[r]![c]! += extra;
      row.left -= extra;
      column.left -= extra;
    });
  });

  return rows.flatMap((row, r) =>
    columns.flatMap((column, c) => {
      const amount = cells[r]![c]! * unit;
      return row.id !== column.id && amount > 0 ? [{ from: row.id, to: column.id, amount }] : [];
    }),
  );
}

/**
 * The real debts between each pair of people, netted so that at most one of them
 * owes the other, with the records behind each one. Pass only undeleted records.
 */
export function calculateDebts(
  expenses: Expense[],
  settlements: Settlement[],
  partyCurrency: Currency,
  rounding: RoundingMode,
): SourcedDebt[] {
  const pairs = new Map<string, SourcedDebt>();

  function add(debt: Debt, recordId: string, type: DebtSource['type'], sign: 1 | -1): void {
    const forward = compareIds(debt.from, debt.to) < 0;
    const [from, to] = forward ? [debt.from, debt.to] : [debt.to, debt.from];
    const key = JSON.stringify([from, to]);
    let pair = pairs.get(key);
    if (!pair) pairs.set(key, (pair = { from, to, amount: 0, sources: [] }));
    const amount = debt.amount * sign * (forward ? 1 : -1);
    pair.amount += amount;
    if (!Number.isSafeInteger(pair.amount)) throw new MoneyError('Amount is too large');
    const last = pair.sources.at(-1);
    if (last?.recordId === recordId && last.type === type) last.amount += amount;
    else pair.sources.push({ recordId, type, amount });
  }

  for (const expense of expenses) {
    for (const debt of expenseDebts(expense, partyCurrency, rounding)) {
      add(debt, expense.id, 'expense', 1);
    }
  }
  for (const settlement of settlements) {
    assertSettlement(settlement);
    for (const debt of settlement.clears) add(debt, settlement.id, 'settlement', -1);
  }

  return [...pairs.values()]
    .filter((pair) => pair.amount !== 0)
    .map((pair) => {
      const sources = pair.sources.filter((source) => source.amount !== 0);
      if (pair.amount > 0) return { ...pair, sources };
      return {
        from: pair.to,
        to: pair.from,
        amount: -pair.amount,
        sources: sources.map((source) => ({ ...source, amount: -source.amount })),
      };
    })
    .sort(compareDebts);
}

/** Overall position of everyone with debts: positive is owed money, negative owes it. */
export function balances(debts: Debt[]): Map<MemberId, number> {
  const result = new Map<MemberId, number>();
  for (const { from, to, amount } of debts) {
    result.set(from, (result.get(from) ?? 0) - amount);
    result.set(to, (result.get(to) ?? 0) + amount);
  }
  return result;
}

/** Whether nobody owes anything overall. Debts that go round in a circle may be left, but cancel out. */
export const isSettled = (debts: Debt[]): boolean => [...balances(debts).values()].every((amount) => amount === 0);

/** Checks that the cleared debts have the same overall effect as the payment. */
export function assertSettlement({ payment, clears }: Settlement): void {
  for (const debt of clears) {
    assertAmount(debt.amount, 'Cleared debt');
    if (debt.from === debt.to) throw new MoneyError('A person cannot owe themselves');
  }
  const net = balances(clears);
  if (payment) {
    assertAmount(payment.amountPaid, 'Amount paid');
    assertAmount(payment.amountCleared, 'Amount cleared');
    if (payment.from === payment.to) throw new MoneyError('A person cannot pay themselves');
    net.set(payment.from, (net.get(payment.from) ?? 0) + payment.amountCleared);
    net.set(payment.to, (net.get(payment.to) ?? 0) - payment.amountCleared);
  }
  if ([...net.values()].some((amount) => amount !== 0)) {
    throw new MoneyError('Cleared debts do not match the payment');
  }
}

export function compareDebts(a: Debt, b: Debt): number {
  return compareIds(a.from, b.from) || compareIds(a.to, b.to);
}

function sortedRemaining(amounts: Map<MemberId, number>, unit: number) {
  return [...amounts]
    .map(([id, amount]) => ({ id, left: amount / unit }))
    .sort((a, b) => compareIds(a.id, b.id));
}
