// Server-side attention tracker — the shared "what matters right now" brain,
// moved into the sidecar with the authoritative sim (Broadcast Server v2,
// Stage B). Watches the damage flow off the in-process event bus, decides
// when the broadcast drops everything mid-sentence, and hands hot beats to
// the director (for the booth) and the stream (for every client's camera).
import type { Game } from '../src/sim/game.ts';
import type { SimAgent, SimFoe } from '../src/sim/types.ts';
import { poiAt } from '../src/sim/town.ts';

const WINDOW_MS = 3000;         // sustained-damage window (sim clock)
const HOT_DMG = 30;             // hurt inside the window that makes it a story
const HOT_HP = 50;              // and the victim has to actually be in danger
const GLOBAL_GAP_MS = 20000;    // min stream ms between cutaways
const AGENT_GAP_MS = 40000;     // same survivor can't be "breaking news" twice in a row
const DOWN_GAP_MS = 6000;       // a knockdown busts the global gap unless one JUST fired

export type BeatKind = 'mauled' | 'brawl' | 'down';
export interface HotBeat { kind: BeatKind; agent: SimAgent; text: string; streamAt: number }

export interface AttentionDeps {
  game: Game;
  streamNow: () => number;
  ceremonyActive: () => boolean;
  pregame: () => boolean;
  onHot: (beat: HotBeat) => void;
}

export class Attention {
  current: HotBeat | null = null;
  private deps: AttentionDeps;
  private hits = new Map<SimAgent, { t: number; d: number; pvp: boolean }[]>();
  private lastBeat = -1e9;
  private lastByAgent = new Map<SimAgent, number>();
  private quietUntil = 0;

  constructor(deps: AttentionDeps) {
    this.deps = deps;
  }

  noteHit(victim: SimAgent, from: SimFoe, dmg: number, simNow: number) {
    const arr = (this.hits.get(victim) ?? []).filter(h => simNow - h.t < WINDOW_MS);
    arr.push({ t: simNow, d: dmg, pvp: from.kind === 'survivor' });
    this.hits.set(victim, arr);
    if (arr.reduce((s, h) => s + h.d, 0) < HOT_DMG) return;
    if (victim.hp > HOT_HP) return;   // taking hits but healthy — a scare, not a story
    const pvpHits = arr.filter(h => h.pvp).length;
    if (pvpHits > arr.length / 2 && from.kind === 'survivor') {
      this.fire('brawl', victim,
        `${victim.name} and ${from.name} are beating the hell out of each other ${this.where(victim)} — this got personal.`);
    } else {
      const zn = Math.max(2, this.deps.game.zombiesNear(victim.x, victim.y, 180).length);
      this.fire('mauled', victim,
        `${victim.name} is in SERIOUS trouble ${this.where(victim)} — ${zn} walkers on ${victim.name} and the health bar is collapsing.`);
    }
  }

  // the knockdown call; true = the booth is cutting to it, false = rate-limited,
  // caller should send it down the normal buffered path
  noteDown(who: SimAgent, text: string): boolean {
    return this.fire('down', who, text, DOWN_GAP_MS, true);
  }

  // a takeover card just closed — the world it froze is stale news. Clear the
  // damage windows and hold fire briefly so the resumed sim doesn't cut away
  // the instant the memorial fades.
  settle(breatherMs = 5000) {
    this.hits.clear();
    this.quietUntil = this.deps.streamNow() + breatherMs;
  }

  private where(a: SimAgent): string {
    const p = poiAt(a.x, a.y);
    return p ? `at the ${p.name}` : 'out in the open';
  }

  private fire(kind: BeatKind, agent: SimAgent, text: string,
               gapMs = GLOBAL_GAP_MS, urgent = false): boolean {
    const d = this.deps;
    if (d.game.ended || d.pregame() || d.ceremonyActive()) return false;
    const st = d.streamNow();
    if (st < this.quietUntil) return false;
    if (st - this.lastBeat < gapMs) return false;
    if (!urgent && st - (this.lastByAgent.get(agent) ?? -1e9) < AGENT_GAP_MS) return false;
    this.lastBeat = st;
    this.lastByAgent.set(agent, st);
    this.hits.delete(agent);
    this.current = { kind, agent, text, streamAt: st };
    agent.heat += 6;   // every client's auto-cam chases the same story via interest
    d.onHot(this.current);
    return true;
  }
}
