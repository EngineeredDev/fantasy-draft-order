// Wipe the wagers, keep the links: bets, ledger and settlements go (so
// balances derive back to 100 and the whammy gate re-arms), but the minted
// magic-link tokens stay — links already on phones keep working. The old
// book is parked aside first (never deletes). Full season reset with fresh
// links: npm run book:nuke
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = process.env.BOOK_FILE ?? 'data/book.json';
if (!existsSync(file)) { console.log(`no ${file} — nothing to reset`); process.exit(0); }
let book;
try { book = JSON.parse(readFileSync(file, 'utf8')); }
catch { console.error(`${file} unreadable — use npm run book:nuke to park it and mint fresh`); process.exit(1); }

const bak = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
copyFileSync(file, bak);
const wagers = book.bets?.length ?? 0;
Object.assign(book, { bets: [], ledger: [], settled: {}, matchSeq: 0, openMatch: null, sealed: null });
writeFileSync(file, JSON.stringify(book, null, 1));
console.log(`book wiped — ${wagers} bets gone, balances back to 100, store unsealed, magic links UNCHANGED (old book parked at ${bak})`);
console.log('(restart the sidecar if it is running — it holds the book in memory)');
