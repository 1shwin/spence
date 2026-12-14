import type { ReadyPayment } from '../form/payment';
import type { SavedExpense } from '../form/draft';
import {
  balances, breakDownExpense, calculateDebts, clearsForPayment, isSettled, suggestPlan, type ClearedDebt, type Debt, type MemberId, type Payment,
} from '../money';
import { api, ApiError, type Log, type RemoteDevice, type RemoteEntry, type RemoteParty, type RemoteRecord, type Snapshot } from './api';
import {
  decodeEntry, decodeMember, decodeParty, decodeRecord, encode, idOf, type Action, type Activity, type Entry, type PartyInfo,
  type SavedSettlement, type Settings,
} from './codec';
import { deleteCopy, loadCopy, saveCopy } from './copies';
import { nextColour } from './colours';
import {
  changeWaiting, forgetParty, knownParties, loadWaiting, pendingReset, rememberParty, savePendingReset, type Waiting,
} from './device';
import { writeFile, type PartyFile } from './file';
import { newId, newSecret } from './ids';
import { InsecureError, LockedError, Vault, type Kind } from './vault';

export interface Member { id: MemberId; name: string; colour: number; version: number; removed?: boolean; pay?: string }
interface StoredEntry { version: number; deleted: boolean; entry: Entry }

export type Status = 'loading' | 'ready' | 'join' | 'denied' | 'offline' | 'unreadable' | 'insecure';

/** The day of a time, such as 2026-12-14, where this device is. */
export const dayOf = (at: number) => {
  const day = new Date(at);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};
export const today = () => dayOf(Date.now());

const byColour = (a: Member, b: Member) => a.colour - b.colour || (a.id < b.id ? -1 : 1);
export const newestFirst = (a: { date: string; created: number }, b: { date: string; created: number }) =>
  b.date.localeCompare(a.date) || b.created - a.created;
const isConflict = (error: unknown): error is ApiError => error instanceof ApiError && error.failure === 'conflict';

export class Party {
  status = $state<Status>('loading');
  info = $state.raw<PartyInfo>({ name: '', currency: { code: 'USD', decimals: 2 }, rates: {}, rounding: 'off' });
  retentionDays = $state(90);
  /** The day it will be deleted for everyone, if someone chose to. */
  deleteOn = $state<string>();
  /** True while the server cannot be reached. Everything can be read, and new things added, but nothing on the server changed. */
  offline = $state(false);
  /** When what is shown came from the server. */
  updated = $state(0);
  #version = 0;
  /** Everyone who was ever in the party, so that past expenses can still name them. */
  people = $state.raw<Member[]>([]);
  device = $state.raw<Snapshot['device']>(null);
  /** Records this version of the app cannot understand. They are left untouched. */
  unreadable = $state(0);
  /** Who changed what, newest first. */
  activity = $state.raw<Activity[]>([]);
  #entries = $state.raw<ReadonlyMap<string, StoredEntry>>(new Map());
  /** Added without a connection and not sent yet. They are among the entries too. */
  waiting = $state.raw<ReadonlyMap<string, Waiting>>(new Map());
  #vault: Vault | null = null;
  /** What the server last sent, for the copy on this device. */
  #snapshot: Snapshot | null = null;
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
  #owed = $derived(calculateDebts(this.expenses, this.settlements, this.info.currency, this.info.rounding));
  /** Who owes whom. None once everyone is even, as whatever is left only goes round in circles. */
  debts = $derived(isSettled(this.#owed) ? [] : this.#owed);
  /** Before any payments, so that paying one person does not change the rest of the plan. */
  #unpaid = $derived(calculateDebts(this.expenses, [], this.info.currency, this.info.rounding));
  plan = $derived(suggestPlan(this.debts, this.info.currency, this.info.rounding, this.#unpaid));
  balances = $derived(balances(this.debts));
  /** Everyone's share of all expenses together, in the party's currency. */
  shares = $derived.by(() => {
    const shares = new Map<MemberId, number>();
    for (const expense of this.expenses) {
      for (const [id, share] of breakDownExpense(expense, this.info.currency, this.info.rounding).shares) {
        shares.set(id, (shares.get(id) ?? 0) + share);
      }
    }
    return shares;
  });
  /** Everyone in the party. Someone removed counts again if an edit leaves them with a debt. */
  members = $derived(this.people.filter((person) => !person.removed || this.hasDebts(person.id)));
  removed = $derived(this.people.filter((person) => !this.members.includes(person)));

  /** The part of the link that only people in the party have. Changes when the link is reset. */
  secret = $state('');

  constructor(readonly id: string, secret: string) {
    this.secret = secret;
  }

  static async create(info: PartyInfo, myName: string): Promise<{ id: string; secret: string }> {
    const id = newId();
    const secret = newSecret();
    const vault = await Vault.open(id, secret);
    const me = newId();
    await api.create({
      id, token: vault.token, payload: await vault.seal('party', id, encode(info)),
      member: { id: me, payload: await vault.seal('member', me, encode({ name: myName, colour: 0 })) },
    });
    rememberParty({ id, secret, name: info.name });
    return { id, secret };
  }

  /** Makes a new party from an exported file, with a new link. */
  static async restore({ party, retentionDays, members, entries }: PartyFile, me: MemberId): Promise<{ id: string; secret: string }> {
    const id = newId();
    const secret = newSecret();
    const vault = await Vault.open(id, secret);
    const sealed = await Promise.all(members.map(async ({ id, ...member }) => ({ id, payload: await vault.seal('member', id, encode(member)) })));
    await api.create({
      id, token: vault.token, retentionDays, payload: await vault.seal('party', id, encode(party)),
      member: sealed.find((member) => member.id === me)!,
      members: sealed.filter((member) => member.id !== me),
      records: await Promise.all(entries.map(async ({ id, entry }) => ({ id, payload: await vault.seal('record', id, encode(entry)) }))),
    });
    rememberParty({ id, secret, name: party.name });
    return { id, secret };
  }

  /** Everything that is not deleted, as a readable file. */
  toFile(): string {
    return writeFile({ party: this.info, retentionDays: this.retentionDays, members: this.people, entries: this.#live });
  }

  /** An expense or payment, even if it was deleted. */
  entry(id: string): { entry: Entry; deleted: boolean } | undefined {
    return this.#entries.get(id);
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

  /** Fetches the latest state. */
  refresh(): Promise<void> {
    return this.#inOrder(async () => {
      // On a slow connection, show the copy on this device while waiting.
      const slow = this.status === 'loading' ? setTimeout(() => this.#showCopy(), 1500) : undefined;
      try {
        const vault = await this.#unlock();
        await this.#apply(await api.get(this.id, vault.token), vault);
        this.offline = false;
        await this.#sendWaiting();
      } catch (error) {
        const denied = error instanceof LockedError || (error instanceof ApiError && error.failure === 'denied');
        if (denied) {
          if (!(await this.#finishReset())) {
            this.status = 'denied';
            if (error instanceof ApiError) await deleteCopy(this.id);
          }
        } else if (this.status === 'loading') {
          if (error instanceof ApiError && (await this.#showCopy())) return;
          // Once open, keep showing what we have if a later refresh fails.
          this.status = error instanceof ApiError ? 'offline' : error instanceof InsecureError ? 'insecure' : 'unreadable';
        } else if (error instanceof ApiError && error.failure === 'offline') {
          this.offline = true;
        }
      } finally {
        clearTimeout(slow);
      }
    });
  }

  /** Sends what was added without a connection. Whatever fails stays, and is tried again at the next refresh. */
  async #sendWaiting(): Promise<void> {
    if (this.status !== 'ready') return;
    for (const [id, { entry, by }] of this.waiting) {
      try {
        const { version } = await this.#put('record', id, encode(entry), { type: 'add', record: id },
          (payload, log) => api.saveRecord(this.id, { id, version: 0, deleted: false, payload }, log), undefined, by);
        this.#set(id, { version, deleted: false, entry });
      } catch (error) {
        const failure = error instanceof ApiError ? error.failure : 'other';
        if (failure === 'offline') this.offline = true;
        if (failure === 'offline' || failure === 'rate_limited' || failure === 'denied') return;
        // After a conflict it is on the server already, and was changed since. The next refresh shows it.
        if (failure !== 'conflict') continue;
      }
      this.#setWaiting(id, null);
    }
  }

  /** Keeps a new entry on this device until it can be sent, or given null, gives up on it. */
  #wait(id: string, entry: Entry | null, unsure = false): void {
    const item = entry && { entry, by: this.me, ...(unsure && { unsure }) };
    if (!this.#setWaiting(id, item)) throw new ApiError('offline');
    const old = this.#entries.get(id);
    if (entry) this.#set(id, { version: 0, deleted: false, entry });
    else if (old) this.#set(id, { ...old, deleted: true });
  }

  #setWaiting(id: string, item: Waiting | null): boolean {
    if (!changeWaiting(this.id, id, item)) return false;
    const waiting = new Map(this.waiting);
    if (item) waiting.set(id, item);
    else waiting.delete(id);
    this.waiting = waiting;
    return true;
  }

  /** Whether an expense or payment can be changed now. Without a connection, only what was never sent can. */
  canChange(id: string): boolean {
    const waiting = this.waiting.get(id);
    return waiting ? !waiting.unsure || !this.offline : !this.offline;
  }

  /** Opens the copy on this device, unless the server has answered meanwhile. */
  async #showCopy(): Promise<boolean> {
    try {
      const [vault, copy] = await Promise.all([this.#unlock(), loadCopy(this.id)]);
      if (!copy || this.status !== 'loading') return this.status === 'ready';
      await this.#apply(copy.snapshot, vault, copy.saved);
      return true;
    } catch {
      return false;
    }
  }

  async #unlock(): Promise<Vault> {
    return (this.#vault ??= await Vault.open(this.id, this.secret));
  }

  /**
   * Replaces the link, so that the old one and every other device stop working, and
   * encrypts the whole party again with the new one.
   */
  resetLink(): Promise<void> {
    return this.#inOrder(async () => {
      const old = await this.#unlock();
      // An earlier attempt may still reach the server, so always use the same secret.
      const secret = pendingReset(this.id) ?? newSecret();
      const next = await Vault.open(this.id, secret);
      const { party, members, records } = await api.get(this.id, old.token);
      const reseal = (kind: Kind) => async ({ id, version, payload }: RemoteEntry) => {
        const text = await old.unseal(kind, id, payload).catch(() => null);
        // What could not be read before stays as it is.
        return { id, version, payload: text === null ? payload : await next.seal(kind, id, text) };
      };
      const body = {
        token: next.token,
        log: (await this.#log(next, { type: 'reset' })).sealed,
        party: await reseal('party')(party),
        members: await Promise.all(members.map(reseal('member'))),
        records: await Promise.all(records.map(reseal('record'))),
      };
      // Without a copy of the new secret, a lost answer would lock everyone out.
      if (!savePendingReset(this.id, secret)) throw new Error('storage is blocked');
      await this.#adopt(next, await api.reset(this.id, body));
    });
  }

  /** Switches to the new link if an earlier reset worked but its answer was lost. */
  async #finishReset(): Promise<boolean> {
    const secret = pendingReset(this.id);
    if (!secret || secret === this.secret) return false;
    try {
      const vault = await Vault.open(this.id, secret);
      await this.#adopt(vault, await api.get(this.id, vault.token));
      return true;
    } catch {
      return false;
    }
  }

  async #adopt(vault: Vault, snapshot: Snapshot): Promise<void> {
    this.#vault = vault;
    this.secret = vault.secret;
    rememberParty({ id: this.id, secret: vault.secret, name: this.info.name || 'Party' });
    savePendingReset(this.id, null);
    await this.#apply(snapshot, vault);
  }

  join(member: { id: MemberId } | { name: string }): Promise<void> {
    return this.#inOrder(async () => {
      const vault = await this.#unlock();
      const body = 'id' in member ? { id: member.id } : await this.#newMember(member.name);
      const log = 'id' in member ? undefined : (await this.#log(vault, { type: 'member-add', member: body.id }, body.id)).sealed;
      await this.#apply(await api.join(this.id, vault.token, body, log), vault);
    });
  }

  addMember(name: string): Promise<void> {
    return this.#inOrder(async () => {
      const id = newId();
      const text = encode({ name, colour: nextColour(this.people.map((member) => member.colour)) });
      await this.#setMember(await this.#put('member', id, text, { type: 'member-add', member: id },
        (payload, log) => api.saveMember(this.id, { id, version: 0, payload }, log)));
    });
  }

  /** Renames, removes or brings back someone, or changes how to pay them. */
  saveMember({ id, version, name, colour, removed, pay }: Member, change: { name?: string; removed?: boolean; pay?: string }): Promise<void> {
    return this.#inOrder(async () => {
      const text = encode({ name, colour, ...(removed && { removed }), ...(pay && { pay }), ...change });
      const action: Action = change.name !== undefined
        ? { type: 'member-rename', member: id, before: name, after: change.name }
        : change.pay !== undefined ? { type: 'member-pay', member: id, before: pay ?? '', after: change.pay }
        : { type: change.removed ? 'member-remove' : 'member-return', member: id };
      try {
        await this.#setMember(await this.#put('member', id, text, action,
          (payload, log) => api.saveMember(this.id, { id, version, payload }, log)));
      } catch (error) {
        if (isConflict(error)) await this.#setMember(error.current as RemoteEntry);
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
      const text = encode({ ...this.info, ...change });
      const after: Partial<Settings> = { ...change, ...(retentionDays !== this.retentionDays && { retentionDays }) };
      const old: Settings = { ...this.info, retentionDays: this.retentionDays };
      const before = Object.fromEntries(Object.keys(after).map((key) => [key, old[key as keyof Settings]])) as Partial<Settings>;
      try {
        await this.#setParty(await this.#put('party', this.id, text, { type: 'settings', before, after },
          (payload, log) => api.saveParty({ id: this.id, version: this.#version, payload, retentionDays }, log),
          (current) => current.retentionDays === retentionDays));
      } catch (error) {
        if (isConflict(error)) await this.#setParty(error.current as RemoteParty);
        throw error;
      }
    });
  }

  /** Plans to delete the party for everyone in a week, or cancels that. */
  setDeletion(deleting: boolean): Promise<void> {
    return this.#inOrder(async () => {
      const { activity, sealed } = await this.#log(await this.#unlock(), { type: deleting ? 'party-delete' : 'party-keep' });
      const saved = await api.setDeletion(this.id, deleting, sealed);
      this.activity = [activity, ...this.activity];
      this.#updateCopy('party', saved, sealed);
      await this.#setParty(saved);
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

  /** Everyone's signed-in devices. */
  async devices(): Promise<RemoteDevice[]> {
    return (await api.devices(this.id)).devices;
  }

  signOut(device: string): Promise<void> {
    return api.signOut(this.id, device);
  }

  async leaveDevice(): Promise<void> {
    if (this.device) await api.signOut(this.id, this.device.id);
    forgetParty(this.id);
    await deleteCopy(this.id);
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
  async settle(payment: Payment, clears: ClearedDebt[]): Promise<string> {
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
    if (!paymentId) return this.#owed;
    const others = this.settlements.filter((settlement) => settlement.id !== paymentId);
    return calculateDebts(this.expenses, others, this.info.currency, this.info.rounding);
  }

  /** Puts back an earlier version of an expense or payment, even a deleted one. */
  restoreVersion(id: string, entry: Entry): Promise<void> {
    return this.#save(id, entry, false);
  }

  async setDeleted(id: string, deleted: boolean): Promise<void> {
    const stored = this.#entries.get(id);
    if (stored) await this.#save(id, stored.entry, deleted);
  }

  /** Shows the change at once, then saves it. If that fails, the change is undone. */
  async #save(id: string, entry: Entry, deleted: boolean): Promise<void> {
    if (this.waiting.has(id)) {
      if (!this.canChange(id)) throw new ApiError('offline');
      // It may be on its way, so wait for that. Once it has arrived, this is a change like any other.
      const waited = await this.#inOrder(async () => {
        // The server may have it already, so find out before changing it.
        if (this.waiting.get(id)?.unsure) await this.#sendWaiting();
        if (this.waiting.get(id)?.unsure) throw new ApiError('offline');
        if (!this.waiting.has(id)) return false;
        this.#wait(id, deleted ? null : entry);
        return true;
      });
      if (waited) return;
    }
    const before = this.#entries.get(id);
    if (this.offline && !before?.version) return this.#wait(id, deleted ? null : entry);
    const action: Action = {
      type: !before ? 'add' : before.deleted === deleted ? 'edit' : deleted ? 'delete' : 'restore',
      record: id,
      ...(before && before.entry !== entry && { before: before.entry }),
    };
    this.#set(id, { version: before?.version ?? 0, deleted, entry });
    this.#saving++;
    return this.#inOrder(async () => {
      // Read the version now, as an earlier save in the queue may have raised it.
      const version = this.#entries.get(id)?.version ?? 0;
      try {
        const saved = await this.#put('record', id, encode(entry), action,
          (payload, log) => api.saveRecord(this.id, { id, version, deleted, payload }, log),
          (current) => current.deleted === deleted);
        const shown = this.#entries.get(id);
        if (shown) this.#set(id, { ...shown, version: saved.version });
      } catch (error) {
        if (isConflict(error)) {
          const { version, deleted, payload } = error.current as RemoteRecord;
          const text = await (await this.#unlock()).unseal('record', id, payload);
          this.#set(id, { version, deleted, entry: decodeEntry(id, text, this.info.currency) });
        } else {
          this.#set(id, before);
          if (!before && error instanceof ApiError && error.failure === 'offline') {
            this.offline = true;
            return this.#wait(id, entry, true);
          }
        }
        throw error;
      } finally {
        this.#saving--;
      }
    });
  }

  /**
   * Encrypts and sends a change. If an earlier attempt was saved but its answer was
   * lost, the server reports a conflict with what is being sent, which is a success.
   */
  async #put<T extends RemoteEntry>(
    kind: Kind, id: string, text: string, action: Action,
    send: (payload: string, log: Log) => Promise<T>, same: (current: T) => boolean = () => true, by = this.me,
  ): Promise<T> {
    const vault = await this.#unlock();
    try {
      const { activity, sealed } = await this.#log(vault, action, by);
      const saved = await send(await vault.seal(kind, id, text), sealed);
      this.activity = [activity, ...this.activity];
      this.#updateCopy(kind, saved, sealed);
      return saved;
    } catch (error) {
      if (isConflict(error)) {
        const current = error.current as T;
        if (same(current) && (await vault.unseal(kind, id, current.payload)) === text) return current;
      }
      throw error;
    }
  }

  #updateCopy(kind: Kind, saved: RemoteEntry, log: Log): void {
    const old = this.#snapshot;
    if (!old) return;
    const replace = <T extends RemoteEntry>(entries: T[]) => [...entries.filter((entry) => entry.id !== saved.id), saved as T];
    this.#snapshot = {
      ...old,
      ...(kind === 'party' && { party: saved as RemoteParty }),
      ...(kind === 'member' && { members: replace(old.members) }),
      records: [...(kind === 'record' ? replace(old.records) : old.records), { ...log, version: 1, deleted: false }],
    };
    this.updated = Date.now();
    void saveCopy(this.id, { snapshot: this.#snapshot, saved: this.updated });
  }

  async #log(vault: Vault, action: Action, by = this.me): Promise<{ activity: Activity; sealed: Log }> {
    const activity: Activity = { id: newId(), by, at: Date.now(), action };
    const payload = await vault.seal('record', activity.id, encode({ type: 'activity', activity }));
    return { activity, sealed: { id: activity.id, payload } };
  }

  #set(id: string, stored: StoredEntry | undefined): void {
    const entries = new Map(this.#entries);
    if (stored) entries.set(id, stored);
    else entries.delete(id);
    this.#entries = entries;
  }

  async #setMember({ id, version, payload }: RemoteEntry): Promise<void> {
    const member = { id, version, ...decodeMember(await (await this.#unlock()).unseal('member', id, payload)) };
    this.people = [...this.people.filter((other) => other.id !== member.id), member].sort(byColour);
  }

  async #setParty(remote: RemoteParty): Promise<void> {
    this.info = decodeParty(await (await this.#unlock()).unseal('party', this.id, remote.payload));
    this.#version = remote.version;
    this.retentionDays = remote.retentionDays;
    this.deleteOn = remote.deleteOn;
    this.#remember();
  }

  /** Keeps this device's list of parties up to date. */
  #remember(): void {
    const known = knownParties().find((party) => party.id === this.id);
    const [opened, keep, deleteOn] = [today(), this.retentionDays, this.deleteOn];
    if (known?.name !== this.info.name || known.secret !== this.secret || known.opened !== opened || known.keep !== keep || known.deleteOn !== deleteOn) {
      rememberParty({ id: this.id, secret: this.secret, name: this.info.name, opened, keep, deleteOn });
    }
  }

  async #newMember(name: string) {
    const id = newId();
    const colour = nextColour(this.people.map((member) => member.colour));
    return { id, payload: await (await this.#unlock()).seal('member', id, encode({ name, colour })) };
  }

  #inOrder<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => {});
    return result;
  }

  /** Shows what the server sent, unless something is being saved, which it could overwrite. */
  async #apply(snapshot: Snapshot, vault: Vault, saved?: number): Promise<void> {
    const info = decodeParty(await vault.unseal('party', this.id, snapshot.party.payload));
    const members = (await Promise.all(snapshot.members.map(async ({ id, version, payload }) =>
      ({ id, version, ...decodeMember(await vault.unseal('member', id, payload)) })))).sort(byColour);
    const entries = new Map<string, StoredEntry>();
    const activity: Activity[] = [];
    let unreadable = 0;
    await Promise.all(snapshot.records.map(async ({ id, version, deleted, payload }) => {
      try {
        const record = decodeRecord(id, await vault.unseal('record', id, payload), info.currency);
        if (record.type === 'activity') activity.push(record.activity);
        else entries.set(id, { version, deleted, entry: record });
      } catch {
        if (!deleted) unreadable++;
      }
    }));
    // Decrypting takes a moment, so check only now.
    if (this.#saving) return;
    const waiting = new Map<string, Waiting>();
    for (const item of loadWaiting(this.id)) {
      const id = idOf(item.entry);
      try {
        // If the server has it, it arrived after all.
        if (entries.has(id)) changeWaiting(this.id, id, null);
        else {
          entries.set(id, { version: 0, deleted: false, entry: decodeEntry(id, encode(item.entry), info.currency) });
          waiting.set(id, item);
        }
      } catch {
        // Leave it, as a newer version of the app may understand it.
      }
    }
    // The server's answer may have come first.    // The server's answer may have come first.
    if (saved !== undefined && this.status !== 'loading') return;
    this.offline = saved !== undefined;
    this.updated = saved ?? Date.now();
    this.#snapshot = snapshot;
    this.info = info;
    this.#version = snapshot.party.version;
    this.retentionDays = snapshot.party.retentionDays;
    this.deleteOn = snapshot.party.deleteOn;
    this.people = members;
    this.#entries = entries;
    this.waiting = waiting;
    this.activity = activity.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
    this.unreadable = unreadable;
    this.device = snapshot.device;
    // Someone who was removed has to choose who they are again.
    const present = this.members.some((member) => member.id === snapshot.device?.memberId);
    this.status = present ? 'ready' : 'join';
    if (present && saved === undefined) this.#remember();
    // Someone who has not joined, or was signed out, should leave nothing behind.
    if (saved === undefined) void (present ? saveCopy(this.id, { snapshot, saved: this.updated }) : deleteCopy(this.id));
  }
}
