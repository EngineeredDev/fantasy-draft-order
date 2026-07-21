// Outbreak Night commentary sidecar. The browser sim connects over WebSocket,
// streams game events in, and gets Brick & Howie lines back for TTS + captions.
// Run: npm run sidecar   (OPENROUTER_API_KEY unset => canned-line mock mode)

import { WebSocketServer } from 'ws';
import { Director } from './director.ts';
import { LIVE, MODEL } from './llm.ts';
import { TTS_LIVE, ttsSpent } from './tts.ts';

const PORT = Number(process.env.BOOTH_PORT ?? 7777);
const wss = new WebSocketServer({ port: PORT });
const stamp = () => new Date().toISOString().slice(11, 19);

wss.on('connection', ws => {
  const log = (msg: string) => console.log(`[${stamp()}] ${msg}`);
  log('sim connected');
  const director = new Director(msg => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }, log);
  const pump = setInterval(() => director.tick(), 2500);

  ws.on('message', raw => {
    let msg: any;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    try {
      if (msg.t === 'hello') {
        log(`hello — ${msg.managers?.length ?? 0} managers${msg.pregame ? ', pregame requested' : ''}`);
        director.hello(msg.managers ?? [], !!msg.pregame);
      } else if (msg.t === 'ev') {
        log(`ev ${msg.kind}: ${msg.text}`);
        director.event(msg);
      } else if (msg.t === 'quiet') {
        director.quiet(msg);            // 4s heartbeat while silent — not logged
      } else if (msg.t === 'need-eulogy') {
        log(`eulogy requested: ${msg.name} (${msg.cause})`);
        void director.eulogy(msg);
      }
    } catch (err) {
      log(`error handling ${msg.t}: ${err}`);
    }
  });
  ws.on('close', () => {
    clearInterval(pump);
    log(`sim disconnected${TTS_LIVE ? ` — ${ttsSpent()} TTS chars spent this session` : ''}`);
  });
  ws.on('error', err => log(`ws error: ${err.message}`));
});

console.log(`[booth] listening on ws://localhost:${PORT}`);
console.log(LIVE
  ? `[booth] LIVE via OpenRouter — model: ${MODEL} (override with BOOTH_MODEL)`
  : '[booth] MOCK MODE — no OPENROUTER_API_KEY, serving canned lines');
console.log(TTS_LIVE
  ? '[booth] VOICES LIVE via ElevenLabs (disable with TTS_OFF=1)'
  : '[booth] TTS off — browser speechSynthesis fallback');
