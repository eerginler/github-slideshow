import { KN, clamp, smoothstep } from '../physics/math';
import type { Yacht } from '../physics/boat';

/** All sound is synthesised: wind in the rig, water along the hull, flogging sails, engine, winch, boom. */
export class Audio {
  private c: AudioContext | null = null; private out!: GainNode; private n: Record<string, { g: GainNode; f?: BiquadFilterNode }> = {}; private osc: OscillatorNode[] = []; private engG!: GainNode; private vol = 0.7; private last = { ms: 0, js: 0, side: 1 }; private click = 0; private flap = 0; private noise!: AudioBuffer;
  /** Must be called from a click or key press. */
  start() {
    if (this.c) { void this.c.resume(); return; } const A = window.AudioContext ?? (window as any).webkitAudioContext; if (!A) return; const c: AudioContext = (this.c = new A()); this.out = c.createGain(); this.out.gain.value = this.vol; const lim = c.createDynamicsCompressor(); lim.threshold.value = -14; this.out.connect(lim).connect(c.destination);
    const len = c.sampleRate * 4, b = (this.noise = c.createBuffer(1, len, c.sampleRate)), d = b.getChannelData(0); let p = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; p = 0.985 * p + 0.15 * w; d[i] = w * 0.35 + p * 0.65; }
    const layer = (id: string, type: BiquadFilterType, f: number, q: number, rate = 1) => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = rate; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(this.out); s.start(0, Math.random() * 3); this.n[id] = { g, f: fl }; };
    layer('wind', 'bandpass', 420, 0.7); layer('rig', 'bandpass', 1100, 7); layer('water', 'lowpass', 700, 0.4, 0.8); layer('hiss', 'highpass', 2600, 0.3); layer('flog', 'bandpass', 260, 0.9, 0.7); layer('wash', 'lowpass', 320, 0.5, 0.5);
    this.engG = c.createGain(); this.engG.gain.value = 0; const ef = c.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 340; ef.connect(this.engG).connect(this.out); for (const [t, m, g] of [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['triangle', 2.02, 0.3]] as const) { const o = c.createOscillator(), og = c.createGain(); o.type = t; o.frequency.value = 26 * m; og.gain.value = g; o.connect(og).connect(ef); o.start(); this.osc.push(o); }
  }
  set volume(v: number) { this.vol = v; if (this.c) this.out.gain.setTargetAtTime(v, this.c.currentTime, 0.05); }
  suspend(on: boolean) { if (this.c) this.out.gain.setTargetAtTime(on ? 0 : this.vol, this.c.currentTime, 0.12); }
  private burst(freq: number, dur: number, vol: number, type: BiquadFilterType = 'bandpass', q = 3) { const c = this.c; if (!c) return; const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime; s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 3, dur + 0.05); }
  private tone(freqs: number[], step: number, vol: number, type: OscillatorType = 'sine') { const c = this.c; if (!c) return; freqs.forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * step; o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.5); o.connect(g).connect(this.out); o.start(t); o.stop(t + 0.55); }); }
  good() { this.tone([660, 990], 0.1, 0.12); }
  bad() { this.tone([311, 233], 0.14, 0.14, 'triangle'); }
  slam() { this.burst(120, 0.5, 1.6, 'lowpass', 1); this.burst(900, 0.15, 0.5); }
  bump() { this.burst(80, 0.6, 1.8, 'lowpass', 1); }
  horn() { this.tone([140], 0, 0.3, 'sawtooth'); }
  update(b: Yacht, dt: number, live: boolean) {
    const c = this.c; if (!c) return; const t = c.currentTime, set = (id: string, g: number, f?: number) => { const l = this.n[id]; l.g.gain.setTargetAtTime(live ? g : 0, t, 0.12); if (f && l.f) l.f.frequency.setTargetAtTime(f, t, 0.15); };
    const w = b.aws / KN, s = Math.abs(b.u) / KN; set('wind', 0.5 * smoothstep(2, 34, w), 260 + w * 22); set('rig', 0.16 * smoothstep(13, 38, w), 700 + w * 26); set('water', 0.34 * smoothstep(0.4, 8, s), 380 + s * 120); set('hiss', 0.05 * smoothstep(3, 9, s)); set('wash', 0.12 + 0.12 * smoothstep(0, 1.5, b.env.waves.hs));
    // flogging: bursts at the beat of the cloth
    const lf = Math.max(b.main.luff * (b.c.mainHoist > 0.5 ? 1 : 0), b.jib.luff * 0.9 * (b.c.jibUnfurl > 0.3 ? 1 : 0)) * smoothstep(3, 20, w); this.flap += dt * (5 + w * 0.32); const beat = Math.pow(Math.abs(Math.sin(this.flap * Math.PI)), 5); this.n.flog.g.gain.setTargetAtTime(live ? lf * lf * (0.1 + 1.3 * beat) : 0, t, 0.012);
    const run = b.c.engineOn && live, rev = 26 + 48 * Math.abs(b.prop); this.engG.gain.setTargetAtTime(run ? 0.13 + 0.12 * Math.abs(b.prop) : 0, t, 0.2); this.osc.forEach((o, i) => o.frequency.setTargetAtTime(rev * [1, 0.5, 2.02][i], t, 0.2));
    // winch pawls while a loaded sheet comes in; rope surge when eased
    const dm = Math.abs(b.c.mainsheet - this.last.ms), dj = Math.abs(b.c.jibsheet - this.last.js); this.click -= dt; if (live && dt > 0 && dm + dj > 0.0008 && this.click <= 0) { const hauling = b.c.mainsheet < this.last.ms || b.c.jibsheet < this.last.js; this.burst(hauling ? 2400 : 900, 0.035, hauling ? 0.18 : 0.08, 'bandpass', 5); this.click = clamp(0.085 - (dm + dj) * 2, 0.045, 0.085); }
    this.last.ms = b.c.mainsheet; this.last.js = b.c.jibsheet;
  }
}
