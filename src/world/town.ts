// The town data moved into the pure sim core (src/sim/town.ts) so the
// authoritative game can run without Phaser. This re-export keeps the
// render-side import paths (townArt, NightLight) stable.
export * from '../sim/town.ts';
