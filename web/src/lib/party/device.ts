import type { Draft, SavedExpense } from '../form/draft';
import type { PaymentDraft } from '../form/payment';
import type { SavedSettlement } from './codec';

/** Parties opened on this device. Losing this only means opening the link again. */
export interface KnownParty { id: string; secret: string; name: string }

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

export const rememberParty = (party: KnownParty) =>
  save([party, ...knownParties().filter((known) => known.id !== party.id)]);
export function forgetParty(id: string): void {
  save(knownParties().filter((known) => known.id !== id));
  saveUnfinished(id, 'expense');
  saveUnfinished(id, 'payment');
  savePendingReset(id, null);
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
