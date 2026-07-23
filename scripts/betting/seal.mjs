// Seal (or unseal, with --undo) the book offline: the event is final, betting
// closes for good, and the whammy store opens on every companion page. Same
// thing the producer view's [W] key does over the wire — this is the fallback
// for draft day when no producer view is up. Balances stay derived; the seal
// just pins the ledger seq that "finished above 100" is judged at.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = process.env.BOOK_FILE ?? 'data/book.json';
const undo = process.argv.includes('--undo');
if (!existsSync(file)) { console.error(`no ${file} — nothing to seal`); process.exit(1); }
const book = JSON.parse(readFileSync(file, 'utf8'));

if (undo) {
  if (!book.sealed) { console.log('book is not sealed'); process.exit(0); }
  book.sealed = null;
} else {
  if (book.sealed) { console.log(`book already sealed (${new Date(book.sealed.ts).toISOString()})`); process.exit(0); }
  const seq = (book.ledger ?? []).reduce((m, e) => Math.max(m, e.seq), 0);
  book.sealed = { ts: Date.now(), seq };
}
writeFileSync(file, JSON.stringify(book, null, 1));
console.log(undo
  ? 'book UNSEALED — betting rules apply again'
  : 'book SEALED — the whammy store is open on every magic link');
console.log('(restart the sidecar if it is running — it holds the book in memory)');
