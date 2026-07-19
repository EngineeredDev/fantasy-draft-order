// Pulls the league's entire Yahoo history by walking the year-over-year
// "renew" chain backwards from the newest completed season. Per season:
// meta, settings, standings (final ranks/champion), teams (managers),
// draft results, transactions, and every weekly scoreboard (head-to-head).
// Raw JSON lands in data/league-history/<season>/ — committed to the repo
// (Matt's call 2026-07-18: repo is private, lore data should survive machines).
import { client, call, saveJSON } from './lib.mjs';

// 2025 "tr fantasy football" — newest COMPLETED season. (The 2026 league, if
// already renewed, has no draft yet: Outbreak Night decides that order.)
const START_LEAGUE = '461.l.185083';
const MAX_SEASONS = 30; // runaway guard

const yf = client();
const manifest = [];

let key = START_LEAGUE;
while (key && manifest.length < MAX_SEASONS) {
  const meta = await call(`league.meta ${key}`, () => yf.league.meta(key));
  const season = meta.season ?? `unknown-${key}`;
  const dir = `data/league-history/${season}`;
  console.log(`\n📅 ${season} — "${meta.name}" (${key}, ${meta.num_teams} teams)`);
  saveJSON(`${dir}/meta.json`, meta);

  for (const [name, fn] of [
    ['settings', () => yf.league.settings(key)],
    ['standings', () => yf.league.standings(key)],
    ['teams', () => yf.league.teams(key)],
    ['draft-results', () => yf.league.draft_results(key)],
    ['transactions', () => yf.league.transactions(key)],
  ]) {
    saveJSON(`${dir}/${name}.json`, await call(`league.${name} ${key}`, fn));
    console.log(`  ✓ ${name}`);
  }

  const startW = Number(meta.start_week) || 1;
  const endW = Number(meta.end_week) || 16;
  for (let w = startW; w <= endW; w++) {
    saveJSON(`${dir}/scoreboard-week-${w}.json`,
      await call(`scoreboard ${season} w${w}`, () => yf.league.scoreboard(key, String(w))));
  }
  console.log(`  ✓ scoreboards weeks ${startW}–${endW}`);

  manifest.push({
    season, league_key: key, name: meta.name,
    num_teams: Number(meta.num_teams), weeks: [startW, endW],
  });

  // renew points at LAST season as "<game>_<league>"; empty at the first season
  key = meta.renew ? meta.renew.replace('_', '.l.') : null;
}

saveJSON('data/league-history/manifest.json', {
  fetched_at: new Date().toISOString(),
  seasons: manifest,
});
console.log(`\nDone: ${manifest.length} seasons → data/league-history/`);
