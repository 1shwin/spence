import type { MemberId } from './allocate';
import { minorPerMajor, type Currency } from './currency';
import { balances, compareDebts, isSettled, type ClearedDebt, type Debt, type Payment } from './debts';
import type { RoundingMode } from './expense';
import { assertAmount, compareIds, MoneyError } from './number';

export interface PlannedPayment extends Payment {
  /** What this payment does to the debts if it is the next one made. Copy into the settlement when paid. */
  clears: ClearedDebt[];
  /**
   * The payer's own debts that this stands for. Across a plan, these cover every debt
   * exactly once. One that does not end at the person paid is a swap: someone else
   * pays the person at its end instead.
   */
  routes: Route[];
}

export interface Plan {
  /** Loops such as A owes B owes C owes A, which cancel without a payment. */
  loops: Debt[][];
  payments: PlannedPayment[];
}

/** Finding the fewest payments takes twice as long for each person, so larger groups are only estimated. */
const EXACT_LIMIT = 15;

/**
 * Suggests the fewest payments that settle everything. People may be asked to pay
 * someone they do not owe, when others then pay the person they do. Among equally
 * short plans it prefers payments that follow real debts, but does not search for
 * the best of them.
 *
 * `unpaid` is what the debts would be if nobody had paid anything yet. The plan made
 * for those is kept for as long as it works, so that one person paying does not
 * change who everyone else should pay.
 */
export function suggestPlan(debts: Debt[], currency: Currency, rounding: RoundingMode, unpaid = debts): Plan {
  const graph = new DebtGraph(debts);
  const loops = graph.removeLoops();
  const remaining = graph.debts();
  const net = balances(remaining);
  const groups = settlingGroups(net);
  const fewest = groups.reduce((sum, group) => sum + group.length - 1, 0);
  const first = new DebtGraph(unpaid);
  first.removeLoops();
  const kept = unpaid === debts ? null : whatIsLeft(fewestPayments(first), net);
  const payments = (kept && kept.length <= fewest ? kept : fewestPayments(graph, groups)).sort(compareDebts);
  const routes = planRoutes(remaining, payments);

  const unit = rounding === 'suggested-payments' ? minorPerMajor(currency) : 1;
  return {
    loops,
    payments: payments.map(({ from, to, amount }, i) => ({
      from,
      to,
      amountPaid: Math.floor(amount / unit) * unit + (2 * (amount % unit) >= unit ? unit : 0),
      amountCleared: amount,
      // The last payment also clears any loops, so that nothing is left behind.
      clears: payments.length === 1 ? debts.map(({ from, to, amount }) => ({ from, to, amount })) : clearsForPayment(remaining, from, to, amount),
      routes: routes[i]!,
    })),
  };
}

/** Settles each group on its own, always paying off at least one person completely. Empties the graph. */
function fewestPayments(graph: DebtGraph, groups = settlingGroups(balances(graph.debts()))): Debt[] {
  return groups.flatMap((group) => {
    const payments: Debt[] = [];
    for (;;) {
      const net = balances(graph.debts());
      let best: { payment: Debt; fit: number } | undefined;
      for (const from of group) {
        for (const to of group) {
          const [owed, due] = [-(net.get(from) ?? 0), net.get(to) ?? 0];
          if (owed <= 0 || due <= 0) continue;
          const amount = Math.min(owed, due);
          // A debt of that size is best, then any debt between the two.
          const fit = Math.min(1, graph.amount(from, to) / amount);
          if (!best || fit > best.fit || (fit === best.fit && amount > best.payment.amount)) {
            best = { payment: { from, to, amount }, fit };
          }
        }
      }
      if (!best) return payments;
      const { from, to, amount } = best.payment;
      graph.pay(from, to, amount);
      payments.push(best.payment);
    }
  });
}

/**
 * How much of each payment in an earlier plan is still needed to settle these balances,
 * or null if it no longer can. A plan never links people in a circle, so there is only
 * one answer, found by starting from people with a single payment left.
 */
function whatIsLeft(plan: Debt[], balances: Map<MemberId, number>): Debt[] | null {
  const net = new Map(balances);
  const left: Debt[] = [];
  const open = new Set(plan);
  while (open.size) {
    const count = new Map<MemberId, number>();
    for (const { from, to } of open) for (const id of [from, to]) count.set(id, (count.get(id) ?? 0) + 1);
    const payment = [...open].find(({ from, to }) => count.get(from) === 1 || count.get(to) === 1);
    if (!payment) return null;
    const { from, to } = payment;
    const amount = count.get(from) === 1 ? -(net.get(from) ?? 0) : (net.get(to) ?? 0);
    if (amount < 0) return null;
    net.set(from, (net.get(from) ?? 0) + amount);
    net.set(to, (net.get(to) ?? 0) - amount);
    if (amount > 0) left.push({ from, to, amount });
    open.delete(payment);
  }
  return [...net.values()].every((amount) => amount === 0) ? left : null;
}

/**
 * Splits people into as many groups as possible that can settle among themselves.
 * A group needs one payment fewer than it has people, so more groups mean fewer payments.
 */
function settlingGroups(net: Map<MemberId, number>): MemberId[][] {
  let people = [...net].filter(([, amount]) => amount !== 0).sort(([a], [b]) => compareIds(a, b));
  const groups: MemberId[][] = [];
  if (people.length > EXACT_LIMIT) {
    // Two people who cancel out are always a group in some best answer.
    for (const [id, amount] of people) {
      if (groups.some((group) => group.includes(id))) continue;
      const other = people.find(([other, its]) => its === -amount && !groups.some((group) => group.includes(other)));
      if (other) groups.push([id, other[0]]);
    }
    people = people.filter(([id]) => !groups.some((group) => group.includes(id)));
    if (people.length > EXACT_LIMIT) return [...groups, people.map(([id]) => id)];
  }

  // For every set of people, the most groups that can be completed by adding them one at a time.
  const size = 1 << people.length;
  const sums = new Float64Array(size);
  const most = new Uint8Array(size);
  const last = new Uint8Array(size);
  for (let set = 1; set < size; set++) {
    const top = 31 - Math.clz32(set);
    sums[set] = sums[set ^ (1 << top)]! + people[top]![1];
    for (let i = 0; i <= top; i++) {
      if (set & (1 << i) && most[set ^ (1 << i)]! >= most[set]!) {
        most[set] = most[set ^ (1 << i)]!;
        last[set] = i;
      }
    }
    if (sums[set] === 0) most[set]!++;
  }
  let group: MemberId[] = [];
  for (let set = size - 1; set > 0;) {
    const i = last[set]!;
    group.push(people[i]![0]);
    set ^= 1 << i;
    if (sums[set] === 0) {
      groups.push(group.sort(compareIds));
      group = [];
    }
  }
  return groups;
}

/** Shares out every debt among the payments of the people who owe it, following real chains where possible. */
function planRoutes(debts: Debt[], payments: Debt[]): Route[][] {
  const graph = new DebtGraph(debts);
  const left = payments.map((payment) => payment.amount);
  const routes: Route[][] = payments.map(() => []);
  const take = (i: number, { path, amount }: Chain) => {
    graph.removeChain(path, amount);
    left[i]! -= amount;
    const same = routes[i]!.find((route) => route.people.join() === path.join());
    if (same) same.amount += amount;
    else routes[i]!.push({ people: path, amount });
  };

  for (;;) {
    let best: { i: number; chain: Chain } | undefined;
    payments.forEach(({ from, to }, i) => {
      const chain = left[i] ? graph.widestChain(from, (id) => (id === to ? left[i]! : 0)) : undefined;
      if (chain && (!best || isBetter(chain, best.chain))) best = { i, chain };
    });
    if (!best) break;
    take(best.i, best.chain);
  }
  payments.forEach(({ from }, i) => {
    while (left[i]) {
      const net = balances(graph.debts());
      const chain = graph.widestChain(from, (id) => Math.min(left[i]!, Math.max(0, net.get(id) ?? 0)));
      if (!chain) throw new MoneyError('The plan does not match the debts');
      take(i, chain);
    }
  });
  return routes;
}

/**
 * Works out what a payment of any size does to the debts: it clears the direct debt
 * first, then chains, then swaps. Anything beyond that leaves the receiver owing the payer.
 */
export function clearsForPayment(
  debts: Debt[],
  from: MemberId,
  to: MemberId,
  amount: number,
): ClearedDebt[] {
  assertAmount(amount, 'Amount');
  if (from === to) throw new MoneyError('A person cannot pay themselves');
  return new DebtGraph(debts).pay(from, to, amount);
}

export interface Route {
  /** Everyone the money passes, from the person paying to the person paid. */
  people: MemberId[];
  amount: number;
}

/** Splits a payment into the chains of real debts it clears. */
export function paymentRoutes(payment: { from: MemberId; to: MemberId; clears: Debt[] }): Route[] {
  const graph = new DebtGraph(payment.clears);
  graph.removeLoops();
  const routes: Route[] = [];
  for (;;) {
    const chain = graph.widestChain(payment.from, (id) => (id === payment.to ? Infinity : 0));
    if (!chain) return routes;
    graph.removeChain(chain.path, chain.amount);
    routes.push({ people: chain.path, amount: chain.amount });
  }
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

  /** Changes the debts as a payment would, and returns what that cleared. */
  pay(from: MemberId, to: MemberId, amount: number): ClearedDebt[] {
    const all = this.debts();
    const cleared = new DebtGraph([]);
    const moved = new DebtGraph([]);
    const clear = (path: MemberId[], amount: number) => {
      this.removeChain(path, amount);
      for (const debt of toDebts(path, amount)) cleared.change(debt.from, debt.to, debt.amount);
    };
    let left = amount;
    const direct = Math.min(left, this.amount(from, to));
    if (direct > 0) clear([from, to], direct);
    left -= direct;

    while (left > 0) {
      const chain = this.widestChain(from, (id) => (id === to ? left : 0));
      if (chain) {
        clear(chain.path, chain.amount);
        left -= chain.amount;
        continue;
      }
      // Swap: the payer's debt to one person is taken over by someone who owed the receiver.
      const net = balances(this.debts());
      const limit = Math.min(left, -(net.get(from) ?? 0), net.get(to) ?? 0);
      if (limit <= 0) break;
      const owed = this.widestChain(from, (id) => Math.min(limit, Math.max(0, net.get(id) ?? 0)));
      let due: Chain | undefined;
      for (const [id, balance] of [...net].sort(([a], [b]) => compareIds(a, b))) {
        if (balance >= 0 || id === from) continue;
        const chain = this.widestChain(id, (end) => (end === to ? Math.min(limit, -balance) : 0));
        if (chain && (!due || isBetter(chain, due))) due = chain;
      }
      if (!owed || !due) break;
      const size = Math.min(owed.amount, due.amount);
      // Without a chain from payer to receiver, these two cannot share a debt.
      clear(owed.path, size);
      clear(due.path, size);
      const [creditor, debtor] = [owed.path.at(-1)!, due.path[0]!];
      this.change(debtor, creditor, size);
      moved.change(creditor, debtor, size);
      left -= size;
    }
    if (left > 0) cleared.change(from, to, left);
    // With everyone settled, debts that go round in a circle are over too.
    else if (isSettled(this.debts())) return all;
    return [...cleared.debts(), ...moved.debts().map((debt): ClearedDebt => ({ ...debt, moved: true }))];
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
