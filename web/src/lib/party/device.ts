import type { Draft, SavedExpense } from '../form/draft';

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
  saveUnfinished(id, null);
}
export const partyPath = (party: { id: string; secret: string }) => `/p/${party.id}${party.secret && `#${party.secret}`}`;

/** An expense that was being written when the app closed. */
export interface Unfinished { draft: Draft; opened: SavedExpense | null }

const draftKey = (party: string) => `spence.draft.${party}`;

export function saveUnfinished(party: string, unfinished: Unfinished | null): void {
  try {
    if (unfinished) localStorage.setItem(draftKey(party), JSON.stringify(unfinished));
    else localStorage.removeItem(draftKey(party));
  } catch {
    // Storage can be blocked. Only the safety net is lost.
  }
}

export function loadUnfinished(party: string): Unfinished | null {
  try {
    const value = JSON.parse(localStorage.getItem(draftKey(party)) ?? 'null') as Unfinished | null;
    return value && Array.isArray(value.draft?.members) && Array.isArray(value.draft.payers) ? value : null;
  } catch {
    return null;
  }
}
