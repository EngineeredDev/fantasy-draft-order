// Renders the draft-value history (data/dossiers/draft-history.json +
// managers-seed.json draft summaries) into THE DRAFT ROOM — a single
// self-contained league-facing page at data/lore/draft-room.html, published
// as an artifact for the league to browse. Show palette (companion.html
// tokens): blood = busts, toxic = steals, amber = labels; committed
// single-theme dark — this is Outbreak Night's world, it is always night.
// Values are printed in every cell; color is never the only carrier.
//   node scripts/yahoo/draft-room-page.mjs   (npm run yahoo:draft-room)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const hist = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/dossiers/draft-history.json'), 'utf8'));
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/dossiers/managers-seed.json'), 'utf8'));

// yahoo nickname -> {sim, color} from the curated roster (regex is fine:
// the fields are single-quoted literals maintained by hand)
const managersTs = fs.readFileSync(path.join(ROOT, 'src/data/managers.ts'), 'utf8');
const SIM = new Map();
for (const m of managersTs.matchAll(/name:\s*'([^']+)',\s*yahoo:\s*'([^']+)',\s*c1:\s*0x([0-9a-fA-F]{6})/g)) {
  SIM.set(m[2], { sim: m[1], color: `#${m[3]}` });
}
const sim = (nickname) => SIM.get(nickname)?.sim ?? nickname.toUpperCase();
const simColor = (nickname) => SIM.get(nickname)?.color ?? '#7f8c74';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (name) => {
  const parts = name.split(' ');
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name;
};
const signed = (v, dp = 0) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dp)}`;
// Arrows come out of a font the phone actually has. Android's generic
// monospace has no U+2192, so the browser hunts a fallback per glyph and the
// arrow lands at some other font's size and baseline — the "→" renders huge,
// or as tofu, mid-cell. ARROW pins it to a stack that always resolves and
// normalises the size; posline() is the HTML form, poslineTxt() the plain one
// for title="" attributes (which can't carry markup).
const ARROW = '<span class="ar">→</span>';
const poslineTxt = (p) => `${p.pos}${p.pos_drafted}→${p.pos_finished ? p.pos + p.pos_finished : '?'}`;
const posline = (p) => `${p.pos}${p.pos_drafted}${ARROW}${p.pos_finished ? p.pos + p.pos_finished : '?'}`;
// tint: alpha scales with |value|; capped so bone text stays readable
const tint = (v) => v >= 0
  ? `rgba(90,255,124,${Math.min(0.30, v / 900).toFixed(3)})`
  : `rgba(255,77,66,${Math.min(0.38, -v / 700).toFixed(3)})`;

const picks = hist.picks;
const seasons = hist.seasons;
const mgrs = seed.managers.filter((m) => m.draft);
const avgTotal = mgrs.reduce((a, m) => a + m.draft.total_value, 0) / mgrs.length;
const board = [...mgrs].sort((a, b) => b.draft.total_value - a.draft.total_value)
  .map((m) => ({ ...m, vs_avg: m.draft.total_value - avgTotal }));
const maxAbs = Math.max(...board.map((m) => Math.abs(m.vs_avg)));

const bust0 = hist.hall_of_busts[0];
const steal0 = hist.hall_of_steals[0];
const worst = board.at(-1);

// repeat offenders: players the league drafted in ≥4 of the 5 seasons
const byPlayer = new Map();
for (const p of picks) (byPlayer.get(p.player) ?? byPlayer.set(p.player, []).get(p.player)).push(p);
const repeats = [...byPlayer.entries()]
  .filter(([, ps]) => new Set(ps.map((p) => p.season)).size >= 4)
  .map(([player, ps]) => ({ player, ps: [...ps].sort((a, b) => a.season.localeCompare(b.season)),
    swing: Math.max(...ps.map((p) => p.value)) - Math.min(...ps.map((p) => p.value)) }))
  .sort((a, b) => b.swing - a.swing).slice(0, 6);

const hallRows = (list) => list.map((p) => `
  <tr title="${esc(`${p.player} — pick ${p.pick} overall`)}">
    <td class="mg"><i style="background:${simColor(p.manager)}"></i>${esc(sim(p.manager))}</td>
    <td>${p.season}</td><td>rd${p.round}</td>
    <td class="pl">${esc(p.player)}</td>
    <td class="mono">${posline(p)}</td>
    <td class="mono">${p.points.toFixed(1)}</td>
    <td class="mono v ${p.value >= 0 ? 'up' : 'dn'}">${signed(p.value, 1)}</td>
  </tr>`).join('');

const seasonBoard = (season) => {
  const sp = picks.filter((p) => p.season === season);
  const order = sp.filter((p) => p.round === 1).sort((a, b) => a.pick - b.pick).map((p) => p.manager);
  const rounds = Math.max(...sp.map((p) => p.round));
  const cell = new Map(sp.map((p) => [`${p.manager}:${p.round}`, p]));
  const head = order.map((m) => `<th><i style="background:${simColor(m)}"></i>${esc(sim(m))}</th>`).join('');
  const rows = [];
  for (let r = 1; r <= rounds; r++) {
    const tds = order.map((m) => {
      const p = cell.get(`${m}:${r}`);
      if (!p) return '<td class="empty">—</td>';
      const t = `#${p.pick} ${p.player} (${p.pos}) — ${p.points.toFixed(1)} pts, ${poslineTxt(p)}, ${signed(p.value, 1)} vs slot`;
      return `<td style="background:${tint(p.value)}" title="${esc(t)}">
        <b>${esc(short(p.player))}</b>
        <span class="mono">${posline(p)} <em class="${p.value >= 0 ? 'up' : 'dn'}">${signed(p.value)}</em></span></td>`;
    }).join('');
    rows.push(`<tr><th class="rd">${r}</th>${tds}</tr>`);
  }
  return `
  <h3>${season}</h3>
  <div class="scroll"><table class="board">
    <thead><tr><th class="rd"></th>${head}</tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table></div>`;
};

const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Draft Room — tr fantasy football</title>
<style>
  :root{
    --ink:#0a0e0b; --panel:#101710; --panel2:#151f15; --line:#243521;
    --bone:#d3dcc8; --dim:#7f8c74; --faint:#55614d;
    --toxic:#5aff7c; --amber:#ffb347; --amber-deep:#c97f1e; --blood:#ff4d42;
  }
  *{box-sizing:border-box}
  /* Roboto/Noto Mono are named ahead of the generic so Android resolves a
     font with the symbol coverage this page uses (→, −, ∪) instead of
     scavenging one glyph at a time out of whatever it can find. */
  html,body{margin:0;background:var(--ink);color:var(--bone);
    font-family:ui-monospace,'SF Mono',Menlo,Consolas,'Roboto Mono','Noto Sans Mono',monospace;
    font-size:14px;line-height:1.5;-webkit-text-size-adjust:100%;text-size-adjust:100%}
  body{padding:0 16px 64px}
  .wrap{max-width:1080px;margin:0 auto}
  .mono{font-variant-numeric:tabular-nums}
  .up{color:var(--toxic)} .dn{color:var(--blood)}
  /* the arrow, from a font every phone ships, sized to sit in the line. The
     board-cell selector is repeated because the .board td span rule below
     outranks a bare .ar and would drop every arrow onto a line of its own. */
  .ar,.board td span.ar{display:inline;font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif;
    font-size:.85em;line-height:1;padding:0 .18em;color:var(--faint);vertical-align:1%}
  header{margin:0 -16px 26px;padding:34px 16px 22px;border-bottom:1px solid var(--line);
    background:repeating-linear-gradient(0deg,transparent 0 3px,rgba(90,255,124,.025) 3px 4px),var(--panel)}
  header .eyebrow{font-size:10px;letter-spacing:.28em;color:var(--amber)}
  header h1{margin:8px 0 6px;font-size:clamp(26px,6vw,44px);letter-spacing:.12em;text-wrap:balance}
  header p{margin:0;color:var(--dim);max-width:64ch}
  h2{font-size:11px;letter-spacing:.2em;color:var(--amber);margin:36px 2px 10px;
    border-bottom:1px solid var(--line);padding-bottom:6px;text-transform:uppercase}
  h3{font-size:12px;letter-spacing:.16em;color:var(--dim);margin:22px 2px 8px}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}
  .tile{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:14px 16px}
  .tile .t{font-size:10px;letter-spacing:.2em;color:var(--amber)}
  .tile .n{font-size:30px;margin:6px 0 2px;font-variant-numeric:tabular-nums}
  .tile .c{color:var(--dim);font-size:12px}
  .scroll{overflow-x:auto;border:1px solid var(--line);border-radius:6px;background:var(--panel);
    -webkit-overflow-scrolling:touch;overscroll-behavior-x:contain}
  table{border-collapse:collapse;width:100%}
  td,th{padding:6px 9px;text-align:left;white-space:nowrap;font-weight:400}
  thead th{font-size:10px;letter-spacing:.14em;color:var(--dim);border-bottom:1px solid var(--line)}
  tbody tr+tr td,tbody tr+tr th{border-top:1px solid rgba(36,53,33,.55)}
  .mg i,thead th i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:7px}
  .lead .bar{position:relative;width:150px;height:8px;background:var(--panel2);border-radius:4px}
  .lead .bar b{position:absolute;top:0;height:8px;border-radius:4px}
  .lead td.pl,.pl{white-space:normal}
  .v{font-weight:700}
  .board{min-width:1180px}
  .board td{max-width:120px;overflow:hidden;text-overflow:ellipsis}
  .board td b{display:block;font-weight:700;font-size:12px}
  .board td span{display:block;font-size:10.5px;color:var(--dim)}
  .board td em{font-style:normal}
  .board th.rd{position:sticky;left:0;background:var(--panel);color:var(--faint);font-size:10px}
  .board td.empty{color:var(--faint)}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:12px 14px}
  .card h4{margin:0 0 6px;font-size:14px;letter-spacing:.08em}
  .card h4 i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:8px}
  .card .row{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:2.5px 0;color:var(--dim)}
  .card .row b{color:var(--bone);font-weight:400;text-align:right}
  /* on a narrow phone the label gives ground first — the number never clips */
  .card .row>span{min-width:0;overflow-wrap:anywhere}
  .card .row>b{flex:0 0 auto}
  .card .sig{margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);font-size:12px;color:var(--dim)}
  .card .sig div{padding:2px 0}
  .note{color:var(--faint);font-size:12px;margin-top:10px;max-width:70ch}
  footer{margin-top:48px;color:var(--faint);font-size:11px;letter-spacing:.14em}

  /* the phone is the primary rig for this page — tighten the gutters, give the
     wide tables back the pixels, and keep every value legible at arm's length */
  @media (max-width:600px){
    body{padding:0 12px 56px}
    header{margin:0 -12px 20px;padding:26px 12px 18px}
    header .eyebrow{font-size:9.5px;letter-spacing:.22em}
    h2{margin:30px 2px 10px}
    td,th{padding:7px 8px}
    .lead .bar{width:88px}
    .tiles,.cards{gap:8px}
    .tile{padding:12px 14px}
    .tile .n{font-size:26px}
    .card .row{font-size:12px}
    footer{margin-top:36px;letter-spacing:.1em}
  }
</style>
<div class="wrap">
<header><div class="wrap">
  <div class="eyebrow">TOMS RIVER EBS — QUARANTINE RECORDS DIVISION</div>
  <h1>THE DRAFT ROOM</h1>
  <p>${seasons[0]}–${seasons.at(-1)}</p>
</div></header>

<h2>Exhibits A–C</h2>
<div class="tiles">
  <div class="tile"><div class="t">💥 BIGGEST BUST ON RECORD</div>
    <div class="n dn">${signed(bust0.value, 1)}</div>
    <div class="c">${esc(bust0.player)}, ${bust0.season} rd${bust0.round} — ${esc(sim(bust0.manager))}.
      ${posline(bust0)}, ${bust0.points.toFixed(1)} pts.</div></div>
  <div class="tile"><div class="t">💎 BIGGEST STEAL ON RECORD</div>
    <div class="n up">${signed(steal0.value, 1)}</div>
    <div class="c">${esc(steal0.player)}, ${steal0.season} rd${steal0.round} — ${esc(sim(steal0.manager))}.
      ${posline(steal0)}, ${steal0.points.toFixed(1)} pts.</div></div>
  <div class="tile"><div class="t">⚖ WORST DRAFTER, ${seasons[0]}–${seasons.at(-1)}</div>
    <div class="n dn">${signed(worst.vs_avg)}</div>
    <div class="c">${esc(sim(worst.key))} vs league average — yes, the commissioner.</div></div>
</div>

<h2>Drafter leaderboard</h2>
<div class="scroll"><table class="lead">
  <thead><tr><th>Manager</th><th>vs league avg</th><th></th><th>rd 1–3 hits</th><th>Signature bust</th><th>Signature steal</th></tr></thead>
  <tbody>${board.map((m) => {
    // percentages, not pixels: the bar track narrows on a phone and the fills
    // have to narrow with it (50% is the zero line, 48% the longest reach)
    const w = Math.abs(m.vs_avg) / maxAbs * 48;
    const bar = m.vs_avg >= 0
      ? `<b style="left:50%;width:${w.toFixed(1)}%;background:var(--toxic)"></b>`
      : `<b style="left:${(50 - w).toFixed(1)}%;width:${w.toFixed(1)}%;background:var(--blood)"></b>`;
    const bu = m.draft.biggest_bust, st = m.draft.biggest_steal;
    return `<tr>
      <td class="mg"><i style="background:${simColor(m.key)}"></i>${esc(sim(m.key))}</td>
      <td class="mono v ${m.vs_avg >= 0 ? 'up' : 'dn'}">${signed(m.vs_avg)}</td>
      <td><div class="bar">${bar}</div></td>
      <td class="mono">${m.draft.early_hits}/${m.draft.early_picks}</td>
      <td>${esc(short(bu.player))} ’${bu.season.slice(2)} <span class="mono dn">(${signed(bu.value)})</span></td>
      <td>${esc(short(st.player))} ’${st.season.slice(2)} <span class="mono up">(${signed(st.value)})</span></td>
    </tr>`;
  }).join('')}</tbody>
</table></div>
<p class="note">Everyone loses to the perfect-hindsight draft, so the bar shows distance from
the league average. "Hits" = round 1–3 picks that met or beat their slot.</p>

<h2>💥 Hall of Busts</h2>
<div class="scroll"><table>
  <thead><tr><th>Manager</th><th>Season</th><th>Rd</th><th>Player</th><th>Taken${ARROW}Finish</th><th>Pts</th><th>vs slot</th></tr></thead>
  <tbody>${hallRows(hist.hall_of_busts)}</tbody>
</table></div>

<h2>💎 Hall of Steals</h2>
<div class="scroll"><table>
  <thead><tr><th>Manager</th><th>Season</th><th>Rd</th><th>Player</th><th>Taken${ARROW}Finish</th><th>Pts</th><th>vs slot</th></tr></thead>
  <tbody>${hallRows(hist.hall_of_steals)}</tbody>
</table></div>

<h2>Repeat offenders</h2>
<p class="note" style="margin-top:0">Players this league cannot stop drafting — ${repeats.length}
names taken in four or more of the five seasons, ranked by how violently they swung.</p>
<div class="cards">${repeats.map(({ player, ps }) => `
  <div class="card"><h4>${esc(player)}</h4>
    ${ps.map((p) => `<div class="row"><span>${p.season} · rd${p.round} · ${esc(sim(p.manager))}</span>
      <b class="mono">${posline(p)} <span class="${p.value >= 0 ? 'up' : 'dn'}">${signed(p.value)}</span></b></div>`).join('')}
  </div>`).join('')}
</div>

<h2>Rap sheets</h2>
<div class="cards">${board.map((m) => {
  const bu = m.draft.biggest_bust, st = m.draft.biggest_steal;
  return `
  <div class="card">
    <h4><i style="background:${simColor(m.key)}"></i>${esc(sim(m.key))}</h4>
    <div class="row"><span>vs league avg</span><b class="mono ${m.vs_avg >= 0 ? 'up' : 'dn'}">${signed(m.vs_avg)}</b></div>
    <div class="row"><span>Early-round hits (rd 1–3)</span><b class="mono">${m.draft.early_hits} of ${m.draft.early_picks}</b></div>
    <div class="row"><span>Best draft</span><b class="mono">${m.draft.best_draft.season} (${signed(m.draft.best_draft.value)})</b></div>
    <div class="row"><span>Worst draft</span><b class="mono">${m.draft.worst_draft.season} (${signed(m.draft.worst_draft.value)})</b></div>
    <div class="sig">
      <div>💥 ${esc(bu.player)}, ${bu.season} rd${bu.round} — ${posline(bu)}, ${bu.points.toFixed(1)} pts <span class="mono dn">(${signed(bu.value)})</span></div>
      <div>💎 ${esc(st.player)}, ${st.season} rd${st.round} — ${posline(st)}, ${st.points.toFixed(1)} pts <span class="mono up">(${signed(st.value)})</span></div>
    </div>
  </div>`;
}).join('')}
</div>

<h2>The boards</h2>
${seasons.map(seasonBoard).join('')}

<footer>OUTBREAK NIGHT · TR FANTASY FOOTBALL · DRAFT FORENSICS ${seasons[0]}–${seasons.at(-1)} ·
FINISH RANKS VS DRAFTED ∪ LEAGUE TOP 200 · GENERATED ${new Date().toISOString().slice(0, 10)}</footer>
</div>
`;

const out = path.join(ROOT, 'data/lore/draft-room.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`💾 ${path.relative(ROOT, out)} (${(html.length / 1024).toFixed(0)}kB)`);
