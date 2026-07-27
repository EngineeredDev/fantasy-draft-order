// The booth audio scheduler. Lines arrive from the broadcast stream already
// written, voiced and stamped with airAt; this class airs each one when the
// render clock reaches it — sliding later (never earlier) to avoid overlap,
// dropping what goes stale, and letting takeover cards own the air. The
// mid-word cut is now a deterministic style beat: a stinger line carries
// cut:true and stops any playing banter at exactly its scheduled moment (or
// skips itself if nobody was talking — no "hold that thought" into silence).
//
// Audio path unchanged from the pre-server booth: ElevenLabs MP3 over
// WebAudio, PA through the bad-speaker EQ, speechSynthesis fallback for
// lines without audio, [M] mute, arm-on-gesture banner.
import type { LineMsg, Speaker } from '../sim/protocol.ts';

const LABEL: Record<Speaker, string> = {
  brick: 'BRICK', howie: 'HOWIE', mort: 'IN MEMORIAM', pa: 'TOMS RIVER EBS', hype: 'THE TAPE',
};

// how long past its air time a line may slide before it's stale, not late
const STALE_MS: Record<'hot' | 'banter' | 'pa', number> = { hot: 6000, banter: 8000, pa: 12000 };
const TAG_WAIT_MS = 15000;   // tagged line whose card never opened

// v3 audio tags ([laughs], [whispers]...) are performance directions for the
// TTS — never show them in captions or feed them to speechSynthesis
const stripTags = (t: string) => t.replace(/\[[^\]]{1,32}\]/g, '').replace(/\s{2,}/g, ' ').trim();

export class Booth {
  muted = false;
  speechActive = false;          // jukebox ducking reads this
  // fires the moment a line starts airing — the scene syncs card visuals
  // (the saga jab) to the real audio through this, not to canned CSS delays
  onAir: ((L: LineMsg) => void) | null = null;

  private lines: LineMsg[] = [];         // pending, sorted by airAt
  private speaking: LineMsg | null = null;
  private openTag: string | null = null;
  // the open card prints one speaker's line in its own type (the saga stage's
  // Howie jab) — that line skips the lower-third. Everyone else on the card
  // still gets captioned: the card draws the jab, not the whole tape.
  private quiet: { tag: string; s: Speaker } | null = null;
  private closedTags = new Set<string>();
  private killcamHoldUntil = 0;          // killcam owns the air until its card opens
  private rc = 0;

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
  private onArm: (() => void) | null = null;

  constructor(onArm?: () => void) {
    this.onArm = onArm ?? null;
    this.pickVoices();
    if ('speechSynthesis' in window) {
      speechSynthesis.onvoiceschanged = () => this.pickVoices();
    }
    // Arm immediately — in autoplay-friendly environments (OBS browser
    // source, kiosk flags) the context starts running with zero gestures. In
    // a normal tab it sits suspended until the first click/keypress, and the
    // banner stays up so a silent-degrade to speechSynthesis can't go
    // unnoticed.
    this.ensureAc();
    const kick = () => { this.ensureAc(); };
    window.addEventListener('pointerdown', kick);
    window.addEventListener('keydown', kick);
    window.addEventListener('touchstart', kick);
  }

  setStatus(text: string, color: string) {
    this.statusEl.textContent = text;
    this.statusEl.style.color = color;
  }

  // ---- stream intake (called by the net client) ----

  schedule(line: LineMsg) {
    // already fully in the past (rejoin replay) — never air it
    if (line.airAt + line.durMs < this.rc) return;
    if (line.tag && this.closedTags.has(line.tag)) return;
    const i = this.lines.findIndex(L => L.airAt > line.airAt);
    if (i < 0) this.lines.push(line);
    else this.lines.splice(i, 0, line);
  }

  dropLines(ids: number[]) {
    const drop = new Set(ids);
    this.lines = this.lines.filter(L => !drop.has(L.id));
  }

  reset() {
    this.lines = [];
    this.closedTags.clear();
    this.openTag = null;
    this.quiet = null;
    this.killcamHoldUntil = 0;
    this.cutCurrent();
    this.capEl.style.display = 'none';
  }

  // who the booth is talking about right now — the camera director frames
  // them, so the commentary and the shot agree
  get onAirWho(): number[] | null {
    return this.speaking?.who?.length ? this.speaking.who : null;
  }

  // ---- card coordination (driven by stream events via the scene) ----

  // the killcam owns the air: the playing line dies mid-word AND nothing
  // ambient starts over the slow-mo. The obit card that follows takes over
  // ownership; the timeout is a belt in case a skip kills the card unopened.
  killcamStarted() {
    this.killcamHoldUntil = this.rc + 6000;
    this.hardCutUntagged();
  }

  // drawsSpeaker: the one speaker whose line this card prints itself (hype
  // cards print Howie's jab). Null means the card draws no line copy at all.
  cardOpened(tag: string, drawsSpeaker: Speaker | null = null) {
    this.openTag = tag;
    this.quiet = drawsSpeaker ? { tag, s: drawsSpeaker } : null;
    this.killcamHoldUntil = 0;
    // the takeover owns the air — banter dies mid-word, like a real broadcast
    this.hardCutUntagged();
  }

  cardClosed(tag: string, hard: boolean) {
    if (this.openTag === tag) this.openTag = null;
    if (this.quiet?.tag === tag) this.quiet = null;
    this.closedTags.add(tag);
    this.lines = this.lines.filter(L => L.tag !== tag);
    // a natural close lets the speaking line finish over the resumed action —
    // a 2-3s audio tail past the card is normal TV. Only a manual skip cuts.
    if (hard && this.speaking?.tag === tag) this.cutCurrent();
  }

  // killcam / card takeover: stop any playing non-card line mid-word
  hardCutUntagged() {
    if (this.speaking && !this.speaking.tag && this.speaking.s !== 'pa') this.cutCurrent();
  }

  // ---- the scheduler ----

  update(renderClock: number) {
    this.rc = renderClock;

    // a due hot line owns this moment: untagged chatter scheduled BEFORE the
    // beat that is still pending slid past it (the server only retracts lines
    // scheduled AFTER a beat, and the mid-word cut only stops the line that's
    // playing) — drop it, so the stinger hands straight to the live call
    // instead of to leftover banter
    let beatAt = -Infinity;
    for (const L of this.lines) if (L.hot && L.airAt <= this.rc && L.airAt > beatAt) beatAt = L.airAt;
    if (beatAt > -Infinity) {
      this.lines = this.lines.filter(L => L.hot || L.tag || L.s === 'pa' || L.airAt > beatAt);
    }

    // a due cut line interrupts playing banter at exactly its moment
    if (this.speaking && !this.speaking.tag) {
      const cutter = this.lines.find(L => L.cut && L.airAt <= this.rc);
      if (cutter) { this.cutCurrent(); this.wasCutLive = true; }
    }
    if (this.speaking) return;

    while (this.lines.length && this.lines[0].airAt <= this.rc) {
      const L = this.lines.shift()!;
      if (!this.admissible(L)) continue;
      this.play(L);
      return;
    }
  }

  private admissible(L: LineMsg): boolean {
    if (L.tag) {
      if (this.closedTags.has(L.tag)) return false;
      if (this.openTag !== L.tag) {
        // its card isn't up (yet) — wait a little, then give up
        if (this.rc - L.airAt < TAG_WAIT_MS) { this.reinsert(L); return false; }
        return false;
      }
      return true;
    }
    // a stinger that wouldn't interrupt anything is noise, not style
    if (L.stinger) {
      const live = this.wasCutLive;
      this.wasCutLive = false;
      if (!live) return false;
    }
    if (L.s === 'pa') return this.rc - L.airAt < STALE_MS.pa;
    // cards (and the killcam leading into one) own the air for everything else
    if (this.openTag || this.rc < this.killcamHoldUntil) return false;
    return this.rc - L.airAt < (L.hot ? STALE_MS.hot : STALE_MS.banter);
  }

  private reinsert(L: LineMsg) {
    const i = this.lines.findIndex(x => x.airAt > L.airAt);
    if (i < 0) this.lines.push(L);
    else this.lines.splice(i, 0, L);
  }

  private wasCutLive = false;   // did the last cut actually stop speech?

  // sync accounting: when each line actually aired vs when it was scheduled
  // (drift = slide from overlap, never negative). Read by verification runs.
  airLog: { id: number; s: string; airAt: number; airedAt: number; slideMs: number }[] = [];

  private play(L: LineMsg) {
    this.airLog.push({ id: L.id, s: L.s, airAt: L.airAt, airedAt: this.rc, slideMs: this.rc - L.airAt });
    if (this.airLog.length > 300) this.airLog.shift();
    this.speaking = L;
    this.speechActive = true;
    this.onAir?.(L);
    const clean = stripTags(L.text);
    clearTimeout(this.capHide);
    if (L.tag && L.tag === this.quiet?.tag && L.s === this.quiet.s) {
      // the card prints this one itself (the saga jab) — no lower-third echo
      this.capEl.style.display = 'none';
    } else {
      this.capEl.innerHTML =
        `<div class="cap-line ${L.s}"><b>${LABEL[L.s] ?? String(L.s).toUpperCase()}</b>${clean}</div>`;
      this.capEl.style.display = 'block';
    }

    if (!this.muted && L.a && this.playAudio(L)) return;   // ElevenLabs path
    this.speakSynth(L, clean);                             // fallback path
  }

  // ---- audio plumbing (unchanged in spirit from the pre-server booth) ----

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
      this.onArm?.();
    }
  }

  // returns false if WebAudio can't run (locked/failed) so play falls back
  private playAudio(L: LineMsg): boolean {
    const ac = this.ensureAc();
    if (!ac || ac.state !== 'running' || !this.voGain) return false;
    try {
      const b = atob(L.a!);
      const bytes = new Uint8Array(b.length);
      for (let i = 0; i < b.length; i++) bytes[i] = b.charCodeAt(i);
      // decode is async; a generous provisional watchdog covers decode failure
      this.watchdog = window.setTimeout(() => this.finishUtter(), L.durMs * 2 + 4000);
      ac.decodeAudioData(bytes.buffer).then(buf => {
        if (this.speaking !== L) return;               // cut while decoding
        clearTimeout(this.watchdog);
        const src = ac.createBufferSource();
        src.buffer = buf;
        let head: AudioNode = src;
        if (L.s === 'pa') {                            // the Township speaks through a bad speaker
          const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380;
          const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.9;
          const drive = ac.createGain(); drive.gain.value = 1.5;
          head.connect(hp); hp.connect(bp); bp.connect(drive); head = drive;
        }
        head.connect(this.voGain!);
        src.onended = () => { if (this.speaking === L) this.finishUtter(); };
        this.curSrc = src;
        src.start();
        this.watchdog = window.setTimeout(() => this.finishUtter(), buf.duration * 1000 + 1500);
      }).catch(() => { if (this.speaking === L) { clearTimeout(this.watchdog); this.speakSynth(L, stripTags(L.text)); } });
      return true;
    } catch {
      return false;
    }
  }

  private speakSynth(L: LineMsg, clean: string) {
    const est = L.durMs;
    if (!this.muted && 'speechSynthesis' in window) {
      const utt = new SpeechSynthesisUtterance(clean.replace(/☠/g, 'zombie '));
      const tune: Record<Speaker, [SpeechSynthesisVoice | null, number, number]> = {
        brick: [this.voiceBrick, 0.7, 1.02],
        howie: [this.voiceHowie, 1.3, 1.12],
        mort: [this.voiceBrick, 0.55, 0.85],
        pa: [this.voiceBrick, 0.9, 0.95],
        hype: [this.voiceHowie, 1.05, 1.15],
      };
      const [voice, pitch, rate] = tune[L.s] ?? tune.brick;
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
    if (!this.lines.some(L => L.airAt <= this.rc + 900)) {
      this.capHide = window.setTimeout(() => { this.capEl.style.display = 'none'; }, 900);
    }
  }

  private cutCurrent() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    try { this.curSrc?.stop(); } catch { /* already stopped */ }
    this.finishUtter();
  }

  toggleMute(onToast: (msg: string) => void) {
    this.muted = !this.muted;
    if (this.muted) {
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      try { this.curSrc?.stop(); } catch { /* already stopped */ }
    }
    onToast(this.muted ? '🔇 booth muted' : '🔊 booth unmuted');
  }

  destroy() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    try { this.curSrc?.stop(); } catch { /* already stopped */ }
    clearTimeout(this.watchdog);
    clearTimeout(this.capHide);
    this.capEl.style.display = 'none';
    void this.ac?.close();
  }
}
