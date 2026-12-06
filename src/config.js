import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export function getConfigPath() {
  const baseDir = process.env.PW_STORE_CONFIG_DIR || path.join(os.homedir(), '.config', 'pw-store');
  return path.join(baseDir, 'config.json');
}

/**
 * Load GitHub sync config (never contains Master Password).
 * @returns {Promise<{ owner: string, repo: string, branch: string, path: string, pat: string } | null>}
 */
export async function loadConfig() {
  const cfgPath = getConfigPath();
  try {
    const raw = await fs.readFile(cfgPath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Save GitHub sync config with 0600 permissions.
 * @param {{ owner: string, repo: string, branch?: string, path?: string, pat: string }} cfg
 */
export async function saveConfig(cfg) {
  const cfgPath = getConfigPath();
  await fs.mkdir(path.dirname(cfgPath), { recursive: true, mode: 0o700 });
  const normalized = {
    owner: cfg.owner.trim(),
    repo: cfg.repo.trim(),
    branch: (cfg.branch || 'main').trim(),
    path: (cfg.path || 'vault.enc').trim(),
    pat: cfg.pat.trim(),
  };
  await fs.writeFile(cfgPath, JSON.stringify(normalized, null, 2) + '\n', {
    mode: 0o600,
  });
  return normalized;
}

