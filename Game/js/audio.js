// All sound is synthesised: night ambience, footsteps, engines, sirens and
// a small score (oud-like plucks over a drone, hand-drum pattern in a chase).
import { clamp } from './util.js';

const HIJAZ = [146.83, 155.56, 185.0, 196.0, 220.0, 233.08, 261.63, 293.66, 311.13];

export class GameAudio {
  constructor() { this.ctx = null; this.on = false; this.level = 0; this.volume = 0.8; this.lx = 0; this.lz = 0; this.lyaw = 0; }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(c.destination);
    // a short feedback echo gives the plucks some air
    this.echo = c.createDelay(1); this.echo.delayTime.value = 0.31;
    const fb = c.createGain(); fb.gain.value = 0.34; const damp = c.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 1800;
    this.echo.connect(damp); damp.connect(fb); fb.connect(this.echo); damp.connect(this.master);

    const sr = c.sampleRate;
    this.noiseBuf = c.createBuffer(1, sr * 2, sr);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    // ambience: wind, crickets, stream, fire
    this.wind = this._loop(this.noiseBuf, 'bandpass', 320, 0.5, 0.05);
    this.stream = this._loop(this.noiseBuf, 'bandpass', 1500, 0.6, 0);
    this.fire = this._loop(this.noiseBuf, 'bandpass', 900, 1.2, 0);
    const cb = c.createBuffer(1, sr * 3, sr), cd = cb.getChannelData(0);
    for (let k = 0; k < 14; k++) {
      const t0 = Math.random() * 2.6, f = 4100 + Math.random() * 900, pulses = 3 + Math.floor(Math.random() * 3);
      for (let p = 0; p < pulses; p++) {
        const s0 = Math.floor((t0 + p * 0.055) * sr), n = Math.floor(0.03 * sr);
        for (let i = 0; i < n && s0 + i < cd.length; i++) cd[s0 + i] += Math.sin((i / sr) * f * 6.283) * Math.sin((i / n) * Math.PI) * 0.35;
      }
    }
    this.crickets = this._loop(cb, 'highpass', 2500, 0.7, 0.05);

    // engines and sirens for the two road patrols, rotor for the helicopter
    this.cars = [0, 1].map(() => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 52;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260;
      const g = c.createGain(); g.gain.value = 0; const pan = c.createStereoPanner();
      o.connect(f); f.connect(g); g.connect(pan); pan.connect(this.master); o.start();
      const s = c.createOscillator(); s.type = 'triangle'; s.frequency.value = 700;
      const l = c.createOscillator(); l.frequency.value = 0.65; const lg = c.createGain(); lg.gain.value = 170; l.connect(lg); lg.connect(s.frequency); l.start();
      const sg = c.createGain(); sg.gain.value = 0; s.connect(sg); sg.connect(pan); s.start();
      return { o, g, pan, sg };
    });
    {
      const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 210;
      const chop = c.createGain(); chop.gain.value = 0.5;
      const l = c.createOscillator(); l.type = 'sawtooth'; l.frequency.value = 13; const lg = c.createGain(); lg.gain.value = 0.5; l.connect(lg); lg.connect(chop.gain); l.start();
      const g = c.createGain(); g.gain.value = 0; const pan = c.createStereoPanner();
      src.connect(f); f.connect(chop); chop.connect(g); g.connect(pan); pan.connect(this.master); src.start();
      this.heli = { g, pan };
    }

    // score
    this.pluck = HIJAZ.map((f) => this._string(f));
    this.drone = c.createGain(); this.drone.gain.value = 0.0;
    const df = c.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 230; df.Q.value = 2;
    for (const [f, det] of [[73.42, -4], [73.42, 5], [110, 0]]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det; o.connect(df); o.start(); }
    df.connect(this.drone); this.drone.connect(this.master);
    this.droneFilter = df;
    this.heart = 0;
    this.beat = 0; this.nextT = c.currentTime + 0.2; this.phraseIn = 6; this.note = 0;
    this.timer = setInterval(() => this._schedule(), 70);
    this.on = true;
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }
  suspend(flag) { if (!this.ctx) return; if (flag) this.ctx.suspend(); else this.ctx.resume(); }

  _loop(buf, type, freq, q, gain) {
    const c = this.ctx, src = c.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(this.master); src.start();
    return { g, f };
  }
  // Karplus-Strong plucked string rendered to a buffer.
  _string(freq) {
    const c = this.ctx, sr = c.sampleRate, len = Math.floor(sr * 1.8), buf = c.createBuffer(1, len, sr), d = buf.getChannelData(0);
    const n = Math.round(sr / freq), line = new Float32Array(n);
    for (let i = 0; i < n; i++) line[i] = (Math.random() * 2 - 1) * (i < n * 0.5 ? 1 : 0.6);
    let idx = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const cur = line[idx]; const out = (cur + prev) * 0.4985; line[idx] = out; prev = cur; idx = (idx + 1) % n;
      d[i] = out * Math.min(1, i / 40);
    }
    return buf;
  }
  _play(buf, t, gain, rate = 1, echo = 0.5) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
    const g = c.createGain(); g.gain.value = gain; s.connect(g); g.connect(this.master);
    if (echo > 0) { const e = c.createGain(); e.gain.value = echo; g.connect(e); e.connect(this.echo); }
    s.start(t);
  }
  _noise(t, dur, type, freq, q, gain, freqEnd) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 1.5, dur + 0.05);
  }
  _tone(t, dur, type, f0, f1, gain) {
    const c = this.ctx, o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }

  _schedule() {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const step = 60 / 116 / 2; // eighth notes
    while (this.nextT < c.currentTime + 0.18) {
      const t = this.nextT, b = this.beat % 8;
      if (this.level === 2) {
        // hand-drum pattern: dum tek - tek dum - tek -
        if (b === 0 || b === 4) this._tone(t, 0.22, 'sine', 120, 48, 0.5);
        if (b === 1 || b === 3 || b === 6) this._noise(t, 0.05, 'bandpass', 2600, 1.5, 0.22);
        if (b === 7 && this.beat % 16 === 15) this._noise(t, 0.04, 'bandpass', 3400, 2, 0.16);
        const riff = [0, 1, 0, 4, 0, 1, 2, 1][b];
        this._play(this.pluck[riff], t, 0.2, 1, 0.2);
        if (b === 0) this._play(this.pluck[0], t, 0.26, 0.5, 0.1);
      } else if (this.level === 1) {
        if (b === 0) this._tone(t, 0.3, 'sine', 70, 42, 0.32);
        if (b === 0 && this.beat % 16 === 0) this._play(this.pluck[1], t, 0.12, 0.5, 0.7);
      } else {
        this.phraseIn -= 1;
        if (this.phraseIn <= 0) {
          // a short wandering phrase in the Hijaz mode
          let n = this.note, when = t;
          const count = 3 + Math.floor(Math.random() * 4);
          for (let i = 0; i < count; i++) {
            n = clamp(n + Math.floor(Math.random() * 5) - 2, 0, HIJAZ.length - 1);
            this._play(this.pluck[n], when, 0.11 + Math.random() * 0.05, 1, 0.8);
            when += step * (Math.random() < 0.3 ? 1 : 2);
          }
          this._play(this.pluck[0], when, 0.12, 0.5, 0.8);
          this.note = n; this.phraseIn = 26 + Math.floor(Math.random() * 30);
        }
      }
      this.beat++; this.nextT += step;
    }
  }

  // listener position for panning and distance
  listen(x, z, yaw) { this.lx = x; this.lz = z; this.lyaw = yaw; }
  _place(x, z, maxD) {
    const dx = x - this.lx, dz = z - this.lz, d = Math.hypot(dx, dz);
    const rel = Math.atan2(dx, dz) - this.lyaw;
    return { gain: clamp(1 - d / maxD, 0, 1) ** 2, pan: clamp(-Math.sin(rel), -1, 1) * Math.min(1, d / 6) };
  }

  // Called every frame with the state of the world.
  update(dt, s) {
    if (!this.on) return;
    const c = this.ctx, t = c.currentTime;
    this.level = s.level;
    const set = (param, v, tc = 0.25) => param.setTargetAtTime(v, t, tc);
    set(this.drone.gain, s.level === 2 ? 0.1 : s.level === 1 ? 0.075 : 0.035, 0.6);
    set(this.droneFilter.frequency, s.level === 2 ? 520 : 230 + s.detect * 200, 0.5);
    set(this.crickets.g.gain, s.level === 2 ? 0.012 : 0.05, 0.8);
    set(this.wind.g.gain, 0.04 + s.height * 0.05);
    set(this.stream.g.gain, s.water * 0.06);
    set(this.fire.g.gain, s.fire * 0.09 * (0.6 + Math.random() * 0.8), 0.05);
    s.cars.forEach((v, i) => {
      const ch = this.cars[i]; if (!ch) return;
      const p = this._place(v.x, v.z, 120);
      set(ch.g.gain, p.gain * 0.16); set(ch.pan.pan, p.pan);
      set(ch.o.frequency, 42 + Math.abs(v.vel) * 3.2);
      set(ch.sg.gain, v.flash ? this._place(v.x, v.z, 260).gain * 0.05 : 0);
    });
    if (s.heli) { const p = this._place(s.heli.x, s.heli.z, 330); set(this.heli.g.gain, p.gain * 0.5); set(this.heli.pan.pan, p.pan); }
    else set(this.heli.g.gain, 0, 0.8);
    // heartbeat while someone is close to spotting you
    if (s.detect > 0.25 && s.level < 2) {
      this.heart -= dt;
      if (this.heart <= 0) { this._tone(t, 0.14, 'sine', 62, 40, 0.3 * s.detect); this._tone(t + 0.16, 0.12, 'sine', 56, 38, 0.2 * s.detect); this.heart = 1.05 - s.detect * 0.45; }
    }
  }

  step(kind, loud) {
    if (!this.on) return; const t = this.ctx.currentTime, g = 0.05 + loud * 0.16;
    if (kind === 'water') { this._noise(t, 0.2, 'lowpass', 1500, 0.5, g * 1.3, 500); }
    else if (kind === 'bush') { this._noise(t, 0.16, 'highpass', 2600, 0.4, g * 0.6); this._noise(t, 0.06, 'bandpass', 600, 0.8, g * 0.6); }
    else if (kind === 'hard') { this._noise(t, 0.05, 'bandpass', 1300, 2.5, g * 1.1); }
    else if (kind === 'jump') { this._noise(t, 0.12, 'bandpass', 500, 0.7, g); }
    else { this._noise(t, 0.075, 'bandpass', 640 + Math.random() * 260, 0.9, g); this._noise(t + 0.012, 0.05, 'highpass', 3200, 0.5, g * 0.22); }
  }
  whoosh() { if (this.on) this._noise(this.ctx.currentTime, 0.2, 'bandpass', 700, 1.2, 0.12, 2600); }
  clack(dist) {
    if (!this.on) return; const t = this.ctx.currentTime, g = 0.3 / (1 + dist / 10);
    this._tone(t, 0.05, 'triangle', 1900, 1400, g); this._tone(t + 0.07, 0.04, 'triangle', 2500, 1800, g * 0.6); this._noise(t, 0.06, 'highpass', 2000, 0.6, g * 0.5);
  }
  radio() {
    if (!this.on) return; const t = this.ctx.currentTime;
    this._noise(t, 0.09, 'bandpass', 2200, 2, 0.07); this._tone(t + 0.1, 0.07, 'square', 1250, 0, 0.025);
  }
  sting() {
    if (!this.on) return; const t = this.ctx.currentTime;
    this._tone(t, 0.9, 'sine', 95, 36, 0.6);
    for (const f of [146.83, 155.56, 220]) this._tone(t, 1.3, 'sawtooth', f, f * 0.985, 0.07);
    this._noise(t, 0.5, 'lowpass', 900, 0.5, 0.18, 200);
  }
  win() {
    if (!this.on) return; const t = this.ctx.currentTime;
    [0, 2, 4, 7, 4, 7].forEach((n, i) => this._play(this.pluck[n], t + i * 0.19, 0.3, 1, 0.8));
    this._play(this.pluck[0], t + 1.25, 0.34, 0.5, 0.9);
  }
  lose() {
    if (!this.on) return; const t = this.ctx.currentTime;
    [5, 4, 1, 0].forEach((n, i) => this._play(this.pluck[n], t + i * 0.3, 0.28, 1, 0.8));
    this._tone(t + 1.1, 1.2, 'sine', 80, 34, 0.5);
  }
  click() { if (this.on) this._tone(this.ctx.currentTime, 0.04, 'triangle', 900, 600, 0.06); }
}
