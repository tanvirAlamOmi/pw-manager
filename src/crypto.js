/**
 * Zero-knowledge vault encryption/decryption using standard Web Crypto API.
 * Uses PBKDF2-HMAC-SHA256 (600,000 iterations) + AES-256-GCM.
 * Identical implementation is used in both Node.js CLI and Browser PWA.
 */

export const PBKDF2_ITERATIONS = 600_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encode a Uint8Array to a base64 string without stack overflow on large payloads.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function toBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decode a base64 string to a Uint8Array.
 * @param {string} base64
 * @returns {Uint8Array}
 */
export function fromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Derive a 256-bit AES-GCM key from a master password and salt.
 * @param {string} masterPassword
 * @param {Uint8Array} salt
 * @param {number} iterations
 * @returns {Promise<CryptoKey>}
 */
async function deriveKey(masterPassword, salt, iterations) {
  const subtle = globalThis.crypto.subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(masterPassword),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt a vault object into a versioned JSON envelope.
 * @param {object} vaultObj
 * @param {string} masterPassword
 * @param {number} [iterations=PBKDF2_ITERATIONS]
 * @returns {Promise<object>}
 */
export async function encryptVault(vaultObj, masterPassword, iterations = PBKDF2_ITERATIONS) {
  if (!masterPassword || typeof masterPassword !== 'string') {
    throw new Error('Master password must be a non-empty string.');
  }

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(masterPassword, salt, iterations);

  const plaintext = encoder.encode(JSON.stringify(vaultObj));
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  return {
    version: 1,
    kdf: 'pbkdf2-sha256',
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuffer)),
  };
}

/**
 * Decrypt a versioned JSON envelope back into a vault object.
 * @param {object} envelope
 * @param {string} masterPassword
 * @returns {Promise<object>}
 */
export async function decryptVault(envelope, masterPassword) {
  if (!masterPassword || typeof masterPassword !== 'string') {
    throw new Error('Master password must be a non-empty string.');
  }
  if (
    !envelope ||
    envelope.version !== 1 ||
    envelope.kdf !== 'pbkdf2-sha256' ||
    typeof envelope.iterations !== 'number' ||
    envelope.iterations < 1000 ||
    typeof envelope.salt !== 'string' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('Invalid or unsupported vault envelope format.');
  }

  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ciphertext = fromBase64(envelope.ciphertext);
  const key = await deriveKey(masterPassword, salt, envelope.iterations);

  try {
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    return JSON.parse(decoder.decode(plainBuffer));
  } catch {
    throw new Error('Decryption failed: wrong master password or corrupted vault.');
  }
}

