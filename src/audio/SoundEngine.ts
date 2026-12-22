/**
 * Zero-asset procedural Web Audio API sound effects engine for Korvatunturi Clash.
 * Synthesizes crisp puck hits, booming slap shots, metallic goalposts, skate scrapes,
 * referee whistles, Lapland brass goal horns, crowd cheers, and magical spell chimes.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private crowdBuffer: AudioBuffer | null = null;
  private ambience: {
    murmur: GainNode;
    roar: GainNode;
    roarTone: BiquadFilterNode;
    glide: GainNode;
    glidePan: StereoPannerNode | null;
  } | null = null;
  private readonly lastPlayMs = new Map<string, number>();
  private volume = 0.92;
  public muted = false;

  constructor() {
    try {
      const savedMute = localStorage.getItem('kc_muted');
      if (savedMute === '1') this.muted = true;
    } catch {
      // Ignore storage access errors
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden && this.ctx.state === 'running') {
          void this.ctx.suspend();
        } else if (!document.hidden && !this.muted && this.ctx.state === 'suspended') {
          void this.ctx.resume();
        }
      });
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem('kc_muted', muted ? '1' : '0');
    } catch {
      // Ignore storage access errors
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, now, 0.015);
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain && !this.muted) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.volume, now, 0.02);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-12, this.ctx.currentTime);
      compressor.knee.setValueAtTime(18, this.ctx.currentTime);
      compressor.ratio.setValueAtTime(4, this.ctx.currentTime);
      compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
      compressor.release.setValueAtTime(0.14, this.ctx.currentTime);
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      this.masterGain.connect(compressor).connect(this.ctx.destination);
      this.createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private outputNode(ctx: AudioContext, pan = 0): AudioNode {
    const dest = this.masterGain ?? ctx.destination;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
      p.connect(dest);
      return p;
    }
    return dest;
  }

  private allowPlay(key: string, cooldownMs: number): boolean {
    const now = performance.now();
    const prev = this.lastPlayMs.get(key) ?? 0;
    if (now - prev < cooldownMs) return false;
    this.lastPlayMs.set(key, now);
    return true;
  }

  public playGoalieSave(pan = 0): void {
    if (!this.allowPlay('save', 90)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const jitter = 0.94 + Math.random() * 0.12;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(195 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(68 * jitter, now + 0.11);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain).connect(this.outputNode(ctx, pan));
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public unlock(): void {
    this.ensureContext();
  }

  private createNoiseBuffer(): void {
    if (!this.ctx) return;
    const length = this.ctx.sampleRate * 1.5;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  /** Many blurred voices talking at once, as a seamless loop. */
  private getCrowdBuffer(ctx: AudioContext): AudioBuffer {
    if (this.crowdBuffer) return this.crowdBuffer;
    const rate = 22050;
    const fade = rate * 0.5;
    const length = rate * 5;
    const mix = new Float32Array(length + fade);
    for (let v = 0; v < 18; v++) {
      const pitch = 105 + Math.random() * 190;
      const syllables = 2.4 + Math.random() * 2.6;
      const drift = Math.random() * 6.28;
      let phase = Math.random();
      let soft = 0;
      for (let i = 0; i < mix.length; i++) {
        const t = i / rate;
        phase += (pitch * (1 + 0.09 * Math.sin(t * 2.1 + drift))) / rate;
        phase -= Math.floor(phase);
        const talk = Math.max(0, Math.sin(t * syllables * 6.28 + drift + Math.sin(t * 1.7 + v)));
        // Buzz plus breath, softened the way distance does
        soft += ((phase * 2 - 1) * 0.7 + (Math.random() * 2 - 1) * 0.6 - soft) * 0.24;
        mix[i] += soft * talk * talk;
      }
    }
    const buffer = ctx.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const w = i < fade ? i / fade : 1;
      data[i] = (mix[i] * Math.sqrt(w) + (i < fade ? mix[length + i] * Math.sqrt(1 - w) : 0)) * 0.16;
    }
    this.crowdBuffer = buffer;
    return buffer;
  }

  /**
   * Continuous background: the stands and the controlled skater's blades.
   * `level` fades everything (0 = silent), `crowd` and `glide` are 0..1.
   */
  public setAmbience(level: number, crowd: number, glide: number, pan: number): void {
    // Never starts audio by itself: browsers only allow that after a click
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (!this.ambience) {
      if (level <= 0) return;
      this.ambience = this.createAmbience(ctx, this.masterGain, this.noiseBuffer);
    }
    const now = ctx.currentTime;
    const a = this.ambience;
    a.murmur.gain.setTargetAtTime(level * (0.06 + crowd * 0.14), now, 0.35);
    a.roar.gain.setTargetAtTime(level * crowd * crowd * 0.34, now, 0.22);
    a.roarTone.frequency.setTargetAtTime(760 + crowd * 620, now, 0.3);
    a.glide.gain.setTargetAtTime(level * glide * glide * 0.014, now, 0.09);
    a.glidePan?.pan.setTargetAtTime(Math.max(-0.6, Math.min(0.6, pan)), now, 0.15);
  }

  private createAmbience(ctx: AudioContext, out: AudioNode, noise: AudioBuffer): NonNullable<SoundEngine['ambience']> {
    const loop = (buffer: AudioBuffer, rate: number, target: AudioNode): void => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.playbackRate.value = rate;
      src.connect(target);
      src.start(0, Math.random() * buffer.duration);
    };
    const channel = (type: BiquadFilterType, freq: number, q: number): [BiquadFilterNode, GainNode] => {
      const tone = ctx.createBiquadFilter();
      tone.type = type;
      tone.frequency.value = freq;
      tone.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      tone.connect(gain);
      return [tone, gain];
    };
    const voices = this.getCrowdBuffer(ctx);
    const [murmurTone, murmur] = channel('lowpass', 820, 0.4);
    // Two speeds of the same loop, so the repeat is never heard
    loop(voices, 0.94, murmurTone);
    loop(voices, 1.09, murmurTone);
    murmur.connect(out);
    const [roarTone, roar] = channel('bandpass', 900, 0.5);
    loop(voices, 1.42, roarTone);
    loop(voices, 1.77, roarTone);
    roar.connect(out);
    const [glideTone, glide] = channel('bandpass', 3400, 0.8);
    loop(noise, 0.8, glideTone);
    const glidePan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (glidePan) glide.connect(glidePan).connect(out);
    else glide.connect(out);
    return { murmur, roar, roarTone, glide, glidePan };
  }

  /** One burst of filtered noise. */
  private burst(
    ctx: AudioContext,
    out: AudioNode,
    at: number,
    type: BiquadFilterType,
    fromHz: number,
    toHz: number,
    peak: number,
    duration: number,
    q = 0.8
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const tone = ctx.createBiquadFilter();
    tone.type = type;
    tone.Q.value = q;
    tone.frequency.setValueAtTime(fromHz, at);
    tone.frequency.exponentialRampToValueAtTime(toHz, at + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, at);
    g.gain.exponentialRampToValueAtTime(0.0008, at + duration);
    src.connect(tone).connect(g).connect(out);
    src.start(at, Math.random());
    src.stop(at + duration + 0.02);
  }

  /** One push of a skate blade: a short crunch that rises as the edge lets go. */
  public playStride(strength: number, pan = 0): void {
    if (!this.allowPlay('stride', 45)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const pitch = 0.85 + Math.random() * 0.3;
    this.burst(ctx, this.outputNode(ctx, pan), ctx.currentTime, 'bandpass', 1500 * pitch, 4300 * pitch, 0.3 * strength, 0.15, 1.1);
  }

  /** Voices swelling and dying away. */
  private crowdSwell(duration: number, peak: number, attack: number, fromHz: number, toHz: number, rate: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.getCrowdBuffer(ctx);
    src.loop = true;
    src.playbackRate.setValueAtTime(rate, now);
    src.playbackRate.linearRampToValueAtTime(rate * (toHz < fromHz ? 0.8 : 1.12), now + duration);
    const tone = ctx.createBiquadFilter();
    tone.type = 'bandpass';
    tone.Q.value = 0.7;
    tone.frequency.setValueAtTime(fromHz, now);
    tone.frequency.linearRampToValueAtTime(toHz, now + duration * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + attack);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(tone).connect(g).connect(this.outputNode(ctx));
    src.start(now, Math.random() * 4);
    src.stop(now + duration + 0.05);
  }

  /** A near miss. */
  public playCrowdOoh(): void {
    if (this.allowPlay('ooh', 900)) this.crowdSwell(1.1, 0.75, 0.09, 560, 380, 1.15);
  }

  /** The wrong team scored. */
  public playCrowdGroan(): void {
    if (this.allowPlay('groan', 1500)) this.crowdSwell(2.1, 0.85, 0.2, 520, 260, 0.95);
  }

  /** Stomp, stomp, clap: the home stands trying to lift their team. */
  public playStompClap(): void {
    if (!this.allowPlay('stompclap', 18000)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const out = this.outputNode(ctx);
    for (let bar = 0; bar < 4; bar++) {
      const t = ctx.currentTime + 0.05 + bar * 1.16;
      const loud = 0.6 + bar * 0.13;
      for (const beat of [0, 0.29]) {
        for (let i = 0; i < 3; i++) {
          this.burst(ctx, out, t + beat + Math.random() * 0.03, 'lowpass', 240, 80, 0.75 * loud, 0.16);
        }
      }
      for (let i = 0; i < 5; i++) {
        this.burst(ctx, out, t + 0.58 + Math.random() * 0.045, 'bandpass', 1300 + Math.random() * 900, 1000, 0.24 * loud, 0.09, 1.4);
      }
    }
  }

  public playPass(charge = 0, pan = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const c = Math.max(0, Math.min(1, charge));
    const out = this.outputNode(ctx, pan);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = c > 0.45 ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(340 + c * 240, now);
    osc.frequency.exponentialRampToValueAtTime(110 + c * 35, now + 0.065 + c * 0.02);
    gain.gain.setValueAtTime(0.18 + c * 0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07 + c * 0.025);
    osc.connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + 0.1);

    // Crisp tape-whip crack on charged bullet passes
    if (c > 0.15 && this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600 + c * 1100, now);
      filter.Q.setValueAtTime(1.4, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.12 * c, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      noise.connect(filter).connect(ng).connect(out);
      noise.start(now);
      noise.stop(now + 0.075);
    }
  }

  public playShot(isSlapShot: boolean, pan = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const out = this.outputNode(ctx, pan);

    // Punchy wood slap + low boom
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = isSlapShot ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isSlapShot ? 210 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + (isSlapShot ? 0.16 : 0.09));
    g.gain.setValueAtTime(isSlapShot ? 0.28 : 0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isSlapShot ? 0.18 : 0.1));
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.19);

    // Crisp noise crack
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = isSlapShot ? 1400 : 2100;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(isSlapShot ? 0.26 : 0.12, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    noise.connect(filter).connect(ng).connect(this.outputNode(ctx));
    noise.start(now);
    noise.stop(now + 0.1);
  }

  public playTrickShot(pan = 0): void {
    if (!this.allowPlay('trickshot', 140)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.outputNode(ctx, pan);

    // Bright ascending swoosh + crisp sparkle chime layered over the shot crack
    const freqs = [520, 780, 1040];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.042;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx === 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.28, t + 0.13);
      g.gain.setValueAtTime(0.095, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  public playPostPing(pan = 0): void {
    if (!this.allowPlay('post', 90)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.outputNode(ctx, pan);
    const jitter = 0.97 + Math.random() * 0.06;
    for (const freq of [1320 * jitter, 2180 * jitter]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + 0.44);
    }
  }

  public playBoardHit(intensity = 0.7, pan = 0, glass = false): void {
    if (!this.allowPlay('board', 70)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);
    g.gain.setValueAtTime(Math.min(0.32, 0.12 + intensity * 0.2), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    const out = this.outputNode(ctx, pan);
    osc.connect(g).connect(out);
    osc.start(now);
    osc.stop(now + 0.16);
    this.burst(ctx, out, now, 'bandpass', 1500, 700, 0.05 + intensity * 0.14, 0.06, 0.9);
    if (glass) this.rattleGlass(ctx, out, now, intensity);
  }

  private rattleGlass(ctx: AudioContext, out: AudioNode, at: number, strength: number): void {
    for (let i = 0; i < 4; i++) {
      this.burst(ctx, out, at + 0.015 + i * 0.038, 'bandpass', 2500 - i * 160, 2100, (0.09 * strength) / (1 + i * 0.7), 0.07, 5);
    }
  }

  public playBodyCheck(pan = 0, strength = 0.75, boards = false): void {
    if (!this.allowPlay('check', 80)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const out = this.outputNode(ctx, pan);
    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(112, now);
    thump.frequency.exponentialRampToValueAtTime(36, now + 0.14);
    tg.gain.setValueAtTime(0.18 + strength * 0.2, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thump.connect(tg).connect(out);
    thump.start(now);
    thump.stop(now + 0.17);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 620;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14 + strength * 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    // Pads slapping together
    this.burst(ctx, out, now, 'bandpass', 1100, 500, 0.05 + strength * 0.12, 0.07);
    if (boards) this.rattleGlass(ctx, out, now, 0.6 + strength * 0.6);
    noise.connect(filter).connect(g).connect(out);
    noise.start(now);
    noise.stop(now + 0.2);
  }

  public playIceScrape(pan = 0, strength = 1): void {
    if (!this.allowPlay('scrape', 150)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const out = this.outputNode(ctx, pan);
    this.burst(ctx, out, ctx.currentTime, 'bandpass', 4600, 1700, 0.13 * strength, 0.3, 0.7);
  }

  public playWhistle(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const g = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(2880, now);
    lfo.frequency.value = 34; // realistic referee pea-whistle trill
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain).connect(osc.frequency);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.03);
    g.gain.setValueAtTime(0.14, now + 0.36);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    osc.connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.5);
    lfo.stop(now + 0.5);
  }

  public playGoalHorn(homeGoal = true): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Deep detuned outdoor Lapland stadium brass chord with soft arena echo tail!
    const delay = ctx.createDelay(0.6);
    delay.delayTime.value = 0.24;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const echoGain = ctx.createGain();
    echoGain.gain.value = 0.34;
    const dryOut = ctx.createGain();
    dryOut.gain.value = homeGoal ? 1 : 0.5;
    dryOut.connect(this.outputNode(ctx));
    delay.connect(fb).connect(delay);
    delay.connect(echoGain).connect(dryOut);

    const freqs = [110, 138.6, 164.8];
    for (const f of freqs) {
      for (const detune of [-7, 7]) {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        osc.detune.value = detune;
        filter.type = 'lowpass';
        filter.frequency.value = 560;
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.062, now + 0.08);
        g.gain.setValueAtTime(0.062, now + 1.15);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.55);
        osc.connect(filter).connect(g);
        g.connect(dryOut);
        g.connect(delay);
        osc.start(now);
        osc.stop(now + 1.6);
      }
    }
    if (homeGoal) this.playCrowdCheer(3.4);
    else this.playCrowdGroan();
  }

  public playCrowdCheer(duration = 1.2): void {
    if (this.allowPlay('crowd', 650)) this.crowdSwell(duration + 0.4, Math.min(1.25, 0.65 + duration * 0.2), 0.16, 780, 1250, 1.45);
  }

  public playSkillCast(pitch = 520): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.65, now + 0.24);
    g.gain.setValueAtTime(0.15, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playSteamBurst(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.45);
    filter.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    noise.connect(filter).connect(g).connect(this.outputNode(ctx));
    noise.start(now);
    noise.stop(now + 0.52);
  }

  public playBlinkShimmer(): void {
    if (!this.allowPlay('shimmer', 90)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [660, 990, 1480];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const t0 = now + i * 0.03;
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.exponentialRampToValueAtTime(f * 1.85, t0 + 0.18);
      g.gain.setValueAtTime(0.1, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
      osc.connect(g).connect(this.outputNode(ctx));
      osc.start(t0);
      osc.stop(t0 + 0.24);
    });
  }

  public playJingleChime(): void {
    if (!this.allowPlay('jingle', 110)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [1568, 1976, 2349, 2637];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + i * 0.035;
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.11, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.36);
      osc.connect(g).connect(this.outputNode(ctx));
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
  }

  public playLassoWhip(): void {
    if (!this.allowPlay('lasso', 110)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.12);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.22);
    g.gain.setValueAtTime(0.13, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playSlimeSplat(): void {
    if (!this.allowPlay('slime', 90)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(82, now + 0.16);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.26);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 640;
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(filter).connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playBelch(): void {
    if (!this.allowPlay('belch', 180)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoG = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(56, now + 0.52);
    lfo.frequency.value = 24;
    lfoG.gain.value = 28;
    lfo.connect(lfoG).connect(osc.frequency);
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    osc.connect(filter).connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.58);
    lfo.stop(now + 0.58);
  }

  public playFireworkPop(): void {
    if (!this.allowPlay('firework', 90)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    noise.connect(filter).connect(g).connect(this.outputNode(ctx));
    noise.start(now);
    noise.stop(now + 0.34);

    // Sparkling crackle overtones
    [1380, 1920, 2540].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = 'sine';
      const t0 = now + 0.04 + idx * 0.045;
      osc.frequency.setValueAtTime(f, t0);
      og.gain.setValueAtTime(0.09, t0);
      og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
      osc.connect(og).connect(this.outputNode(ctx));
      osc.start(t0);
      osc.stop(t0 + 0.18);
    });
  }

  public playQuakeBoom(): void {
    if (!this.allowPlay('quake', 180)) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.65);
    g.gain.setValueAtTime(0.34, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    osc.connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.75);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 360;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.28, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    noise.connect(filter).connect(ng).connect(this.outputNode(ctx));
    noise.start(now);
    noise.stop(now + 0.64);
  }

  public playHornBlast(): void {
    if (!this.allowPlay('horn', 220)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const f of [146.8, 220, 293.6]) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      filter.type = 'lowpass';
      filter.frequency.value = 720;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.08);
      g.gain.setValueAtTime(0.11, now + 0.55);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      osc.connect(filter).connect(g).connect(this.outputNode(ctx));
      osc.start(now);
      osc.stop(now + 1.0);
    }
  }

  public playCoachSpell(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [330, 440, 554.37, 659.25];
    notes.forEach((n, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.065;
      osc.frequency.setValueAtTime(n, t0);
      g.gain.setValueAtTime(0.14, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.38);
      osc.connect(g).connect(this.outputNode(ctx));
      osc.start(t0);
      osc.stop(t0 + 0.4);
    });
  }

  public playKickerLaunch(
    kind: 'wood_ramp' | 'aurora_ridge' | 'spring_pad' | 'geyser',
    intensity = 1.0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gainScale = Math.min(1.2, Math.max(0.25, intensity));

    if (kind === 'spring_pad') {
      // Comic coiled-spring boing!
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.36);
      lfo.frequency.value = 18;
      lfoGain.gain.value = 45;
      lfo.connect(lfoGain).connect(osc.frequency);
      g.gain.setValueAtTime(0.18 * gainScale, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(g).connect(this.outputNode(ctx));
      lfo.start(now);
      osc.start(now);
      lfo.stop(now + 0.4);
      osc.stop(now + 0.42);
      return;
    }

    if (kind === 'aurora_ridge') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.24);
      g.gain.setValueAtTime(0.12 * gainScale, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(g).connect(this.outputNode(ctx));
      osc.start(now);
      osc.stop(now + 0.3);
      return;
    }

    // Sauna wood ramp thump or geyser steam pop
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = kind === 'geyser' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'geyser' ? 95 : 130, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'geyser' ? 280 : 220, now + 0.18);
    g.gain.setValueAtTime(0.13 * gainScale, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playBumperHit(
    kind: 'timber' | 'prism' | 'bell' | 'boulder',
    intensity = 1.0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const amp = Math.min(1.2, Math.max(0.2, intensity));

    if (kind === 'bell') {
      // Bright brass sleigh-bell dual harmonic chime
      [987.77, 1480.0].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime((i === 0 ? 0.16 : 0.09) * amp, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.connect(g).connect(this.outputNode(ctx));
        osc.start(now);
        osc.stop(now + 0.44);
      });
      return;
    }

    if (kind === 'prism') {
      // Shimmering aurora crystal ping
      [784.0, 1174.66].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + 0.18);
        g.gain.setValueAtTime((i === 0 ? 0.14 : 0.08) * amp, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.connect(g).connect(this.outputNode(ctx));
        osc.start(now);
        osc.stop(now + 0.3);
      });
      return;
    }

    // Timber shield knock or heavy moss-rock thud
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const baseFreq = kind === 'boulder' ? 88 : 165;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.42, now + 0.14);
    g.gain.setValueAtTime(0.18 * amp, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g).connect(this.outputNode(ctx));
    osc.start(now);
    osc.stop(now + 0.18);
  }
}
