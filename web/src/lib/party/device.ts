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
export const forgetParty = (id: string) => save(knownParties().filter((known) => known.id !== id));
export const partyPath = (party: { id: string; secret: string }) => `/p/${party.id}${party.secret && `#${party.secret}`}`;
