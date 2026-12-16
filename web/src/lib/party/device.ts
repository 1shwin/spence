import type { Draft, SavedExpense } from '../form/draft';
import type { PaymentDraft } from '../form/payment';
import type { Currency } from '../money';
import { idOf, type Entry, type SavedSettlement } from './codec';

/** Parties opened on this device. Losing this only means opening the link again. */
export interface KnownParty {
  id: string;
  secret: string;
  name: string;
  /** The day this device last reached it, such as 2026-12-14. */
  opened?: string;
  /** How many days without use it is kept. */
  keep?: number;
  /** The day it will be deleted for everyone, if someone chose to. */
  deleteOn?: string | undefined;
  /** What its person was owed, or owed if negative, when this device last had it open. */
  balance?: { amount: number; currency: Currency };
  /** Who this device belongs to there. */
  me?: { name: string; colour: number };
}

const WARNING_DAYS = 14;

/**
 * The day a party may be deleted, if that is near and nobody has opened it since this
 * device did. Asking the server would show it which parties belong to one device.
 */
export function expiryOf({ opened, keep, deleteOn }: KnownParty, now = new Date()): { date: string; passed: boolean; chosen?: true } | null {
  if (deleteOn) return { date: deleteOn, passed: now.toISOString().slice(0, 10) >= deleteOn, chosen: true };
  if (!opened || !keep) return null;
  const expires = new Date(`${opened}T00:00Z`).getTime() + keep * 86_400_000;
  const left = (expires - now.getTime()) / 86_400_000;
  // Short periods should not warn all the time.
  return left > Math.min(WARNING_DAYS, keep / 3) ? null : { date: new Date(expires).toISOString().slice(0, 10), passed: left <= 0 };
}

const KEY = 'spence.parties';

export function knownParties(): KnownParty[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value)
      ? value.filter((p) => ['id', 'secret', 'name'].every((key) => typeof p?.[key] === 'string'))
      : [];
  } catch {
    return [];
  }
}

function save(parties: KnownParty[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(parties));
  } catch {
    // Storage can be blocked. The link still works.
  }
}

let asked = false;

/** Asks the browser not to clear links and unsent entries when space runs low. It may say no. */
async function keepStorage(): Promise<void> {
  if (asked) return;
  asked = true;
  try {
    // Some browsers ask the person, so not again once it is granted.
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Older browsers cannot do this, and neither can pages without HTTPS.
  }
}

/** Moves a party to the top of the list, keeping whatever else is known about it. */
export function rememberParty(party: KnownParty): void {
  const known = knownParties();
  save([{ ...known.find(({ id }) => id === party.id), ...party }, ...known.filter(({ id }) => id !== party.id)]);
  void keepStorage();
}

export function rememberBalance(id: string, amount: number, currency: Currency, me: { name: string; colour: number }): void {
  save(knownParties().map((party) => (party.id === id ? { ...party, balance: { amount, currency }, me } : party)));
}

export function forgetParty(id: string): void {
  save(knownParties().filter((known) => known.id !== id));
  saveUnfinished(id, 'expense');
  saveUnfinished(id, 'payment');
  savePendingReset(id, null);
  try {
    localStorage.removeItem(lookKey(id));
    localStorage.removeItem(waitingKey(id));
  } catch {
    // Then nothing was stored either.
  }
}

/** Something added without a connection, to be sent later. Like a draft, it is only on this device. */
export interface Waiting {
  entry: Entry;
  /** Who added it. */
  by: string;
  /** It was sent but nothing came back, so the server may have it already. */
  unsure?: boolean;
}

const waitingKey = (party: string) => `spence.waiting.${party}`;

/** In the order they were added, which is the order to send them in. */
export function loadWaiting(party: string): Waiting[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(waitingKey(party)) ?? '[]');
    return Array.isArray(value) ? value.filter((item) => item?.entry?.expense || item?.entry?.settlement) : [];
  } catch {
    return [];
  }
}

/** Adds or replaces one, or given null, removes it. Returns false if it could not be stored. */
export function changeWaiting(party: string, id: string, item: Waiting | null): boolean {
  const old = loadWaiting(party);
  const known = old.some(({ entry }) => idOf(entry) === id);
  const next = [...old.flatMap((other) => (idOf(other.entry) !== id ? [other] : item ? [item] : [])), ...(item && !known ? [item] : [])];
  try {
    if (next.length) localStorage.setItem(waitingKey(party), JSON.stringify(next));
    else localStorage.removeItem(waitingKey(party));
    return true;
  } catch {
    return false;
  }
}

const lookKey = (party: string) => `spence.look.${party}`;

/** When the newest change was made that this device has shown, or null if it never opened the party. */
export function lastLook(party: string): number | null {
  try {
    return Number(localStorage.getItem(lookKey(party))) || null;
  } catch {
    return null;
  }
}

export function rememberLook(party: string, at: number): void {
  try {
    localStorage.setItem(lookKey(party), String(at));
  } catch {
    // Changes are then not marked as new.
  }
}

const GRAPH = 'spence.graph';

/** Whether the graph was last hidden on this device. On a very short screen it starts hidden. */
export function graphHidden(): boolean {
  try {
    const saved = localStorage.getItem(GRAPH);
    if (saved) return saved === 'hidden';
  } catch {
    // Storage can be blocked.
  }
  return innerHeight < 560;
}

export function rememberGraph(hidden: boolean): void {
  try {
    localStorage.setItem(GRAPH, hidden ? 'hidden' : 'shown');
  } catch {
    // It only matters until the page is closed.
  }
}

const resetKey = (party: string) => `spence.reset.${party}`;

/**
 * Keeps the new secret while a link is being reset. If the server's answer is lost,
 * this is the only copy, and without it nobody could open the party again.
 * Returns whether it was stored.
 */
export function savePendingReset(party: string, secret: string | null): boolean {
  try {
    if (secret) localStorage.setItem(resetKey(party), secret);
    else localStorage.removeItem(resetKey(party));
    return true;
  } catch {
    return false;
  }
}

export function pendingReset(party: string): string | null {
  try {
    return localStorage.getItem(resetKey(party));
  } catch {
    return null;
  }
}
export const partyPath = (party: { id: string; secret: string }) => `/p/${party.id}${party.secret && `#${party.secret}`}`;

/** Finds the party in a pasted link, or returns null if part of it is missing. */
export function readLink(text: string): { id: string; secret: string; host: string } | null {
  const match = /(?:\/\/([^/\s]+))?\/p\/([\w-]{16,64})#([\w-]{20,})/.exec(text);
  return match && { host: match[1] ?? '', id: match[2]!, secret: match[3]! };
}

/** An expense or payment that was being written when the app closed. */
export type Unfinished =
  | { kind: 'expense'; draft: Draft; opened: SavedExpense | null }
  | { kind: 'payment'; draft: PaymentDraft; opened: SavedSettlement | null };
type Kind = Unfinished['kind'];

const draftKey = (party: string, kind: Kind) => `spence.${kind}.${party}`;

/** Keeps what was typed, or given only a kind, forgets it. */
export function saveUnfinished(party: string, unfinished: Unfinished | Kind): void {
  try {
    if (typeof unfinished === 'string') localStorage.removeItem(draftKey(party, unfinished));
    else localStorage.setItem(draftKey(party, unfinished.kind), JSON.stringify(unfinished));
  } catch {
    // Storage can be blocked. Only the safety net is lost.
  }
}

export function loadUnfinished(party: string): Unfinished | null {
  for (const kind of ['expense', 'payment'] as const) {
    try {
      const value = JSON.parse(localStorage.getItem(draftKey(party, kind)) ?? 'null') as Unfinished | null;
      if (value?.kind === 'expense' && Array.isArray(value.draft?.members) && Array.isArray(value.draft.payers)) return value;
      if (value?.kind === 'payment' && typeof value.draft?.amount === 'string') return value;
    } catch {
      // Ignore a draft that cannot be read.
    }
  }
  return null;
}
