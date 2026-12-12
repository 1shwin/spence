import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

const random = (length: number) => base64url(crypto.getRandomValues(new Uint8Array(length)));

export const newId = () => random(16);
export const newSecret = () => random(32);

/**
 * Proves to the server that someone has the link. The secret itself stays on the
 * device, so it can also become an encryption key later.
 */
export function accessToken(secret: string): string {
  return base64url(hkdf(sha256, encoder.encode(secret), undefined, encoder.encode('spence access v1'), 32));
}
