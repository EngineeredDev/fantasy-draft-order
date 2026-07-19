// Shared plumbing for the Yahoo league-history scripts.
// Credentials live in .env (gitignored); tokens in .yahoo-tokens.json (gitignored).
// The Yahoo developer app + tinker.local certs are reused from ~/repos/tinker.fail.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YahooFantasy from 'yahoo-fantasy';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const TOKENS_PATH = path.join(ROOT, '.yahoo-tokens.json');

export function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) throw new Error('.env missing — see scripts/yahoo/README.md');
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)="?([^"]*)"?\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

export function requireEnv(key) {
  const v = process.env[key];
  if (!v) throw new Error(`${key} not set in .env`);
  return v;
}

export const loadTokens = () => {
  if (!fs.existsSync(TOKENS_PATH)) throw new Error('.yahoo-tokens.json missing — run `npm run yahoo:auth` first');
  return JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8'));
};

export const saveTokens = (t) =>
  fs.writeFileSync(TOKENS_PATH, JSON.stringify({ ...t, saved_at: new Date().toISOString() }, null, 2));

export function client() {
  loadEnv();
  const yf = new YahooFantasy(
    requireEnv('YAHOO_CLIENT_ID'),
    requireEnv('YAHOO_CLIENT_SECRET'),
    // SDK auto-refreshes on token_expired; persist the rotated pair
    async (tokens) => saveTokens(tokens),
    requireEnv('YAHOO_REDIRECT_URI'),
  );
  const t = loadTokens();
  yf.setUserToken(t.access_token);
  yf.setRefreshToken(t.refresh_token);
  return yf;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Serialize + throttle + retry. Yahoo's SDK rejects with {description} objects,
// not HTTP errors, so retries are blanket with backoff.
export async function call(label, fn, { retries = 3, throttle = 350 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await fn();
      await sleep(throttle);
      return out;
    } catch (err) {
      const msg = err?.description || err?.message || String(err);
      if (attempt >= retries) throw new Error(`${label}: ${msg}`);
      const delay = 2000 * 2 ** attempt;
      console.warn(`  ! ${label}: ${msg} — retry in ${delay}ms`);
      await sleep(delay);
    }
  }
}

export function saveJSON(relPath, data) {
  const p = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, '\t') + '\n');
  return p;
}
