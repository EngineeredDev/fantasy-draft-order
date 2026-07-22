// Sim tuning constants. This file is part of the pure sim core (src/sim/):
// no Phaser, no DOM — it runs identically in the browser and in the sidecar.

export const SCALE = 32;            // px per Box2D meter
export const RADIUS_PX = 7;
export const FIXED_DT = 1 / 60;

// survivors outrun the horde only while stamina lasts; gassed = caught
// jog just outruns a generic walker (66 vs 64): singles are evadable even when
// gassed — the horde kills with swarms, corners, and named zombies (76)
export const SPEED = { walk: 52, run: 82, sprint: 106, jog: 66, crawl: 18 };
export const ATTACK_RANGE = 26;
export const BITE_RANGE = 22;
export const KNOCKBACK = { hit: 0.5, crit: 1.0, lunge: 0.22 };  // impulses (kg·m/s)
export const WEAPON_MULT = { fists: 1, bat: 1.7, machete: 2.4 } as const;

export const WALL = 16;             // map border thickness
export const STALL_MS = 25000;      // no damage for this long => the horde catches a scent
export const SCENT_GRACE_MS = 75000; // opening walk-in from the treeline stays quiet this long
// NOT scaled with the Wilds expansion (2.28x area would be ~250) — the forest
// ring is supposed to breathe; creep-ins enter at the treeline so town density holds
export const ZOMBIE_CAP = 140;

export const rnd = (n: number) => Math.random() * n;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
