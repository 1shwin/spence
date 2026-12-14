import type { Snapshot } from './api';

/**
 * Copies of parties on this device, for reading them offline. They are kept exactly
 * as the server sent them, so they are still encrypted. Storage can be blocked or
 * full, which only means there is no copy.
 */
export interface Copy { snapshot: Snapshot; saved: number }

const STORE = 'parties';

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const opening = indexedDB.open('spence', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
      opening.onerror = () => resolve(undefined);
      opening.onsuccess = () => {
        const db = opening.result;
        try {
          const transaction = db.transaction(STORE, mode);
          const request = action(transaction.objectStore(STORE));
          transaction.oncomplete = () => resolve(request.result);
          transaction.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
        db.close(); // waits for the transaction
      };
    } catch {
      resolve(undefined);
    }
  });
}

export const saveCopy = (party: string, copy: Copy) => run('readwrite', (store) => store.put(copy, party));
export const deleteCopy = (party: string) => run('readwrite', (store) => store.delete(party));
export const loadCopy = (party: string) =>
  run('readonly', (store) => store.get(party) as IDBRequest<Copy | undefined>);
