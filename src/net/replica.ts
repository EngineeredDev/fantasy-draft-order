// The client-side world replica: plain structs mirroring the authoritative
// sim, rebuilt from a keyframe and advanced by interpolating snapshots at the
// render clock. Field-compatible with what the views, camera, HUD, NightLight
// and TownArt read — they can't tell they're looking at a replay.
import { MANAGERS, type Manager } from '../data/managers';
import type { AgentState, DeathCause, NamedZombie, Weapon } from '../sim/types.ts';
import type { AgentSnap, BoardLock, CardPayload, FullLoot, FullState, ShowEvent, SnapMsg } from '../sim/protocol.ts';

export interface RepAgent {
  kind: 'survivor';
  id: number;
  def: Manager;
  name: string;
  x: number; y: number;
  hp: number; stamina: number;
  state: AgentState;
  weapon: Weapon; medkits: number;
  facing: number; heat: number;
  risen: boolean;
  deathCause: DeathCause | null;
  kills: number; zKills: number;
  allyId: number | null;                 // live pact partner (from snaps)
  target: RepAgent | RepZombie | null;   // camera framing
}

export interface RepZombie {
  kind: 'zombie';
  id: number;
  named: NamedZombie | null;
  skinSeed: number;
  x: number; y: number;
  state: 'wander' | 'dead';
  facing: number;
}

export class ClientWorld {
  agents: RepAgent[] = [];
  zombies: RepZombie[] = [];
  zMap = new Map<number, RepZombie>();
  loot = new Map<number, FullLoot>();
  locks: BoardLock[] = [];

  simNow = 0;
  sirenOn = false;
  blackoutOn = false;
  ended = false;
  flare: { x: number; y: number; until: number } | null = null;
  lastDamage = 0;                        // sim ms — drives the establish-shot lull check
  elim: number[] = [];
  winner: { id: number; allDead: boolean } | null = null;
  pregame = false;
  lobby = false;
  // the takeover card at the render clock. Kept here (not read off the raw
  // keyframe) so a rejoin's catch-up drain corrects the keyframe→render-clock
  // gap — a card that closed or opened inside it would otherwise be missed
  card: CardPayload | null = null;

  initFromKey(key: FullState) {
    this.agents = key.agents.map(a => ({
      kind: 'survivor' as const, id: a.id, def: MANAGERS[a.id], name: MANAGERS[a.id].name,
      x: a.x, y: a.y, hp: a.hp, stamina: a.stamina, state: a.state,
      weapon: a.weapon, medkits: a.medkits, facing: a.facing, heat: a.heat,
      risen: a.risen, deathCause: a.deathCause, kills: a.kills, zKills: a.zKills,
      allyId: null,                      // first snap in the replay window fills it
      target: null,
    }));
    this.zombies = [];
    this.zMap.clear();
    for (const z of key.zombies) {
      const rz: RepZombie = {
        kind: 'zombie', id: z.id, named: z.named, skinSeed: z.skinSeed,
        x: z.x, y: z.y, state: z.dead ? 'dead' : 'wander', facing: z.facing,
      };
      this.zombies.push(rz);
      this.zMap.set(rz.id, rz);
    }
    this.loot.clear();
    for (const L of key.loot) this.loot.set(L.id, { ...L });
    this.locks = key.locks.map(l => ({ ...l }));
    this.simNow = key.sim;
    this.sirenOn = key.siren;
    this.blackoutOn = key.blackout;
    this.ended = key.ended;
    this.flare = key.flare;
    this.lastDamage = key.sim;
    this.elim = [...key.elim];
    this.winner = key.winner;
    this.pregame = key.pregame;
    this.lobby = key.lobby;
    this.card = key.card?.card ?? null;
  }

  // set the world to the render clock: scalars from s0, positions lerped
  applySnaps(s0: SnapMsg, s1: SnapMsg | null, rc: number) {
    const span = s1 ? s1.stream - s0.stream : 0;
    const alpha = span > 0 ? Math.min(1, Math.max(0, (rc - s0.stream) / span)) : 0;
    this.simNow = s1 ? s0.sim + (s1.sim - s0.sim) * alpha : s0.sim;
    this.sirenOn = !!s0.siren;
    this.blackoutOn = !!s0.blackout;
    this.ended = !!s0.ended;
    this.flare = s0.flare;

    const s1a = s1 ? new Map(s1.a.map(a => [a.i, a])) : null;
    for (const sa of s0.a) {
      const a = this.agents[sa.i];
      if (!a) continue;
      const nx = s1a?.get(sa.i);
      a.x = nx ? sa.x + (nx.x - sa.x) * alpha : sa.x;
      a.y = nx ? sa.y + (nx.y - sa.y) * alpha : sa.y;
      a.state = sa.st;
      a.hp = sa.hp; a.stamina = sa.sta;
      a.weapon = sa.wpn; a.medkits = sa.mk;
      a.facing = sa.fc; a.heat = sa.ht;
      a.risen = !!sa.rs;
      a.allyId = sa.al >= 0 ? sa.al : null;
      a.target = this.resolveTarget(sa);
    }

    const s1z = s1 ? new Map(s1.z.map(z => [z.i, z])) : null;
    for (const sz of s0.z) {
      const z = this.zMap.get(sz.i);
      if (!z || z.state === 'dead') continue;   // a zkill event owns the corpse pose
      const nx = s1z?.get(sz.i);
      z.x = nx ? sz.x + (nx.x - sz.x) * alpha : sz.x;
      z.y = nx ? sz.y + (nx.y - sz.y) * alpha : sz.y;
      z.facing = sz.fc;
    }
  }

  private resolveTarget(sa: AgentSnap): RepAgent | RepZombie | null {
    if (!sa.tg) return null;
    return sa.tg[0] === 'a' ? this.agents[sa.tg[1]] ?? null : this.zMap.get(sa.tg[1]) ?? null;
  }

  // state-level event application (the scene layers transient effects on top)
  applyEvent(e: ShowEvent) {
    switch (e.t) {
      case 'hit':
        this.lastDamage = e.simMs;
        break;
      case 'death': {
        const a = this.agents[e.id];
        a.state = 'dead';
        a.deathCause = e.cause;
        a.kills = e.kills;
        a.zKills = e.zKills;
        this.lastDamage = e.simMs;
        if (!this.elim.includes(e.id)) this.elim.push(e.id);
        break;
      }
      case 'rise':
        this.agents[e.id].risen = true;
        break;
      case 'zspawn': {
        if (!this.zMap.has(e.zid)) {
          const rz: RepZombie = {
            kind: 'zombie', id: e.zid, named: e.named, skinSeed: e.skinSeed,
            x: e.x, y: e.y, state: 'wander', facing: 0,
          };
          this.zombies.push(rz);
          this.zMap.set(rz.id, rz);
        }
        break;
      }
      case 'zkill': {
        const z = this.zMap.get(e.zid);
        if (z) { z.state = 'dead'; z.x = e.x; z.y = e.y; }
        break;
      }
      case 'loot': {
        const L = this.loot.get(e.lootId);
        if (L) L.taken = true;
        break;
      }
      case 'lootspawn': {
        for (const it of e.items) {
          this.loot.set(it.id, { id: it.id, x: it.x, y: it.y, type: it.type, at: it.at, taken: false });
        }
        break;
      }
      case 'board-lock':
        this.locks.push({ pick: e.pick, id: e.id, icon: e.icon });
        break;
      case 'card-open':
        this.card = e.card;
        break;
      case 'card-close':
        if (this.card?.tag === e.tag) this.card = null;
        break;
      case 'gameover':
        this.winner = { id: e.winnerId, allDead: e.allDead };
        break;
      case 'pregame':
        this.pregame = e.on;
        break;
    }
  }

  // ---- queries the presentation layer shares with the old sim ----

  livingSurvivors() {
    return this.agents.filter(a => a.state !== 'dead');
  }

  livingHorde() {
    let n = 0;
    for (const z of this.zombies) if (z.state !== 'dead') n++;
    return n;
  }

  zombiesNear(x: number, y: number, r: number): RepZombie[] {
    const out: { z: RepZombie; d: number }[] = [];
    for (const z of this.zombies) {
      if (z.state === 'dead') continue;
      const d = Math.hypot(z.x - x, z.y - y);
      if (d < r) out.push({ z, d });
    }
    return out.sort((a, b) => a.d - b.d).map(o => o.z);
  }
}
