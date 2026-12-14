import { base64url, fromBase64url } from './ids';

/**
 * Encrypts everything the server stores, with a key that only the link holds.
 *
 * Each payload is AES-GCM with a new random nonce, written as "e1." followed by
 * the nonce and ciphertext. The party, kind and ID are authenticated with it, so
 * the server cannot pass one entry off as another. It can still withhold changes
 * or return an older version of an entry.
 */

export type Kind = 'party' | 'member' | 'record';

/** The secret does not fit the data: the link is wrong or incomplete, or the data was altered. */
export class LockedError extends Error {}
/** Browsers offer encryption only over HTTPS, or on the same computer. */
export class InsecureError extends Error {}

const PREFIX = 'e1.';
const NONCE = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export class Vault {
  private constructor(
    private readonly party: string,
    readonly secret: string,
    /** Proves to the server that someone has the link, without revealing the key. */
    readonly token: string,
    private readonly key: CryptoKey,
  ) {}

  static async open(party: string, secret: string): Promise<Vault> {
    if (!crypto.subtle) throw new InsecureError();
    if (!secret) throw new LockedError();
    const source = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
    const derivation = (purpose: string) =>
      ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(purpose) });
    const [token, key] = await Promise.all([
      crypto.subtle.deriveBits(derivation('spence access v1'), source, 256),
      crypto.subtle.deriveKey(derivation('spence encryption v1'), source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    ]);
    return new Vault(party, secret, base64url(new Uint8Array(token)), key);
  }

  async seal(kind: Kind, id: string, text: string): Promise<string> {
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
    const sealed = await crypto.subtle.encrypt(this.#settings(kind, id, nonce), this.key, encoder.encode(text));
    const bytes = new Uint8Array(NONCE + sealed.byteLength);
    bytes.set(nonce);
    bytes.set(new Uint8Array(sealed), NONCE);
    return PREFIX + base64url(bytes);
  }

  async unseal(kind: Kind, id: string, payload: string): Promise<string> {
    // Never accept plain text, or the server could make up entries.
    if (!payload.startsWith(PREFIX)) throw new LockedError();
    try {
      const bytes = fromBase64url(payload.slice(PREFIX.length));
      const settings = this.#settings(kind, id, bytes.slice(0, NONCE));
      return decoder.decode(await crypto.subtle.decrypt(settings, this.key, bytes.slice(NONCE)));
    } catch {
      throw new LockedError();
    }
  }

  #settings(kind: Kind, id: string, iv: Uint8Array<ArrayBuffer>) {
    return { name: 'AES-GCM', iv, additionalData: encoder.encode(`spence/${this.party}/${kind}/${id}`) };
  }
}
