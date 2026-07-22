// Entity state structs for the sim core. Plain data + in-process references
// (target/lastAttacker point at other structs); the network layer serializes
// ids only. No Phaser, no DOM.
import type { b2BodyId } from 'phaser-box2d/dist/PhaserBox2D.js';
import type { Manager } from '../data/managers.ts';
import type { LootItem } from './town.ts';
import type { WEAPON_MULT } from './const.ts';

export type Weapon = keyof typeof WEAPON_MULT;
export type AgentState = 'roam' | 'loot' | 'fight' | 'flee' | 'hide' | 'down' | 'dead';
export type ZombieState = 'wander' | 'dead';
export type DeathCause = 'horde' | 'revenge' | 'finished' | 'bleed';

export interface NamedZombie { index: number; name: string }
export type SimFoe = SimAgent | SimZombie;

export interface SimAgent {
  kind: 'survivor';
  id: number;               // = manager index, stable for the whole show
  def: Manager;
  name: string;

  x: number; y: number;
  hp: number;
  stamina: number;
  state: AgentState;
  target: SimFoe | null;
  lastAttacker: SimAgent | null;
  kills: number;            // pvp kills
  zKills: number;           // walkers put down
  knockdowns: number;
  deathCause: DeathCause | null;
  risen: boolean;           // corpse got up — the renderer hides the body
  heat: number;             // camera interest, bumped by events, decays

  medkits: number;
  weapon: Weapon;

  allyId: number | null;    // mutual pact partner (manager index)
  exAllyId: number | null;  // who they betrayed / were betrayed by
  noPactUntil: number;      // cooldown after a pact ends

  dest: { x: number; y: number } | null;
  destLoot: LootItem | null;
  route: { x: number; y: number }[] | null;   // road waypoints toward dest
  lootUntil: number;

  nextDecision: number;
  nextAttack: number;
  stunUntil: number;
  fleeUntil: number;
  fleeAngUntil: number;     // cached danger-aware flee heading expires then
  nextQuip: number;         // speech-bubble per-agent cooldown
  downUntil: number;
  finishHits: number;
  wanderAngle: number;
  facing: number;           // 0 down, 1 left, 2 right, 3 up
  navX: number; navY: number; navAt: number;
  detourUntil: number;
  detourAngle: number;

  bodyId: b2BodyId | null;
}

export interface SimZombie {
  kind: 'zombie';
  id: number;               // unique, incrementing — never reused
  named: NamedZombie | null;
  skinSeed: number;         // renderer picks walker art from this (stable across clients)

  x: number; y: number;
  state: ZombieState;
  hp: number;
  chaseSpeed: number;
  sight: number;
  revengeKills: number;

  target: SimAgent | null;
  noiseX: number | null;
  noiseY: number | null;

  nextThink: number;
  nextAttack: number;
  stunUntil: number;
  wanderAngle: number;
  facing: number;
  nextWander: number;
  navX: number; navY: number; navAt: number;
  detourUntil: number;
  detourAngle: number;

  bodyId: b2BodyId | null;
}

export interface Noise { x: number; y: number; r: number; until: number }
