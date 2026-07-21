// The takeover-card view. Since the server owns the ceremony timeline
// (Broadcast Server v2), this class just renders card-open / card-count /
// card-close events from the stream — the sim freeze underneath arrives in
// the same delayed snapshots as everything else. [SPACE] skip is a producer
// command; a viewer can't change the past.
import { MANAGERS } from '../data/managers';
import type { CardPayload } from '../sim/protocol.ts';
import type { DeathCause } from '../sim/types.ts';
import { faceURI } from '../hcSprites';
import type Phaser from 'phaser';

const CAUSE_TEXT: Record<DeathCause, string> = {
  horde: 'TORN APART BY THE HORDE',
  revenge: 'REVENGE FROM BEYOND THE GRAVE',
  finished: 'FINISHED OFF IN COLD BLOOD',
  bleed: 'BLED OUT ALONE',
};

export class Ceremony {
  private veil = document.getElementById('ceremony')!;
  private card = document.getElementById('obit')!;
  private currentTag: string | null = null;
  private currentKind: 'obit' | 'event' | 'hype' | null = null;
  private countLeft = 0;
  private countTotal = 0;
  private lastCount = -1;

  constructor(private scene: Phaser.Scene) {}

  get active() { return this.currentTag !== null; }

  // what kind of takeover is on screen — drives the jukebox cue
  get showing(): 'obit' | 'hype' | 'event' | null { return this.currentKind; }

  open(p: CardPayload) {
    this.currentTag = p.tag;
    this.countLeft = 0;
    this.lastCount = -1;
    this.card.classList.remove('evt', 'hype');
    if (p.kind === 'obit') {
      this.currentKind = 'obit';
      this.showObit(p);
    } else {
      this.currentKind = p.kind;
      this.card.classList.add(p.kind === 'hype' ? 'hype' : 'evt');
      this.showEvent(p);
    }
    this.veil.style.display = 'flex';
  }

  count(ms: number) {
    this.countTotal = ms;
    this.countLeft = ms;
  }

  close(tag: string, _hard: boolean) {
    if (this.currentTag !== tag) return;
    this.currentTag = null;
    this.currentKind = null;
    this.veil.style.display = 'none';
  }

  // called every frame for the countdown animation
  update(realDt: number) {
    if (!this.active || this.countLeft <= 0) return;
    this.countLeft -= realDt * 1000;
    const n = Math.max(1, Math.ceil(Math.max(0, this.countLeft) / (this.countTotal / 3)));
    if (n !== this.lastCount) {
      this.lastCount = n;
      const el = document.getElementById('obit-count');
      if (el) el.textContent = String(n);
    }
  }

  private showObit(p: Extract<CardPayload, { kind: 'obit' }>) {
    const def = MANAGERS[p.id];
    const mm = `${p.simSec / 60 | 0}:${String(p.simSec % 60).padStart(2, '0')}`;
    const stats = [`SURVIVED ${mm}`];
    if (p.zKills) stats.push(`${p.zKills} WALKER${p.zKills > 1 ? 'S' : ''} DOWN`);
    if (p.kills) stats.push(`${p.kills} PVP KILL${p.kills > 1 ? 'S' : ''}`);
    if (p.weapon !== 'fists') stats.push(`DIED HOLDING THE ${p.weapon.toUpperCase()}`);

    let img = '';
    try {
      // eyes closed — they're gone
      img = `<img src="${faceURI(this.scene, p.id, 1)}" alt="">`;
    } catch { /* portrait is optional */ }

    const hex = '#' + def.c1.toString(16).padStart(6, '0');
    this.card.innerHTML =
      `<div class="obit-elim">ELIMINATION №${String(p.elimNo).padStart(2, '0')}</div>` +
      img +
      `<div class="obit-name" style="color:${hex}">${def.name}</div>` +
      `<div class="obit-cause">${CAUSE_TEXT[p.cause]}${p.byLabel ? ` — BY <b>${p.byLabel}</b>` : ''}</div>` +
      `<div class="obit-epitaph">“${p.epitaph}”</div>` +
      `<div class="obit-stats">${stats.join(' · ')}</div>` +
      `<div class="obit-pick">PICK №${p.pickNo} <b>LOCKED</b></div>` +
      `<div class="obit-count" id="obit-count"></div>`;
  }

  private showEvent(p: Extract<CardPayload, { kind: 'event' | 'hype' }>) {
    let visual = `<div class="evt-icon">${p.icon}</div>`;
    if (p.portraitIndex !== undefined) {
      try {
        // hype tapes get the mid-shout game face
        visual = `<img src="${faceURI(this.scene, p.portraitIndex, 5)}" alt="">`;
      } catch { /* portrait is optional */ }
    }
    this.card.innerHTML =
      `<div class="obit-elim">${p.header ?? 'WORLD EVENT'}</div>` +
      visual +
      `<div class="obit-name"${p.titleColor ? ` style="color:${p.titleColor}"` : ''}>${p.title}</div>` +
      `<div class="obit-cause">${p.subtitle}</div>` +
      `<div class="obit-epitaph">“${p.flavor}”</div>`;
  }
}
