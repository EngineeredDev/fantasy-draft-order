import type { OutbreakScene } from '../scenes/OutbreakScene';
import type { SimAgent, DeathCause, Weapon } from '../sim/types.ts';
import type { SimEvent } from '../sim/events.ts';
import { faceURI } from '../hcSprites';

type DeathEvent = Extract<SimEvent, { t: 'death' }>;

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
  agent: SimAgent;
  cause: DeathCause;
  byLabel: string | null;
  elimNo: number;
  pickNo: number;
  simSec: number;
  zKills: number;          // snapshotted at death — the struct may keep living as a zombie
  kills: number;
  weapon: Weapon;
  tag: string;
}

// world-event announcement: same takeover treatment, amber instead of blood.
// Also reused for pregame hype tapes (cls: 'hype', portraitIndex set).
export interface EventCard {
  kind: 'event';
  icon: string;
  title: string;
  subtitle: string;
  flavor: string[];
  header?: string;        // default 'WORLD EVENT'
  cls?: string;           // card class variant, default 'evt'
  portraitIndex?: number; // manager portrait instead of the emoji icon
  titleColor?: string;    // css color for the title (hype tapes use team color)
  tag?: string;           // booth audio tag — card holds while these lines play
  holdMs?: number;        // max extra hold for booth audio (default T.holdEvent)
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
  private heldMs = 0;
  private T: { killcam: number; card: number; count: number; event: number;
    holdObit: number; holdEvent: number };

  private veil = document.getElementById('ceremony')!;
  private card = document.getElementById('obit')!;

  constructor(private scene: OutbreakScene) {
    const turbo = new URLSearchParams(location.search).has('turbo');
    this.T = turbo
      ? { killcam: 450, card: 1100, count: 700, event: 800, holdObit: 1500, holdEvent: 800 }
      : { killcam: 1700, card: 5600, count: 2400, event: 3400, holdObit: 40000, holdEvent: 18000 };
  }

  enqueue(agent: SimAgent, e: DeathEvent) {
    const o: Obit = {
      kind: 'obit', agent, cause: e.cause, byLabel: e.byLabel, elimNo: e.elimNo,
      pickNo: e.pickNo,
      simSec: e.simSec,
      zKills: e.zKills, kills: e.kills, weapon: e.weapon,
      tag: `obit-${e.elimNo}`,
    };
    this.queue.push(o);
    // kick off the AI eulogy now so it's ready by the time the card shows
    this.scene.booth.requestEulogy({
      tag: o.tag, name: agent.name, cause: e.cause, byLabel: o.byLabel,
      pickNo: o.pickNo, elimNo: o.elimNo, simSec: o.simSec,
      zKills: e.zKills, kills: e.kills, weapon: e.weapon,
    });
  }

  enqueueEvent(e: Omit<EventCard, 'kind'>) {
    this.queue.push({ kind: 'event', ...e });
  }

  get active() { return this.phase !== 'idle'; }

  // what kind of takeover is on screen — drives the jukebox cue
  get showing(): 'obit' | 'hype' | 'event' | null {
    if (this.phase === 'idle' || !this.current) return null;
    if (this.current.kind === 'obit') return 'obit';
    return this.current.cls === 'hype' ? 'hype' : 'event';
  }

  // how fast the sim runs under the ceremony: slow-mo killcam, then frozen
  simScale() { return this.phase === 'idle' ? 1 : this.phase === 'killcam' ? 0.25 : 0; }

  skip() { if (this.phase !== 'idle') this.finish(true); }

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
      // booth audio extends the card: hold while eulogy/reaction lines play
      const cur = this.current!;
      const tag = cur.tag;
      // turbo rehearsals clamp card-specific holds too
      const cap = cur.kind === 'obit' ? this.T.holdObit
        : Math.min(cur.holdMs ?? this.T.holdEvent, this.T.holdObit);
      if (tag && this.heldMs < cap && this.scene.booth.holdFor(tag)) {
        this.heldMs += realDt * 1000;
        return;
      }
      if (cur.kind === 'event') { this.finish(); return; }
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
    this.heldMs = 0;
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
    this.scene.sfx.gong();
    this.scene.bigBoard.lock(o.pickNo, o.agent.name, BOARD_ICON[o.cause], o.agent.def.c1);
  }

  private showEventCard(e: EventCard) {
    this.phase = 'card';
    this.left = this.T.event;
    this.card.classList.remove('evt', 'hype');
    this.card.classList.add(e.cls ?? 'evt');
    let visual = `<div class="evt-icon">${e.icon}</div>`;
    if (e.portraitIndex !== undefined) {
      try {
        // hype tapes get the mid-shout game face
        visual = `<img src="${faceURI(this.scene, e.portraitIndex, 5)}" alt="">`;
      } catch { /* portrait is optional */ }
    }
    this.card.innerHTML =
      `<div class="obit-elim">${e.header ?? 'WORLD EVENT'}</div>` +
      visual +
      `<div class="obit-name"${e.titleColor ? ` style="color:${e.titleColor}"` : ''}>${e.title}</div>` +
      `<div class="obit-cause">${e.subtitle}</div>` +
      `<div class="obit-epitaph">“${pick(e.flavor)}”</div>`;
    this.veil.style.display = 'flex';
    if (e.tag) this.scene.booth.playTag(e.tag);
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
    if (o.zKills) stats.push(`${o.zKills} WALKER${o.zKills > 1 ? 'S' : ''} DOWN`);
    if (o.kills) stats.push(`${o.kills} PVP KILL${o.kills > 1 ? 'S' : ''}`);
    if (o.weapon !== 'fists') stats.push(`DIED HOLDING THE ${o.weapon.toUpperCase()}`);

    let img = '';
    try {
      // eyes closed — they're gone
      img = `<img src="${faceURI(this.scene, a.id, 1)}" alt="">`;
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
    this.scene.booth.playTag(o.tag);
  }

  // hard=true (manual skip) cuts card audio mid-word; a natural close lets
  // the speaking line finish over the resumed action
  private finish(hard = false) {
    this.lockPick();                                // early skip still locks the pick
    const tag = this.current?.tag;
    if (tag) this.scene.booth.cardClosed(tag, hard);
    this.veil.style.display = 'none';
    this.phase = 'idle';
    this.current = null;
    this.scene.targetZoom = this.prevZoom;
    // the world the card froze is old news — no instant post-card cutaways
    this.scene.attention.settle();
    this.scene.afterCeremony(this.queue.length === 0);
  }
}
