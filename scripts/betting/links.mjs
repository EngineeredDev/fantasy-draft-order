// Print every manager's companion magic link. BASE overrides the host part
// for tunnel/deploy URLs: BASE=https://outbreak.example.com npm run book:links
// Without BASE, prefers the LAN IPv4 (links are for phones) over localhost.
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { MANAGERS } from '../../src/data/managers.ts';

const lan = Object.values(networkInterfaces()).flat()
  .find(a => a?.family === 'IPv4' && !a.internal)?.address;
const file = process.env.BOOK_FILE ?? 'data/book.json';
const base = process.env.BASE ?? `http://${lan ?? 'localhost'}:${process.env.BOOTH_PORT ?? 7777}`;

let book;
try { book = JSON.parse(readFileSync(file, 'utf8')); }
catch { console.error(`no ${file} yet — boot the sidecar once to mint tokens`); process.exit(1); }

for (const [token, mgr] of Object.entries(book.tokens)) {
  console.log(`${(MANAGERS[mgr]?.name ?? `#${mgr}`).padEnd(8)} ${base}/b/${token}`);
}
