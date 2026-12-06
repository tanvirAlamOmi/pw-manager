import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { execFileSync, spawn } from 'node:child_process';
import { encryptVault, decryptVault } from './crypto.js';
import { createEmptyVault, addEntry, searchEntries, generatePassword } from './vault.js';
import { loadConfig, saveConfig, getConfigPath } from './config.js';
import { pullVault, pushVault } from './github.js';
import { startServer } from './server.js';

async function promptText(label, defaultVal = '') {
  const rl = readline.createInterface({ input, output });
  try {
    const suffix = defaultVal ? ` [${defaultVal}]` : '';
    const answer = await rl.question(`${label}${suffix}: `);
    return answer.trim() || defaultVal;
  } finally {
    rl.close();
  }
}

async function promptPassword(label) {
  if (!input.isTTY) {
    return promptText(label);
  }

  output.write(`${label}: `);
  return new Promise((resolve, reject) => {
    const chars = [];
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');

    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') {
        input.setRawMode(false);
        input.pause();
        input.removeListener('data', onData);
        output.write('\n');
        resolve(chars.join(''));
      } else if (ch === '\u0003') {
        input.setRawMode(false);
        input.pause();
        input.removeListener('data', onData);
        output.write('\n');
        reject(new Error('Cancelled by user.'));
      } else if (ch === '\u007f' || ch === '\b') {
        if (chars.length > 0) {
          chars.pop();
        }
      } else {
        chars.push(ch);
      }
    };

    input.on('data', onData);
  });
}

function copyToClipboard(text) {
  const candidates = [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']],
  ];

  for (const [cmd, args] of candidates) {
    try {
      execFileSync('which', [cmd], { stdio: 'ignore' });
      const child = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'] });
      child.stdin.write(text);
      child.stdin.end();
      return cmd;
    } catch {
      // Try next clipboard utility
    }
  }
  return null;
}

async function requireConfig() {
  const cfg = await loadConfig();
  if (!cfg) {
    throw new Error(`No configuration found. Run "pw-store init" first (config path: ${getConfigPath()}).`);
  }
  return cfg;
}

async function cmdInit() {
  console.log('--- pw-store Initialization ---');
  const existing = await loadConfig();
  const owner = await promptText('GitHub Username / Owner', existing?.owner || '');
  const repo = await promptText('Private Vault Repo Name', existing?.repo || 'pw-vault');
  const branch = await promptText('Branch', existing?.branch || 'main');
  const pat = await promptPassword('GitHub Fine-Grained PAT (repo Contents R/W)');

  const cfg = await saveConfig({ owner, repo, branch, pat });
  console.log(`Saved sync config to ${getConfigPath()}`);

  const remote = await pullVault(cfg);
  if (remote.exists) {
    console.log('Existing vault.enc found in GitHub repository. Verifying Master Password...');
    const pw = await promptPassword('Master Password');
    const vault = await decryptVault(remote.envelope, pw);
    console.log(`Connected! Vault unlocked (${vault.entries.length} entries).`);
    return;
  }

  const pw1 = await promptPassword('Create Master Password (min 8 chars recommended)');
  if (!pw1) throw new Error('Master Password cannot be empty.');
  const pw2 = await promptPassword('Confirm Master Password');
  if (pw1 !== pw2) throw new Error('Master Passwords do not match.');

  const vault = createEmptyVault();
  const envelope = await encryptVault(vault, pw1);
  await pushVault(cfg, envelope, null, 'Initialize encrypted vault');
  console.log('Encrypted vault created and pushed to GitHub!');
}

async function cmdAdd() {
  const cfg = await requireConfig();
  const remote = await pullVault(cfg);
  if (!remote.exists) {
    throw new Error('Remote vault.enc not found. Run "pw-store init" first.');
  }

  const masterPw = await promptPassword('Master Password');
  const vault = await decryptVault(remote.envelope, masterPw);

  const title = await promptText('Title (e.g. GitHub, Gmail)');
  const username = await promptText('Username / Email');
  const pwInput = await promptPassword('Password (leave blank to auto-generate 20 chars)');
  const password = pwInput || generatePassword(20);
  if (!pwInput) {
    console.log('Generated a strong 20-character password.');
  }
  const url = await promptText('URL (optional)');
  const notes = await promptText('Notes (optional)');

  const updated = addEntry(vault, { title, username, password, url, notes });
  const envelope = await encryptVault(updated, masterPw);
  await pushVault(cfg, envelope, remote.sha, `Add entry: ${title}`);
  console.log(`Saved "${title}" and synced encrypted vault to GitHub.`);
}

async function cmdList() {
  const cfg = await requireConfig();
  const remote = await pullVault(cfg);
  if (!remote.exists) {
    throw new Error('Remote vault.enc not found. Run "pw-store init" first.');
  }

  const masterPw = await promptPassword('Master Password');
  const vault = await decryptVault(remote.envelope, masterPw);
  if (vault.entries.length === 0) {
    console.log('Vault is empty.');
    return;
  }

  console.log(`\n${vault.entries.length} entries:\n`);
  vault.entries.forEach((e, i) => {
    const user = e.username ? ` (${e.username})` : '';
    const url = e.url ? ` — ${e.url}` : '';
    console.log(`${i + 1}. ${e.title}${user}${url}`);
  });
}

async function cmdGet(args) {
  const showFlag = args.includes('--show');
  const query = args.filter((a) => a !== '--show').join(' ').trim();
  if (!query) {
    throw new Error('Usage: pw-store get <search-query> [--show]');
  }

  const cfg = await requireConfig();
  const remote = await pullVault(cfg);
  if (!remote.exists) {
    throw new Error('Remote vault.enc not found. Run "pw-store init" first.');
  }

  const masterPw = await promptPassword('Master Password');
  const vault = await decryptVault(remote.envelope, masterPw);
  const matches = searchEntries(vault, query);

  if (matches.length === 0) {
    console.log(`No entries matching "${query}".`);
    return;
  }

  const entry = matches[0];
  console.log(`\nTitle:    ${entry.title}`);
  if (entry.username) console.log(`Username: ${entry.username}`);
  if (entry.url) console.log(`URL:      ${entry.url}`);
  if (entry.notes) console.log(`Notes:    ${entry.notes}`);

  if (showFlag) {
    console.log(`Password: ${entry.password}`);
  } else {
    const tool = copyToClipboard(entry.password);
    if (tool) {
      console.log(`Password copied to clipboard via ${tool}.`);
    } else {
      console.log('No clipboard tool (wl-copy/xclip/xsel) found. Re-run with --show to print.');
    }
  }

  if (matches.length > 1) {
    console.log(`\n(${matches.length - 1} more match(es): ${matches.slice(1).map((m) => m.title).join(', ')})`);
  }
}

function cmdGen(args) {
  const len = args[0] ? Number.parseInt(args[0], 10) : 20;
  console.log(generatePassword(len));
}

function printHelp() {
  console.log(`pw-store — Zero-Knowledge Password Manager

Usage:
  pw-store init              Configure private GitHub repo & create/link vault
  pw-store add               Add a new password entry and sync to GitHub
  pw-store list              List all saved entries
  pw-store get <query>       Find entry & copy password to clipboard (--show to print)
  pw-store gen [length]      Generate a strong random password (default: 20)
  pw-store serve [port]      Start local PWA web UI (default: http://127.0.0.1:8080)
  pw-store help              Show this help message
`);
}

export async function runCli(argv) {
  const [cmd = 'help', ...rest] = argv;
  switch (cmd) {
    case 'init':
      await cmdInit();
      break;
    case 'add':
      await cmdAdd();
      break;
    case 'list':
    case 'ls':
      await cmdList();
      break;
    case 'get':
      await cmdGet(rest);
      break;
    case 'gen':
      cmdGen(rest);
      break;
    case 'serve': {
      const port = rest[0] ? Number.parseInt(rest[0], 10) : 8080;
      await startServer(port);
      break;
    }
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${cmd}`);
      printHelp();
      process.exitCode = 1;
  }
}

