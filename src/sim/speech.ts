// Speech bubbles: short authored quips agents blurt at story beats, emitted
// as 'speech' events and drawn by the renderer over their heads. Canned, not
// LLM — free, deterministic and delay-safe (they ride the same event stream
// as everything else). The booth never reads them; they're a sight gag.
//
// Rate limits live here so callers can fire-and-forget: non-priority quips
// respect a per-agent cooldown AND a global gap (the screen should never be
// wallpapered in bubbles); priority quips (story beats: downs, betrayals,
// pacts) always land. Pure sim — no Phaser, no DOM.
import { rnd } from './const.ts';
import type { SimAgent } from './types.ts';
import type { SpeechMood } from './events.ts';
import type { Game } from './game.ts';

export type QuipTrigger =
  | 'fleeHorde' | 'cornered' | 'gotWeapon' | 'gotMeds' | 'healed' | 'hide'
  | 'downed' | 'recovered' | 'zMilestone' | 'finishedRival'
  | 'pactForm' | 'pactReply' | 'defend' | 'betrayer' | 'betrayed' | 'allyDown'
  | 'riseSeen' | 'blackout' | 'siren' | 'reroute' | 'chatter';

const BANK: Record<QuipTrigger, { mood: SpeechMood; lines: string[] }> = {
  fleeHorde:  { mood: 'panic', lines: ['NOPE NOPE NOPE', 'not today!', 'WHY ME', 'feet, don\'t fail me', 'RUNNING. GONE.'] },
  cornered:   { mood: 'panic', lines: ['BACK OFF!', 'come on then!', 'I\'ve seen worse!', 'swing first, cry later'] },
  gotWeapon:  { mood: 'boast', lines: ['now we\'re talking', 'MINE.', 'upgrade acquired', 'say hello to this'] },
  gotMeds:    { mood: 'chat',  lines: ['shopping done', 'that\'s the good stuff', 'snack break'] },
  healed:     { mood: 'chat',  lines: ['good as new. ish.', 'walk it off', 'tis but a flesh wound'] },
  hide:       { mood: 'grim',  lines: ['just gonna... wait here', 'nobody home', 'shhhh'] },
  downed:     { mood: 'panic', lines: ['I\'m hit!', 'not like this...', 'MEDIC?!', 'tell my team I tried'] },
  recovered:  { mood: 'boast', lines: ['still here, baby!', 'you thought.', 'reports of my death...'] },
  zMilestone: { mood: 'boast', lines: ['another one!', 'I do this for FREE', 'somebody count these'] },
  finishedRival: { mood: 'grim', lines: ['forgive me.', 'the league will understand', 'don\'t get up.'] },
  pactForm:   { mood: 'chat',  lines: ['watch my back?', 'truce?', 'strength in numbers'] },
  pactReply:  { mood: 'chat',  lines: ['deal.', 'don\'t make it weird', 'until it isn\'t'] },
  defend:     { mood: 'boast', lines: ['I\'M COMING!', 'get off them!', 'cavalry\'s here!'] },
  betrayer:   { mood: 'grim',  lines: ['nothing personal.', 'the draft is the draft.', 'pick one\'s pick one.'] },
  betrayed:   { mood: 'panic', lines: ['...you SNAKE', 'I TRUSTED YOU', 'et tu?!'] },
  allyDown:   { mood: 'panic', lines: ['NO!', 'not them!', 'I\'m gonna be sick'] },
  riseSeen:   { mood: 'panic', lines: ['...{name}?!', '{name}? buddy?', 'oh no. {name}.'] },
  blackout:   { mood: 'panic', lines: ['who killed the lights?', 'I hate this. I HATE this.', 'lights. LIGHTS.'] },
  siren:      { mood: 'grim',  lines: ['that\'s not good.', 'oh, we\'re cooked.', 'here they come.'] },
  reroute:    { mood: 'chat',  lines: ['not through THERE', 'nope, other way', 'detour.'] },
  chatter:    { mood: 'chat',  lines: ['lovely night for it', 'should\'ve drafted a kicker', 'rent was due anyway', 'beats the group chat'] },
};

// idle chatter splits by temperament — the nervous and the bloodthirsty
// don't make the same small talk
const CHATTER_NERVOUS = ['I don\'t like this.', 'what was that.', 'quiet. too quiet.', 'I want to go home'];
const CHATTER_AGGRO = ['let\'s GO already', 'born for this', 'come out, come out'];

export interface SayOpts {
  priority?: boolean;   // story beat: skip the cooldowns, always land
  p?: number;           // percent chance to fire at all (default: always)
  name?: string;        // fills {name} in the line
}

const GLOBAL_GAP_MS = 2800;

export function say(g: Game, a: SimAgent, trigger: QuipTrigger, now: number, opts: SayOpts = {}) {
  if (a.state === 'dead') return;
  if (opts.p !== undefined && rnd(100) >= opts.p) return;
  if (!opts.priority) {
    if (now < a.nextQuip) return;
    if (now - g.lastQuipAt < GLOBAL_GAP_MS) return;
  }
  const pool = BANK[trigger];
  let lines = pool.lines;
  if (trigger === 'chatter') {
    if (a.def.cwd > 60) lines = CHATTER_NERVOUS;
    else if (a.def.agg > 60) lines = CHATTER_AGGRO;
  }
  // per-manager custom lines (Matt's Phase 6 lore pass) join at double weight
  const extra = a.def.quips?.[trigger];
  if (extra?.length) lines = [...lines, ...extra, ...extra];
  let text = lines[rnd(lines.length) | 0];
  if (opts.name) text = text.replace('{name}', opts.name);
  a.nextQuip = now + 12000 + rnd(8000);
  g.lastQuipAt = now;
  g.emit({ t: 'speech', simMs: now, id: a.id, text, mood: pool.mood });
}
