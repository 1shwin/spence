import type { ReadyPayment } from '../form/payment';
import type { SavedExpense } from '../form/draft';
import {
  balances, calculateDebts, clearsForPayment, suggestPlan, type Debt, type MemberId, type Payment,
} from '../money';
import { api, ApiError, type RemoteEntry, type RemoteParty, type RemoteRecord, type Snapshot } from './api';
import {
  decodeEntry, decodeMember, decodeParty, encode, type Entry, type PartyInfo, type SavedSettlement,
} from './codec';
import { nextColour } from './colours';
import { forgetParty, knownParties, rememberParty } from './device';
import { accessToken, newId, newSecret } from './ids';

export interface Member { id: MemberId; name: string; colour: number; version: number; removed?: boolean }
interface StoredEntry { version: number; deleted: boolean; entry: Entry }

export type Status = 'loading' | 'ready' | 'join' | 'denied' | 'offline' | 'unreadable';

export const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

const byColour = (a: Member, b: Member) => a.colour - b.colour || (a.id < b.id ? -1 : 1);
export const newestFirst = (a: { date: string; created: number }, b: { date: string; created: number }) =>
  b.date.localeCompare(a.date) || b.created - a.created;
const isConflict = (error: unknown): error is ApiError => error instanceof ApiError && error.failure === 'conflict';

export class Party {
  status = $state<Status>('loading');
  info = $state.raw<PartyInfo>({ name: '', currency: { code: 'USD', decimals: 2 }, rates: {}, rounding: 'off' });
  retentionDays = $state(90);
  #version = 0;
  /** Everyone who was ever in the party, so that past expenses can still name them. */
  people = $state.raw<Member[]>([]);
  device = $state.raw<Snapshot['device']>(null);
  /** Records this version of the app cannot understand. They are left untouched. */
  unreadable = $state(0);
  #entries = $state.raw<ReadonlyMap<string, StoredEntry>>(new Map());
  #queue: Promise<unknown> = Promise.resolve();
  #saving = 0;

  me = $derived(this.device?.memberId ?? '');
  #live = $derived([...this.#entries.values()].filter((stored) => !stored.deleted).map((stored) => stored.entry));
  expenses = $derived(
    this.#live
      .flatMap((entry) => (entry.type === 'expense' ? [entry.expense] : []))
      .sort(newestFirst),
  );
  settlements = $derived(
    this.#live
      .flatMap((entry) => (entry.type === 'settlement' ? [entry.settlement] : []))
      .sort(newestFirst),
  );
  deleted = $derived([...this.#entries.values()].filter((stored) => stored.deleted).map((stored) => stored.entry));
  /** The currency cannot change once amounts depend on it. */
  hasEntries = $derived(this.#entries.size + this.unreadable > 0);
  debts = $derived(calculateDebts(this.expenses, this.settlements, this.info.currency, this.info.rounding));
  plan = $derived(suggestPlan(this.debts, this.info.currency, this.info.rounding));
  balances = $derived(balances(this.debts));
  /** Everyone in the party. Someone removed counts again if an edit leaves them with a debt. */
  members = $derived(this.people.filter((person) => !person.removed || this.hasDebts(person.id)));
  removed = $derived(this.people.filter((person) => !this.members.includes(person)));

  constructor(readonly id: string, readonly secret: string) {}

  static async create(info: PartyInfo, myName: string): Promise<{ id: string; secret: string }> {
    const id = newId();
    const secret = newSecret();
    await api.create({
      id, token: accessToken(secret), payload: encode(info),
      member: { id: newId(), payload: encode({ name: myName, colour: 0 }) },
    });
    rememberParty({ id, secret, name: info.name });
    return { id, secret };
  }

  member(id: MemberId): Member {
    return this.people.find((member) => member.id === id) ?? { id, name: 'Someone', colour: 0, version: 0 };
  }

  hasDebts(id: MemberId): boolean {
    return this.debts.some((debt) => debt.from === id || debt.to === id);
  }

  /** Whether these are exactly the people in the party. */
  isEveryone(ids: MemberId[]): boolean {
    return ids.length === this.members.length && this.members.every((member) => ids.includes(member.id));
  }

  /** Fetches the latest state, unless something is being saved, which it could overwrite. */
  refresh(): Promise<void> {
    return this.#inOrder(async () => {
      try {
        const snapshot = await api.get(this.id, this.secret ? accessToken(this.secret) : undefined);
        if (!this.#saving) this.#apply(snapshot);
      } catch (error) {
        const failure = error instanceof ApiError ? error.failure : 'other';
        if (failure === 'denied') this.status = 'denied';
        // Keep showing what we have if a later refresh fails.
        else if (this.status === 'loading') this.status = error instanceof ApiError ? 'offline' : 'unreadable';
      }
    });
  }

  join(member: { id: MemberId } | { name: string }): Promise<void> {
    return this.#inOrder(async () => {
      const body = 'id' in member ? { id: member.id } : this.#newMember(member.name);
      this.#apply(await api.join(this.id, accessToken(this.secret), body));
    });
  }

  addMember(name: string): Promise<void> {
    return this.#inOrder(async () => {
      const saved = await api.saveMember(this.id, { ...this.#newMember(name), version: 0 });
      this.#setMember(saved);
    });
  }

  /** Renames, removes or brings back someone. */
  saveMember({ id, version, name, colour, removed }: Member, change: { name?: string; removed?: boolean }): Promise<void> {
    return this.#inOrder(async () => {
      const payload = encode({ name, colour, ...(removed && { removed }), ...change });
      try {
        this.#setMember(await api.saveMember(this.id, { id, version, payload }));
      } catch (error) {
        if (isConflict(error)) this.#setMember(error.current as RemoteEntry);
        throw error;
      }
    });
  }

  /** Removes someone who is settled. Returns false if they turn out to have debts. */
  async removeMember(id: MemberId): Promise<boolean> {
    await this.refresh();
    if (this.hasDebts(id)) return false;
    await this.saveMember(this.member(id), { removed: true });
    return true;
  }

  /** Changes some settings, leaving the others as they are on the server. */
  saveSettings(change: Partial<PartyInfo>, retentionDays = this.retentionDays): Promise<void> {
    return this.#inOrder(async () => {
      const payload = encode({ ...this.info, ...change });
      try {
        this.#setParty(await api.saveParty({ id: this.id, version: this.#version, payload, retentionDays }));
      } catch (error) {
        if (isConflict(error)) this.#setParty(error.current as RemoteParty);
        throw error;
      }
    });
  }

  setRate(code: string, rate: string): Promise<void> {
    return this.saveSettings({ rates: { ...this.info.rates, [code]: rate } });
  }

  /**
   * Makes the first rate used for a currency the party's. If that fails, whatever
   * was saved with it still has its own copy.
   */
  rememberRate(code: string, rate: string): void {
    if (!this.info.rates[code]) this.setRate(code, rate).catch(() => {});
  }

  async leaveDevice(): Promise<void> {
    if (this.device) await api.leave(this.id, this.device.id);
    forgetParty(this.id);
  }

  /**
   * Saves a new or edited expense. `opened` is the saved expense the edit started
   * from. If it has changed since, this fails with a conflict and saves nothing.
   */
  async saveExpense(expense: SavedExpense, opened?: SavedExpense): Promise<void> {
    if (opened) {
      const current = this.expenses.find((other) => other.id === expense.id);
      if (JSON.stringify(current) !== JSON.stringify(opened)) throw new ApiError('conflict');
    }
    await this.#save(expense.id, { type: 'expense', expense }, false);
  }

  /** Records a payment, or with null the cancelling of a loop of debts. */
  async settle(payment: Payment | null, clears: Debt[]): Promise<string> {
    const settlement: SavedSettlement = { id: newId(), payment, clears, date: today(), created: Date.now() };
    await this.#save(settlement.id, { type: 'settlement', settlement }, false);
    return settlement.id;
  }

  /** Records a payment of any amount, or corrects one, working out which debts it clears. */
  async savePayment(
    { from, to, amount, ...details }: ReadyPayment, opened?: SavedSettlement,
  ): Promise<SavedSettlement> {
    if (opened) {
      const current = this.settlements.find((other) => other.id === opened.id);
      if (JSON.stringify(current) !== JSON.stringify(opened)) throw new ApiError('conflict');
    }
    const same = opened?.payment;
    // Paying exactly what was suggested also settles any difference from rounding.
    const planned = opened || details.foreign ? undefined : this.planned(from, to);
    let settlement: SavedSettlement;
    if (same && same.from === from && same.to === to && same.amountPaid === amount) {
      settlement = { ...details, payment: same, clears: opened.clears };
    } else if (planned?.amountPaid === amount) {
      settlement = { ...details, payment: { from, to, amountPaid: amount, amountCleared: planned.amountCleared }, clears: planned.clears };
    } else {
      settlement = {
        ...details,
        payment: { from, to, amountPaid: amount, amountCleared: amount },
        clears: clearsForPayment(this.debtsWithout(opened?.id), from, to, amount),
      };
    }
    await this.restorePayment(settlement);
    return settlement;
  }

  /** The suggested payment between two people, if there is one. */
  planned(from: MemberId, to: MemberId) {
    return this.plan.payments.find((payment) => payment.from === from && payment.to === to);
  }

  /** Puts back an earlier version of a payment, exactly as it was. */
  restorePayment(settlement: SavedSettlement): Promise<void> {
    return this.#save(settlement.id, { type: 'settlement', settlement }, false);
  }

  /** The debts as if a payment had never been made. */
  debtsWithout(paymentId: string | undefined): Debt[] {
    if (!paymentId) return this.debts;
    const others = this.settlements.filter((settlement) => settlement.id !== paymentId);
    return calculateDebts(this.expenses, others, this.info.currency, this.info.rounding);
  }

  async setDeleted(id: string, deleted: boolean): Promise<void> {
    const stored = this.#entries.get(id);
    if (stored) await this.#save(id, stored.entry, deleted);
  }

  /** Shows the change at once, then saves it. If that fails, the change is undone. */
  #save(id: string, entry: Entry, deleted: boolean): Promise<void> {
    const before = this.#entries.get(id);
    this.#set(id, { version: before?.version ?? 0, deleted, entry });
    this.#saving++;
    return this.#inOrder(async () => {
      // Read the version now, as an earlier save in the queue may have raised it.
      const version = this.#entries.get(id)?.version ?? 0;
      try {
        const saved = await api.saveRecord(this.id, { id, version, deleted, payload: encode(entry) });
        const shown = this.#entries.get(id);
        if (shown) this.#set(id, { ...shown, version: saved.version });
      } catch (error) {
        if (isConflict(error)) {
          const current = error.current as RemoteRecord;
          this.#set(id, {
            version: current.version, deleted: current.deleted,
            entry: decodeEntry(id, current.payload, this.info.currency),
          });
        } else {
          this.#set(id, before);
        }
        throw error;
      } finally {
        this.#saving--;
      }
    });
  }

  #set(id: string, stored: StoredEntry | undefined): void {
    const entries = new Map(this.#entries);
    if (stored) entries.set(id, stored);
    else entries.delete(id);
    this.#entries = entries;
  }

  #setMember(remote: RemoteEntry): void {
    const member = { id: remote.id, version: remote.version, ...decodeMember(remote.payload) };
    this.people = [...this.people.filter((other) => other.id !== member.id), member].sort(byColour);
  }

  #setParty(remote: RemoteParty): void {
    this.info = decodeParty(remote.payload);
    this.#version = remote.version;
    this.retentionDays = remote.retentionDays;
    this.#remember();
  }

  /** Keeps this device's list of parties up to date. */
  #remember(): void {
    const known = knownParties().find((party) => party.id === this.id);
    if (known?.name !== this.info.name || known.secret !== this.secret) {
      rememberParty({ id: this.id, secret: this.secret, name: this.info.name });
    }
  }

  #newMember(name: string) {
    const colour = nextColour(this.people.map((member) => member.colour));
    return { id: newId(), payload: encode({ name, colour }) };
  }

  #inOrder<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => {});
    return result;
  }

  #apply(snapshot: Snapshot): void {
    const info = decodeParty(snapshot.party.payload);
    const members = snapshot.members
      .map((member) => ({ id: member.id, version: member.version, ...decodeMember(member.payload) }))
      .sort(byColour);
    const entries = new Map<string, StoredEntry>();
    let unreadable = 0;
    for (const { id, version, deleted, payload } of snapshot.records) {
      try {
        entries.set(id, { version, deleted, entry: decodeEntry(id, payload, info.currency) });
      } catch {
        if (!deleted) unreadable++;
      }
    }
    this.info = info;
    this.#version = snapshot.party.version;
    this.retentionDays = snapshot.party.retentionDays;
    this.people = members;
    this.#entries = entries;
    this.unreadable = unreadable;
    this.device = snapshot.device;
    // Someone who was removed has to choose who they are again.
    const present = this.members.some((member) => member.id === snapshot.device?.memberId);
    this.status = present ? 'ready' : 'join';
    if (present) this.#remember();
  }
}
