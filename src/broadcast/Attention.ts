import type { SimAgent, SimFoe } from '../sim/types.ts';
import type { OutbreakScene } from '../scenes/OutbreakScene';
import { poiAt } from '../sim/town.ts';

const WINDOW_MS = 3000;         // sustained-damage window
const HOT_DMG = 30;             // hurt inside the window that makes it a story
const HOT_HP = 50;              // and the victim has to actually be in danger
const GLOBAL_GAP_MS = 20000;    // min real ms between cutaways
const AGENT_GAP_MS = 40000;     // same survivor can't be "breaking news" twice in a row
const DOWN_GAP_MS = 6000;       // a knockdown busts the global gap unless one JUST fired

export type BeatKind = 'mauled' | 'brawl' | 'down';
export interface Beat { kind: BeatKind; agent: SimAgent; text: string; realAt: number }

// One shared answer to "what matters right now". Watches the damage flow
// (via 'hit' events fanned in by the scene), decides when the broadcast
// should drop everything mid-sentence, and keeps the hot subject around so
// the booth and the camera chase the same story.
export class Attention {
  current: Beat | null = null;
  private scene: OutbreakScene;
  private hits = new Map<SimAgent, { t: number; d: number; pvp: boolean }[]>();
  private lastBeat = -1e9;
  private lastByAgent = new Map<SimAgent, number>();
  private quietUntil = 0;

  constructor(scene: OutbreakScene) {
    this.scene = scene;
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
      const zn = Math.max(2, this.scene.sim.zombiesNear(victim.x, victim.y, 180).length);
      this.fire('mauled', victim,
        `${victim.name} is in SERIOUS trouble ${this.where(victim)} — ${zn} walkers on ${victim.name} and the health bar is collapsing.`);
    }
  }

  // the scene hands over its knockdown call; true = the booth is cutting to it,
  // false = rate-limited, caller should send it down the normal buffered path
  noteDown(who: SimAgent, text: string): boolean {
    return this.fire('down', who, text, DOWN_GAP_MS, true);
  }

  // a takeover card just closed — the world it froze is stale news. Clear the
  // damage windows and hold fire briefly so the resumed sim doesn't cut away
  // the instant the memorial fades.
  settle(breatherMs = 5000) {
    this.hits.clear();
    this.quietUntil = this.scene.realNow + breatherMs;
  }

  private where(a: SimAgent): string {
    const p = poiAt(a.x, a.y);
    return p ? `at the ${p.name}` : 'out in the open';
  }

  private fire(kind: BeatKind, agent: SimAgent, text: string,
               gapMs = GLOBAL_GAP_MS, urgent = false): boolean {
    const s = this.scene;
    if (s.sim.ended || s.pregameWait || s.ceremony.active || !s.booth.connected) return false;
    const rt = s.realNow;
    if (rt < this.quietUntil) return false;
    if (rt - this.lastBeat < gapMs) return false;
    if (!urgent && rt - (this.lastByAgent.get(agent) ?? -1e9) < AGENT_GAP_MS) return false;
    this.lastBeat = rt;
    this.lastByAgent.set(agent, rt);
    this.hits.delete(agent);
    this.current = { kind, agent, text, realAt: rt };
    agent.heat += 6;   // the auto-cam chases the same story via interest
    s.booth.ev('hot', text);
    return true;
  }
}
