// The betting overlay: the live-bet card (open → locked/progress → result)
// sitting on the minimap's corner (the map yields while a card is up), THE
// BOOK leaderboard panel above the rail, and toasts
// for stash finds and reanimations. Pure DOM, pull-driven — each frame it
// drains net.drainBook() (messages due at the render clock) so everything it
// shows is exactly as delayed as the picture. Rebuilt every scene create();
// state re-seeds from the welcome keyframe, deltas re-drain from the buffer.
import type { BankEntry, BookState, MarketState } from '../sim/protocol.ts';
import { MANAGERS } from '../data/managers';
import { net } from '../net/client';

const RESULT_HOLD_MS = 7000;
const TOAST_HOLD_MS = 4500;

// overlay-side annotations the result card needs after settlement
interface OverlayMarket extends MarketState {
  roastLine?: string;
  resultDeltas?: BankEntry[];
}

export class TheBook {
  private balances: number[] = [];
  private hasBet: boolean[] = [];
  private markets = new Map<string, OverlayMarket>();
  private riding = new Map<string, number>();
  private card: HTMLElement;
  private panel: HTMLElement;
  private toasts: HTMLElement;
  // the card shows one market at a time: the open live one, else a recent result
  private showing: string | null = null;
  private resultUntil = 0;           // render-clock time to drop a result card
  private lastMover: { i: number; d: number; until: number } | null = null;
  private cardHtml = '';
  private lastPlace = '';

  // the minimap skips drawing while the card occupies its corner
  get cardVisible() { return this.cardHtml !== ''; }

  constructor() {
    this.card = document.getElementById('betcard')!;
    this.panel = document.getElementById('bookpanel')!;
    this.toasts = document.getElementById('booktoasts')!;
    this.card.className = 'hud';
    this.card.innerHTML = '';
    this.panel.innerHTML = '';
    this.toasts.innerHTML = '';
    const book = net.welcomeKey?.book;
    if (book) this.seed(book);
  }

  private seed(book: BookState) {
    this.balances = book.balances.slice();
    this.hasBet = book.hasBet.slice();
    this.markets.clear();
    for (const m of book.markets) this.markets.set(m.id, structuredClone(m));
    // an open live market restored from the keyframe goes straight on screen
    const open = book.markets.find(m => m.kind === 'live' && m.status === 'open');
    this.showing = open ? open.id : null;
  }

  // The card takes the minimap's spot: CSS lays it out in canvas units
  // (240×88+ at canvas 714,30 — wider and squatter than the map's 188×98 at
  // 760,36, right edges aligned) and a scale transform maps it through the
  // same FIT scaling as the canvas, so it tracks the map at any window size,
  // letterboxed or not.
  private placeCard() {
    const cv = document.querySelector('#game canvas');
    if (!(cv instanceof HTMLCanvasElement)) return;
    const r = cv.getBoundingClientRect();
    const s = r.width / 960;
    const key = `${Math.round(r.left)},${Math.round(r.top)},${s.toFixed(4)}`;
    if (key === this.lastPlace) return;
    this.lastPlace = key;
    this.card.style.left = `${r.left + 714 * s}px`;
    this.card.style.top = `${r.top + 30 * s}px`;
    this.card.style.transform = `scale(${s})`;
  }

  update() {
    const rc = net.renderClock;
    this.placeCard();
    for (const msg of net.drainBook()) this.apply(msg, rc);
    if (this.showing) {
      const m = this.markets.get(this.showing);
      if (m && m.status !== 'open' && rc > this.resultUntil) this.showing = null;
    }
    this.renderCard(rc);
    this.renderPanel();
  }

  private apply(msg: ReturnType<typeof net.drainBook>[number], rc: number) {
    switch (msg.t) {
      case 'market':
        this.markets.set(msg.m.id, structuredClone(msg.m));
        if (msg.m.kind === 'live') this.showing = msg.m.id;
        break;
      case 'market-prog': {
        const m = this.markets.get(msg.id);
        if (m?.progress) m.progress.n = msg.n;
        break;
      }
      case 'market-result': {
        const m = this.markets.get(msg.id);
        if (m) {
          m.status = msg.outcome === 'void' ? 'void' : 'settled';
          m.outcome = msg.outcome;
          m.roastLine = msg.roast;
          m.resultDeltas = msg.deltas;
        }
        for (const e of msg.deltas) this.bank(e);
        // live results always take the card; pre-event settlements only when
        // nothing live is on screen (the ceremony already owns those beats)
        const cur = this.showing ? this.markets.get(this.showing) : null;
        if (msg.id === this.showing || !cur || cur.status !== 'open') {
          this.showing = msg.id;
          this.resultUntil = rc + RESULT_HOLD_MS;
        }
        break;
      }
      case 'bank':
        for (const e of msg.entries) {
          this.bank(e);
          if (e.why === 'bet' && e.mkt) this.riding.set(e.mkt, (this.riding.get(e.mkt) ?? 0) + 1);
          if (e.why === 'stash') this.toast(`🧠 ${MANAGERS[e.i].name}’s agent found a BRAIN STASH +${e.d}`);
          if (e.why === 'pity') this.toast(`⚡ ${MANAGERS[e.i].name} REANIMATED — the house tops them to 20`);
          if (e.why === 'bonus') this.toast(`🏆 ${MANAGERS[e.i].name} NAILED THE PODIUM +${e.d}`);
        }
        break;
    }
  }

  private bank(e: BankEntry) {
    this.balances[e.i] = (this.balances[e.i] ?? 100) + e.d;
    if (e.why === 'bet') this.hasBet[e.i] = true;
    if (e.why === 'win' || e.why === 'bonus') {
      this.lastMover = { i: e.i, d: e.d, until: performance.now() + 20000 };
    }
  }

  private toast(text: string) {
    const el = document.createElement('div');
    el.className = 'btoast';
    el.textContent = text;
    this.toasts.appendChild(el);
    setTimeout(() => el.remove(), TOAST_HOLD_MS);
  }

  // ---------- the card ----------

  private renderCard(rc: number) {
    const m = this.showing ? this.markets.get(this.showing) : null;
    if (!m) {
      if (this.cardHtml !== '') { this.card.innerHTML = ''; this.cardHtml = ''; }
      return;
    }
    let html: string;
    if (m.status === 'open') {
      const locksIn = Math.max(0, Math.ceil(((m.locksAt ?? 0) - rc) / 1000));
      const locked = rc > (m.locksAt ?? 0);
      const rides = this.riding.get(m.id) ?? 0;
      const badge = locked
        ? `<span class="bc-locked">LOCKED · ${rides} RIDING</span>`
        : `<span class="bc-lockin">LOCKS :${String(locksIn).padStart(2, '0')}</span>`;
      const prog = m.progress
        ? `<div class="bc-prog"><div class="bc-fill" style="width:${Math.min(100, m.progress.n / m.progress.goal * 100)}%"></div><span>${m.progress.n} / ${m.progress.goal}</span></div>`
        : '';
      const opts = m.options.length <= 4
        ? `<div class="bc-opts">${m.options.map(o => `<span>${o.label}<b>${o.odds}×</b></span>`).join('')}</div>`
        : `<div class="bc-opts"><span>FIELD OF ${m.options.length} — bet on your phone</span></div>`;
      html = `<div class="bc-head"><span class="bc-title">⚡ LIVE BET · ${m.title}</span>${badge}</div>
        <div class="bc-q">${m.q}</div>${prog}${opts}`;
    } else if (m.status === 'void') {
      html = `<div class="bc-head"><span class="bc-title">✖ ${m.title}</span><span class="bc-locked">VOID</span></div>
        <div class="bc-q">${m.roastLine ?? 'stakes refunded'}</div>`;
    } else {
      const label = m.options.find(o => o.id === m.outcome)?.label ?? m.outcome;
      const wins = (m.resultDeltas ?? []).filter(e => e.why === 'win');
      const big = wins.sort((a, b) => b.d - a.d)[0];
      html = `<div class="bc-head res"><span class="bc-title">✓ ${m.title}</span><span class="bc-cash">${label}</span></div>
        <div class="bc-q">${wins.length ? `${wins.length} winner${wins.length > 1 ? 's' : ''} · biggest: ${MANAGERS[big.i].name} +${big.d}` : 'nobody saw it coming — the house eats'}</div>
        ${m.roastLine ? `<div class="bc-roast">${m.roastLine}</div>` : ''}`;
    }
    if (html !== this.cardHtml) {
      this.cardHtml = html;
      this.card.innerHTML = html;
      this.card.classList.toggle('res', m.status !== 'open');
    }
  }

  // ---------- THE BOOK panel ----------

  private renderPanel() {
    if (net.welcomeKey?.lobby || !this.balances.length) {
      if (this.panel.innerHTML !== '') this.panel.innerHTML = '';
      return;
    }
    // no bets, no board — anyone who never placed one just didn't show up
    const rows = this.balances.map((b, i) => ({ i, b }))
      .filter(r => this.hasBet[r.i]).sort((x, y) => y.b - x.b);
    if (!rows.length) {
      if (this.panel.innerHTML !== '') this.panel.innerHTML = '';
      return;
    }
    const top = rows.slice(0, 4);
    const mover = this.lastMover && performance.now() < this.lastMover.until ? this.lastMover : null;
    if (mover && !top.some(r => r.i === mover.i)) {
      const row = rows.find(r => r.i === mover.i);
      if (row) top.push(row);
    }
    const html = `<div class="bp-head">🧠 THE BOOK</div>` + top.map((r, k) => {
      const rank = rows.findIndex(x => x.i === r.i) + 1;
      const cls = mover?.i === r.i ? ' up' : (r.b <= 20 && this.hasBet[r.i] ? ' re' : '');
      const note = mover?.i === r.i ? ` ▲${mover.d}` : (r.b <= 20 && this.hasBet[r.i] ? ' ⚡' : '');
      return `<div class="bp-r${cls}"><em>${rank}</em><b>${MANAGERS[r.i].name}</b><span>${r.b}${note}</span></div>`;
    }).join('');
    if (html !== this.panel.innerHTML) this.panel.innerHTML = html;
  }
}
