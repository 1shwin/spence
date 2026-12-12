import type { MemberId } from './allocate';
import { minorPerMajor, type Currency } from './currency';
import { balances, compareDebts, type Debt, type Payment, type Settlement } from './debts';
import type { RoundingMode } from './expense';
import { assertAmount, compareIds, MoneyError } from './number';

export interface PlannedPayment extends Payment {
  /** The real debts this payment would remove. Copy into the settlement when paid. */
  clears: Debt[];
}

export interface Plan {
  /** Loops such as A owes B owes C owes A, which cancel without a payment. */
  loops: Debt[][];
  payments: PlannedPayment[];
}

/**
 * Suggests payments that settle everything, each following a chain of real debts.
 * This never takes more payments than settling each debt directly, but is not
 * always the theoretical minimum.
 */
export function suggestPlan(debts: Debt[], currency: Currency, rounding: RoundingMode): Plan {
  const graph = new DebtGraph(debts);
  const loops = graph.removeLoops();
  const remaining = graph.debts();

  let payments = chainPayments(graph);
  if (payments.length > remaining.length) {
    payments = remaining.map((debt) => ({ ...debt, clears: [debt] }));
  }

  const unit = rounding === 'suggested-payments' ? minorPerMajor(currency) : 1;
  return {
    loops,
    payments: payments.sort(compareDebts).map(({ from, to, amount, clears }) => ({
      from,
      to,
      amountPaid: Math.floor(amount / unit) * unit + (2 * (amount % unit) >= unit ? unit : 0),
      amountCleared: amount,
      clears,
    })),
  };
}

/**
 * Works out which debts a payment of any size clears: the direct debt first, then
 * chains. Anything beyond that leaves the receiver owing the payer.
 */
export function clearsForPayment(
  debts: Debt[],
  from: MemberId,
  to: MemberId,
  amount: number,
): Settlement['clears'] {
  assertAmount(amount, 'Amount');
  if (from === to) throw new MoneyError('A person cannot pay themselves');
  const graph = new DebtGraph(debts);
  const cleared = new DebtGraph([]);
  let left = amount;

  const direct = Math.min(left, graph.amount(from, to));
  if (direct > 0) {
    graph.change(from, to, -direct);
    cleared.change(from, to, direct);
    left -= direct;
  }
  while (left > 0) {
    const chain = graph.widestChain(from, (id) => (id === to ? left : 0));
    if (!chain) break;
    graph.removeChain(chain.path, chain.amount);
    for (const debt of toDebts(chain.path, chain.amount)) {
      cleared.change(debt.from, debt.to, debt.amount);
    }
    left -= chain.amount;
  }
  if (left > 0) cleared.change(from, to, left);
  return cleared.debts();
}

export interface Route {
  /** Everyone the money passes, from the person paying to the person paid. */
  people: MemberId[];
  amount: number;
}

/** Splits a payment into the chains of real debts it clears. */
export function paymentRoutes(payment: { from: MemberId; to: MemberId; clears: Debt[] }): Route[] {
  const graph = new DebtGraph(payment.clears);
  const routes: Route[] = [];
  for (;;) {
    const chain = graph.widestChain(payment.from, (id) => (id === payment.to ? Infinity : 0));
    if (!chain) return routes;
    graph.removeChain(chain.path, chain.amount);
    routes.push({ people: chain.path, amount: chain.amount });
  }
}

/** Repeatedly takes the largest chain from someone who owes to someone who is owed. */
function chainPayments(graph: DebtGraph): (Debt & { clears: Debt[] })[] {
  const net = balances(graph.debts());
  const merged = new Map<string, { from: MemberId; to: MemberId; amount: number; clears: DebtGraph }>();

  for (;;) {
    let best: { path: MemberId[]; amount: number } | undefined;
    for (const [id, balance] of [...net].sort(([a], [b]) => compareIds(a, b))) {
      if (balance >= 0) continue;
      const chain = graph.widestChain(id, (end) => Math.min(-balance, Math.max(0, net.get(end) ?? 0)));
      if (chain && (!best || isBetter(chain, best))) best = chain;
    }
    if (!best) break;

    const from = best.path[0]!;
    const to = best.path.at(-1)!;
    graph.removeChain(best.path, best.amount);
    net.set(from, net.get(from)! + best.amount);
    net.set(to, net.get(to)! - best.amount);

    const key = JSON.stringify([from, to]);
    let payment = merged.get(key);
    if (!payment) merged.set(key, (payment = { from, to, amount: 0, clears: new DebtGraph([]) }));
    payment.amount += best.amount;
    for (const debt of toDebts(best.path, best.amount)) {
      payment.clears.change(debt.from, debt.to, debt.amount);
    }
  }
  return [...merged.values()].map((payment) => ({ ...payment, clears: payment.clears.debts() }));
}

interface Chain {
  path: MemberId[];
  amount: number;
}

function isBetter(a: Chain, b: Chain): boolean {
  return a.amount > b.amount || (a.amount === b.amount && a.path.length < b.path.length);
}

function toDebts(path: MemberId[], amount: number): Debt[] {
  return path.slice(1).map((to, index) => ({ from: path[index]!, to, amount }));
}

class DebtGraph {
  readonly #edges = new Map<MemberId, Map<MemberId, number>>();

  constructor(debts: Debt[]) {
    for (const { from, to, amount } of [...debts].sort(compareDebts)) this.change(from, to, amount);
  }

  amount(from: MemberId, to: MemberId): number {
    return this.#edges.get(from)?.get(to) ?? 0;
  }

  change(from: MemberId, to: MemberId, by: number): void {
    const amount = this.amount(from, to) + by;
    let targets = this.#edges.get(from);
    if (!targets) this.#edges.set(from, (targets = new Map()));
    if (amount === 0) targets.delete(to);
    else targets.set(to, amount);
  }

  debts(): Debt[] {
    return [...this.#edges]
      .flatMap(([from, targets]) => [...targets].map(([to, amount]) => ({ from, to, amount })))
      .sort(compareDebts);
  }

  removeChain(path: MemberId[], amount: number): void {
    for (const debt of toDebts(path, amount)) this.change(debt.from, debt.to, -amount);
  }

  removeLoops(): Debt[][] {
    const loops: Debt[][] = [];
    for (let path = this.#findLoop(); path; path = this.#findLoop()) {
      const amount = Math.min(...toDebts(path, 0).map(({ from, to }) => this.amount(from, to)));
      this.removeChain(path, amount);
      loops.push(toDebts(path, amount));
    }
    return loops;
  }

  /**
   * Finds the chain from `start` that can carry the most, preferring shorter ones.
   * `limitAt` is the most that can end at a person, or 0 if chains cannot end there.
   */
  widestChain(start: MemberId, limitAt: (id: MemberId) => number): Chain | undefined {
    const reached = new Map<MemberId, Chain>([[start, { path: [start], amount: Infinity }]]);
    const open = new Set([start]);
    let best: Chain | undefined;

    while (open.size > 0) {
      const id = [...open].reduce((a, b) => (isBetter(reached.get(b)!, reached.get(a)!) ? b : a));
      open.delete(id);
      const chain = reached.get(id)!;
      const limit = id === start ? 0 : limitAt(id);
      if (limit > 0) {
        const candidate = { path: chain.path, amount: Math.min(chain.amount, limit) };
        if (!best || isBetter(candidate, best)) best = candidate;
      }
      for (const [next, amount] of this.#edges.get(id) ?? []) {
        if (chain.path.includes(next)) continue;
        const candidate = { path: [...chain.path, next], amount: Math.min(chain.amount, amount) };
        const known = reached.get(next);
        if (!known || isBetter(candidate, known)) {
          reached.set(next, candidate);
          open.add(next);
        }
      }
    }
    return best;
  }

  #findLoop(): MemberId[] | undefined {
    const finished = new Set<MemberId>();
    const path: MemberId[] = [];

    const visit = (id: MemberId): MemberId[] | undefined => {
      const index = path.indexOf(id);
      if (index !== -1) return [...path.slice(index), id];
      if (finished.has(id)) return undefined;
      path.push(id);
      for (const next of this.#edges.get(id)?.keys() ?? []) {
        const loop = visit(next);
        if (loop) return loop;
      }
      path.pop();
      finished.add(id);
      return undefined;
    };

    for (const id of this.#edges.keys()) {
      const loop = visit(id);
      if (loop) return loop;
    }
    return undefined;
  }
}
