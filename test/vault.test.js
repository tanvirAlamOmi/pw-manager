import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyVault,
  addEntry,
  updateEntry,
  deleteEntry,
  searchEntries,
  generatePassword,
} from '../src/vault.js';

test('vault CRUD and search lifecycle', () => {
  let vault = createEmptyVault();
  assert.equal(vault.entries.length, 0);

  vault = addEntry(vault, {
    title: 'GitHub',
    username: 'dev@example.com',
    password: 'pw1',
    url: 'https://github.com',
  });
  vault = addEntry(vault, {
    title: 'Gmail',
    username: 'dev@gmail.com',
    password: 'pw2',
  });

  assert.equal(vault.entries.length, 2);
  assert.equal(searchEntries(vault, 'git').length, 1);
  assert.equal(searchEntries(vault, 'dev@').length, 2);

  const id = vault.entries[0].id;
  vault = updateEntry(vault, id, { title: 'GitHub Work', password: 'pw1-updated' });
  assert.equal(vault.entries[0].title, 'GitHub Work');
  assert.equal(vault.entries[0].password, 'pw1-updated');

  vault = deleteEntry(vault, id);
  assert.equal(vault.entries.length, 1);
  assert.equal(vault.entries[0].title, 'Gmail');
});

test('generatePassword respects length and character classes', () => {
  const pw = generatePassword(24);
  assert.equal(pw.length, 24);
  assert.match(pw, /[a-z]/);
  assert.match(pw, /[A-Z]/);
  assert.match(pw, /[0-9]/);
  assert.match(pw, /[^a-zA-Z0-9]/);
});
