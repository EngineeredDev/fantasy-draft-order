// Resolves the draft picks already sitting in data/league-history/<season>/
// draft-results.json into actual players: name, position, and season-total
// fantasy points IN THIS LEAGUE'S SCORING (player_points only exists when the
// request is scoped under the league key). Also pulls each season's top ~200
// scorers league-wide so positional finish ranks are honest against waiver
// guys, and Yahoo-wide ADP (draft_analysis) where Yahoo still has it.
// Output: data/league-history/<season>/draft-players.json — committed, like
// the rest of the history. Seasons limited to the window the league still
// vividly remembers (Matt's call 2026-07-23; older years cost the same API
// calls if we ever want them — just widen SEASONS).
//   node scripts/yahoo/fetch-draft-players.mjs [--force] [--only=2021]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, client, call, saveJSON } from './lib.mjs';

const SEASONS = ['2021', '2022', '2023', '2024', '2025'];
const TOP_N = 200; // league-wide scorers to page in, 25 per call
const BATCH = 25; // Yahoo's de-facto max player_keys per request

const force = process.argv.includes('--force');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);

const HIST = path.join(ROOT, 'data/league-history');
const manifest = JSON.parse(fs.readFileSync(path.join(HIST, 'manifest.json'), 'utf8'));
const yf = client();

// Yahoo's XML→JSON: player = [ [metaObj, metaObj, ...], {player_stats, player_points}, ... ].
// Flatten every layer into one object and pick what we need.
const flatten = (parts) => {
  const merged = {};
  for (const part of parts.flat(Infinity)) {
    if (part && typeof part === 'object') Object.assign(merged, part);
  }
  return merged;
};
const num = (x) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};
const pickFields = (raw) => ({
  player_key: raw.player_key,
  name: raw.name?.full ?? raw.player_key,
  pos: raw.display_position ?? '?',
  nfl_team: raw.editorial_team_abbr ?? null,
  points: num(raw.player_points?.total) ?? 0,
});

// players node = {0: {player: [...]}, 1: {...}, count} — object, not array
const eachPlayer = (playersNode) => {
  const out = [];
  for (let i = 0; i < (playersNode?.count ?? 0); i++) {
    if (playersNode[i]?.player) out.push(flatten(playersNode[i].player));
  }
  return out;
};

const chunk = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

for (const s of manifest.seasons) {
  const season = String(s.season);
  if (!SEASONS.includes(season) || (only && season !== only)) continue;
  const outPath = `data/league-history/${season}/draft-players.json`;
  if (!force && fs.existsSync(path.join(ROOT, outPath))) {
    console.log(`⏭  ${season} — draft-players.json exists (--force to refetch)`);
    continue;
  }
  const draft = JSON.parse(fs.readFileSync(path.join(HIST, season, 'draft-results.json'), 'utf8'));
  const keys = [...new Set(draft.draft_results.map((p) => p.player_key))];
  const lk = s.league_key;
  console.log(`\n📅 ${season} (${lk}) — ${keys.length} drafted players`);

  // season points, league scoring, for every drafted player
  const drafted = [];
  for (const batch of chunk(keys, BATCH)) {
    const url = `https://fantasysports.yahooapis.com/fantasy/v2/league/${lk}/players;player_keys=${batch.join(',')}/stats`;
    const data = await call(`stats ${season} (${drafted.length}/${keys.length})`, () => yf.api(yf.GET, url));
    drafted.push(...eachPlayer(data.fantasy_content.league[1].players).map(pickFields));
  }
  console.log(`  ✓ season points for ${drafted.length} players`);

  // Yahoo-wide ADP that season (draft_analysis); older seasons may return "-"
  const adp = new Map();
  for (const batch of chunk(keys, BATCH)) {
    const url = `https://fantasysports.yahooapis.com/fantasy/v2/league/${lk}/players;player_keys=${batch.join(',')}/draft_analysis`;
    const data = await call(`adp ${season} (${adp.size}/${keys.length})`, () => yf.api(yf.GET, url));
    for (const raw of eachPlayer(data.fantasy_content.league[1].players)) {
      const da = flatten([raw.draft_analysis ?? []]);
      adp.set(raw.player_key, {
        adp_pick: num(da.average_pick),
        adp_round: num(da.average_round),
        pct_drafted: num(da.percent_drafted),
      });
    }
  }
  for (const p of drafted) Object.assign(p, adp.get(p.player_key) ?? {});
  const withAdp = drafted.filter((p) => p.adp_pick != null).length;
  console.log(`  ✓ ADP present for ${withAdp}/${drafted.length}`);

  // league-wide top scorers (any ownership status) for honest finish ranks
  const seasonTop = [];
  for (let start = 0; start < TOP_N; start += BATCH) {
    const url = `https://fantasysports.yahooapis.com/fantasy/v2/league/${lk}/players;status=ALL;sort=PTS;sort_type=season;start=${start};count=${BATCH}/stats`;
    const data = await call(`top ${season} @${start}`, () => yf.api(yf.GET, url));
    const page = eachPlayer(data.fantasy_content.league[1].players).map(pickFields);
    seasonTop.push(...page);
    if (page.length < BATCH) break;
  }
  console.log(`  ✓ top ${seasonTop.length} league-wide scorers`);

  saveJSON(outPath, {
    fetched_at: new Date().toISOString(),
    season,
    league_key: lk,
    drafted,
    season_top: seasonTop,
  });
  console.log(`  💾 ${outPath}`);
}

console.log('\nDone.');
