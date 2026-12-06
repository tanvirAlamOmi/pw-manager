/**
 * GitHub Contents API client for syncing the encrypted vault.enc file.
 * Uses Node 22 built-in fetch().
 */

function apiUrl(cfg) {
  const owner = encodeURIComponent(cfg.owner);
  const repo = encodeURIComponent(cfg.repo);
  const filePath = cfg.path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`;
}

function headers(pat) {
  return {
    Authorization: `Bearer ${pat}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'pw-store-cli',
    'Content-Type': 'application/json',
  };
}

/**
 * Pull encrypted vault envelope and its current Git SHA from GitHub.
 * @param {{ owner: string, repo: string, branch?: string, path?: string, pat: string }} cfg
 * @returns {Promise<{ exists: boolean, envelope: object | null, sha: string | null }>}
 */
export async function pullVault(cfg) {
  const branch = cfg.branch || 'main';
  const url = `${apiUrl(cfg)}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: headers(cfg.pat) });

  if (res.status === 404) {
    return { exists: false, envelope: null, sha: null };
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub pull failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  const cleanB64 = (data.content || '').replace(/\s+/g, '');
  const jsonText = Buffer.from(cleanB64, 'base64').toString('utf8');
  return {
    exists: true,
    envelope: JSON.parse(jsonText),
    sha: data.sha,
  };
}

/**
 * Push encrypted vault envelope to GitHub with optimistic SHA locking.
 * @param {{ owner: string, repo: string, branch?: string, path?: string, pat: string }} cfg
 * @param {object} envelope
 * @param {string | null} [expectedSha]
 * @param {string} [message]
 * @returns {Promise<{ sha: string }>}
 */
export async function pushVault(cfg, envelope, expectedSha = null, message = 'Update encrypted vault') {
  const branch = cfg.branch || 'main';
  const content = Buffer.from(JSON.stringify(envelope, null, 2) + '\n', 'utf8').toString('base64');

  const body = {
    message,
    content,
    branch,
  };
  if (expectedSha) {
    body.sha = expectedSha;
  }

  const res = await fetch(apiUrl(cfg), {
    method: 'PUT',
    headers: headers(cfg.pat),
    body: JSON.stringify(body),
  });

  if (res.status === 409) {
    throw new Error('Sync conflict: remote vault was updated by another device. Please pull and retry.');
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub push failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  return { sha: data.content?.sha || null };
}

