/**
 * Browser GitHub Contents API client + IndexedDB offline encrypted cache.
 * Only encrypted vault.enc is ever stored or transmitted.
 */

const DB_NAME = 'pw-store-cache';
const STORE_NAME = 'vaults';
const CACHE_KEY = 'latest';

function apiUrl(cfg) {
  const owner = encodeURIComponent(cfg.owner);
  const repo = encodeURIComponent(cfg.repo);
  const filePath = (cfg.path || 'vault.enc')
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
}

function headers(pat) {
  return {
    Authorization: `Bearer ${pat}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

function b64ToUtf8(b64) {
  const binary = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function utf8ToB64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function pullVault(cfg) {
  const branch = cfg.branch || 'main';
  const url = `${apiUrl(cfg)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: headers(cfg.pat) });

  if (res.status === 404) {
    return { exists: false, envelope: null, sha: null };
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`GitHub pull failed (${res.status}): ${txt}`);
  }

  const data = await res.json();
  const envelope = JSON.parse(b64ToUtf8(data.content || ''));
  await saveCachedVault({ envelope, sha: data.sha, cachedAt: Date.now() });
  return { exists: true, envelope, sha: data.sha };
}

export async function pushVault(cfg, envelope, expectedSha = null, message = 'Update encrypted vault') {
  const branch = cfg.branch || 'main';
  const content = utf8ToB64(JSON.stringify(envelope, null, 2) + '\n');
  const body = { message, content, branch };
  if (expectedSha) body.sha = expectedSha;

  const res = await fetch(apiUrl(cfg), {
    method: 'PUT',
    headers: headers(cfg.pat),
    body: JSON.stringify(body),
  });

  if (res.status === 409) {
    throw new Error('Sync conflict: vault was updated on another device. Refresh and try again.');
  }
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`GitHub push failed (${res.status}): ${txt}`);
  }

  const data = await res.json();
  const newSha = data.content?.sha || null;
  await saveCachedVault({ envelope, sha: newSha, cachedAt: Date.now() });
  return { sha: newSha };
}

function openCacheDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCachedVault(record) {
  const db = await openCacheDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record, CACHE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadCachedVault() {
  const db = await openCacheDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(CACHE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

function normalizeWorkerUrl(workerUrl) {
  return String(workerUrl || '').trim().replace(/\/+$/, '');
}

export async function fetchOAuthClientId(workerUrl) {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) throw new Error('OAuth Worker URL is required.');
  const res = await fetch(`${base}/client-id`);
  const data = await res.json();
  if (!res.ok || !data.client_id) {
    throw new Error(data.error || 'Failed to read GitHub Client ID from OAuth Worker.');
  }
  return data.client_id;
}

export async function exchangeOAuthCode(workerUrl, code, redirectUri) {
  const base = normalizeWorkerUrl(workerUrl);
  if (!base) throw new Error('OAuth Worker URL is required.');
  const res = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, redirect_uri: redirectUri }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'GitHub OAuth token exchange failed.');
  }
  return data.access_token;
}

export async function fetchGitHubUser(token) {
  const res = await fetch('https://api.github.com/user', { headers: headers(token) });
  if (!res.ok) {
    throw new Error(`Failed to fetch GitHub user (${res.status}).`);
  }
  return res.json();
}

export async function fetchUserRepos(token) {
  const res = await fetch(
    'https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner',
    { headers: headers(token) }
  );
  if (!res.ok) {
    throw new Error(`Failed to list GitHub repositories (${res.status}).`);
  }
  return res.json();
}


