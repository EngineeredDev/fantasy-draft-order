// Account meters for the two services the booth spends real money at:
// OpenRouter (the LLM, billed in dollars off a prepaid balance) and
// ElevenLabs (the voices, billed in credits off a monthly allowance). Both
// lookups are free GETs and both run HERE, because the API keys live in the
// sidecar and never reach the browser — the numbers ship to the producer HUD
// over the same WebSocket as everything else.
//
// Two OpenRouter endpoints, on purpose: /credits is the account-wide balance
// (what's actually left to spend), /key is what THIS key has burned (Matt's
// account has other projects on it, so key usage is the honest per-show
// number). The session deltas are measured against the first poll rather than
// counted locally — cached TTS renders cost nothing and Flash bills at half
// rate, so tallying characters in-process would overstate the spend.

import type { UsageInfo } from '../src/sim/protocol.ts';

const OR_KEY = process.env.OPENROUTER_API_KEY ?? '';
const EL_KEY = process.env.ELEVENLABS_API_KEY ?? '';

const POLL_MS = 30000;

interface OrCredits { data: { total_credits: number; total_usage: number } }
interface OrKey { data: { usage: number } }
interface ElSub {
  character_count: number; character_limit: number;
  next_character_count_reset_unix: number; tier: string;
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
  return await res.json() as T;
}

const usd = (n: number) => '$' + n.toFixed(2);
const num = (n: number) => n.toLocaleString('en-US');
const resetDay = (unix: number) =>
  new Date(unix * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export class UsageMeter {
  private info: UsageInfo = { or: null, el: null, stale: false };
  private orBase: number | null = null;
  private elBase: number | null = null;
  private lastLog = '';
  private onUpdate: (u: UsageInfo) => void;
  private log: (m: string) => void;

  constructor(onUpdate: (u: UsageInfo) => void, log: (m: string) => void) {
    this.onUpdate = onUpdate;
    this.log = log;
  }

  get current(): UsageInfo { return this.info }
  get enabled(): boolean { return OR_KEY.length > 0 || EL_KEY.length > 0 }

  start() {
    if (!this.enabled) return;   // fully mocked rehearsal — nothing is being spent
    void this.poll();
    setInterval(() => void this.poll(), POLL_MS).unref?.();
  }

  private async poll() {
    const [or, el] = await Promise.all([this.pollOr(), this.pollEl()]);
    // a provider that failed keeps its last good numbers rather than blanking
    // the readout — a stale balance beats no balance
    const failed = (!!OR_KEY && !or) || (!!EL_KEY && !el);
    this.info = { or: or ?? this.info.or, el: el ?? this.info.el, stale: failed };
    this.onUpdate(this.info);

    const line = this.summary();
    if (line && line !== this.lastLog) {
      this.lastLog = line;
      this.log(`usage — ${line}`);
    }
  }

  private async pollOr(): Promise<UsageInfo['or']> {
    if (!OR_KEY) return null;
    try {
      const headers = { Authorization: `Bearer ${OR_KEY}` };
      const [credits, key] = await Promise.all([
        getJson<OrCredits>('https://openrouter.ai/api/v1/credits', headers),
        getJson<OrKey>('https://openrouter.ai/api/v1/key', headers),
      ]);
      const keyTotal = key.data.usage;
      this.orBase ??= keyTotal;
      return {
        balance: credits.data.total_credits - credits.data.total_usage,
        spent: Math.max(0, keyTotal - this.orBase),
        keyTotal,
      };
    } catch (err) {
      this.log(`usage: openrouter lookup failed (${err})`);
      return null;
    }
  }

  private async pollEl(): Promise<UsageInfo['el']> {
    if (!EL_KEY) return null;
    try {
      const s = await getJson<ElSub>('https://api.elevenlabs.io/v1/user/subscription',
                                     { 'xi-api-key': EL_KEY });
      // the monthly cycle can roll over mid-session (it resets on the 19th) —
      // re-baseline instead of reporting a negative spend
      if (this.elBase === null || s.character_count < this.elBase) this.elBase = s.character_count;
      return {
        left: Math.max(0, s.character_limit - s.character_count),
        limit: s.character_limit,
        spent: s.character_count - this.elBase,
        resetUnix: s.next_character_count_reset_unix,
        tier: s.tier,
      };
    } catch (err) {
      this.log(`usage: elevenlabs lookup failed (${err})`);
      return null;
    }
  }

  // one line for the sidecar console, where Matt is already watching the show run
  summary(): string {
    const { or, el } = this.info;
    const parts: string[] = [];
    if (or) parts.push(`OpenRouter ${usd(or.balance)} left (this show ${usd(or.spent)})`);
    if (el) parts.push(`ElevenLabs ${num(el.left)}/${num(el.limit)} credits left`
                       + ` (this show ${num(el.spent)}, resets ${resetDay(el.resetUnix)})`);
    if (!parts.length) return '';
    return parts.join(' · ') + (this.info.stale ? ' [stale]' : '');
  }
}
