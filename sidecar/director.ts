import { SYSTEM } from './personas.ts';
import { complete, extractJson, LIVE } from './llm.ts';

export interface Line { s: 'brick' | 'howie'; t: string }
interface ManagerInfo { name: string; agg: number; lck: number; cwd: number }
interface Ev { kind: string; text: string; simSec: number; alive: number; horde: number; tag?: string }
interface EulogyReq {
  tag: string; name: string; cause: string; byLabel: string | null;
  pickNo: number; elimNo: number; simSec: number;
  zKills: number; kills: number; weapon: string;
}

const BANTER_GAP_MS = 14000;      // min real ms between play-by-play calls
const MENTION_STALE_MS = 90000;   // unmentioned this long => fairness nudge

const pick = <T>(a: T[]): T => a[Math.random() * a.length | 0];
const mmss = (sec: number) => `${sec / 60 | 0}:${String(sec % 60).padStart(2, '0')}`;

// canned fallbacks so the show never goes silent (mock mode / LLM failure)
const CANNED_EULOGY: Record<string, Line[][]> = {
  horde: [
    [{ s: 'brick', t: 'And that, folks, is how the town takes you — NAME, swallowed by the horde.' },
     { s: 'howie', t: 'The zombies held a meeting about NAME, Brick, and the vote was unanimous.' }],
    [{ s: 'brick', t: 'NAME fought to the last. The horde simply had more roster depth.' },
     { s: 'howie', t: 'Cardio, Brick. It always comes down to cardio.' }],
  ],
  revenge: [
    [{ s: 'brick', t: 'Revenge from beyond the grave — NAME, taken down by a former league mate.' },
     { s: 'howie', t: 'You can veto a trade, Brick, but you cannot veto the undead.' }],
  ],
  finished: [
    [{ s: 'brick', t: 'Finished off in cold blood. NAME learned there are no friends after dark.' },
     { s: 'howie', t: 'That wasn’t survival, Brick. That was personal.' }],
  ],
  bleed: [
    [{ s: 'brick', t: 'NAME crawled off alone, and nobody came back. Brutal way to lose a draft slot.' },
     { s: 'howie', t: 'Fourteen managers in this league and not one friend among them, Brick.' }],
  ],
};
const CANNED_BANTER: Line[][] = [
  [{ s: 'brick', t: 'The night grinds on, folks, and the horde is only getting hungrier.' }],
  [{ s: 'howie', t: 'I’ve seen livelier drafts, Brick, and I once watched Colin pick from an airport shuttle.' }],
  [{ s: 'brick', t: 'Every manager still breathing is one bad corner away from pick fourteen.' }],
];

export class Director {
  private send: (msg: unknown) => void;
  private managers: ManagerInfo[] = [];
  private dead = new Map<string, number>();       // name -> pick locked
  private risen = new Set<string>();
  private buffer: Ev[] = [];
  private lastBanterAt = 0;
  private lastMention = new Map<string, number>();
  private busy = 0;                                // in-flight LLM calls
  private log: (msg: string) => void;

  constructor(send: (msg: unknown) => void, log: (msg: string) => void) {
    this.send = send;
    this.log = log;
  }

  hello(managers: ManagerInfo[], pregame: boolean) {
    this.managers = managers;
    this.dead.clear();
    this.risen.clear();
    this.buffer = [];
    this.lastBanterAt = Date.now();                // let the sim breathe first
    this.lastMention.clear();
    for (const m of managers) this.lastMention.set(m.name, Date.now());
    this.send({ t: 'status', live: LIVE, model: process.env.BOOTH_MODEL ?? 'anthropic/claude-sonnet-4.5' });
    if (pregame) void this.hype();
  }

  event(ev: Ev) {
    if (ev.kind === 'death') {
      const m = this.managers.find(x => ev.text.includes(x.name) && !this.dead.has(x.name));
      if (m) this.dead.set(m.name, 15 - this.dead.size - 1);
    }
    if (ev.kind === 'rise') {
      const m = this.managers.find(x => ev.text.includes(x.name));
      if (m) this.risen.add(m.name);
    }
    this.buffer.push(ev);
    if (this.buffer.length > 14) this.buffer.shift();
    // tagged events (world events) get an immediate on-card reaction
    if (ev.tag) void this.reactTagged(ev);
    // big untagged beats shouldn't wait out the full banter gap
    if (ev.kind === 'siren' || ev.kind === 'winner') this.lastBanterAt = 0;
  }

  // periodic pump: turn buffered events into a short booth exchange
  tick() {
    if (!this.buffer.length || this.busy > 0) return;
    if (Date.now() - this.lastBanterAt < BANTER_GAP_MS) return;
    const events = this.buffer.splice(0);
    this.lastBanterAt = Date.now();
    void this.banter(events);
  }

  // ---- generation ----

  private stateBlock(): string {
    const alive = this.managers.filter(m => !this.dead.has(m.name)).map(m => m.name);
    const zombies = [...this.risen].map(n => '☠ ' + n);
    const neglected = alive.filter(n => Date.now() - (this.lastMention.get(n) ?? 0) > MENTION_STALE_MS);
    return `ALIVE (${alive.length}): ${alive.join(', ') || 'none'}\n`
      + `RISEN AS ZOMBIES: ${zombies.join(', ') || 'none yet'}\n`
      + `PICKS LOCKED: ${[...this.dead.entries()].map(([n, p]) => `${n}=pick ${p}`).join(', ') || 'none yet'}`
      + (neglected.length ? `\nFAIRNESS NOTE — not mentioned lately: ${neglected.join(', ')}` : '');
  }

  private noteMentions(lines: Line[]) {
    for (const L of lines) {
      for (const m of this.managers) {
        if (L.t.toUpperCase().includes(m.name)) this.lastMention.set(m.name, Date.now());
      }
    }
  }

  private async gen(user: string, maxTokens: number): Promise<Line[]> {
    this.busy++;
    try {
      const raw = await complete(SYSTEM, user, maxTokens);
      const arr = extractJson(raw);
      if (!Array.isArray(arr)) throw new Error('not an array');
      const lines = arr
        .filter((L): L is Line => !!L && (L.s === 'brick' || L.s === 'howie') && typeof L.t === 'string')
        .map(L => ({ s: L.s, t: L.t.slice(0, 220) }));
      if (!lines.length) throw new Error('no valid lines');
      this.noteMentions(lines);
      return lines;
    } finally {
      this.busy--;
    }
  }

  private async banter(events: Ev[]) {
    const last = events[events.length - 1];
    const user = `LIVE PLAY-BY-PLAY. Sim clock ${mmss(last.simSec)}, ${last.alive} alive, ${last.horde} walkers.\n`
      + `${this.stateBlock()}\n\nEVENTS SINCE LAST SEGMENT (oldest first):\n`
      + events.map(e => `- [${mmss(e.simSec)}] ${e.text}`).join('\n')
      + `\n\nReact to the most interesting of these. 1-2 lines total.`;
    try {
      const lines = await this.gen(user, 300);
      for (const L of lines) this.send({ t: 'line', s: L.s, text: L.t });
    } catch (err) {
      this.log(`banter failed (${err}), using canned line`);
      for (const L of pick(CANNED_BANTER)) this.send({ t: 'line', s: L.s, text: L.t });
    }
  }

  // world-event reaction: plays over the amber takeover card, so it's tagged
  private async reactTagged(ev: Ev) {
    const user = `WORLD EVENT just hit at ${mmss(ev.simSec)} (${ev.alive} alive, ${ev.horde} walkers):\n`
      + `${ev.text}\n${this.stateBlock()}\n\nReact to THIS event. Exactly 2 lines: brick then howie.`;
    try {
      const lines = await this.gen(user, 300);
      this.send({ t: 'lines', tag: ev.tag, lines });
    } catch (err) {
      this.log(`event reaction failed (${err})`);
      this.send({
        t: 'lines', tag: ev.tag, lines: [
          { s: 'brick', t: 'The town itself is turning on them now, folks.' },
          { s: 'howie', t: 'I love this game, Brick.' },
        ],
      });
    }
  }

  async eulogy(req: EulogyReq) {
    const stats = [`survived ${mmss(req.simSec)}`, `${req.zKills} walker kills`, `${req.kills} PvP kills`,
      req.weapon !== 'fists' ? `died holding the ${req.weapon}` : 'died empty-handed'].join(', ');
    const user = `ELIMINATION CEREMONY. The sim is frozen on the obituary card. Deliver the eulogy-roast.\n`
      + `DEAD: ${req.name} — cause: ${req.cause}${req.byLabel ? ` (by ${req.byLabel})` : ''}\n`
      + `Elimination №${req.elimNo} of 14 → pick №${req.pickNo} LOCKED. Stats: ${stats}.\n`
      + `${this.stateBlock()}\n\nExactly 3 lines: brick (solemn sportscaster obituary), `
      + `howie (the roast — use their lore), brick (button it with the draft-pick stakes).`;
    try {
      const lines = await this.gen(user, 350);
      this.send({ t: 'lines', tag: req.tag, lines });
    } catch (err) {
      this.log(`eulogy failed (${err}), using canned`);
      const lines = pick(CANNED_EULOGY[req.cause] ?? CANNED_EULOGY.horde)
        .map(L => ({ ...L, t: L.t.replaceAll('NAME', req.name) }));
      this.send({ t: 'lines', tag: req.tag, lines });
    }
  }

  // pregame hype tapes: one call, all 14 tapes, sent as tagged sets
  private async hype() {
    const roster = this.managers
      .map(m => `${m.name} (aggression ${m.agg}, luck ${m.lck}, cowardice ${m.cwd})`).join('\n');
    const user = `PREGAME HYPE TAPES. Before the outbreak starts, the booth introduces all 14 managers.\n`
      + `ROSTER:\n${roster}\n\nFor EACH manager, exactly 2 lines: brick (mock-epic tale-of-the-tape intro, `
      + `cite a stat), howie (the roast — lore first, stats second).\n`
      + `Output ONLY a JSON array of 14 objects, in roster order:\n`
      + `[{"name":"KEVIN","lines":[{"s":"brick","t":"..."},{"s":"howie","t":"..."}]}, ...]`;
    try {
      this.busy++;
      // 14 tapes is the biggest generation of the night — give it real time
      const raw = await complete(SYSTEM, user, 3500, 120000);
      const arr = extractJson(raw);
      if (!Array.isArray(arr)) throw new Error('not an array');
      const tapes = arr.filter(t => t && typeof t.name === 'string' && Array.isArray(t.lines));
      if (!tapes.length) throw new Error('no tapes');
      for (const t of tapes) this.noteMentions(t.lines);
      this.send({ t: 'hype', tapes });
      this.log(`hype tapes generated for ${tapes.length} managers`);
    } catch (err) {
      this.log(`hype failed (${err}), using canned`);
      this.send({
        t: 'hype',
        tapes: this.managers.map(m => ({
          name: m.name,
          lines: [
            { s: 'brick', t: `${m.name}. Aggression ${m.agg}, luck ${m.lck}. The tape does not lie, folks.` },
            { s: 'howie', t: `Cowardice ${m.cwd}, Brick. I’ve made my prediction and it’s not kind.` },
          ],
        })),
      });
    } finally {
      this.busy--;
    }
  }
}
