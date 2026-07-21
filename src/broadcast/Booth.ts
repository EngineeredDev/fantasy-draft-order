import type { OutbreakScene } from '../scenes/OutbreakScene';
import { MANAGERS } from '../data/managers';

export type BoothSpeaker = 'brick' | 'howie' | 'mort' | 'pa' | 'hype';
export interface BoothLine { s: BoothSpeaker; t: string; a?: string }
export interface HypeTape { name: string; lines: BoothLine[] }

interface Utter { s: BoothSpeaker; text: string; tag?: string; a?: string }

const BOOTH_URL = 'ws://localhost:7777';
const REQUEST_WAIT_MS = 45000;   // LLM + ElevenLabs render both happen before lines arrive

const LABEL: Record<BoothSpeaker, string> = {
  brick: 'BRICK', howie: 'HOWIE', mort: 'IN MEMORIAM', pa: 'TOMS RIVER EBS', hype: 'THE TAPE',
};

// v3 audio tags ([laughs], [whispers]...) are performance directions for the
// TTS — never show them in captions or feed them to speechSynthesis
const stripTags = (t: string) => t.replace(/\[[^\]]{1,32}\]/g, '').replace(/\s{2,}/g, ' ').trim();

// estimated speech length — used when muted / headless, and as a watchdog
const estMs = (text: string) => 600 + text.split(/\s+/).length * 340;

// Client for the commentary sidecar: streams sim events out, queues booth
// lines back through TTS + captions. Lines arrive with ElevenLabs audio
// attached (base64 MP3) and play through WebAudio; lines without audio fall
// back to speechSynthesis, so the show still talks when the sidecar runs
// without an ElevenLabs key. Fully optional — no sidecar, no booth, no harm.
export class Booth {
  connected = false;
  muted = false;
  speechActive = false;          // jukebox ducking reads this

  private scene: OutbreakScene;
  private ws: WebSocket | null = null;
  private destroyed = false;
  private queue: Utter[] = [];
  private speaking: Utter | null = null;
  private stored = new Map<string, Utter[]>();     // tagged lines waiting for their card
  private awaiting = new Map<string, number>();    // tag -> deadline for in-flight request
  private closed = new Set<string>();              // cards already gone — drop late lines
  private openTag: string | null = null;           // tag of the card currently on screen
  private cutLive = false;                         // did the last cut actually interrupt speech?
  private watchdog = 0;
  private capHide = 0;
  private voiceBrick: SpeechSynthesisVoice | null = null;
  private voiceHowie: SpeechSynthesisVoice | null = null;
  private ac: AudioContext | null = null;
  private voGain: GainNode | null = null;
  private curSrc: AudioBufferSourceNode | null = null;

  private capEl = document.getElementById('captions')!;
  private statusEl = document.getElementById('booth')!;
  private armEl = document.getElementById('audio-arm')!;
  private armAnnounced = false;
  private quietPulse = 0;

  constructor(scene: OutbreakScene) {
    this.scene = scene;
    // present-tense pipeline: while the booth is silent, heartbeat the
    // director with a snapshot of what's on screen RIGHT NOW. The director
    // writes banter at air-open against this snapshot, so with the fast
    // render lane the call describes the present, not the event backlog.
    this.quietPulse = window.setInterval(() => {
      if (!this.connected || this.speaking || this.queue.length) return;
      if (this.scene.ceremony.active || this.scene.pregameWait) return;
      this.ws!.send(JSON.stringify({
        t: 'quiet', now: this.scene.tableau(),
        simSec: this.scene.simNow / 1000 | 0,
        alive: this.scene.livingSurvivors().length,
        horde: this.scene.zombies.filter(z => z.state !== 'dead').length,
      }));
    }, 4000);
    this.pickVoices();
    if ('speechSynthesis' in window) {
      speechSynthesis.onvoiceschanged = () => this.pickVoices();
    }
    // Arm immediately — in autoplay-friendly environments (OBS browser
    // source, kiosk flags) the context starts running with zero gestures. In
    // a normal tab it sits suspended until the first click/keypress, and the
    // banner stays up so a silent-degrade to speechSynthesis can't go
    // unnoticed again (that's exactly what happened on 2026-07-20).
    this.ensureAc();
    const kick = () => { this.ensureAc(); };
    window.addEventListener('pointerdown', kick);
    window.addEventListener('keydown', kick);
    window.addEventListener('touchstart', kick);
    this.connect();
  }

  private pickVoices() {
    if (!('speechSynthesis' in window)) return;
    const en = speechSynthesis.getVoices().filter(v => v.lang.startsWith('en'));
    if (!en.length) return;
    this.voiceBrick = en.find(v => /Daniel|Alex|Aaron|Fred|Arthur/i.test(v.name)) ?? en[0];
    this.voiceHowie = en.find(v => v !== this.voiceBrick && /Rocko|Reed|Gordon|Samantha|Karen/i.test(v.name))
      ?? en.find(v => v !== this.voiceBrick) ?? this.voiceBrick;
  }

  private ensureAc(): AudioContext | null {
    if (!this.ac) {
      try {
        this.ac = new AudioContext();
        this.voGain = this.ac.createGain();
        this.voGain.gain.value = 0.9;
        this.voGain.connect(this.ac.destination);
        this.ac.onstatechange = () => this.armUi();
      } catch { return null; }
    }
    if (this.ac.state === 'suspended') void this.ac.resume();
    this.armUi();
    return this.ac;
  }

  // "click to arm" banner: up while the context is autoplay-locked, gone the
  // moment it runs (SoundKit + Jukebox unlock on the same gesture)
  private armUi() {
    const locked = !!this.ac && this.ac.state !== 'running';
    this.armEl.style.display = locked ? 'block' : 'none';
    if (!locked && this.ac && !this.armAnnounced) {
      this.armAnnounced = true;
      this.scene.feed('🔊 audio armed — ElevenLabs voices live', 'good');
    }
  }

  private connect() {
    if (this.destroyed) return;
    const ws = new WebSocket(BOOTH_URL);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.setStatus('LIVE', '#8fe23f');
      ws.send(JSON.stringify({
        t: 'hello',
        managers: MANAGERS.map(m => ({ name: m.name, agg: m.agg, lck: m.lck, cwd: m.cwd })),
        pregame: this.scene.pregameWait,
      }));
    };
    ws.onmessage = e => this.onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      this.setStatus('OFF', '#5c6b54');
      if (was || this.scene.pregameWait) this.scene.boothOffline();
      if (!this.destroyed) setTimeout(() => this.connect(), 4000);
    };
    ws.onerror = () => ws.close();
  }

  private setStatus(text: string, color: string) {
    this.statusEl.textContent = text;
    this.statusEl.style.color = color;
  }

  private onMessage(msg: any) {
    if (msg.t === 'status' && !msg.live) this.setStatus('MOCK', '#e8b23c');
    else if (msg.t === 'cut') {
      // the director cut away — stale banter dies, mid-word if necessary.
      // Card-tagged lines (eulogies, event reactions) are never collateral.
      this.cutLive = this.queue.some(u => !u.tag) || (!!this.speaking && !this.speaking.tag);
      this.queue = this.queue.filter(u => u.tag);
      if (this.speaking && !this.speaking.tag) this.cutCurrent();
    } else if (msg.t === 'line') {
      // untagged banter — drop it rather than let a backlog build up.
      // Hot lines (cutaway stinger + live call) skip the cap but still have
      // to prove the action is actually live.
      if (msg.hot && !this.hotAdmissible(msg)) return;
      // cards own the air: while one is up only its lines and the PA get
      // through — post-card, the quiet heartbeat triggers a fresh segment
      if (!msg.hot && msg.s !== 'pa' && (this.scene.ceremony.active || this.openTag)) return;
      if (!msg.hot && this.queue.filter(u => !u.tag).length >= 2) return;
      this.queue.push({ s: msg.s, text: msg.text, a: msg.a });
      this.pump();
    } else if (msg.t === 'lines') {
      if (this.closed.has(msg.tag)) return;        // card already gone — too late
      const utters: Utter[] = msg.lines.map((L: BoothLine) => ({ s: L.s, text: L.t, a: L.a, tag: msg.tag }));
      // a tag can arrive in two batches (PA bulletin leads, booth reaction
      // follows) — append, and only a non-lead batch resolves the wait
      if (!msg.lead) this.awaiting.delete(msg.tag);
      if (msg.tag === this.openTag) { this.queue.push(...utters); this.pump(); }
      else this.stored.set(msg.tag, [...(this.stored.get(msg.tag) ?? []), ...utters]);
    } else if (msg.t === 'hype') {
      const tapes = msg.tapes as HypeTape[];
      tapes.forEach((tape, i) =>
        this.stored.set(`hype-${i}`, tape.lines.map(L => ({ s: L.s, text: L.t, a: L.a, tag: `hype-${i}` }))));
      this.scene.startPregame(tapes);
    }
  }

  // Hot lines are live-action calls, and they only make sense while the action
  // is actually live. A death/event card owns the air — the fight that led to
  // it is old news the moment the obit is up. A stinger that cut into silence
  // is noise ("hold that thought" when nobody was talking). And a live call
  // whose beat is over would narrate the past in present tense.
  private hotAdmissible(msg: { stinger?: boolean }): boolean {
    if (this.scene.ceremony.active || this.openTag) return false;
    if (msg.stinger) {
      const live = this.cutLive;
      this.cutLive = false;
      return live;
    }
    const b = this.scene.attention.current;
    return !!b && b.agent.state !== 'dead' && this.scene.realNow - b.realAt < 15000;
  }

  // ---- outbound ----

  ev(kind: string, text: string, tag?: string) {
    if (!this.connected) return;
    this.ws!.send(JSON.stringify({
      t: 'ev', kind, text, tag,
      simSec: this.scene.simNow / 1000 | 0,
      alive: this.scene.livingSurvivors().length,
      horde: this.scene.zombies.filter(z => z.state !== 'dead').length,
    }));
    if (tag) this.awaiting.set(tag, Date.now() + REQUEST_WAIT_MS);
  }

  requestEulogy(req: {
    tag: string; name: string; cause: string; byLabel: string | null;
    pickNo: number; elimNo: number; simSec: number;
    zKills: number; kills: number; weapon: string;
  }) {
    if (!this.connected) return;
    this.awaiting.set(req.tag, Date.now() + REQUEST_WAIT_MS);
    this.ws!.send(JSON.stringify({ t: 'need-eulogy', ...req }));
  }

  // ---- card coordination (called by Ceremony) ----

  playTag(tag: string) {
    this.openTag = tag;
    const st = this.stored.get(tag);
    if (st) {
      this.stored.delete(tag);
      this.queue.push(...st);
      this.pump();
    }
  }

  cardClosed(tag: string, hard = false) {
    if (this.openTag === tag) this.openTag = null;
    this.closed.add(tag);
    this.awaiting.delete(tag);
    this.stored.delete(tag);
    this.queue = this.queue.filter(u => u.tag !== tag);
    // a natural close lets the speaking line finish over the resumed action —
    // a 2-3s audio tail past the card is normal TV. Only a manual skip (or a
    // scene teardown) cuts a eulogy mid-word.
    if (hard && this.speaking?.tag === tag) this.cutCurrent();
  }

  // should the card stay up? true while this tag has lines pending, queued, or speaking
  holdFor(tag: string): boolean {
    if (!this.connected && !this.stored.has(tag)) return false;
    return (this.awaiting.get(tag) ?? 0) > Date.now()
      || this.stored.has(tag)
      || this.queue.some(u => u.tag === tag)
      || this.speaking?.tag === tag;
  }

  // ---- speech queue ----

  private pump() {
    if (this.speaking || !this.queue.length) return;
    const u = this.queue.shift()!;
    this.speaking = u;
    this.speechActive = true;
    const clean = stripTags(u.text);
    clearTimeout(this.capHide);
    this.capEl.innerHTML =
      `<div class="cap-line ${u.s}"><b>${LABEL[u.s] ?? u.s.toUpperCase()}</b>${clean}</div>`;
    this.capEl.style.display = 'block';

    if (!this.muted && u.a && this.playAudio(u)) return;   // ElevenLabs path
    this.speakSynth(u, clean);                             // fallback path
  }

  // returns false if WebAudio can't run (locked/failed) so pump falls back
  private playAudio(u: Utter): boolean {
    const ac = this.ensureAc();
    if (!ac || ac.state !== 'running' || !this.voGain) return false;
    try {
      const b = atob(u.a!);
      const bytes = new Uint8Array(b.length);
      for (let i = 0; i < b.length; i++) bytes[i] = b.charCodeAt(i);
      // decode is async; a generous provisional watchdog covers decode failure
      this.watchdog = window.setTimeout(() => this.finishUtter(), estMs(u.text) * 2 + 4000);
      ac.decodeAudioData(bytes.buffer).then(buf => {
        if (this.speaking !== u) return;               // cut while decoding
        clearTimeout(this.watchdog);
        const src = ac.createBufferSource();
        src.buffer = buf;
        let head: AudioNode = src;
        if (u.s === 'pa') {                            // the Township speaks through a bad speaker
          const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380;
          const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.9;
          const drive = ac.createGain(); drive.gain.value = 1.5;
          head.connect(hp); hp.connect(bp); bp.connect(drive); head = drive;
        }
        head.connect(this.voGain!);
        src.onended = () => { if (this.speaking === u) this.finishUtter(); };
        this.curSrc = src;
        src.start();
        this.watchdog = window.setTimeout(() => this.finishUtter(), buf.duration * 1000 + 1500);
      }).catch(() => { if (this.speaking === u) { clearTimeout(this.watchdog); this.speakSynth(u, stripTags(u.text)); } });
      return true;
    } catch {
      return false;
    }
  }

  private speakSynth(u: Utter, clean: string) {
    const est = estMs(clean);
    if (!this.muted && 'speechSynthesis' in window) {
      const utt = new SpeechSynthesisUtterance(clean.replace(/☠/g, 'zombie '));
      const tune: Record<BoothSpeaker, [SpeechSynthesisVoice | null, number, number]> = {
        brick: [this.voiceBrick, 0.7, 1.02],
        howie: [this.voiceHowie, 1.3, 1.12],
        mort: [this.voiceBrick, 0.55, 0.85],
        pa: [this.voiceBrick, 0.9, 0.95],
        hype: [this.voiceHowie, 1.05, 1.15],
      };
      const [voice, pitch, rate] = tune[u.s] ?? tune.brick;
      if (voice) utt.voice = voice;
      utt.pitch = pitch; utt.rate = rate;
      utt.onend = () => this.finishUtter();
      utt.onerror = () => this.finishUtter();
      speechSynthesis.speak(utt);
      // headless / autoplay-blocked environments never fire onend — watchdog it
      this.watchdog = window.setTimeout(() => this.finishUtter(), est * 1.8 + 2500);
    } else {
      this.watchdog = window.setTimeout(() => this.finishUtter(), est);
    }
  }

  private finishUtter() {
    if (!this.speaking) return;
    clearTimeout(this.watchdog);
    this.speaking = null;
    this.speechActive = false;
    this.curSrc = null;
    if (!this.queue.length) {
      this.capHide = window.setTimeout(() => { this.capEl.style.display = 'none'; }, 900);
    }
    this.pump();
  }

  private cutCurrent() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    try { this.curSrc?.stop(); } catch { /* already stopped */ }
    this.finishUtter();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted) {
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      try { this.curSrc?.stop(); } catch { /* already stopped */ }
    }
    this.scene.feed(this.muted ? '🔇 booth muted' : '🔊 booth unmuted', 'event');
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.quietPulse);
    this.ws?.close();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    try { this.curSrc?.stop(); } catch { /* already stopped */ }
    clearTimeout(this.watchdog);
    clearTimeout(this.capHide);
    this.capEl.style.display = 'none';
    void this.ac?.close();
  }
}
