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
  agent: Agent;
  cause: DeathCause;
  byLabel: string | null;
  elimNo: number;
  pickNo: number;
  simSec: number;
}

type Phase = 'idle' | 'killcam' | 'card' | 'count';

// The Elimination Ceremony takeover: killcam slow-mo on the corpse, then a
// full-screen obituary card while the sim is frozen, a countdown, and back to
// the outbreak. Ceremonies queue if deaths pile up. Timed in real ms, not sim
// ms — the broadcast doesn't speed up because the sim does. `?turbo` shortens
// everything for rehearsal and headless test runs.
export class Ceremony {
  private queue: Obit[] = [];
  private phase: Phase = 'idle';
  private left = 0;
  private current: Obit | null = null;
  private prevZoom = 1;
  private locked = false;
  private lastCount = -1;
  private T: { killcam: number; card: number; count: number };

  private veil = document.getElementById('ceremony')!;
  private card = document.getElementById('obit')!;

  constructor(private scene: OutbreakScene) {
    const turbo = new URLSearchParams(location.search).has('turbo');
    this.T = turbo
      ? { killcam: 450, card: 1100, count: 700 }
      : { killcam: 1700, card: 5600, count: 2400 };
  }

  enqueue(agent: Agent, cause: DeathCause, by: Foe | null) {
    const elimNo = this.scene.elimOrder.length;
    let byLabel: string | null = null;
    if (cause === 'revenge' && by?.kind === 'zombie' && by.named) byLabel = '☠ ' + by.named.name;
    if (cause === 'finished' && by?.kind === 'survivor') byLabel = by.name;
    this.queue.push({
      agent, cause, byLabel, elimNo,
      pickNo: 15 - elimNo,
      simSec: this.scene.simNow / 1000 | 0,
    });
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
      this.scene.camTarget = this.current!.agent;   // hold the corpse
      if (this.left <= 0) this.showCard();
    } else if (this.phase === 'card') {
      if (this.left <= 0) { this.phase = 'count'; this.left = this.T.count; this.lastCount = -1; }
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

  private start(o: Obit) {
    this.current = o;
    this.phase = 'killcam';
    this.left = this.T.killcam;
    this.locked = false;
    this.prevZoom = this.scene.targetZoom;
    this.scene.targetZoom = 1.7;                    // killcam punch-in
    this.scene.camTarget = o.agent;
  }

  private lockPick() {
    if (this.locked || !this.current) return;
    this.locked = true;
    const o = this.current;
    this.scene.bigBoard.lock(o.pickNo, o.agent.name, BOARD_ICON[o.cause], o.agent.def.c1);
  }

  private showCard() {
    const o = this.current!;
    this.phase = 'card';
    this.left = this.T.card;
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
