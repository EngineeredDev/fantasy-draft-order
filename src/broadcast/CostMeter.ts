// The spend readout: a second row inside the status panel showing what's left
// at OpenRouter (dollars) and ElevenLabs (monthly credits), plus what this run
// has burned at each. The sidecar polls both accounts and pushes the numbers;
// this only formats them.
//
// Hidden on the OBS/viewer path by default — account balances are production
// chrome, not broadcast content. The producer view gets it automatically, and
// ?cost=1 forces it on anywhere (?cost=0 forces it off, including on producer).

import type { UsageInfo } from '../sim/protocol.ts';

// a full show runs ≈25k ElevenLabs credits, so the bands are "shows left":
// green = comfortable, amber = one show in hand, red = can't finish one
const SHOW_CREDITS = 25000;

const usd = (n: number) => '$' + n.toFixed(2);
const credits = (n: number) => n >= 10000 ? (n / 1000).toFixed(1) + 'k' : n.toLocaleString('en-US');
const resetDay = (unix: number) => {
  const d = new Date(unix * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

const band = (v: number, amber: number, red: number) =>
  v < red ? 'var(--blood)' : v < amber ? 'var(--amber)' : 'var(--toxic)';

let el: HTMLElement | null = null;
let shown: UsageInfo | null | undefined;

function visible(): boolean {
  const q = new URLSearchParams(location.search);
  if (q.has('cost')) return q.get('cost') !== '0';
  return q.get('role') === 'producer';
}

export function renderCostMeter(u: UsageInfo | null) {
  if (u === shown) return;
  shown = u;
  el ??= document.getElementById('meter');
  if (!el) return;
  if (!u || (!u.or && !u.el) || !visible()) { el.className = ''; el.textContent = ''; return; }

  const seg: string[] = [];
  if (u.or) {
    seg.push(`OPENROUTER <b style="color:${band(u.or.balance, 5, 2)}">${usd(u.or.balance)}</b>`
             + (u.or.spent > 0 ? ` <i>−${usd(u.or.spent)}</i>` : ''));
  }
  if (u.el) {
    seg.push(`ELEVENLABS <b style="color:${band(u.el.left, SHOW_CREDITS * 2, SHOW_CREDITS)}">`
             + `${credits(u.el.left)}</b>`
             + (u.el.spent > 0 ? ` <i>−${credits(u.el.spent)}</i>` : '')
             + ` <i>↻${resetDay(u.el.resetUnix)}</i>`);
  }
  el.className = u.stale ? 'on stale' : 'on';
  el.innerHTML = seg.join(' · ');
}
