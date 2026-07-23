// Season reset: park the current book aside (never deletes) so a fresh one
// mints on next sidecar boot. Tokens change too — new season, new links.
import { existsSync, renameSync } from 'node:fs';

const file = process.env.BOOK_FILE ?? 'data/book.json';
if (!existsSync(file)) { console.log(`no ${file} — nothing to reset`); process.exit(0); }
const bak = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
renameSync(file, bak);
console.log(`book parked at ${bak} — a fresh book (and fresh magic links) mint on next sidecar boot`);
