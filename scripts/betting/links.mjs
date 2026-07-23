// Print every manager's companion magic link. BASE overrides the host part
// for tunnel/deploy URLs: BASE=https://outbreak.example.com npm run book:links
import { readFileSync } from 'node:fs';
import { MANAGERS } from '../../src/data/managers.ts';

const file = process.env.BOOK_FILE ?? 'data/book.json';
const base = process.env.BASE ?? `http://localhost:${process.env.BOOTH_PORT ?? 7777}`;

let book;
try { book = JSON.parse(readFileSync(file, 'utf8')); }
catch { console.error(`no ${file} yet — boot the sidecar once to mint tokens`); process.exit(1); }

for (const [token, mgr] of Object.entries(book.tokens)) {
  console.log(`${(MANAGERS[mgr]?.name ?? `#${mgr}`).padEnd(8)} ${base}/b/${token}`);
}
