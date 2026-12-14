export interface RemoteEntry { id: string; version: number; payload: string }
export interface RemoteRecord extends RemoteEntry { deleted: boolean }
/** `deleteOn` is the day it will be deleted, in UTC, if someone chose to. */
export interface RemoteParty extends RemoteEntry { retentionDays: number; deleteOn?: string }
/** `lastSeen` is a day in UTC, such as 2026-12-14. */
export interface RemoteDevice { id: string; memberId: string; lastSeen: string }
export interface Snapshot {
  party: RemoteParty;
  members: RemoteEntry[];
  records: RemoteRecord[];
  /** Null when the link is valid but this device has not joined. */
  device: { id: string; memberId: string } | null;
}

export type Failure = 'offline' | 'denied' | 'conflict' | 'rate_limited' | 'full' | 'other';

export class ApiError extends Error {
  constructor(readonly failure: Failure, readonly current?: unknown) {
    super(failure);
  }
}

async function request<T>(method: string, path: string, body?: unknown, token?: string, timeout = 20_000): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/parties${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status === 204) return undefined as T;
    const result = await response.json();
    if (response.ok) return result as T;
    const known = ['denied', 'conflict', 'rate_limited', 'full'].includes(result.error);
    throw new ApiError(known ? result.error : 'other', result.current);
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError('offline');
  }
}

type New = { id: string; payload: string };
/** A log entry to store together with a change. */
export type Log = New;
type Sealed = Pick<RemoteEntry, 'id' | 'version' | 'payload'>;
type NewMember = { id: string; payload?: string };

export const api = {
  /** `members` and `records` are for importing a party. */
  create: (body: {
    id: string; token: string; payload: string; member: NewMember; retentionDays?: number; members?: New[]; records?: New[];
  }) => request<Snapshot>('POST', '', body, undefined, 120_000),
  get: (party: string, token?: string) => request<Snapshot>('GET', `/${party}`, undefined, token),
  join: (party: string, token: string, member: NewMember, log?: Log) =>
    request<Snapshot>('POST', `/${party}/devices`, { member, ...(log && { log }) }, token),
  /** Replaces the link's token and everything in the party, which must be complete and up to date. */
  reset: (party: string, body: { token: string; log: Log; party: Sealed; members: Sealed[]; records: Sealed[] }) =>
    request<Snapshot>('POST', `/${party}/reset`, body, undefined, 120_000),
  devices: (party: string) => request<{ devices: RemoteDevice[] }>('GET', `/${party}/devices`),
  signOut: (party: string, device: string) => request<void>('DELETE', `/${party}/devices/${device}`),
  saveParty: ({ id, ...body }: Omit<RemoteParty, 'deleteOn'>, log: Log) => request<RemoteParty>('PUT', `/${id}`, { ...body, log }),
  /** Plans to delete the party for everyone, or cancels that. */
  setDeletion: (party: string, deleting: boolean, log: Log) =>
    request<RemoteParty>('PUT', `/${party}/deletion`, { deleting, log }),
  saveMember: (party: string, member: RemoteEntry, log: Log) =>
    request<RemoteEntry>('PUT', `/${party}/members/${member.id}`, { version: member.version, payload: member.payload, log }),
  saveRecord: (party: string, { id, ...body }: RemoteRecord, log: Log) =>
    request<RemoteRecord>('PUT', `/${party}/records/${id}`, { ...body, log }),
};

export function failureText(error: unknown, result = 'Nothing was saved.'): string {
  switch (error instanceof ApiError ? error.failure : 'other') {
    case 'offline': return `You seem to be offline. ${result}`;
    case 'denied': return 'This device is no longer signed in. Open the party link again.';
    case 'rate_limited': return 'Too many changes at once. Wait a minute and try again.';
    case 'full': return 'This party is full.';
    case 'conflict': return `Someone else changed this first. ${result}`;
    default: return `Something went wrong. ${result}`;
  }
}
