import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptVault, decryptVault } from '../src/crypto.js';
import { encryptVault as webEncrypt, decryptVault as webDecrypt } from '../web/crypto.js';

test('encryptVault and decryptVault round-trip', async () => {
  const vault = {
    version: 1,
    updatedAt: '2026-12-06T00:00:00.000Z',
    entries: [{ id: '1', title: 'GitHub', username: 'alice', password: 's3cr3t-value!' }],
  };

  // Use 1000 iterations in unit test for speed; default is 600_000
  const env = await encryptVault(vault, 'correct horse battery staple', 1000);
  assert.equal(env.version, 1);
  assert.equal(env.kdf, 'pbkdf2-sha256');
  assert.equal(env.iterations, 1000);
  assert.ok(env.salt);
  assert.ok(env.iv);
  assert.ok(env.ciphertext);
  assert.equal(env.ciphertext.includes('alice'), false);

  const decrypted = await decryptVault(env, 'correct horse battery staple');
  assert.deepEqual(decrypted, vault);
});

test('decryptVault rejects wrong master password', async () => {
  const env = await encryptVault({ entries: [] }, 'right-password', 1000);
  await assert.rejects(
    () => decryptVault(env, 'wrong-password'),
    /wrong master password|Decryption failed/i
  );
});

test('decryptVault rejects tampered ciphertext', async () => {
  const env = await encryptVault({ entries: [{ title: 'Bank' }] }, 'my-pass', 1000);
  const tampered = {
    ...env,
    ciphertext: env.ciphertext.slice(0, -4) + 'AAAA',
  };
  await assert.rejects(() => decryptVault(tampered, 'my-pass'));
});

test('CLI crypto and PWA web/crypto are 100% interoperable', async () => {
  const sample = { version: 1, entries: [{ title: 'Mobile', password: 'abc' }] };
  const fromCli = await encryptVault(sample, 'shared-master', 1000);
  const readByWeb = await webDecrypt(fromCli, 'shared-master');
  assert.deepEqual(readByWeb, sample);

  const fromWeb = await webEncrypt(sample, 'shared-master', 1000);
  const readByCli = await decryptVault(fromWeb, 'shared-master');
  assert.deepEqual(readByCli, sample);
});
