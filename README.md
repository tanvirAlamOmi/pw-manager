# pw-store

A zero-knowledge, cross-device password manager built with **Node.js (v22+)** and a **Progressive Web App (PWA)**, synced via an encrypted `vault.enc` file in a **private GitHub repository**—with zero paid hosting and zero external npm dependencies.

## Security Model

- **AES-256-GCM** authenticated encryption + **PBKDF2-HMAC-SHA256 (600,000 iterations)** key derivation.
- Fresh random **16-byte salt** and **12-byte IV** on every save.
- **Zero-Knowledge**: Your Master Password never leaves RAM and is never written to disk, `localStorage`, or GitHub.
- **Crash & Theft Protection**: Only encrypted `vault.enc` lives in your private GitHub repo (with full Git commit history).

---

## 1. One-Time GitHub Setup (Free)

1. Create a **private** GitHub repository (e.g., `my-pw-vault`).
2. Create a **Fine-Grained Personal Access Token** (`GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens`):
   - **Repository access**: Only select `my-pw-vault`
   - **Permissions**: `Contents` → **Read and write**

---

## 2. Use on PC (Linux Desktop)

```bash
# Run CLI directly
node bin/pw-store.js init
node bin/pw-store.js add
node bin/pw-store.js list
node bin/pw-store.js get github

# Or install globally as `pw-store`
npm link
pw-store serve   # Opens local PWA at http://127.0.0.1:8080
```

---

## 3. Use on Mobile (Android / iOS)

1. Host the `web/` folder for free on **GitHub Pages** (or Cloudflare Pages / Netlify).
2. Open the HTTPS URL on your phone in Chrome (Android) or Safari (iOS) and tap **Add to Home Screen**.
3. Enter your GitHub username, repo name, and PAT once, then unlock anytime with your **Master Password**.
4. Your phone caches `vault.enc` in IndexedDB so you can still unlock and view passwords even when offline.

---

## Run Tests

```bash
npm test
```
