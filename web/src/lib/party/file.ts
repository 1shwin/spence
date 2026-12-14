import { decodeEntry, decodeMember, decodeParty, encode, type Entry, type MemberInfo, type PartyInfo } from './codec';

/** A party as a readable file. Amounts are in the smallest unit, such as paise. */
export interface PartyFile {
  party: PartyInfo;
  retentionDays: number;
  members: (MemberInfo & { id: string })[];
  entries: { id: string; entry: Entry }[];
}

const idOf = (entry: Entry) => (entry.type === 'expense' ? entry.expense.id : entry.settlement.id);

export function writeFile({ party, retentionDays, members, entries }: Omit<PartyFile, 'entries'> & { entries: Entry[] }): string {
  return JSON.stringify({
    app: 'spence', format: 1, exported: new Date().toISOString(),
    amounts: 'in the smallest unit of their currency, such as paise or cents',
    party, retentionDays,
    members: members.map(({ id, name, colour, removed, pay }) => ({ id, name, colour, ...(removed && { removed }), ...(pay && { pay }) })),
    expenses: entries.flatMap((entry) => (entry.type === 'expense' ? [entry.expense] : [])),
    payments: entries.flatMap((entry) => (entry.type === 'settlement' ? [entry.settlement] : [])),
  }, null, 2);
}

/** Reads a file, checking everything as if it came from the server. Throws if anything is wrong. */
export function readFile(text: string): PartyFile {
  const file = JSON.parse(text);
  if (file?.app !== 'spence' || file.format !== 1) throw new Error('Not a Spence file');
  const party = decodeParty(encode(file.party));
  const ids = new Set<string>();
  const unique = (id: unknown): string => {
    if (typeof id !== 'string' || !/^[\w-]{16,64}$/.test(id) || ids.has(id)) throw new Error('Bad ID');
    ids.add(id);
    return id;
  };
  const list = (value: unknown): any[] => {
    if (!Array.isArray(value)) throw new Error('Missing list');
    return value;
  };
  const members = list(file.members).map((member) => ({ id: unique(member?.id), ...decodeMember(encode(member)) }));
  if (!members.length) throw new Error('Nobody in it');
  const entries = [
    ...list(file.expenses).map((expense): Entry => ({ type: 'expense', expense })),
    ...list(file.payments).map((settlement): Entry => ({ type: 'settlement', settlement })),
  ].map((entry) => {
    const id = unique(entry && idOf(entry));
    return { id, entry: decodeEntry(id, encode(entry), party.currency) };
  });
  const days = file.retentionDays;
  return { party, members, entries, retentionDays: Number.isInteger(days) && days >= 7 && days <= 730 ? days : 90 };
}

/** Offers the file in the share menu on phones that allow it, or else downloads it. */
export async function saveFile(name: string, text: string): Promise<boolean> {
  const file = new File([text], name, { type: 'application/json' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return true;
}

export const fileName = (party: string, date: string) =>
  `${party.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'party'}-${date}.json`;
