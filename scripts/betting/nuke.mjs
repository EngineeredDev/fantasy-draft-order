// Season nuke: park the whole book aside (never deletes) so a fresh one —
// FRESH MAGIC LINKS included — mints on next sidecar boot. If you only want
// the wagers cleared and the links kept working: npm run book:reset
import { existsSync, renameSync } from 'node:fs';

const file = process.env.BOOK_FILE ?? 'data/book.json';
if (!existsSync(file)) { console.log(`no ${file} — nothing to nuke`); process.exit(0); }
const bak = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
renameSync(file, bak);
console.log(`book parked at ${bak} — a fresh book AND FRESH MAGIC LINKS mint on next sidecar boot`);
