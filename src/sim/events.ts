// The typed event bus between the sim core and everything that watches it
// (renderer, booth director, attention tracker, betting feed). Every discrete
// thing that happens in the sim is an event here; consumers subscribe instead
// of being called from sim code. Events are stamped with simMs (game-logic
// clock) at emit time; the broadcast server adds streamMs (wall-clock
// broadcast timeline) when it puts them on the wire.
import type { DeathCause, NamedZombie, Weapon } from './types.ts';
import type { LootType } from './town.ts';

export type WorldEventKind = 'supply' | 'breach' | 'blackout';
export type SpeechMood = 'panic' | 'grim' | 'boast' | 'chat';

export type SimEvent =
  // combat — drives blood/tint/sfx/shake and the attention tracker
  | { t: 'hit'; simMs: number; targetKind: 'survivor' | 'zombie'; targetId: number;
      x: number; y: number; dmg: number; crit: boolean;
      byKind: 'survivor' | 'zombie'; byId: number; byWeapon: Weapon | null;
      standing: boolean }                       // victim still up afterwards
  | { t: 'knockdown'; simMs: number; id: number; x: number; y: number;
      byKind: 'survivor' | 'zombie'; byId: number;
      byName: string | null;                    // survivor name if pvp
      byNamed: string | null }                  // named-zombie name if risen manager
  | { t: 'recover'; simMs: number; id: number }
  | { t: 'death'; simMs: number; id: number; x: number; y: number; cause: DeathCause;
      byKind: 'survivor' | 'zombie' | null; byId: number | null;
      byLabel: string | null;                   // "☠ DAVE" / killer name, obit-card ready
      betrayal: boolean;                        // finished by their own ex-ally
      elimNo: number; pickNo: number; simSec: number;
      zKills: number; kills: number; weapon: Weapon;
      aliveLeft: number }
  | { t: 'siren'; simMs: number; alive: string[] }
  | { t: 'rise'; simMs: number; id: number; zid: number; x: number; y: number }
  | { t: 'zkill'; simMs: number; zid: number; x: number; y: number;
      named: string | null; byId: number; byZKills: number }
  // scavenging
  | { t: 'loot'; simMs: number; id: number; lootId: number; type: LootType; at: string;
      x: number; y: number }
  | { t: 'medkit'; simMs: number; id: number }
  // alliances — pacts form in the mid-game, dissolve (or turn) near the end
  | { t: 'pact'; simMs: number; aId: number; bId: number; x: number; y: number }
  | { t: 'pact-end'; simMs: number; aId: number; bId: number;
      betrayal: boolean; byId: number | null;   // who turned, if anyone
      aliveLeft: number }
  // speech bubbles — a sight gag, never read by the booth
  | { t: 'speech'; simMs: number; id: number; text: string; mood: SpeechMood }
  // population
  | { t: 'zspawn'; simMs: number; zid: number; x: number; y: number;
      named: NamedZombie | null; skinSeed: number }
  | { t: 'lootspawn'; simMs: number; x: number; y: number;   // crate landing point
      items: { id: number; x: number; y: number; type: LootType; at: string }[] }
  // pacing valves & flow
  | { t: 'worldevent'; simMs: number; kind: WorldEventKind; tag: string;
      x?: number; y?: number; poiName?: string;   // supply
      side?: string; n?: number }                 // breach
  | { t: 'blackout-end'; simMs: number }
  | { t: 'scent'; simMs: number; announce: boolean }
  | { t: 'gameover'; simMs: number; winnerId: number; allDead: boolean;
      order: { id: number; zKills: number; kills: number }[] };  // elim order, first-out first

export type SimEventType = SimEvent['t'];
export type SimListener = (e: SimEvent) => void;

// Tiny synchronous fan-out. Consumers must not mutate sim state re-entrantly
// beyond what today's direct calls did (the renderer enqueues cards, the
// attention tracker bumps heat — both fine).
export class EventBus {
  private listeners: SimListener[] = [];
  on(fn: SimListener): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter(f => f !== fn); };
  }
  emit(e: SimEvent) {
    for (const fn of this.listeners) fn(e);
  }
}
