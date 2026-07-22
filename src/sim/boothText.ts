// Booth event text, built from sim events. One source of truth so the browser
// (Stage A) and the in-process director (Stage B+) narrate the exact same
// show. Pure string building — no Phaser, no DOM.
import { MANAGERS } from '../data/managers.ts';
import type { SimEvent } from './events.ts';

const name = (id: number) => MANAGERS[id]?.name ?? `#${id}`;

export interface BoothEv { kind: string; text: string; tag?: string }

// The booth-worthy view of a sim event; null = the booth doesn't care.
// (Not every event speaks: hits, medkits, spawns and snack grabs stay quiet.)
export function boothTextFor(e: SimEvent): BoothEv | null {
  switch (e.t) {
    case 'knockdown': {
      if (e.byKind === 'survivor') {
        return { kind: 'knockdown', text: `PVP! ${e.byName} knocked down ${name(e.id)} — ${name(e.id)} is crawling, may recover, be finished off, or bleed out.` };
      }
      if (e.byNamed) {
        return { kind: 'knockdown', text: `Zombie ☠ ${e.byNamed} dragged down former league mate ${name(e.id)} — revenge is close.` };
      }
      return { kind: 'knockdown', text: `${name(e.id)} is down and crawling — the horde is closing in.` };
    }
    case 'recover':
      return { kind: 'recover', text: `${name(e.id)} fought back to their feet — still in it.` };
    case 'loot':
      if (e.type !== 'machete') return null;
      return { kind: 'loot', text: `${name(e.id)} grabbed THE MACHETE at ${e.at} — the best weapon in town.` };
    case 'zkill': {
      if (e.named) {
        return { kind: 'zkill', text: `${name(e.byId)} put zombie ☠ ${e.named} down for good — a former league mate, twice dead.` };
      }
      if (e.byZKills === 1 || e.byZKills % 4 === 0) {
        return { kind: 'zkill', text: `${name(e.byId)} is up to ${e.byZKills} walker kills.` };
      }
      return null;
    }
    case 'death': {
      const byText = e.cause === 'revenge' ? ` by zombie ${e.byLabel}`
        : e.cause === 'finished' && e.betrayal ? ` by ${e.byLabel} — their own ALLY, a full betrayal`
        : e.cause === 'finished' ? ` by ${e.byLabel}` : '';
      return { kind: 'death', text: `${name(e.id)} was ELIMINATED (№${e.elimNo} of 14, cause: ${e.cause}${byText}) — pick №${e.pickNo} locked.` };
    }
    case 'pact':
      return { kind: 'pact', text: `ALLIANCE — ${name(e.aId)} and ${name(e.bId)} just teamed up, watching each other's backs... for now.` };
    case 'pact-end': {
      if (e.betrayal) {
        const victim = e.byId === e.aId ? e.bId : e.aId;
        return { kind: 'betrayal', text: `BETRAYAL! With ${e.aliveLeft} left, ${name(e.byId!)} just turned on their own ally ${name(victim)}!` };
      }
      return { kind: 'pact-end', text: `With ${e.aliveLeft} left, the ${name(e.aId)}–${name(e.bId)} alliance is OVER — every manager for themselves now.` };
    }
    case 'siren':
      return { kind: 'siren', text: `FINAL SIREN — only ${e.alive.length} managers left (${e.alive.join(', ')}) and the ENTIRE horde is converging on them.` };
    case 'rise':
      return { kind: 'rise', text: `☠ ${name(e.id)} rises from the dead and joins the horde, hunting former league mates.` };
    case 'scent':
      return e.announce
        ? { kind: 'scent', text: 'Too quiet for too long — the horde catches a scent and converges on the survivors.' }
        : null;
    case 'worldevent': {
      if (e.kind === 'supply') {
        return { kind: 'worldevent', tag: e.tag, text: `SUPPLY DROP: a crate of med kits and weapons is dropping near the ${e.poiName} — its crash will ring the dinner bell for survivors AND the horde.` };
      }
      if (e.kind === 'breach') {
        return { kind: 'worldevent', tag: e.tag, text: `HORDE BREACH: the ${e.side} fence gave way — ${e.n} fresh walkers pouring in, half already locked onto the nearest survivors.` };
      }
      return { kind: 'worldevent', tag: e.tag, text: 'BLACKOUT: the grid is down for 20 seconds — the town goes dark and the walkers see farther than the living.' };
    }
    case 'blackout-end':
      return { kind: 'worldevent-end', text: 'The blackout ends — the grid sputters back to life.' };
    case 'gameover':
      return {
        kind: 'winner',
        text: e.allDead
          ? `IT'S OVER — nobody survived, but ${name(e.winnerId)} fell LAST and takes pick №1. Send them off like a champion.`
          : `IT'S OVER — ${name(e.winnerId)} SURVIVES THE NIGHT and takes pick №1. Send them off like a champion.`,
      };
    default:
      return null;
  }
}

export const START_TEXT =
  'The outbreak begins: 14 managers at the treeline around town, walking in. Last one standing takes pick 1.';
