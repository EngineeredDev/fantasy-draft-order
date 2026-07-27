// THE NIGHT OF — the post-show artifact page. Renders one night's recap dump
// into a single self-contained HTML file: the champion, the draft order, every
// memorial card with its eulogy, the book with every slip, the whammies bought
// and the timeline of how it happened. This is what gets posted in the group
// chat, and it's the only thing that survives OBS shutting down.
//
// Two inputs, because the night's data lives in two places for a reason:
//   data/recaps/night-*.json  — the SHOW (written by the sidecar as THE ORDER
//     IS SET closes: cards, eulogies, market titles, timeline). Nothing here
//     exists anywhere else once the process exits.
//   data/book.json            — the MONEY, read fresh. Whammy redemptions
//     happen hours after the stream ends at the sealed store, so the ledger is
//     always the newer truth. Slips join to the recap's market snapshot: the
//     ledger only ever kept `L3-7`, never what L3-7 was called.
//
// Show palette, same tokens as scripts/yahoo/draft-room-page.mjs — committed
// single-theme dark, because it is always night. Portraits are inlined as
// data URIs from assets/hype-portraits (gitignored, so this only renders in
// full on Matt's machine); missing art degrades to a colored monogram.
//   node scripts/recap-page.mjs [--recap=<file>] [--book=<file>] [--out=<file>]
//   (npm run recap:page)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WHAMMIES } from '../sidecar/whammies.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;

// newest recap wins — draft night may restart the show, and the last complete
// run is the one that counted
const newestRecap = () => {
  // same env the sidecar writes with — on the deployed rig both live on the
  // /data volume, locally both default into the repo's data/
  const dir = process.env.RECAP_DIR ?? path.join(ROOT, 'data/recaps');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
    .map(f => path.join(dir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] ?? null;
};

const recapFile = arg('recap', newestRecap());
if (!recapFile) {
  console.error('no recap found. Run a show (the sidecar writes data/recaps/ as THE ORDER IS SET\n'
    + 'closes), or pass one explicitly: node scripts/recap-page.mjs --recap=<file>');
  process.exit(1);
}
const R = JSON.parse(fs.readFileSync(recapFile, 'utf8'));
const bookFile = arg('book', path.join(ROOT, 'data/book.json'));
const B = fs.existsSync(bookFile)
  ? JSON.parse(fs.readFileSync(bookFile, 'utf8'))
  : { bets: [], ledger: [] };
if (!fs.existsSync(bookFile)) console.warn(`⚠ ${path.relative(ROOT, bookFile)} missing — no betting section`);

// ---------- lookups ----------

const MGR = new Map(R.managers.map(m => [m.i, m]));
const name = (i) => MGR.get(i)?.name ?? `#${i}`;
const color = (i) => MGR.get(i)?.color ?? '#7f8c74';
const MKT = new Map(R.markets.map(m => [m.id, m]));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mmss = (sec) => `${sec / 60 | 0}:${String(sec % 60).padStart(2, '0')}`;
const signed = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v)}`;
// body counts read as prose, not as data — and the count isn't always 13:
// a night where nobody survives buries all fourteen
const WORDS = ['zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven',
  'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen'];
const word = (n) => WORDS[n] ?? String(n);

const CAUSE_TEXT = {
  horde: 'TORN APART BY THE HORDE',
  revenge: 'REVENGE FROM BEYOND THE GRAVE',
  finished: 'FINISHED OFF IN COLD BLOOD',
  bleed: 'BLED OUT ALONE',
};
const CAUSE_ICON = { horde: '🧟', revenge: '💀', finished: '✕', bleed: '🩸' };
const SPEAKER = { mort: 'MORT', brick: 'BRICK', howie: 'HOWIE', pa: 'TOWNSHIP PA' };

// portraits inline as data URIs — one file, postable anywhere. assets/ is
// gitignored (licensed art lives there), so a checkout without it still
// renders: the monogram fallback carries the team color instead.
const portrait = (mgrName, zombie = false) => {
  const slug = mgrName.toLowerCase().replace(/\s+/g, '-');
  const file = path.join(ROOT, `assets/hype-portraits/${slug}${zombie ? '-zombie' : ''}.jpg`);
  if (!fs.existsSync(file)) return null;
  return `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}`;
};
let artMissing = 0;
const monogram = (i) => {
  artMissing++;
  return `<div class="mono-face" style="--fc:${color(i)}">${esc(name(i)[0])}</div>`;
};
const face = (i, zombie = false) => {
  const uri = portrait(name(i), zombie);
  return uri ? `<img src="${uri}" alt="${esc(name(i))}" loading="lazy">` : monogram(i);
};
// the memorial card's before/after pair. With no art both halves would be the
// same letter twice, which says nothing — collapse to one slot instead.
const facePair = (i) => {
  const live = portrait(name(i)), turned = portrait(name(i), true);
  if (!live && !turned) return `<div class="mem-ports one"><div class="mp">${monogram(i)}</div></div>`;
  return `<div class="mem-ports">
      <div class="mp">${live ? `<img src="${live}" alt="" loading="lazy">` : monogram(i)}<span>BEFORE</span></div>
      <div class="mp turned">${turned ? `<img src="${turned}" alt="" loading="lazy">` : monogram(i)}<span>AFTER</span></div>
    </div>`;
};

// ---------- the money: slips joined to the night's markets ----------

// only this night's action — pre-event slips (matchId null) plus the live ones
// tagged with this match. Slips from an abandoned run were already reversed
// out of the book; anything left over from a different match is not this story.
const bets = (B.bets ?? []).filter(b => b.matchId === null || b.matchId === R.matchId);
const ledger = B.ledger ?? [];
// the ledger is the authority on what was actually paid — a settled market
// tells you who SHOULD have cashed, the journal tells you who did
const paid = new Map();
for (const e of ledger) {
  if (e.why !== 'win' && e.why !== 'refund') continue;
  paid.set(`${e.i}:${e.mkt}`, { d: e.d, why: e.why });
}
const slips = bets.map(b => {
  const m = MKT.get(b.mkt) ?? null;
  const hit = paid.get(`${b.mgr}:${b.mkt}`) ?? null;
  const label = m?.options.find(o => o.id === b.opt)?.label ?? b.opt;
  const result = hit?.why === 'refund' ? 'void' : hit ? 'won' : m?.status === 'open' ? 'open' : 'lost';
  return {
    ...b, m, label, result,
    // profit, not return: the stake was debited when the slip was placed
    net: result === 'won' ? hit.d - b.stake : result === 'void' ? 0 : -b.stake,
  };
}).sort((a, b) => b.net - a.net || b.stake - a.stake);

// Not every brain came from a slip: the house stakes anyone who played the
// pre-slate, agents pick BRAIN STASHes up off the map for their owner, and the
// reanimation clause floors a busted bettor. The board on screen counted all
// of it, so the page has to show it or a manager's slips won't add up to their
// finishing number.
const WHY_LABEL = {
  bonus: 'PRE-SLATE BANKROLL', stash: 'BRAIN STASH', pity: 'THE REANIMATION CLAUSE',
};
const extras = new Map();
for (const e of ledger) {
  if (!WHY_LABEL[e.why]) continue;
  if (e.matchId !== null && e.matchId !== R.matchId) continue;
  const rows = extras.get(e.i) ?? extras.set(e.i, new Map()).get(e.i);
  rows.set(e.why, (rows.get(e.why) ?? 0) + e.d);
}
const extraTotal = (i) => [...(extras.get(i)?.values() ?? [])].reduce((t, d) => t + d, 0);

const redemptions = ledger.filter(e => e.why === 'redeem')
  .map(e => ({ i: e.i, item: e.mkt, price: -e.d, ts: e.ts }))
  .sort((a, b) => a.ts - b.ts);
const whammyName = (id) => WHAMMIES.find(w => w.id === id)?.name ?? id.toUpperCase();
const whammyFx = (id) => WHAMMIES.find(w => w.id === id)?.fx ?? '';

// ---------- sections ----------

const champ = R.champion;
const boothLines = (lines) => lines?.length
  ? `<div class="booth">${lines.map(L => `<div class="bl"><em>${SPEAKER[L.s] ?? esc(L.s).toUpperCase()}</em>` +
      `<span>${esc(L.t)}</span></div>`).join('')}</div>`
  : '';

const championSection = !champ ? '' : `
<section class="hero">
  <div class="hero-card" style="--mc:${color(champ.id)}">
    <div class="hero-port">${face(champ.id)}<div class="crown">👑</div></div>
    <div class="hero-body">
      <div class="eyebrow">OUTBREAK NIGHT ’26 · CHAMPION · PICK №01</div>
      <h2 style="color:${color(champ.id)}">${esc(name(champ.id))}</h2>
      ${MGR.get(champ.id)?.tag ? `<div class="tagline">${esc(MGR.get(champ.id).tag)}</div>` : ''}
      <div class="hero-cause">${champ.allDead
        ? 'NOBODY SURVIVED — THEY FELL <b>LAST</b>'
        : 'THE <b>LAST ONE STANDING</b>'}</div>
      <div class="statline">
        <div><b>${mmss(champ.simSec)}</b>SURVIVED</div>
        ${champ.zKills ? `<div><b>${champ.zKills}</b>WALKER${champ.zKills > 1 ? 'S' : ''}</div>` : ''}
        ${champ.kills ? `<div><b>${champ.kills}</b>PVP</div>` : ''}
        ${champ.weapon !== 'fists' ? `<div><b>${esc(champ.weapon.toUpperCase())}</b>IN HAND</div>` : ''}
      </div>
      <blockquote>“${esc(champ.quote)}”</blockquote>
      ${boothLines(champ.lines)}
    </div>
  </div>
</section>`;

const orderSection = `
<h2 class="rule">The order is set</h2>
<p class="note">The actual output of the whole night. Elimination order reversed —
first out picks last, ${champ?.allDead ? 'the last to fall' : 'the survivor'} picks first.</p>
<div class="order">${R.order.map(r => `
  <div class="opick" style="--mc:${color(r.id)}">
    <em>${String(r.rank).padStart(2, '0')}</em>
    <b>${esc(name(r.id))}</b>
    <i>${r.icon ?? ''}</i>
  </div>`).join('')}</div>
${R.orderFooter ? `<div class="foot-stamp">${esc(R.orderFooter)}</div>` : ''}
${boothLines(R.orderLines)}`;

const memorialSection = `
<h2 class="rule">In memoriam</h2>
<p class="note">${word(R.obits.length)} memorial card${R.obits.length === 1 ? '' : 's'},
in the order the room saw them — each with the eulogy that played over it.</p>
<div class="cards">${R.obits.map(o => `
  <article class="mem" style="--mc:${color(o.id)}">
    <div class="mem-set"><span>ELIM №${String(o.elimNo).padStart(2, '0')}/14</span>
      <span>PICK №${o.pickNo} LOCKED</span></div>
    ${facePair(o.id)}
    <div class="mem-name" style="color:${color(o.id)}">${esc(name(o.id))}</div>
    ${MGR.get(o.id)?.tag ? `<div class="tagline">${esc(MGR.get(o.id).tag)}</div>` : ''}
    <div class="mem-cause">${CAUSE_TEXT[o.cause] ?? esc(o.cause).toUpperCase()}
      ${o.byLabel ? `<br>BY <b>${esc(o.byLabel)}</b>` : ''}
      ${o.betrayal ? '<br><b class="betrayed">BY THEIR OWN ALLY</b>' : ''}</div>
    <div class="statline">
      <div><b>${mmss(o.simSec)}</b>SURVIVED</div>
      ${o.zKills ? `<div><b>${o.zKills}</b>WALKER${o.zKills > 1 ? 'S' : ''}</div>` : ''}
      ${o.kills ? `<div><b>${o.kills}</b>PVP</div>` : ''}
      ${o.weapon !== 'fists' ? `<div><b>${esc(o.weapon.toUpperCase())}</b>IN HAND</div>` : ''}
    </div>
    <div class="epitaph">“${esc(o.epitaph)}”</div>
    ${boothLines(o.lines)}
  </article>`).join('')}
</div>`;

const byMgr = new Map();
for (const s of slips) (byMgr.get(s.mgr) ?? byMgr.set(s.mgr, []).get(s.mgr)).push(s);

const bookSection = !R.bookBoard && !slips.length ? '' : `
<h2 class="rule">The book of the night</h2>
<p class="note">Everyone started with 100 brains. ${slips.length} slip${slips.length === 1 ? '' : 's'}
went down across ${new Set(slips.map(s => s.mkt)).size} market${new Set(slips.map(s => s.mkt)).size === 1 ? '' : 's'}.
<span class="up">Green cashed.</span> <span class="dn">Red is a body.</span>
Finishing totals also count what wasn't wagered — the house's pre-slate bankroll,
brain stashes your agent picked up off the map — so each card tallies those out.</p>
${R.bookBoard ? `
<div class="scroll"><table class="lead">
  <thead><tr><th>#</th><th>Manager</th><th>Finished</th><th>On the night</th></tr></thead>
  <tbody>${R.bookBoard.rows.map(r => `
    <tr><td class="mono">${String(r.rank).padStart(2, '0')}</td>
      <td class="mg"><i style="background:${color(r.id)}"></i>${esc(name(r.id))}</td>
      <td class="mono v">${esc(r.value ?? '')}</td>
      <td class="mono v ${r.delta >= 0 ? 'up' : 'dn'}">${signed(r.delta ?? 0)}</td></tr>`).join('')}
  </tbody>
</table></div>
${R.bookBoard.notes?.length ? `<div class="notes">${R.bookBoard.notes
  .map(n => `<div>${esc(n)}</div>`).join('')}</div>` : ''}
${boothLines(R.bookBoard.lines)}` : ''}
${!slips.length ? '' : `
<h3>Every slip</h3>
<div class="cards slips">${[...byMgr.entries()]
  .sort((a, b) => b[1].reduce((t, s) => t + s.net, 0) - a[1].reduce((t, s) => t + s.net, 0))
  .map(([i, ss]) => {
    const slipNet = ss.reduce((t, s) => t + s.net, 0);
    const extra = extraTotal(i);
    const net = slipNet + extra;
    return `
  <div class="slipcard">
    <h4><i style="background:${color(i)}"></i>${esc(name(i))}
      <b class="mono ${net >= 0 ? 'up' : 'dn'}">${signed(net)}</b></h4>
    ${ss.map(s => `
    <div class="slip ${s.result}">
      <div class="s-top"><span>${esc(s.m?.title ?? s.mkt)}</span>
        <em class="tag ${s.result}">${s.result.toUpperCase()}</em></div>
      ${s.m?.q ? `<div class="s-q">${esc(s.m.q)}</div>` : ''}
      <div class="s-bot"><span>${esc(s.label)} @ ${s.odds.toFixed(2)}</span>
        <b class="mono">${s.stake} 🧠 → <span class="${s.net >= 0 ? 'up' : 'dn'}">${signed(s.net)}</span></b></div>
    </div>`).join('')}
    ${extra ? `<div class="tally">
      <div><span>SLIPS</span><b class="mono ${slipNet >= 0 ? 'up' : 'dn'}">${signed(slipNet)}</b></div>
      ${[...extras.get(i)].map(([why, d]) =>
        `<div><span>${WHY_LABEL[why]}</span><b class="mono up">${signed(d)}</b></div>`).join('')}
    </div>` : ''}
  </div>`;
  }).join('')}
</div>`}`;

const storeSection = !redemptions.length ? '' : `
<h2 class="rule">The whammy store</h2>
<p class="note">What the winnings actually bought. Redeemed after the seal, at
the table, in front of witnesses.</p>
<div class="cards">${redemptions.map(r => `
  <div class="whammy" style="--mc:${color(r.i)}">
    <div class="w-top"><b style="color:${color(r.i)}">${esc(name(r.i))}</b>
      <span class="mono">${r.price} 🧠</span></div>
    <div class="w-name">${esc(whammyName(r.item))}</div>
    <div class="w-fx">${esc(whammyFx(r.item))}</div>
  </div>`).join('')}
</div>`;

const BEAT = {
  death: (b) => `<b style="color:${color(b.id)}">${esc(name(b.id))}</b> — ${
    (CAUSE_TEXT[b.cause] ?? b.cause).toLowerCase()}${b.byLabel ? ` by <b>${esc(b.byLabel)}</b>` : ''}${
    b.betrayal ? ' <em class="betrayed">(their own ally)</em>' : ''} · pick №${b.pickNo} locked`,
  worldevent: (b) => `<em class="evt">${b.kind.toUpperCase()}</em> — ${esc(b.label)}`,
  pact: (b) => `<b style="color:${color(b.aId)}">${esc(name(b.aId))}</b> and ` +
    `<b style="color:${color(b.bId)}">${esc(name(b.bId))}</b> shake on it`,
  betrayal: (b) => `<em class="betrayed">BETRAYAL</em> — ${b.byId !== null
    ? `<b style="color:${color(b.byId)}">${esc(name(b.byId))}</b> turns on ` +
      `<b>${esc(name(b.byId === b.aId ? b.bId : b.aId))}</b>`
    : `<b>${esc(name(b.aId))}</b> and <b>${esc(name(b.bId))}</b> break`}`,
  rise: (b) => `<b style="color:${color(b.id)}">${esc(name(b.id))}</b> gets back up. ☠`,
  gameover: (b) => `<em class="evt win">THE OUTBREAK ENDS</em> — ` +
    `<b style="color:${color(b.winnerId)}">${esc(name(b.winnerId))}</b> takes pick №1` +
    (b.allDead ? ' (nobody survived)' : ''),
};
const timelineSection = !R.timeline?.length ? '' : `
<h2 class="rule">How it happened</h2>
<p class="note">Sim clock. Every elimination, every pact, every betrayal, and
everything the town threw at them.</p>
<div class="tl">${R.timeline.map(b => `
  <div class="tlr ${b.t}"><span class="mono at">${mmss(b.at)}</span>
    <span class="what">${BEAT[b.t] ? BEAT[b.t](b) : esc(b.t)}</span></div>`).join('')}
</div>`;

// ---------- the page ----------

const night = new Date(R.endedAt);
const dateLine = night.toLocaleDateString('en-US',
  { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const deaths = R.timeline?.filter(b => b.t === 'death').length ?? R.obits.length;
const walkers = R.obits.reduce((t, o) => t + o.zKills, 0) + (champ?.zKills ?? 0);
const pvp = R.obits.reduce((t, o) => t + o.kills, 0) + (champ?.kills ?? 0);
const betrayals = R.timeline?.filter(b => b.t === 'betrayal').length ?? 0;

const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The Night Of — Outbreak Night ’26</title>
<style>
  :root{
    --ink:#0a0e0b; --panel:#101710; --panel2:#151f15; --line:#243521;
    --bone:#d3dcc8; --dim:#7f8c74; --faint:#55614d;
    --toxic:#5aff7c; --amber:#ffb347; --amber-deep:#c97f1e; --blood:#ff4d42;
  }
  *{box-sizing:border-box}
  html,body{margin:0;background:var(--ink);color:var(--bone);
    font-family:ui-monospace,'SF Mono',Menlo,Consolas,monospace;font-size:14px;line-height:1.5}
  body{padding:0 16px 64px}
  .wrap{max-width:1080px;margin:0 auto}
  .mono{font-variant-numeric:tabular-nums}
  .up{color:var(--toxic)} .dn{color:var(--blood)}
  img{max-width:100%;display:block}
  header{margin:0 -16px 26px;padding:38px 16px 24px;border-bottom:1px solid var(--line);
    background:repeating-linear-gradient(0deg,transparent 0 3px,rgba(90,255,124,.025) 3px 4px),var(--panel)}
  header .eyebrow{font-size:10px;letter-spacing:.28em;color:var(--amber)}
  header h1{margin:8px 0 6px;font-size:clamp(28px,7vw,52px);letter-spacing:.12em;text-wrap:balance}
  header p{margin:0;color:var(--dim);max-width:64ch}
  .eyebrow{font-size:10px;letter-spacing:.28em;color:var(--amber)}
  h2.rule{font-size:11px;letter-spacing:.2em;color:var(--amber);margin:44px 2px 10px;
    border-bottom:1px solid var(--line);padding-bottom:6px;text-transform:uppercase}
  h3{font-size:12px;letter-spacing:.16em;color:var(--dim);margin:26px 2px 8px;text-transform:uppercase}
  .note{color:var(--faint);font-size:12px;margin:0 0 14px;max-width:72ch}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-top:18px}
  .tile{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:12px 14px}
  .tile .t{font-size:10px;letter-spacing:.2em;color:var(--amber)}
  .tile .n{font-size:26px;margin:4px 0 0;font-variant-numeric:tabular-nums}
  .mono-face{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:1;
    background:var(--panel2);color:var(--fc);font-size:48px;letter-spacing:.1em}

  /* champion */
  .hero-card{display:grid;grid-template-columns:minmax(0,260px) 1fr;gap:20px;
    background:linear-gradient(180deg,color-mix(in srgb,var(--mc) 9%,var(--panel)),var(--panel));
    border:1px solid var(--mc);border-radius:8px;padding:18px;align-items:start}
  .hero-port{position:relative;border:1px solid var(--mc);border-radius:6px;overflow:hidden}
  .hero-port .crown{position:absolute;top:8px;right:10px;font-size:30px;
    filter:drop-shadow(0 0 6px #000)}
  .hero-body h2{margin:6px 0 2px;font-size:clamp(26px,5vw,40px);letter-spacing:.1em}
  .tagline{font-size:11px;letter-spacing:.18em;color:var(--amber);margin-bottom:8px}
  .hero-cause{font-size:12px;letter-spacing:.14em;color:var(--dim);margin:8px 0}
  blockquote{margin:12px 0 0;padding:10px 14px;border-left:2px solid var(--mc);
    background:#0d140d;font-size:15px;color:var(--bone);text-wrap:balance}
  .statline{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
  .statline div{background:var(--panel2);border:1px solid var(--line);border-radius:4px;
    padding:5px 9px;font-size:9.5px;letter-spacing:.12em;color:var(--dim);text-align:center}
  .statline b{display:block;font-size:14px;color:var(--bone);letter-spacing:.04em}

  /* booth */
  .booth{margin-top:12px;border-top:1px dashed var(--line);padding-top:9px}
  .bl{display:grid;grid-template-columns:76px 1fr;gap:9px;padding:3px 0;font-size:12.5px}
  .bl em{font-style:normal;font-size:9.5px;letter-spacing:.14em;color:var(--amber-deep);
    padding-top:3px;text-align:right}
  .bl span{color:var(--dim)}

  /* the order */
  .order{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:7px}
  .opick{display:flex;align-items:center;gap:11px;background:var(--panel);
    border:1px solid var(--line);border-left:3px solid var(--mc);border-radius:5px;padding:8px 12px}
  .opick em{font-style:normal;font-size:17px;color:var(--toxic);font-variant-numeric:tabular-nums}
  .opick b{flex:1;font-weight:400;letter-spacing:.08em;font-size:15px}
  .opick i{font-style:normal;font-size:15px}
  .foot-stamp{margin-top:12px;font-size:10px;letter-spacing:.22em;color:var(--faint)}

  /* memorial cards */
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}
  /* slip counts vary wildly per manager — don't stretch a one-slip card to
     match a five-slip neighbour */
  .cards.slips{align-items:start}
  .mem{background:var(--panel);border:1px solid var(--line);border-top:2px solid var(--mc);
    border-radius:6px;padding:13px 15px}
  .mem-set{display:flex;justify-content:space-between;font-size:9.5px;letter-spacing:.16em;
    color:var(--faint);margin-bottom:10px}
  .mem-ports{display:grid;grid-template-columns:1fr 1fr;gap:7px}
  .mem-ports.one{grid-template-columns:1fr}
  .mp{position:relative;border:1px solid var(--line);border-radius:5px;overflow:hidden}
  .mp span{position:absolute;bottom:0;left:0;right:0;background:#0a0e0bcc;font-size:9px;
    letter-spacing:.18em;color:var(--dim);text-align:center;padding:2.5px}
  /* the turned portrait is already the zombie art — the red frame does the
     signalling, no filter needed on top of it */
  .mp.turned{border-color:#4a1f1c}
  .mem-name{margin:11px 0 1px;font-size:24px;letter-spacing:.1em}
  .mem-cause{font-size:11px;letter-spacing:.1em;color:var(--blood);margin:7px 0}
  .mem-cause b{color:var(--bone)}
  .betrayed{color:var(--amber);font-style:normal}
  .epitaph{margin-top:10px;padding-left:10px;border-left:2px solid var(--line);
    color:var(--dim);font-size:13px;text-wrap:balance}

  /* the book */
  .scroll{overflow-x:auto;border:1px solid var(--line);border-radius:6px;background:var(--panel)}
  table{border-collapse:collapse;width:100%}
  td,th{padding:7px 11px;text-align:left;white-space:nowrap;font-weight:400}
  thead th{font-size:10px;letter-spacing:.14em;color:var(--dim);border-bottom:1px solid var(--line)}
  tbody tr+tr td{border-top:1px solid rgba(36,53,33,.55)}
  .mg i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:8px}
  .v{font-weight:700}
  .notes{margin-top:10px;display:grid;gap:5px}
  .notes div{background:var(--panel2);border:1px solid var(--line);border-radius:5px;
    padding:7px 11px;font-size:11.5px;letter-spacing:.1em;color:var(--amber)}
  .slipcard{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:12px 14px}
  .slipcard h4{display:flex;align-items:center;gap:8px;margin:0 0 9px;font-size:15px;letter-spacing:.08em;
    font-weight:400}
  .slipcard h4 i{display:inline-block;width:10px;height:10px;border-radius:2px}
  .slipcard h4 b{margin-left:auto;font-size:15px}
  .tally{margin-top:8px;padding-top:7px;border-top:1px dashed var(--line)}
  .tally div{display:flex;justify-content:space-between;gap:9px;font-size:10.5px;
    letter-spacing:.12em;color:var(--faint);padding:1.5px 0}
  .slip{border:1px solid var(--line);border-left:3px solid var(--faint);border-radius:5px;
    padding:7px 10px;margin-bottom:6px;background:var(--ink)}
  .slip.won{border-left-color:var(--toxic)} .slip.lost{border-left-color:var(--blood)}
  .slip.void{border-left-color:var(--amber-deep)}
  .s-top{display:flex;justify-content:space-between;gap:9px;align-items:center;font-size:11px;
    letter-spacing:.1em;color:var(--bone)}
  .s-q{font-size:11.5px;color:var(--faint);margin:3px 0;white-space:normal}
  .s-bot{display:flex;justify-content:space-between;gap:9px;font-size:12px;color:var(--dim);margin-top:3px}
  .tag{font-size:9px;letter-spacing:.12em;border:1px solid var(--line);border-radius:4px;
    padding:1px 6px;font-style:normal;color:var(--dim)}
  .tag.won{color:var(--toxic);border-color:#1f4a2a} .tag.lost{color:var(--blood);border-color:#4a1f1c}
  .tag.void{color:var(--amber);border-color:var(--amber-deep)}

  /* whammies */
  .whammy{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--mc);
    border-radius:6px;padding:12px 14px}
  .w-top{display:flex;justify-content:space-between;font-size:14px;letter-spacing:.08em}
  .w-name{margin:7px 0 3px;font-size:16px;letter-spacing:.1em;color:var(--amber)}
  .w-fx{font-size:12px;color:var(--dim);white-space:normal}

  /* timeline */
  .tl{border:1px solid var(--line);border-radius:6px;background:var(--panel);overflow:hidden}
  .tlr{display:grid;grid-template-columns:58px 1fr;gap:12px;padding:6px 13px;font-size:13px;
    border-bottom:1px solid rgba(36,53,33,.5)}
  .tlr:last-child{border-bottom:0}
  .tlr .at{color:var(--faint)}
  .tlr .what{white-space:normal}
  .tlr.death{background:rgba(255,77,66,.045)}
  .tlr.gameover{background:rgba(90,255,124,.06)}
  .evt{font-style:normal;color:var(--amber);letter-spacing:.1em}
  .evt.win{color:var(--toxic)}

  footer{margin-top:52px;color:var(--faint);font-size:11px;letter-spacing:.14em;white-space:normal}
  @media (max-width:640px){
    .hero-card{grid-template-columns:1fr}
    .bl{grid-template-columns:1fr;gap:0}
    .bl em{text-align:left}
  }
</style>
<div class="wrap">
<header><div class="wrap">
  <div class="eyebrow">TOMS RIVER EBS — QUARANTINE RECORDS DIVISION</div>
  <h1>THE NIGHT OF</h1>
  <p>${esc(dateLine)}. Fourteen managers went into the quarantine zone to settle
  a draft order. ${word(deaths)} did not come out. This is the whole night — the
  order, the bodies, the book, and what it cost.</p>
  <div class="tiles">
    <div class="tile"><div class="t">RUN TIME</div><div class="n">${mmss(R.durationSec)}</div></div>
    <div class="tile"><div class="t">WALKERS PUT DOWN</div><div class="n">${walkers}</div></div>
    <div class="tile"><div class="t">MANAGER ON MANAGER</div><div class="n">${pvp}</div></div>
    <div class="tile"><div class="t">BETRAYALS</div><div class="n">${betrayals}</div></div>
  </div>
</div></header>

${championSection}
${orderSection}
${bookSection}
${memorialSection}
${storeSection}
${timelineSection}

<footer>OUTBREAK NIGHT ’26 · TR FANTASY FOOTBALL · MATCH ${R.matchId ?? '?'} ·
${esc(R.startedAt.slice(0, 16).replace('T', ' '))}–${esc(R.endedAt.slice(11, 16))} UTC ·
BOOTH ${esc(R.live ? R.model : 'MOCK')}${R.tts ? '' : ' · TTS OFF'}${R.turbo ? ' · TURBO' : ''} ·
GENERATED ${new Date().toISOString().slice(0, 10)}</footer>
</div>
`;

// LORE_DIR = where finished pages live (the volume on a deployed rig, so the
// page survives redeploys and the sidecar's /recap route can serve it)
const LORE = process.env.LORE_DIR ?? path.join(ROOT, 'data/lore');
const out = arg('out', path.join(LORE, `the-night-of-${R.endedAt.slice(0, 10)}.html`));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
if (artMissing) {
  console.warn(`⚠ ${artMissing} portrait${artMissing === 1 ? '' : 's'} missing from `
    + 'assets/hype-portraits — those cards fell back to monograms');
}
console.log(`💾 ${path.relative(ROOT, out)} (${(html.length / 1024 / 1024).toFixed(2)} MB) — `
  + `${R.obits.length} obits, ${R.order.length} picks, ${slips.length} slips, `
  + `${redemptions.length} whammies, ${R.timeline?.length ?? 0} beats`);
