// Distills data/league-history/ into lore-writing fuel:
//   data/dossiers/managers-seed.json  — per-manager career data + suggested
//                                       Outbreak Night personality stats
//   data/dossiers/<nickname>.md       — readable dossier per manager
//   data/dossiers/league-almanac.md   — season-by-season league record
// Managers are keyed by Yahoo GUID (nicknames drift year to year); people who
// left the league still get dossiers — Matt picks the 14 for managers.ts.
// Personality stats are league-relative percentiles (0–100), formulas inline —
// suggestions only, hand-tuned before the show.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, saveJSON } from './lib.mjs';

const HIST = path.join(ROOT, 'data/league-history');
const OUT = 'data/dossiers';
const manifest = JSON.parse(fs.readFileSync(path.join(HIST, 'manifest.json'), 'utf8'));
const seasons = [...manifest.seasons].sort((a, b) => Number(a.season) - Number(b.season));

const read = (season, name) => {
  const p = path.join(HIST, String(season), `${name}.json`);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
};
const N = (x) => (x == null || x === '' ? 0 : Number(x));

// Yahoo now returns guid "--hidden--" for other managers (privacy change since
// the 2025 tinker.fail capture), so identity is keyed by EXACT nickname —
// case matters: "nick" and "Nick" are two different people who coexist
// 2018–2025. Same-season duplicates (two Bryans in 2012) and hidden profiles
// get a #t<team_id> suffix so different people never merge silently; renames
// and confirmed same-person merges go here by hand.
const ALIASES = {
  // 'nick' and 'Nick' are two different people: "Nick" = Nevans (Jets fan,
  // sim NEVANS), "nick" = Niz (sim NIZ) — confirmed by Matt 2026-07-19.
  //
  // 2012 had TWO different people named Bryan (Matt, 2026-07-19). Team 2
  // ("Hut") is Bryan Huntenburg — "Big Hut," Adam's dad — whose team is
  // named "Hut" every year through 2014, so #t2 continues as plain "Bryan"
  // from 2013 on. Team 11 ("SuckMyVick") was a different Bryan who left
  // after 2012; he stays his own person under the Bryan#t11 key.
  'Bryan#t2': 'Bryan',
  // Same person, renamed after year one (Matt, 2026-07-19): 2012-only
  // "Michael_Horgan" → "Michael" from 2013 on, no season overlap.
  'Michael_Horgan': 'Michael',
  // CONFIRMED SEPARATE (Matt, 2026-07-19): "Mark" (2012–2013) is NOT
  // Martin (2014–). Mark left the league after the infamous Josh trade
  // blowup — do not merge.
};

// ---- gather ----------------------------------------------------------------
const mgrs = new Map(); // manager key -> record
const mgr = (key, nickname) => {
  if (!mgrs.has(key)) {
    mgrs.set(key, {
      key, nicknames: new Set(), seasons: [], games: [],
      h2h: new Map(), tradePartners: new Map(),
    });
  }
  const m = mgrs.get(key);
  if (nickname) m.nicknames.add(nickname);
  return m;
};

const almanac = [];
// only managers still in the league (latest season) get dossiers/seed entries;
// departed rivals remain in h2h tables and the almanac's season table
const latestSeason = String(seasons[seasons.length - 1].season);
const current = new Set();

for (const s of seasons) {
  const season = String(s.season);
  const standings = read(season, 'standings');
  const teams = read(season, 'teams');
  const txns = read(season, 'transactions');
  if (!standings || !teams) { console.warn(`skipping ${season} (missing files)`); continue; }

  // team_key -> owner (primary manager; co-managers recorded as nicknames)
  const counts = new Map();
  for (const t of teams.teams) {
    const n = (t.managers?.[0]?.nickname ?? '').trim() || '--hidden--';
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const owner = new Map();
  for (const t of teams.teams) {
    const prim = t.managers?.[0];
    if (!prim) continue;
    const n = (prim.nickname ?? '').trim() || '--hidden--';
    const base = n === '--hidden--' || counts.get(n) > 1 ? `${n}#t${t.team_id}` : n;
    const key = ALIASES[base] ?? base;
    const display = n === '--hidden--' ? key : n;
    owner.set(t.team_key, { guid: key, nickname: display, team_name: t.name });
    if (season === latestSeason) current.add(key);
    for (const co of t.managers.slice(1)) mgr(key, display).nicknames.add(`co: ${co.nickname}`);
  }

  const numTeams = N(standings.num_teams) || teams.teams.length;
  const seasonRows = [];
  for (const t of standings.standings) {
    const o = owner.get(t.team_key);
    if (!o) continue;
    const st = t.standings ?? {};
    const teamMeta = teams.teams.find((x) => x.team_key === t.team_key) ?? t;
    const row = {
      season, team_key: t.team_key, team_name: t.name,
      rank: N(st.rank), playoff_seed: N(st.playoff_seed) || null,
      wins: N(st.outcome_totals?.wins), losses: N(st.outcome_totals?.losses),
      ties: N(st.outcome_totals?.ties),
      points_for: N(st.points_for), points_against: N(st.points_against),
      draft_grade: teamMeta.draft_grade ?? null,
      moves: N(teamMeta.number_of_moves), trades: N(teamMeta.number_of_trades),
      num_teams: numTeams,
    };
    mgr(o.guid, o.nickname).seasons.push(row);
    seasonRows.push({ ...row, guid: o.guid, nickname: o.nickname });
  }

  // weekly head-to-head
  for (let w = s.weeks[0]; w <= s.weeks[1]; w++) {
    const sb = read(season, `scoreboard-week-${w}`);
    for (const mu of sb?.scoreboard?.matchups ?? []) {
      if (mu.status !== 'postevent' || mu.teams?.length !== 2) continue;
      const [a, b] = mu.teams;
      const oa = owner.get(a.team_key), ob = owner.get(b.team_key);
      if (!oa || !ob) continue;
      if (oa.guid === ob.guid) continue; // alias-merged manager vs themself

      const pa = N(a.points?.total ?? a.team_points?.total), pb = N(b.points?.total ?? b.team_points?.total);
      const consolation = mu.is_consolation === '1' || mu.is_consolation === 1;
      const playoffs = (mu.is_playoffs === '1' || mu.is_playoffs === 1) && !consolation;
      for (const [me, opp, myPts, opPts] of [[oa, ob, pa, pb], [ob, oa, pb, pa]]) {
        const m = mgr(me.guid, me.nickname);
        m.games.push({
          season, week: w, opp_guid: opp.guid, pts: myPts, opp_pts: opPts,
          won: myPts > opPts, tie: myPts === opPts, playoffs, consolation,
        });
        if (!consolation) {
          const h = m.h2h.get(opp.guid) ?? { w: 0, l: 0, t: 0, pf: 0, pa: 0 };
          if (myPts > opPts) h.w++; else if (myPts < opPts) h.l++; else h.t++;
          h.pf += myPts; h.pa += opPts;
          m.h2h.set(opp.guid, h);
        }
      }
    }
  }

  // trades (adds/drops are already counted in number_of_moves)
  for (const tx of txns?.transactions ?? []) {
    if (tx.type !== 'trade' || tx.status === 'vetoed') continue;
    const ta = owner.get(tx.trader_team_key), tb = owner.get(tx.tradee_team_key);
    if (!ta || !tb || ta.guid === tb.guid) continue;
    for (const [me, other] of [[ta, tb], [tb, ta]]) {
      const m = mgr(me.guid, me.nickname);
      m.tradePartners.set(other.guid, (m.tradePartners.get(other.guid) ?? 0) + 1);
    }
  }

  const byRank = [...seasonRows].sort((x, y) => x.rank - y.rank);
  const highWeek = { pts: 0 };
  for (const [guid, m] of mgrs) {
    for (const g of m.games) {
      if (g.season === season && g.pts > highWeek.pts) {
        Object.assign(highWeek, { pts: g.pts, guid, week: g.week });
      }
    }
  }
  almanac.push({
    season, league_name: standings.name, num_teams: numTeams,
    champion: byRank[0], runner_up: byRank[1], last_place: byRank[byRank.length - 1],
    high_week: highWeek.guid ? { ...highWeek, nickname: nick(highWeek.guid) } : null,
  });
}

function nick(key) {
  const m = mgrs.get(key);
  // latest nickname wins (Michael_Horgan renamed to Michael after 2012)
  const d = m ? [...m.nicknames].filter((n) => !n.startsWith('co: ')).at(-1) ?? key : key;
  // ambiguous displays (the two 2012 Bryans) carry their slot key
  return d === key || !key.includes('#') ? d : `${d} [${key}]`;
}

// ---- aggregate -------------------------------------------------------------
const CLOSE = 5; // pts margin that counts as a nailbiter
const all = [...mgrs.values()].map((m) => {
  const wins = m.seasons.reduce((a, s) => a + s.wins, 0);
  const losses = m.seasons.reduce((a, s) => a + s.losses, 0);
  const reg = m.games.filter((g) => !g.playoffs && !g.consolation);
  const po = m.games.filter((g) => g.playoffs);
  const close = m.games.filter((g) => !g.consolation && Math.abs(g.pts - g.opp_pts) <= CLOSE);
  const wr = (gs) => (gs.length ? gs.filter((g) => g.won).length / gs.length : null);
  const sorted = (gs, f) => [...gs].sort(f)[0] ?? null;
  const champs = m.seasons.filter((s) => s.rank === 1).map((s) => s.season);
  const lasts = m.seasons.filter((s) => s.rank === s.num_teams).map((s) => s.season);
  return {
    key: m.key,
    nicknames: [...m.nicknames],
    seasons: m.seasons,
    career: {
      seasons_played: new Set(m.seasons.map((s) => s.season)).size, wins, losses,
      win_pct: wins + losses ? wins / (wins + losses) : 0,
      championships: champs, last_places: lasts,
      runner_ups: m.seasons.filter((s) => s.rank === 2).map((s) => s.season),
      playoff_record: { w: po.filter((g) => g.won).length, l: po.filter((g) => !g.won && !g.tie).length },
      ppg: reg.length ? reg.reduce((a, g) => a + g.pts, 0) / reg.length : 0,
      pa_pg: reg.length ? reg.reduce((a, g) => a + g.opp_pts, 0) / reg.length : 0,
      close_record: { w: close.filter((g) => g.won).length, l: close.filter((g) => !g.won && !g.tie).length },
      moves: m.seasons.reduce((a, s) => a + s.moves, 0),
      trades: m.seasons.reduce((a, s) => a + s.trades, 0),
      best_week: sorted(m.games, (a, b) => b.pts - a.pts),
      worst_week: sorted(m.games, (a, b) => a.pts - b.pts),
      biggest_win: sorted(m.games.filter((g) => g.won), (a, b) => (b.pts - b.opp_pts) - (a.pts - a.opp_pts)),
      worst_beating: sorted(m.games.filter((g) => !g.won), (a, b) => (b.opp_pts - b.pts) - (a.opp_pts - a.pts)),
      heartbreak: sorted(m.games.filter((g) => !g.won && !g.tie), (a, b) => b.pts - a.pts), // highest score in a loss
      reg_win_pct: wr(reg), po_win_pct: wr(po), close_win_pct: wr(close),
    },
    h2h: [...m.h2h.entries()].map(([key, r]) => ({ key, nickname: nick(key), ...r }))
      .sort((a, b) => (b.w + b.l + b.t) - (a.w + a.l + a.t)),
    trade_partners: [...m.tradePartners.entries()].map(([key, n]) => ({ key, nickname: nick(key), trades: n })),
  };
}).filter((m) => current.has(m.key)); // departed managers: history only, no dossier

// nemesis / victim (≥3 non-consolation meetings)
for (const m of all) {
  const qual = m.h2h.filter((r) => r.w + r.l + r.t >= 3);
  m.nemesis = qual.length ? [...qual].sort((a, b) => (a.w / (a.w + a.l + a.t)) - (b.w / (b.w + b.l + b.t)))[0] : null;
  m.victim = qual.length ? [...qual].sort((a, b) => (b.w / (b.w + b.l + b.t)) - (a.w / (a.w + a.l + a.t)))[0] : null;
}

// ---- personality suggestions (league-relative percentiles, 0-100) ----------
const pct = (vals, v) => {
  const xs = vals.filter((x) => x != null);
  if (!xs.length || v == null) return 50;
  return Math.round((xs.filter((x) => x < v).length + xs.filter((x) => x === v).length / 2) / xs.length * 100);
};
const col = (f) => all.map(f);
for (const m of all) {
  const c = m.career;
  const churn = c.seasons_played ? (c.moves + 2 * c.trades) / c.seasons_played : 0;
  m.suggested_stats = {
    // churn per season: waiver addicts & serial traders read as aggressive
    aggression: pct(col((x) => (x.career.seasons_played ? (x.career.moves + 2 * x.career.trades) / x.career.seasons_played : 0)), churn),
    // tenure-heavy + low churn = rides for the brand (and their friends)
    loyalty: Math.round(0.6 * pct(col((x) => x.career.seasons_played), c.seasons_played)
      + 0.4 * (100 - pct(col((x) => (x.career.seasons_played ? x.career.moves / x.career.seasons_played : 0)), c.seasons_played ? c.moves / c.seasons_played : 0))),
    // wins nailbiters + soft schedule (low points-against) = the football gods' favorite
    luck: Math.round(0.6 * pct(col((x) => x.career.close_win_pct), c.close_win_pct ?? 0.5)
      + 0.4 * (100 - pct(col((x) => x.career.pa_pg), c.pa_pg))),
    // folds in playoffs relative to regular season + loses the close ones
    cowardice: Math.round(0.5 * pct(col((x) => (x.career.reg_win_pct ?? 0) - (x.career.po_win_pct ?? x.career.reg_win_pct ?? 0)), (c.reg_win_pct ?? 0) - (c.po_win_pct ?? c.reg_win_pct ?? 0))
      + 0.5 * (100 - pct(col((x) => x.career.close_win_pct), c.close_win_pct ?? 0.5))),
  };
}

// ---- write -----------------------------------------------------------------
all.sort((a, b) => b.career.seasons_played - a.career.seasons_played || b.career.win_pct - a.career.win_pct);

// fresh output dir; filenames dedupe case-insensitively (APFS: nick vs Nick)
fs.rmSync(path.join(ROOT, OUT), { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, OUT), { recursive: true });
const usedFiles = new Set();

saveJSON(`${OUT}/managers-seed.json`, {
  generated_at: new Date().toISOString(),
  seasons_covered: seasons.map((s) => s.season),
  identity: 'keyed by normalized nickname (Yahoo returns guid "--hidden--" now); merge renames via ALIASES in scripts/yahoo/distill.mjs',
  stat_formulas: {
    aggression: 'percentile of (moves + 2×trades) per season',
    loyalty: '0.6×tenure percentile + 0.4×(inverse waiver-churn percentile)',
    luck: '0.6×close-game(≤5pt) win% percentile + 0.4×(inverse points-against percentile)',
    cowardice: '0.5×(regular-season minus playoff win% gap percentile) + 0.5×(inverse close-game win% percentile)',
  },
  managers: all.map((m) => ({ ...m, h2h: m.h2h, seasons: m.seasons })),
});

const fmtGame = (g) => g ? `${g.pts.toFixed(1)}–${g.opp_pts.toFixed(1)} vs ${nick(g.opp_guid)} (${g.season} wk${g.week}${g.playoffs ? ', playoffs' : ''})` : '—';
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

for (const m of all) {
  const c = m.career;
  const name = nick(m.key);
  const lines = [
    `# ${name} — league dossier`,
    ``,
    `Nicknames: ${m.nicknames.join(', ')}  `,
    `Manager key: \`${m.key}\` (nickname-derived — Yahoo hides GUIDs now; merge renames via ALIASES in scripts/yahoo/distill.mjs)`,
    ``,
    `## Career`,
    `- Seasons: ${c.seasons_played} (${m.seasons[0]?.season}–${m.seasons[m.seasons.length - 1]?.season})`,
    `- Record: ${c.wins}–${c.losses} (${(c.win_pct * 100).toFixed(1)}%), ${c.ppg.toFixed(1)} ppg for / ${c.pa_pg.toFixed(1)} against`,
    `- Championships: ${c.championships.length ? '🏆 ' + c.championships.join(', ') : 'none'}`,
    `- Runner-up: ${c.runner_ups.join(', ') || 'never'}  |  Last place: ${c.last_places.length ? '💀 ' + c.last_places.join(', ') : 'never'}`,
    `- Playoffs: ${c.playoff_record.w}–${c.playoff_record.l}  |  Nailbiters (≤5 pts): ${c.close_record.w}–${c.close_record.l}`,
    `- Roster churn: ${c.moves} moves, ${c.trades} trades`,
    ``,
    `## Season by season`,
    `| Season | Team | Rank | W–L | PF | PA | Draft | Moves |`,
    `|---|---|---|---|---|---|---|---|`,
    ...m.seasons.map((s) =>
      `| ${s.season} | ${s.team_name} | ${s.rank}${s.rank === 1 ? ' 🏆' : s.rank === s.num_teams ? ' 💀' : ''}/${s.num_teams} | ${s.wins}–${s.losses} | ${s.points_for.toFixed(0)} | ${s.points_against.toFixed(0)} | ${s.draft_grade ?? '—'} | ${s.moves}+${s.trades}T |`),
    ``,
    `## Rivalries (regular season + playoffs)`,
    m.nemesis ? `**Nemesis:** ${m.nemesis.nickname} (${m.nemesis.w}–${m.nemesis.l} against)` : '',
    m.victim ? `**Favorite victim:** ${m.victim.nickname} (${m.victim.w}–${m.victim.l} against)` : '',
    ``,
    `| Opponent | W–L–T | PF | PA |`,
    `|---|---|---|---|`,
    ...m.h2h.map((r) => `| ${r.nickname} | ${r.w}–${r.l}–${r.t} | ${r.pf.toFixed(0)} | ${r.pa.toFixed(0)} |`),
    ``,
    `## Signature games`,
    `- Best week: ${fmtGame(c.best_week)}`,
    `- Worst week: ${fmtGame(c.worst_week)}`,
    `- Biggest beatdown delivered: ${fmtGame(c.biggest_win)}`,
    `- Worst beating taken: ${fmtGame(c.worst_beating)}`,
    `- Heartbreak (best score in a loss): ${fmtGame(c.heartbreak)}`,
    m.trade_partners.length ? `\nTrade partners: ${m.trade_partners.map((t) => `${t.nickname} ×${t.trades}`).join(', ')}` : '',
    ``,
    `## Suggested Outbreak Night stats (0–100, league-relative — hand-tune!)`,
    `- Aggression ${m.suggested_stats.aggression} · Loyalty ${m.suggested_stats.loyalty} · Luck ${m.suggested_stats.luck} · Cowardice ${m.suggested_stats.cowardice}`,
    ``,
  ];
  const base = slug(m.key) || 'manager';
  let file = base;
  for (let i = 2; usedFiles.has(file); i++) file = `${base}-${i}`;
  usedFiles.add(file);
  fs.writeFileSync(path.join(ROOT, OUT, `${file}.md`), lines.filter((l) => l !== null).join('\n'));
}

const alm = [
  `# League Almanac — ${seasons.length} seasons`,
  ``,
  `| Season | League | Teams | 🏆 Champion | 🥈 Runner-up | 💀 Last | 🔥 High week |`,
  `|---|---|---|---|---|---|---|`,
  ...almanac.map((a) =>
    `| ${a.season} | ${a.league_name} | ${a.num_teams} | ${a.champion ? `${a.champion.nickname} (${a.champion.team_name})` : '—'} | ${a.runner_up?.nickname ?? '—'} | ${a.last_place?.nickname ?? '—'} | ${a.high_week ? `${a.high_week.nickname} ${a.high_week.pts.toFixed(1)} wk${a.high_week.week}` : '—'} |`),
  ``,
  `## Career table (all managers ever)`,
  `| Manager | Seasons | W–L | Win% | 🏆 | 💀 | PPG |`,
  `|---|---|---|---|---|---|---|`,
  ...all.map((m) =>
    `| ${nick(m.key)} | ${m.career.seasons_played} | ${m.career.wins}–${m.career.losses} | ${(m.career.win_pct * 100).toFixed(1)}% | ${m.career.championships.length || ''} | ${m.career.last_places.length || ''} | ${m.career.ppg.toFixed(1)} |`),
  ``,
].join('\n');
fs.writeFileSync(path.join(ROOT, OUT, 'league-almanac.md'), alm);

console.log(`Distilled ${all.length} managers across ${seasons.length} seasons → ${OUT}/`);
