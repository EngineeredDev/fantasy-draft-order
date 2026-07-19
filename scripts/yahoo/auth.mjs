// One-time Yahoo OAuth: serves https://tinker.local/auth/callback locally
// (hosts entry + mkcert certs from ~/repos/tinker.fail — the redirect URI
// registered on the Yahoo developer app), exchanges the code, writes
// .yahoo-tokens.json, exits. Refresh from then on is automatic in lib.mjs.
import fs from 'node:fs';
import https from 'node:https';
import { execFile } from 'node:child_process';
import { loadEnv, requireEnv, saveTokens } from './lib.mjs';

loadEnv();
const CLIENT_ID = requireEnv('YAHOO_CLIENT_ID');
const CLIENT_SECRET = requireEnv('YAHOO_CLIENT_SECRET');
const REDIRECT_URI = requireEnv('YAHOO_REDIRECT_URI');

const authUrl =
  'https://api.login.yahoo.com/oauth2/request_auth?' +
  new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code' });

async function exchange(code) {
  const res = await fetch('https://api.login.yahoo.com/oauth2/get_token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) throw new Error(`token exchange failed: ${JSON.stringify(body)}`);
  return body;
}

const page = (msg) =>
  `<!doctype html><body style="font:16px system-ui;background:#0a0d09;color:#cfe3c8;display:grid;place-items:center;height:100vh"><div>${msg}</div></body>`;

const server = https.createServer(
  { cert: fs.readFileSync(requireEnv('YAHOO_TLS_CERT')), key: fs.readFileSync(requireEnv('YAHOO_TLS_KEY')) },
  async (req, res) => {
    const url = new URL(req.url, REDIRECT_URI);
    if (!url.pathname.startsWith('/auth/callback')) { res.writeHead(404).end(); return; }
    // keep-alive sockets stall server.close(), so exit on a short fuse instead
    const done = (code) => setTimeout(() => process.exit(code), 500);
    const fail = (why) => {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(page(`❌ ${why}`));
      console.error(`FAILED: ${why}`);
      done(1);
    };
    if (url.searchParams.get('error')) return fail(url.searchParams.get('error'));
    const code = url.searchParams.get('code');
    if (!code) return fail('no code in callback');
    try {
      saveTokens(await exchange(code));
      res.writeHead(200, { 'Content-Type': 'text/html' })
        .end(page('🧟 Yahoo linked — tokens saved. You can close this tab.'));
      console.log('OK: tokens written to .yahoo-tokens.json');
      done(0);
    } catch (e) {
      fail(e.message);
    }
  },
);

server.listen(443, () => {
  console.log('Listening on https://tinker.local:443 — approve in the browser:');
  console.log(authUrl);
  execFile('open', [authUrl], (err) => {
    if (err) console.log('(could not auto-open browser — open the URL above manually)');
  });
});

setTimeout(() => {
  console.error('FAILED: no callback within 5 minutes');
  process.exit(1);
}, 5 * 60 * 1000);
