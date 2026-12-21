// Little sounds: most are synthesised on the spot with Web Audio; the finale plays short recorded
// effects from /sfx. They follow the
// iPhone's silent switch (an "ambient" audio session) and can be turned off in Account.

const KEY = "ethrayi.sound";
let ctx: AudioContext | null = null;

export function soundOn(): boolean {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}
export function setSoundOn(on: boolean) {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* private mode */ }
}

const audioSession = () => (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
let micInUse = false;

/** While the microphone is open the phone needs a recording session; the rest of the time sounds use
 *  "ambient". An ambient session can't record: every tap sound used to switch to it, so voice failed
 *  once the app had been used for a while after the last recording. Called by recorder/dictation. */
export function setMicInUse(on: boolean) {
  micInUse = on;
  try { const session = audioSession(); if (session) session.type = on ? "play-and-record" : "ambient"; } catch { /* older Safari */ }
}

function audio(): AudioContext | null {
  if (!soundOn()) return null;
  try {
    // Respect the silent switch and mix with music, instead of interrupting it (Safari 16.4+),
    // except while the microphone is open.
    const session = audioSession();
    if (session && !micInUse && session.type !== "ambient") session.type = "ambient";
    ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch { return null; }
}

function envelope(c: AudioContext, peak: number, attack: number, release: number) {
  const g = c.createGain();
  const t = c.currentTime;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
  g.connect(c.destination);
  return g;
}

/** Air rushing past: filtered noise sweeping upward. For someone flying up to the table. */
export function whoosh() {
  const c = audio(); if (!c) return;
  const len = 0.38, buffer = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = c.createBufferSource(); src.buffer = buffer;
  const band = c.createBiquadFilter(); band.type = "bandpass"; band.Q.value = 0.9;
  band.frequency.setValueAtTime(380, c.currentTime);
  band.frequency.exponentialRampToValueAtTime(3400, c.currentTime + len);
  src.connect(band).connect(envelope(c, 0.42, 0.04, len - 0.04));
  src.start();
}

/** A soft, rounded pop: something landing in place. */
export function pop(pitch = 1) {
  const c = audio(); if (!c) return;
  const o = c.createOscillator(); o.type = "sine";
  o.frequency.setValueAtTime(560 * pitch, c.currentTime);
  o.frequency.exponentialRampToValueAtTime(190 * pitch, c.currentTime + 0.1);
  o.connect(envelope(c, 0.28, 0.005, 0.12));
  o.start(); o.stop(c.currentTime + 0.15);
}

/** A light tick: a dish added to someone's plate. Pitch rises with each dish. */
export function tick(step = 0) {
  const c = audio(); if (!c) return;
  const o = c.createOscillator(); o.type = "triangle";
  o.frequency.value = 880 * Math.pow(2, Math.min(step, 7) / 12);
  o.connect(envelope(c, 0.14, 0.004, 0.07));
  o.start(); o.stop(c.currentTime + 0.1);
}

/** Two rising notes: done. */
export function chime() {
  const c = audio(); if (!c) return;
  [[659.25, 0], [987.77, 0.11]].forEach(([f, delay]) => {
    const o = c.createOscillator(); o.type = "sine"; o.frequency.value = f!;
    const g = c.createGain(); const t = c.currentTime + delay!;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.55);
  });
}

/** A thermal printer feeding paper: filtered noise chopped into short bursts. */
export function printerBuzz(seconds: number) {
  const c = audio(); if (!c) return;
  const buffer = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
  const data = buffer.getChannelData(0);
  const burst = Math.floor(c.sampleRate / 22); // ~22 lines a second
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * ((i % burst) < burst * 0.6 ? 1 : 0.15);
  const src = c.createBufferSource(); src.buffer = buffer;
  const band = c.createBiquadFilter(); band.type = "bandpass"; band.frequency.value = 2600; band.Q.value = 1.4;
  src.connect(band).connect(envelope(c, 0.22, 0.02, seconds - 0.02));
  src.start();
}

/** Paper torn off against the cutter: a short, bright rip. */
export function tear() {
  const c = audio(); if (!c) return;
  const len = 0.14, buffer = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
  const src = c.createBufferSource(); src.buffer = buffer;
  const high = c.createBiquadFilter(); high.type = "highpass"; high.frequency.value = 1800;
  src.connect(high).connect(envelope(c, 0.5, 0.003, len));
  src.start();
}

// --- Recorded effects (the finale's last note), made with Runway sound effects ----------------------

export type Sfx = "done";
const SFX_VOLUME: Record<Sfx, number> = { done: 0.6 };
const buffers = new Map<Sfx, Promise<AudioBuffer | null>>();

/** Fetches and decodes the effects ahead of time, so the first one plays on cue. */
export function preloadSfx() {
  const c = audio(); if (!c) return;
  for (const name of Object.keys(SFX_VOLUME) as Sfx[]) {
    if (buffers.has(name)) continue;
    buffers.set(name, fetch(`/sfx/${name}.mp3`).then((r) => r.arrayBuffer()).then((b) => c.decodeAudioData(b)).catch(() => null));
  }
}

export async function sfx(name: Sfx, rate = 1) {
  const c = audio(); if (!c) return;
  if (!buffers.has(name)) preloadSfx();
  const buffer = await buffers.get(name);
  if (!buffer) return;
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const gain = c.createGain();
  gain.gain.value = SFX_VOLUME[name];
  src.connect(gain).connect(c.destination);
  src.start();
}
