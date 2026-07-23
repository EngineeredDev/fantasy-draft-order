// The betting overlay: the live-bet card on the minimap's corner (the map
// yields while a card is up) and toasts for stash finds and reanimations.
// The card walks the market's life: open (question + odds) → locked (who's
// riding what — or nothing at all if nobody played) → result. Standings live
// on the companion phones only. Pure DOM, pull-driven — each frame it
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
  private markets = new Map<string, OverlayMarket>();
  // every slip per market, seeded from the keyframe (bank msgs get pruned
  // from the replay window) and grown from folded bank deltas
  private mktBets = new Map<string, { i: number; stake: number; opt: string }[]>();
  private card: HTMLElement;
  private toasts: HTMLElement;
  // the card shows one market at a time: the open live one, else a recent result
  private showing: string | null = null;
  private resultUntil = 0;           // render-clock time to drop a result card
  private cardHtml = '';
  private lastPlace = '';

  // the minimap skips drawing while the card occupies its corner
  get cardVisible() { return this.cardHtml !== ''; }

  constructor() {
    this.card = document.getElementById('betcard')!;
    this.toasts = document.getElementById('booktoasts')!;
    this.card.className = 'hud';
    this.card.innerHTML = '';
    this.toasts.innerHTML = '';
    const book = net.welcomeKey?.book;
    if (book) this.seed(book);
  }

  private seed(book: BookState) {
    this.markets.clear();
    for (const m of book.markets) this.markets.set(m.id, structuredClone(m));
    this.mktBets.clear();
    for (const b of book.bets ?? []) {
      const list = this.mktBets.get(b.mkt) ?? [];
      list.push({ i: b.i, stake: b.stake, opt: b.opt });
      this.mktBets.set(b.mkt, list);
    }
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
        // unplayed markets settle without airtime
        if (!this.mktBets.get(msg.id)?.length) {
          if (this.showing === msg.id) this.showing = null;
          break;
        }
        // live results always take the card; pre-event settlements only when
        // nothing live is on screen (the ceremony already owns those beats)
        const cur = this.showing ? this.markets.get(this.showing) : null;
        if (msg.id === this.showing || !cur || cur.status !== 'open') {
          this.showing = msg.id;
          this.resultUntil = rc + RESULT_HOLD_MS;
        }
        break;
      }
      case 'bank': {
        // the live-bankroll grant arrives as one msg with an entry per
        // pre-bettor — one collective toast, not fourteen
        let staked = 0, stakedAmt = 0;
        for (const e of msg.entries) {
          if (e.why === 'bet' && e.mkt) {
            const list = this.mktBets.get(e.mkt) ?? [];
            list.push({ i: e.i, stake: -e.d, opt: e.opt ?? '' });
            this.mktBets.set(e.mkt, list);
          }
          if (e.why === 'stash') this.toast(`🧠 ${MANAGERS[e.i].name}’s agent found a BRAIN STASH +${e.d}`);
          if (e.why === 'pity') this.toast(`⚡ ${MANAGERS[e.i].name} REANIMATED — the house tops them to 20`);
          if (e.why === 'bonus') { staked++; stakedAmt = e.d; }
        }
        if (staked) this.toast(`💰 THE HOUSE STAKES THE FAITHFUL — +${stakedAmt} live brains × ${staked} slate player${staked === 1 ? '' : 's'}`);
        break;
      }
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
    const bets = this.mktBets.get(m.id) ?? [];
    let html: string;
    if (m.status === 'open') {
      const locked = rc > (m.locksAt ?? 0);
      const prog = m.progress
        ? `<div class="bc-prog"><div class="bc-fill" style="width:${Math.min(100, m.progress.n / m.progress.goal * 100)}%"></div><span>${m.progress.n} / ${m.progress.goal}</span></div>`
        : '';
      if (!locked) {
        const locksIn = Math.max(0, Math.ceil(((m.locksAt ?? 0) - rc) / 1000));
        const opts = m.options.length <= 4
          ? `<div class="bc-opts">${m.options.map(o => `<span>${o.label}<b>${o.odds}×</b></span>`).join('')}</div>`
          : `<div class="bc-opts"><span>FIELD OF ${m.options.length} — bet on your phone</span></div>`;
        html = `<div class="bc-head"><span class="bc-title">⚡ LIVE BET · ${m.title}</span><span class="bc-lockin">LOCKS :${String(locksIn).padStart(2, '0')}</span></div>
          <div class="bc-q">${m.q}</div>${prog}${opts}`;
      } else if (!bets.length) {
        // nobody played — give the corner back to the map until the result
        html = '';
      } else {
        // the action board: who's riding what, biggest stake first
        const rows = bets.slice().sort((a, b) => b.stake - a.stake);
        const shown = rows.slice(0, 6).map(b => {
          const o = m.options.find(x => x.id === b.opt);
          return `<div class="bc-bet"><b>${MANAGERS[b.i].name}</b><span>${b.stake} on ${o?.label ?? b.opt} · ${o?.odds ?? '?'}×</span></div>`;
        }).join('');
        const more = rows.length > 6 ? `<div class="bc-more">+${rows.length - 6} MORE RIDING</div>` : '';
        html = `<div class="bc-head"><span class="bc-title">⚡ LIVE BET · ${m.title}</span><span class="bc-locked">LOCKED</span></div>
          ${prog}<div class="bc-bets">${shown}${more}</div>`;
      }
    } else if (!bets.length) {
      // unplayed markets settle without airtime (belt to apply()'s braces)
      html = '';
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

}
