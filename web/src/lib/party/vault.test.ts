import { describe, expect, it } from 'vitest';
import { newId, newSecret } from './ids';
import { LockedError, Vault } from './vault';

const party = newId();
const secret = newSecret();
const vault = await Vault.open(party, secret);

describe('vault', () => {
  it('reads back what it seals, with the same link on another device', async () => {
    const text = '{"name":"गोवा 🏖️"}';
    const sealed = await vault.seal('party', party, text);
    expect(sealed).not.toContain('name');
    expect(await (await Vault.open(party, secret)).unseal('party', party, sealed)).toBe(text);
  });

  it('never seals the same text the same way twice', async () => {
    expect(await vault.seal('record', 'r', 'lunch')).not.toBe(await vault.seal('record', 'r', 'lunch'));
  });

  it('refuses another link, entry, kind or party, plain text and altered data', async () => {
    const sealed = await vault.seal('record', 'r', 'lunch');
    const last = sealed.slice(-2) === 'AA' ? 'BB' : 'AA';
    const attempts = [
      async () => (await Vault.open(party, newSecret())).unseal('record', 'r', sealed),
      async () => (await Vault.open(newId(), secret)).unseal('record', 'r', sealed),
      () => vault.unseal('record', 's', sealed),
      () => vault.unseal('member', 'r', sealed),
      () => vault.unseal('record', 'r', 'lunch'),
      () => vault.unseal('record', 'r', 'e1.'),
      () => vault.unseal('record', 'r', 'e1.%'),
      () => vault.unseal('record', 'r', sealed.slice(0, -2) + last),
    ];
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(LockedError);
  });

  it('derives a token the server accepts, unlike the secret', async () => {
    // Links that exist depend on this never changing. The value comes from OpenSSL.
    expect((await Vault.open(party, 'a secret')).token).toBe('yUmBncs_65oCCFsMe6sb62Khox2qtUbovzSC_pkX_b4');
    expect(vault.token).toMatch(/^[\w-]{43}$/);
    expect(vault.token).not.toContain(secret);
  });

  it('needs a secret', async () => {
    await expect(Vault.open(party, '')).rejects.toThrow(LockedError);
  });
});
