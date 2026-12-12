import type { SavedExpense } from '../form/draft';
import { balances, calculateDebts, suggestPlan, type Debt, type MemberId, type Payment } from '../money';
import { api, ApiError, type RemoteRecord, type Snapshot } from './api';
import {
  decodeEntry, decodeMember, decodeParty, encode, type Entry, type PartyInfo, type SavedSettlement,
} from './codec';
import { nextColour } from './colours';
import { forgetParty, knownParties, rememberParty } from './device';
import { accessToken, newId, newSecret } from './ids';

export interface Member { id: MemberId; name: string; colour: number }
interface StoredEntry { version: number; deleted: boolean; entry: Entry }

export type Status = 'loading' | 'ready' | 'join' | 'denied' | 'offline' | 'unreadable';

export const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

export class Party {
  status = $state<Status>('loading');
  info = $state.raw<PartyInfo>({ name: '', currency: { code: 'USD', decimals: 2 }, rates: {}, rounding: 'off' });
  members = $state.raw<Member[]>([]);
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
      .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created),
  );
  settlements = $derived(
    this.#live
      .flatMap((entry) => (entry.type === 'settlement' ? [entry.settlement] : []))
      .sort((a, b) => b.created - a.created),
  );
  debts = $derived(calculateDebts(this.expenses, this.settlements, this.info.currency, this.info.rounding));
  plan = $derived(suggestPlan(this.debts, this.info.currency, this.info.rounding));
  balances = $derived(balances(this.debts));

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
    return this.members.find((member) => member.id === id) ?? { id, name: 'Someone', colour: 0 };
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
      this.members = [...this.members, { id: saved.id, ...decodeMember(saved.payload) }];
    });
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
        if (error instanceof ApiError && error.failure === 'conflict') {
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

  #newMember(name: string) {
    const colour = nextColour(this.members.map((member) => member.colour));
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
      .map((member) => ({ id: member.id, ...decodeMember(member.payload) }))
      .sort((a, b) => a.colour - b.colour || (a.id < b.id ? -1 : 1));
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
    this.members = members;
    this.#entries = entries;
    this.unreadable = unreadable;
    this.device = snapshot.device;
    this.status = snapshot.device ? 'ready' : 'join';
    const known = knownParties().find((party) => party.id === this.id);
    if (snapshot.device && (known?.name !== info.name || known.secret !== this.secret)) {
      rememberParty({ id: this.id, secret: this.secret, name: info.name });
    }
  }
}
