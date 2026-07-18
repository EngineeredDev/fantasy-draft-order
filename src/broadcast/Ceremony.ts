import type { OutbreakScene } from '../scenes/OutbreakScene';
import type { Agent, DeathCause, Foe } from '../agents/Agent';

const pick = <T>(a: T[]): T => a[Math.random() * a.length | 0];

const CAUSE_TEXT: Record<DeathCause, string> = {
  horde: 'TORN APART BY THE HORDE',
  revenge: 'REVENGE FROM BEYOND THE GRAVE',
  finished: 'FINISHED OFF IN COLD BLOOD',
  bleed: 'BLED OUT ALONE',
};

// hand-written placeholders until the Phase 3 AI eulogy-roasts land
const EPITAPHS: Record<DeathCause, string[]> = {
  horde: [
    'They heard the moaning too late.',
    'There were simply too many.',
    'Cardio was never their thing.',
    'The town takes everyone, eventually.',
  ],
  revenge: [
    'Old league grudges outlive the flesh.',
    'That one was personal.',
    'Never trust a dead friend.',
  ],
  finished: [
    'The real monsters were the managers all along.',
    'Business is business.',
    'Trust no one after dark.',
  ],
  bleed: [
    'Crawled off to die alone.',
    'Nobody came back for them.',
    'Took the quiet way out.',
  ],
};

const BOARD_ICON: Record<DeathCause, string> = {
  horde: '🧟', revenge: '💀', finished: '✕', bleed: '🩸',
};

interface Obit {
  kind: 'obit';
  agent: Agent;
  cause: DeathCause;
  byLabel: string | null;
  elimNo: number;
  pickNo: number;
  simSec: number;
}

// world-event announcement: same takeover treatment, amber instead of blood
export interface EventCard {
  kind: 'event';
  icon: string;
  title: string;
  subtitle: string;
  flavor: string[];
}

type Item = Obit | EventCard;
type Phase = 'idle' | 'killcam' | 'card' | 'count';

// The broadcast takeover: full-screen cards while the sim is frozen. Deaths
// get the full Elimination Ceremony (killcam slow-mo on the corpse, obituary,
// pick lock, countdown); world events get a shorter announcement card. Cards
// queue if they pile up. Timed in real ms, not sim ms — the broadcast doesn't
// speed up because the sim does. `?turbo` shortens everything for rehearsal
// and headless test runs.
export class Ceremony {
  private queue: Item[] = [];
  private phase: Phase = 'idle';
  private left = 0;
  private current: Item | null = null;
  private prevZoom = 1;
  private locked = false;
  private lastCount = -1;
  private T: { killcam: number; card: number; count: number; event: number };

  private veil = document.getElementById('ceremony')!;
  private card = document.getElementById('obit')!;

  constructor(private scene: OutbreakScene) {
    const turbo = new URLSearchParams(location.search).has('turbo');
    this.T = turbo
      ? { killcam: 450, card: 1100, count: 700, event: 800 }
      : { killcam: 1700, card: 5600, count: 2400, event: 3400 };
  }

  enqueue(agent: Agent, cause: DeathCause, by: Foe | null) {
    const elimNo = this.scene.elimOrder.length;
    let byLabel: string | null = null;
    if (cause === 'revenge' && by?.kind === 'zombie' && by.named) byLabel = '☠ ' + by.named.name;
    if (cause === 'finished' && by?.kind === 'survivor') byLabel = by.name;
    this.queue.push({
      kind: 'obit', agent, cause, byLabel, elimNo,
      pickNo: 15 - elimNo,
      simSec: this.scene.simNow / 1000 | 0,
    });
  }

  enqueueEvent(e: Omit<EventCard, 'kind'>) {
    this.queue.push({ kind: 'event', ...e });
  }

  get active() { return this.phase !== 'idle'; }

  // how fast the sim runs under the ceremony: slow-mo killcam, then frozen
  simScale() { return this.phase === 'idle' ? 1 : this.phase === 'killcam' ? 0.25 : 0; }

  skip() { if (this.phase !== 'idle') this.finish(); }

  update(realDt: number) {
    if (this.phase === 'idle') {
      if (this.queue.length) this.start(this.queue.shift()!);
      return;
    }
    this.left -= realDt * 1000;
    if (this.phase === 'killcam') {
      this.scene.camTarget = (this.current as Obit).agent;   // hold the corpse
      if (this.left <= 0) this.showCard();
    } else if (this.phase === 'card') {
      if (this.left > 0) return;
      if (this.current!.kind === 'event') { this.finish(); return; }
      this.phase = 'count'; this.left = this.T.count; this.lastCount = -1;
    } else {
      const n = Math.max(1, Math.ceil(this.left / (this.T.count / 3)));
      if (n !== this.lastCount) {
        this.lastCount = n;
        const el = document.getElementById('obit-count');
        if (el) el.textContent = String(n);
      }
      if (this.left <= 0) this.finish();
    }
  }

  private start(item: Item) {
    this.current = item;
    this.locked = false;
    this.prevZoom = this.scene.targetZoom;
    if (item.kind === 'event') {
      this.showEventCard(item);
      return;
    }
    this.phase = 'killcam';
    this.left = this.T.killcam;
    this.scene.targetZoom = 1.7;                    // killcam punch-in
    this.scene.camTarget = item.agent;
  }

  private lockPick() {
    if (this.locked || this.current?.kind !== 'obit') return;
    this.locked = true;
    const o = this.current;
    this.scene.bigBoard.lock(o.pickNo, o.agent.name, BOARD_ICON[o.cause], o.agent.def.c1);
  }

  private showEventCard(e: EventCard) {
    this.phase = 'card';
    this.left = this.T.event;
    this.card.classList.add('evt');
    this.card.innerHTML =
      `<div class="obit-elim">WORLD EVENT</div>` +
      `<div class="evt-icon">${e.icon}</div>` +
      `<div class="obit-name">${e.title}</div>` +
      `<div class="obit-cause">${e.subtitle}</div>` +
      `<div class="obit-epitaph">“${pick(e.flavor)}”</div>`;
    this.veil.style.display = 'flex';
  }

  private showCard() {
    const o = this.current as Obit;
    this.phase = 'card';
    this.left = this.T.card;
    this.card.classList.remove('evt');
    this.lockPick();

    const a = o.agent;
    const mm = `${o.simSec / 60 | 0}:${String(o.simSec % 60).padStart(2, '0')}`;
    const stats = [`SURVIVED ${mm}`];
    if (a.zKills) stats.push(`${a.zKills} WALKER${a.zKills > 1 ? 'S' : ''} DOWN`);
    if (a.kills) stats.push(`${a.kills} PVP KILL${a.kills > 1 ? 'S' : ''}`);
    if (a.weapon !== 'fists') stats.push(`DIED HOLDING THE ${a.weapon.toUpperCase()}`);

    let img = '';
    try {
      img = `<img src="${this.scene.textures.getBase64(`mgr-${a.index}`, 'f0')}" alt="">`;
    } catch { /* portrait is optional */ }

    const hex = '#' + a.def.c1.toString(16).padStart(6, '0');
    this.card.innerHTML =
      `<div class="obit-elim">ELIMINATION №${String(o.elimNo).padStart(2, '0')}</div>` +
      img +
      `<div class="obit-name" style="color:${hex}">${a.name}</div>` +
      `<div class="obit-cause">${CAUSE_TEXT[o.cause]}${o.byLabel ? ` — BY <b>${o.byLabel}</b>` : ''}</div>` +
      `<div class="obit-epitaph">“${pick(EPITAPHS[o.cause])}”</div>` +
      `<div class="obit-stats">${stats.join(' · ')}</div>` +
      `<div class="obit-pick">PICK №${o.pickNo} <b>LOCKED</b></div>` +
      `<div class="obit-count" id="obit-count"></div>`;
    this.veil.style.display = 'flex';
  }

  private finish() {
    this.lockPick();                                // early skip still locks the pick
    this.veil.style.display = 'none';
    this.phase = 'idle';
    this.current = null;
    this.scene.targetZoom = this.prevZoom;
    this.scene.afterCeremony(this.queue.length === 0);
  }
}
