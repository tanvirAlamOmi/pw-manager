/**
 * Vault data model, CRUD operations, search, and CSPRNG password generator.
 */

const CHARSETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{}|;:,.<>?',
};

/**
 * Create a new empty vault structure.
 * @returns {{ version: number, updatedAt: string, entries: Array<object> }}
 */
export function createEmptyVault() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries: [],
  };
}

/**
 * Add a new password entry to the vault.
 * @param {object} vault
 * @param {{ title: string, username?: string, password: string, url?: string, notes?: string }} data
 * @returns {object}
 */
export function addEntry(vault, data) {
  const title = (data.title ?? '').trim();
  if (!title) {
    throw new Error('Entry title is required.');
  }
  if (!data.password) {
    throw new Error('Entry password is required.');
  }

  const now = new Date().toISOString();
  const entry = {
    id: globalThis.crypto.randomUUID(),
    title,
    username: (data.username ?? '').trim(),
    password: data.password,
    url: (data.url ?? '').trim(),
    notes: (data.notes ?? '').trim(),
    createdAt: now,
    updatedAt: now,
  };

  return {
    ...vault,
    updatedAt: now,
    entries: [...(vault.entries || []), entry],
  };
}

/**
 * Update an existing entry by ID.
 * @param {object} vault
 * @param {string} id
 * @param {object} patch
 * @returns {object}
 */
export function updateEntry(vault, id, patch) {
  const idx = (vault.entries || []).findIndex((e) => e.id === id);
  if (idx === -1) {
    throw new Error(`Entry not found: ${id}`);
  }

  const existing = vault.entries[idx];
  const now = new Date().toISOString();
  const updated = {
    ...existing,
    title: patch.title !== undefined ? patch.title.trim() : existing.title,
    username: patch.username !== undefined ? patch.username.trim() : existing.username,
    password: patch.password !== undefined ? patch.password : existing.password,
    url: patch.url !== undefined ? patch.url.trim() : existing.url,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updatedAt: now,
  };

  if (!updated.title) {
    throw new Error('Entry title cannot be empty.');
  }
  if (!updated.password) {
    throw new Error('Entry password cannot be empty.');
  }

  const entries = [...vault.entries];
  entries[idx] = updated;
  return {
    ...vault,
    updatedAt: now,
    entries,
  };
}

/**
 * Delete an entry by ID.
 * @param {object} vault
 * @param {string} id
 * @returns {object}
 */
export function deleteEntry(vault, id) {
  const entries = (vault.entries || []).filter((e) => e.id !== id);
  if (entries.length === (vault.entries || []).length) {
    throw new Error(`Entry not found: ${id}`);
  }
  return {
    ...vault,
    updatedAt: new Date().toISOString(),
    entries,
  };
}

/**
 * Search entries case-insensitively across title, username, url, and notes.
 * @param {object} vault
 * @param {string} query
 * @returns {Array<object>}
 */
export function searchEntries(vault, query = '') {
  const q = query.trim().toLowerCase();
  const entries = vault.entries || [];
  if (!q) return entries;

  return entries.filter((e) =>
    [e.title, e.username, e.url, e.notes]
      .filter(Boolean)
      .some((field) => field.toLowerCase().includes(q))
  );
}

/**
 * Unbiased random integer in [0, max) using crypto.getRandomValues.
 * @param {number} max
 * @returns {number}
 */
function randomInt(max) {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  while (true) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return buf[0] % max;
    }
  }
}

/**
 * Generate a cryptographically strong random password.
 * @param {number} [length=20]
 * @param {{ lower?: boolean, upper?: boolean, digits?: boolean, symbols?: boolean }} [options]
 * @returns {string}
 */
export function generatePassword(length = 20, options = {}) {
  const { lower = true, upper = true, digits = true, symbols = true } = options;
  if (!Number.isInteger(length) || length < 8 || length > 128) {
    throw new Error('Password length must be an integer between 8 and 128.');
  }

  const activeSets = [];
  if (lower) activeSets.push(CHARSETS.lower);
  if (upper) activeSets.push(CHARSETS.upper);
  if (digits) activeSets.push(CHARSETS.digits);
  if (symbols) activeSets.push(CHARSETS.symbols);

  if (activeSets.length === 0) {
    throw new Error('At least one character set must be enabled.');
  }

  const fullPool = activeSets.join('');
  const chars = [];

  // Guarantee at least one character from each active charset.
  for (const set of activeSets) {
    chars.push(set[randomInt(set.length)]);
  }

  for (let i = chars.length; i < length; i++) {
    chars.push(fullPool[randomInt(fullPool.length)]);
  }

  // Fisher-Yates shuffle with CSPRNG.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

