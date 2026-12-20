/* moto-lean — optional WebAudio sound.
 * Engine hum whose pitch follows speed, plus landing thuds.
 * Nothing plays until the first user tap (AudioContext unlock). Mute persists.
 */

let ctx: AudioContext | null = null;
let engineOsc: OscillatorNode | null = null;
let engineGain: GainNode | null = null;
let engineFilter: BiquadFilterNode | null = null;
let started = false;
let muted = false;

const STORAGE_KEY = 'moto-lean-mute';

export function isMuted(): boolean { return muted; }
export function setMuted(m: boolean) {
  muted = m;
  try { localStorage.setItem(STORAGE_KEY, String(m)); } catch {}
  applyMute();
}
export function loadMuted(): boolean {
  try { const v = localStorage.getItem(STORAGE_KEY); if (v !== null) muted = v === 'true'; } catch {}
  return muted;
}

function applyMute() {
  if (engineGain) engineGain.gain.setTargetAtTime(muted ? 0 : 0.014, ctx ? ctx.currentTime : 0, 0.05);
}

function ensure() {
  if (ctx) return;
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return;
  ctx = new Ctx();
}

export function unlock(): void {
  ensure();
  if (!ctx || started) return;
  started = true;
  // engine hum
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.setValueAtTime(95, ctx.currentTime);
  engineFilter = ctx.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 700;
  engineGain = ctx.createGain();
  engineGain.gain.value = muted ? 0 : 0.014;
  engineOsc.connect(engineFilter);
  engineFilter.connect(engineGain);
  engineGain.connect(ctx.destination);
  engineOsc.start();
  if (ctx.state === 'suspended') ctx.resume();
}

let lastEngineUpdate = 0;
export function engine(speedKmh: number, now: number): void {
  if (!engineOsc || !ctx) return;
  // update at ~30 Hz
  if (now - lastEngineUpdate < 0.033) return;
  lastEngineUpdate = now;
  const freq = 95 + Math.max(0, speedKmh) * 1.35; // ~95 Hz idle -> ~440 Hz at 100 km/h
  engineOsc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.1);
  engineFilter!.frequency.setTargetAtTime(520 + Math.max(0, speedKmh) * 4.2, ctx.currentTime, 0.08);
}

let noiseBufferCache: AudioBuffer | null = null;
export function thud(impact: number): void {
  if (!ctx || muted) return;
  const gain = Math.min(1, Math.max(0, (impact - 5) / 12));
  if (gain <= 0.02) return;
  if (!noiseBufferCache) {
    const buffer = ctx.createBuffer(2, ctx.sampleRate * 0.6, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1);
    }
    noiseBufferCache = buffer;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBufferCache;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.16 * gain, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 440;
  src.connect(f);
  f.connect(g);
  g.connect(ctx.destination);
  src.start();
}

export function dispose(): void {
  if (engineOsc) { try { engineOsc.stop(); } catch {} engineOsc.disconnect(); }
  engineOsc = null; engineGain = null; engineFilter = null;
  if (ctx && ctx.state !== 'closed') { try { ctx.close(); } catch {} }
  ctx = null; started = false;
}
