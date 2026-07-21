// OpenRouter chat-completions client. Model is swappable via BOOTH_MODEL so we
// can A/B different models for comedy. No OPENROUTER_API_KEY => mock mode: the
// director falls back to canned lines so rehearsals work fully offline.

const KEY = process.env.OPENROUTER_API_KEY ?? '';
// sonnet-4.6 won both the cutaway bake-off and the eulogy shootout
// (2026-07-21): 4.5-tier league-lore comedy, consistently faster, same price
export const MODEL = process.env.BOOTH_MODEL ?? 'anthropic/claude-sonnet-4.6';
// cutaway live calls ride a faster model — every second of render is a second
// of "live" commentary describing the past. Sonnet 4.6 won the 2026-07-21
// bake-off: ~1.3s median for one line (vs 4.5's ~2.2s) with Anthropic-tier
// writing; haiku was ~0.5s quicker but generic and loose with lore.
export const HOT_MODEL = process.env.BOOTH_HOT_MODEL ?? 'anthropic/claude-sonnet-4.6';
export const LIVE = KEY.length > 0;

export async function complete(system: string, user: string, maxTokens = 500, timeoutMs = 30000,
                               model = MODEL): Promise<string> {
  if (!LIVE) throw new Error('mock mode');
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      'X-Title': 'Outbreak Night booth',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 1,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`openrouter ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json() as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('openrouter: empty response');
  return text;
}

// models sometimes wrap JSON in prose or fences — grab the first array/object
export function extractJson(text: string): unknown {
  const start = text.search(/[[{]/);
  if (start < 0) throw new Error('no json in: ' + text.slice(0, 120));
  const open = text[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error('unterminated json in: ' + text.slice(0, 120));
}
