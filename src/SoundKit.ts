// Layered WebAudio sound. Real one-shots (ElevenLabs-generated bank in
// assets/audio/sfx/, built by scripts/audio/generate-sfx.mjs) play when the
// bank is present; the original procedural synthesis remains the fallback for
// every slot, so the show is never silent without the assets. The ambience bed
// (wind + drone) stays procedural by design — it loops forever and reacts to
// intensity. The context arms on construction and keeps retrying, like the
// Booth's and the Jukebox's — an OBS browser source never produces a gesture,
// and this kit used to wait for one. [N] toggles SFX mute.

type Weapon = 'fists' | 'bat' | 'machete';

export class SoundKit {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private last: Record<string, number> = {};
  private moanTimer = 0;
  private heartTimer = 0;
  private intensity = 0;
  private droneFilter: BiquadFilterNode | null = null;
  private ambGain: GainNode | null = null;   // the bed's own fader — see setAmbience
  private samples = new Map<string, AudioBuffer[]>();
  private samplesRequested = false;

  private nextArm = 0;   // throttle for the update() re-arm (perf.now ms)

  private kick = () => { this.ensure(); };

  constructor() {
    // Arm immediately, like the Booth and the Jukebox. Waiting for a gesture
    // meant an OBS source got no room tone and no one-shots until the first
    // kill of the night happened to call ok() — and every scene restart threw
    // the armed kit away, so the whole pregame ran dry on every rig.
    this.ensure();
    window.addEventListener('pointerdown', this.kick);
    window.addEventListener('keydown', this.kick);
  }

  // scene restarts build a fresh kit — the old ambience loops forever unless
  // its context goes with it
  destroy() {
    window.removeEventListener('pointerdown', this.kick);
    window.removeEventListener('keydown', this.kick);
    void this.ac?.close().catch(() => { /* already gone */ });
    this.ac = null;
    this.master = null;
    this.droneFilter = null;
    this.ambGain = null;
  }

  // The wind and the dread drone are the OUTBREAK's room tone: once started
  // they ran flat out to sign-off, including under full-bleed takeovers where
  // the town isn't on camera at all. The booth duck never touched them either
  // — it rides the Jukebox, not this kit. The scene works this fader per frame.
  setAmbience(level: number) {
    if (this.ambGain && this.ac) {
      this.ambGain.gain.setTargetAtTime(level, this.ac.currentTime, 0.4);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  private ensure(): boolean {
    if (!this.ac) {
      try {
        this.ac = new AudioContext();
        const comp = this.ac.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.connect(this.ac.destination);
        this.master = this.ac.createGain();
        this.master.gain.value = this.muted ? 0 : 0.5;
        this.master.connect(comp);
        this.startAmbience();
        void this.loadSamples();
      } catch { return false; }
    }
    // a context built while the tab was still autoplay-locked stays suspended
    // forever unless something asks it to run again — this is that something
    if (this.ac.state === 'suspended') void this.ac.resume();
    return this.ac.state === 'running';
  }

  // pull the generated bank if it exists; any failure just leaves the
  // procedural fallbacks in charge
  private async loadSamples() {
    if (this.samplesRequested || !this.ac) return;
    this.samplesRequested = true;
    try {
      const manifest: Record<string, string[]> =
        await (await fetch('assets/audio/sfx/manifest.json')).json();
      await Promise.all(Object.entries(manifest).map(async ([slot, files]) => {
        const bufs = (await Promise.all(files.map(async f => {
          try {
            const raw = await (await fetch(`assets/audio/sfx/${f}`)).arrayBuffer();
            return await this.ac!.decodeAudioData(raw);
          } catch { return null; }
        }))).filter((b): b is AudioBuffer => !!b);
        if (bufs.length) this.samples.set(slot, bufs);
      }));
    } catch { /* no bank generated — procedural it is */ }
  }

  // real-sample one-shot: random variant + rate jitter; false => caller
  // falls through to the procedural version
  private playSample(slot: string, gain: number, jitter = 0.06): boolean {
    const bufs = this.samples.get(slot);
    if (!bufs || !this.ac || !this.master || gain <= 0.01) return false;
    const src = this.ac.createBufferSource();
    src.buffer = bufs[Math.random() * bufs.length | 0];
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * jitter;
    const g = this.ac.createGain();
    g.gain.value = gain;
    src.connect(g); g.connect(this.master);
    src.start();
    return true;
  }

  private ok(type: string, minGapMs: number): boolean {
    if (!this.ensure() || !this.ac || !this.master) return false;
    const now = performance.now();
    if (now - (this.last[type] ?? 0) < minGapMs) return false;
    this.last[type] = now;
    return true;
  }

  // one enveloped oscillator into the master bus
  private blip(type: OscillatorType, f0: number, f1: number, dur: number, peak: number,
    filter?: { kind: BiquadFilterType; freq: number; q?: number }) {
    const ac = this.ac!, t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let head: AudioNode = o;
    if (filter) {
      const fl = ac.createBiquadFilter();
      fl.type = filter.kind; fl.frequency.value = filter.freq; fl.Q.value = filter.q ?? 1;
      head.connect(fl); head = fl;
    }
    head.connect(g); g.connect(this.master!);
    o.start(t); o.stop(t + dur + 0.05);
  }

  private noise(dur: number, peak: number, filter: { kind: BiquadFilterType; freq: number; q?: number },
    curve: 'hit' | 'swell' = 'hit') {
    const ac = this.ac!, t = ac.currentTime;
    const len = Math.max(1, (dur * ac.sampleRate) | 0);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    src.buffer = buf;
    const fl = ac.createBiquadFilter();
    fl.type = filter.kind; fl.frequency.value = filter.freq; fl.Q.value = filter.q ?? 1;
    const g = ac.createGain();
    if (curve === 'hit') {
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } else {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }
    src.connect(fl); fl.connect(g); g.connect(this.master!);
    src.start(t);
  }

  // ---------- the bed ----------

  private startAmbience() {
    const ac = this.ac!;
    // everything in the bed lands on one fader, so the show can pull the room
    // tone down without touching the one-shots
    const amb = ac.createGain();
    amb.gain.value = 1;
    amb.connect(this.master!);
    this.ambGain = amb;
    // wind: looped noise through a slow-wobbling lowpass
    const len = ac.sampleRate * 3;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    let v = 0;
    for (let i = 0; i < len; i++) { v = v * 0.985 + (Math.random() * 2 - 1) * 0.15; d[i] = v; }
    const wind = ac.createBufferSource();
    wind.buffer = buf; wind.loop = true;
    const wf = ac.createBiquadFilter();
    wf.type = 'lowpass'; wf.frequency.value = 420;
    const wLfo = ac.createOscillator(); wLfo.frequency.value = 0.07;
    const wLfoG = ac.createGain(); wLfoG.gain.value = 190;
    wLfo.connect(wLfoG); wLfoG.connect(wf.frequency);
    const wg = ac.createGain(); wg.gain.value = 0.14;
    wind.connect(wf); wf.connect(wg); wg.connect(amb);
    wind.start(); wLfo.start();
    // dread drone: two detuned saws, dark lowpass that opens with intensity
    const df = ac.createBiquadFilter();
    df.type = 'lowpass'; df.frequency.value = 90; df.Q.value = 2;
    this.droneFilter = df;
    const dg = ac.createGain(); dg.gain.value = 0.055;
    for (const f of [54, 55.7]) {
      const o = ac.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = f;
      o.connect(df); o.start();
    }
    df.connect(dg); dg.connect(amb);
  }

  // called every frame with sim context; drives moans + heartbeat + drone
  update(dt: number, horde: number, siren: boolean) {
    if (!this.ac || this.ac.state !== 'running' || !this.master) {
      // keep trying, on the Jukebox's throttle: a rig that couldn't start audio
      // at construction may be able to a second later, and nothing else here
      // will ever ask again on a source that has no gestures coming
      const now = performance.now();
      if (now >= this.nextArm) { this.nextArm = now + 1000; this.ensure(); }
      return;
    }
    this.intensity = Math.min(1, horde / 55) + (siren ? 0.35 : 0);
    if (this.droneFilter) this.droneFilter.frequency.value = 90 + this.intensity * 220;

    this.moanTimer -= dt;
    if (this.moanTimer <= 0) {
      this.moanTimer = 14 - this.intensity * 9 + Math.random() * 8;
      if (!this.playSample('moan', 0.08 + this.intensity * 0.12, 0.15)) {
        const f = 130 + Math.random() * 60;
        this.blip('sine', f, f * 0.62, 1.4 + Math.random(), 0.05 + this.intensity * 0.05,
          { kind: 'bandpass', freq: 300, q: 2 });
      }
    }
    if (siren) {
      this.heartTimer -= dt;
      if (this.heartTimer <= 0) {
        this.heartTimer = 0.86;
        this.blip('sine', 58, 40, 0.16, 0.30);
        setTimeout(() => { if (this.ac?.state === 'running') this.blip('sine', 52, 38, 0.13, 0.22); }, 190);
      }
    }
  }

  // ---------- one-shots (g = distance attenuation 0..1) ----------

  hit(weapon: Weapon, g: number) {
    if (g < 0.05 || !this.ok('hit', 60)) return;
    if (this.playSample(`hit-${weapon}`, 0.5 * g)) return;
    if (weapon === 'machete') {
      this.noise(0.11, 0.35 * g, { kind: 'highpass', freq: 2600 });
      this.blip('triangle', 2200, 900, 0.09, 0.10 * g);
    } else if (weapon === 'bat') {
      this.noise(0.09, 0.4 * g, { kind: 'lowpass', freq: 700 });
      this.blip('sine', 180, 70, 0.12, 0.28 * g);
    } else {
      this.noise(0.07, 0.3 * g, { kind: 'bandpass', freq: 1100, q: 1.4 });
    }
  }

  bite(g: number) {
    if (g < 0.05 || !this.ok('bite', 90)) return;
    if (this.playSample('bite', 0.45 * g)) return;
    this.noise(0.13, 0.30 * g, { kind: 'lowpass', freq: 500 });
    this.blip('sawtooth', 260, 90, 0.13, 0.07 * g, { kind: 'lowpass', freq: 600 });
  }

  thud(g: number) {
    if (!this.ok('thud', 120)) return;
    if (this.playSample('thud', 0.5 * g)) return;
    this.blip('sine', 120, 38, 0.3, 0.4 * g);
    this.noise(0.16, 0.2 * g, { kind: 'lowpass', freq: 300 });
  }

  squelch(g: number) {
    if (g < 0.05 || !this.ok('squelch', 100)) return;
    if (this.playSample('squelch', 0.4 * g)) return;
    this.noise(0.17, 0.28 * g, { kind: 'lowpass', freq: 420, q: 2 });
    this.blip('sine', 300, 60, 0.15, 0.10 * g);
  }

  sting() {
    if (!this.ok('sting', 400)) return;
    if (this.playSample('sting', 0.55, 0.03)) return;
    this.blip('sine', 160, 34, 1.1, 0.5);
    this.noise(0.8, 0.16, { kind: 'lowpass', freq: 240 }, 'swell');
  }

  rise() {
    if (!this.ok('rise', 400)) return;
    if (this.playSample('rise', 0.4)) return;
    this.noise(0.8, 0.2, { kind: 'bandpass', freq: 500, q: 1.6 }, 'swell');
    this.blip('sawtooth', 60, 170, 0.9, 0.12, { kind: 'lowpass', freq: 500 });
  }

  siren() {
    if (!this.ok('siren', 3000) || !this.ac) return;
    if (this.playSample('siren', 0.5, 0.02)) return;
    const ac = this.ac, t = ac.currentTime;
    for (const det of [0, 3]) {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(430 + det, t);
      for (let i = 0; i < 4; i++) {
        o.frequency.linearRampToValueAtTime(760 + det, t + i * 1.7 + 0.9);
        o.frequency.linearRampToValueAtTime(430 + det, t + i * 1.7 + 1.7);
      }
      const fl = ac.createBiquadFilter();
      fl.type = 'lowpass'; fl.frequency.value = 1400;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.14, t + 0.4);
      g.gain.setValueAtTime(0.14, t + 5.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 6.8);
      o.connect(fl); fl.connect(g); g.connect(this.master!);
      o.start(t); o.stop(t + 7);
    }
  }

  powerDown() {
    if (!this.ok('power', 500)) return;
    if (this.playSample('power-down', 0.45, 0.03)) return;
    this.blip('sawtooth', 130, 24, 0.9, 0.22, { kind: 'lowpass', freq: 400 });
  }

  whistle() {
    if (!this.ok('whistle', 500)) return;
    if (this.playSample('whistle', 0.3)) return;
    this.blip('sine', 1350, 420, 1.1, 0.10);
  }

  gong() {
    if (!this.ok('gong', 300)) return;
    if (this.playSample('gong', 0.5, 0.02)) return;
    this.blip('sine', 196, 190, 1.6, 0.30);
    this.blip('sine', 98, 96, 1.9, 0.22);
  }
}
