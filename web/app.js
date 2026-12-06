import { encryptVault, decryptVault, generatePassword } from './crypto.js';
import {
  pullVault,
  pushVault,
  loadCachedVault,
  fetchOAuthClientId,
  exchangeOAuthCode,
  fetchGitHubUser,
  fetchUserRepos,
} from './github.js';
import { OAUTH_WORKER_URL } from './oauth-config.js';

const CONFIG_KEY = 'pw_store_sync_cfg';
const WORKER_KEY = 'pw_store_oauth_worker';
const OAUTH_PENDING_KEY = 'pw_store_oauth_pending';
const AUTO_LOCK_MS = 5 * 60 * 1000;

const state = {
  cfg: loadConfig(),
  masterPassword: null,
  vault: null,
  remoteSha: null,
  offline: false,
  revealedIds: new Set(),
  idleTimer: null,
};

const $ = (id) => document.getElementById(id);

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveConfig(cfg) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  state.cfg = cfg;
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

function showView(name) {
  $('view-setup').classList.toggle('hidden', name !== 'setup');
  $('view-unlock').classList.toggle('hidden', name !== 'unlock');
  $('view-vault').classList.toggle('hidden', name !== 'vault');
  $('topbar-actions').classList.toggle('hidden', name !== 'vault');

  if (name === 'unlock' && state.cfg) {
    $('unlock-repo-label').textContent = `Repo: ${state.cfg.owner}/${state.cfg.repo} (${state.cfg.branch})`;
  }
  if (name === 'setup') {
    const workerUrl = getWorkerUrl();
    $('setup-worker-field').classList.toggle('hidden', Boolean(OAUTH_WORKER_URL));
    $('setup-worker-url').value = workerUrl;
    if (state.cfg) {
      $('setup-owner').value = state.cfg.owner || '';
      $('setup-repo').value = state.cfg.repo || '';
      $('setup-branch').value = state.cfg.branch || 'main';
      $('setup-path').value = state.cfg.path || 'vault.enc';
      $('setup-pat').value = state.cfg.pat || '';
    }
  }
}

function lockVault(reason = '') {
  state.masterPassword = null;
  state.vault = null;
  state.remoteSha = null;
  state.revealedIds.clear();
  clearTimeout(state.idleTimer);
  $('unlock-password').value = '';
  $('status-badge').classList.add('hidden');
  showView('unlock');
  if (reason) showToast(reason);
}

function resetIdleTimer() {
  clearTimeout(state.idleTimer);
  if (!state.vault) return;
  state.idleTimer = setTimeout(() => {
    lockVault('Auto-locked after 5 minutes of inactivity.');
  }, AUTO_LOCK_MS);
}

['pointerdown', 'keydown'].forEach((evt) => {
  window.addEventListener(evt, resetIdleTimer, { passive: true });
});

async function copySecret(text, label) {
  await navigator.clipboard.writeText(text);
  showToast(`${label} copied`);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderEntries() {
  const q = $('search-input').value.trim().toLowerCase();
  const entries = (state.vault?.entries || []).filter((e) => {
    if (!q) return true;
    return [e.title, e.username, e.url, e.notes]
      .filter(Boolean)
      .some((f) => f.toLowerCase().includes(q));
  });

  const list = $('entries-list');
  list.innerHTML = '';
  $('empty-state').classList.toggle('hidden', entries.length > 0);

  for (const entry of entries) {
    const isRevealed = state.revealedIds.has(entry.id);
    const card = document.createElement('article');
    card.className = 'entry-card';
    card.innerHTML = `
      <div class="entry-head">
        <div>
          <div class="entry-title">${escapeHtml(entry.title)}</div>
          ${entry.username ? `<div class="entry-sub">${escapeHtml(entry.username)}</div>` : ''}
          ${entry.url ? `<div class="entry-sub">${escapeHtml(entry.url)}</div>` : ''}
        </div>
        <div class="entry-actions">
          <button class="btn btn-ghost btn-sm" data-action="edit" data-id="${entry.id}">Edit</button>
          <button class="btn btn-danger btn-sm" data-action="delete" data-id="${entry.id}">Delete</button>
        </div>
      </div>
      ${isRevealed ? `<div class="entry-pw-preview">${escapeHtml(entry.password)}</div>` : ''}
      ${entry.notes ? `<div class="entry-sub">${escapeHtml(entry.notes)}</div>` : ''}
      <div class="entry-actions">
        ${entry.username ? `<button class="btn btn-ghost btn-sm" data-action="copy-user" data-id="${entry.id}">Copy User</button>` : ''}
        <button class="btn btn-primary btn-sm" data-action="copy-pw" data-id="${entry.id}">Copy Password</button>
        <button class="btn btn-ghost btn-sm" data-action="toggle-pw" data-id="${entry.id}">${isRevealed ? 'Hide' : 'Show'}</button>
      </div>
    `;
    list.appendChild(card);
  }
}

function openEntryModal(entry = null) {
  $('modal-title').textContent = entry ? 'Edit Password' : 'Add Password';
  $('entry-id').value = entry?.id || '';
  $('entry-title').value = entry?.title || '';
  $('entry-username').value = entry?.username || '';
  $('entry-password').value = entry?.password || generatePassword(Number($('gen-len').value));
  $('entry-url').value = entry?.url || '';
  $('entry-notes').value = entry?.notes || '';
  $('entry-error').classList.add('hidden');
  $('modal-entry').classList.remove('hidden');
}

function closeEntryModal() {
  $('modal-entry').classList.add('hidden');
}

async function syncPush(message) {
  const envelope = await encryptVault(state.vault, state.masterPassword);
  const { sha } = await pushVault(state.cfg, envelope, state.remoteSha, message);
  state.remoteSha = sha;
  state.offline = false;
  $('status-badge').classList.add('hidden');
}

// Event Listeners
$('form-setup').addEventListener('submit', (e) => {
  e.preventDefault();
  saveConfig({
    owner: $('setup-owner').value.trim(),
    repo: $('setup-repo').value.trim(),
    branch: $('setup-branch').value.trim() || 'main',
    path: $('setup-path').value.trim() || 'vault.enc',
    pat: $('setup-pat').value.trim(),
  });
  showView('unlock');
});

$('btn-toggle-unlock-pw').addEventListener('click', () => {
  const inp = $('unlock-password');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  $('btn-toggle-unlock-pw').textContent = show ? 'Hide' : 'Show';
});

$('btn-edit-config').addEventListener('click', () => showView('setup'));
$('btn-settings').addEventListener('click', () => showView('setup'));
$('btn-lock').addEventListener('click', () => lockVault('Vault locked.'));

$('form-unlock').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('unlock-password').value;
  const errEl = $('unlock-error');
  const btn = $('btn-unlock-submit');
  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Unlocking...';

  try {
    let remote;
    try {
      remote = await pullVault(state.cfg);
      state.offline = false;
    } catch (netErr) {
      const cached = await loadCachedVault();
      if (!cached) throw netErr;
      remote = { exists: true, envelope: cached.envelope, sha: cached.sha };
      state.offline = true;
    }

    if (!remote.exists) {
      const createNew = confirm('No vault.enc found in this repo. Create a new encrypted vault with this Master Password?');
      if (!createNew) return;
      const newVault = { version: 1, updatedAt: new Date().toISOString(), entries: [] };
      const env = await encryptVault(newVault, pw);
      const { sha } = await pushVault(state.cfg, env, null, 'Initialize encrypted vault');
      state.vault = newVault;
      state.remoteSha = sha;
    } else {
      state.vault = await decryptVault(remote.envelope, pw);
      state.remoteSha = remote.sha;
    }

    state.masterPassword = pw;
    $('unlock-password').value = '';
    $('status-badge').textContent = state.offline ? 'Offline Cache' : '';
    $('status-badge').classList.toggle('hidden', !state.offline);
    showView('vault');
    renderEntries();
    resetIdleTimer();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock';
  }
});

$('btn-sync').addEventListener('click', async () => {
  try {
    const remote = await pullVault(state.cfg);
    if (remote.exists) {
      state.vault = await decryptVault(remote.envelope, state.masterPassword);
      state.remoteSha = remote.sha;
      state.offline = false;
      $('status-badge').classList.add('hidden');
      renderEntries();
      showToast('Synced with GitHub');
    }
  } catch (err) {
    showToast(err.message);
  }
});

$('search-input').addEventListener('input', renderEntries);
$('btn-add-entry').addEventListener('click', () => openEntryModal());
$('btn-close-modal').addEventListener('click', closeEntryModal);
$('btn-cancel-modal').addEventListener('click', closeEntryModal);

$('gen-len').addEventListener('input', (e) => {
  $('gen-len-val').textContent = e.target.value;
});

$('btn-gen-pw').addEventListener('click', () => {
  $('entry-password').value = generatePassword(Number($('gen-len').value));
});

$('form-entry').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('entry-id').value;
  const now = new Date().toISOString();
  const payload = {
    title: $('entry-title').value.trim(),
    username: $('entry-username').value.trim(),
    password: $('entry-password').value,
    url: $('entry-url').value.trim(),
    notes: $('entry-notes').value.trim(),
  };

  const btn = $('btn-save-entry');
  btn.disabled = true;
  btn.textContent = 'Encrypting & Syncing...';
  $('entry-error').classList.add('hidden');

  try {
    if (id) {
      state.vault.entries = state.vault.entries.map((item) =>
        item.id === id ? { ...item, ...payload, updatedAt: now } : item
      );
      await syncPush(`Update entry: ${payload.title}`);
    } else {
      state.vault.entries.push({
        id: crypto.randomUUID(),
        ...payload,
        createdAt: now,
        updatedAt: now,
      });
      await syncPush(`Add entry: ${payload.title}`);
    }
    state.vault.updatedAt = now;
    closeEntryModal();
    renderEntries();
    showToast('Saved & synced to GitHub');
  } catch (err) {
    $('entry-error').textContent = err.message;
    $('entry-error').classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save & Sync';
  }
});

$('entries-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  const entry = state.vault.entries.find((item) => item.id === id);
  if (!entry) return;

  if (action === 'copy-pw') {
    await copySecret(entry.password, 'Password');
  } else if (action === 'copy-user') {
    await copySecret(entry.username, 'Username');
  } else if (action === 'toggle-pw') {
    if (state.revealedIds.has(id)) state.revealedIds.delete(id);
    else state.revealedIds.add(id);
    renderEntries();
  } else if (action === 'edit') {
    openEntryModal(entry);
  } else if (action === 'delete') {
    if (!confirm(`Delete "${entry.title}"?`)) return;
    state.vault.entries = state.vault.entries.filter((item) => item.id !== id);
    state.vault.updatedAt = new Date().toISOString();
    try {
      await syncPush(`Delete entry: ${entry.title}`);
      renderEntries();
      showToast('Deleted & synced');
    } catch (err) {
      showToast(err.message);
    }
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

function getWorkerUrl() {
  const paramUrl = new URLSearchParams(window.location.search).get('worker');
  if (paramUrl) {
    localStorage.setItem(WORKER_KEY, paramUrl.trim());
    return paramUrl.trim();
  }
  return OAUTH_WORKER_URL || localStorage.getItem(WORKER_KEY) || '';
}

function populateRepoSelect(repos) {
  const select = $('setup-repo-select');
  const field = $('setup-repo-select-field');
  if (!repos || repos.length === 0) {
    field.classList.add('hidden');
    return;
  }

  const sorted = [...repos].sort((a, b) => Number(b.private) - Number(a.private));
  select.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '-- Select a repository --';
  select.appendChild(placeholder);

  for (const r of sorted) {
    const opt = document.createElement('option');
    opt.value = r.name;
    opt.dataset.branch = r.default_branch || 'main';
    opt.textContent = `${r.name}${r.private ? ' (private)' : ' (public)'}`;
    select.appendChild(opt);
  }
  field.classList.remove('hidden');

  const currentRepo = $('setup-repo').value.trim();
  if (currentRepo) {
    select.value = currentRepo;
  }
}

$('setup-repo-select').addEventListener('change', (e) => {
  const opt = e.target.selectedOptions[0];
  if (!opt || !opt.value) return;
  $('setup-repo').value = opt.value;
  if (opt.dataset.branch) {
    $('setup-branch').value = opt.dataset.branch;
  }
});

$('btn-github-oauth').addEventListener('click', async () => {
  const errEl = $('oauth-error');
  const statusEl = $('oauth-status');
  errEl.classList.add('hidden');

  const workerUrl = ($('setup-worker-url').value || getWorkerUrl()).trim();
  if (!workerUrl) {
    errEl.textContent = 'Enter your Cloudflare OAuth Worker URL first.';
    errEl.classList.remove('hidden');
    return;
  }

  localStorage.setItem(WORKER_KEY, workerUrl);
  const btn = $('btn-github-oauth');
  btn.disabled = true;
  statusEl.textContent = 'Connecting to GitHub...';
  statusEl.classList.remove('hidden');

  try {
    const clientId = await fetchOAuthClientId(workerUrl);
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const oauthState = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const redirectUri = `${window.location.origin}${window.location.pathname}`;

    sessionStorage.setItem(OAUTH_PENDING_KEY, JSON.stringify({ state: oauthState, workerUrl }));

    const authUrl = new URL('https://github.com/login/oauth/authorize');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', 'repo');
    authUrl.searchParams.set('state', oauthState);

    window.location.href = authUrl.toString();
  } catch (err) {
    btn.disabled = false;
    statusEl.classList.add('hidden');
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
});

async function handleOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  const oauthErr = params.get('error_description') || params.get('error');

  if (!code && !oauthErr) {
    return false;
  }

  const cleanUrl = `${window.location.origin}${window.location.pathname}`;
  window.history.replaceState({}, document.title, cleanUrl);
  showView('setup');

  const statusEl = $('oauth-status');
  const errEl = $('oauth-error');

  if (oauthErr) {
    errEl.textContent = `GitHub Sign-In cancelled: ${oauthErr}`;
    errEl.classList.remove('hidden');
    return true;
  }

  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(OAUTH_PENDING_KEY) || 'null');
    sessionStorage.removeItem(OAUTH_PENDING_KEY);
  } catch {
    pending = null;
  }

  if (!pending || !pending.state || pending.state !== returnedState) {
    errEl.textContent = 'GitHub Sign-In state mismatch. Please try again.';
    errEl.classList.remove('hidden');
    return true;
  }

  statusEl.textContent = 'Completing GitHub Sign-In...';
  statusEl.classList.remove('hidden');

  try {
    const token = await exchangeOAuthCode(pending.workerUrl, code, cleanUrl);
    const [user, repos] = await Promise.all([fetchGitHubUser(token), fetchUserRepos(token)]);

    $('setup-owner').value = user.login || '';
    $('setup-pat').value = token;
    populateRepoSelect(repos);

    statusEl.textContent = `Signed in as @${user.login}. Select your vault repo and click Save & Continue.`;
    showToast(`Signed in as @${user.login}`);
  } catch (err) {
    statusEl.classList.add('hidden');
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }

  return true;
}

(async () => {
  const handledOAuth = await handleOAuthCallback();
  if (!handledOAuth) {
    showView(state.cfg ? 'unlock' : 'setup');
  }
})();
