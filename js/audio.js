// Sons du jeu : enregistrements libres de droits (voir assets/sounds/CREDITS.md)
// pour les armes et l'interface, et quelques effets synthétisés.

const DIR = new URL('../assets/sounds/', import.meta.url).href;
const FILES = [
  'rifle-1', 'rifle-2', 'rifle-3', 'rifle-4', 'pistol-1', 'pistol-2', 'pistol-3', 'sniper-1', 'sniper-2', 'sniper-3',
  'reload-rifle', 'reload-pistol', 'swap', 'bolt', 'shell-1', 'shell-2',
  'empty', 'hit', 'head', 'kill', 'supply', 'heal', 'ui', 'deny',
];

let ctx = null;
let out = null;
let noiseBuf = null;
let loadStarted = false;
const buffers = {};

export function unlockAudio() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      // Un compresseur en sortie : les rafales restent fortes sans saturer.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.12;
      out = ctx.createGain(); out.gain.value = 0.9;
      out.connect(comp).connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (!loadStarted) { loadStarted = true; FILES.forEach(load); }
  } catch { /* pas de son, tant pis */ }
}

async function load(name) {
  try {
    const data = await (await fetch(`${DIR}${name}.wav`)).arrayBuffer();
    // Forme à rappels : la seule acceptée par les anciens Safari.
    buffers[name] = await new Promise((ok, ko) => { ctx.decodeAudioData(data, ok, ko); });
  } catch { /* le son synthétisé prendra le relais */ }
}

// Joue un enregistrement. Renvoie false s'il n'est pas (encore) chargé.
function sample(name, { gain = 1, rate = 1, jitter = 0, delay = 0, variants = 0 } = {}) {
  const key = variants ? `${name}-${1 + Math.floor(Math.random() * variants)}` : name;
  const buf = buffers[key];
  if (!buf) return false;
  const src = ctx.createBufferSource(); src.buffer = buf;
  src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * jitter);
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(g).connect(out); src.start(ctx.currentTime + delay);
  return true;
}

function noise(dur, freq, gain, type = 'lowpass', delay = 0) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
  const g = ctx.createGain(); const t = ctx.currentTime + delay;
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(out); src.start(t, Math.random() * 0.5, dur);
}

function tone(f0, f1, dur, gain, type = 'sine', delay = 0) {
  const o = ctx.createOscillator(); o.type = type;
  const g = ctx.createGain(); const t = ctx.currentTime + delay;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.02);
}

// Chaque son : l'enregistrement d'abord, sinon (||) une version synthétisée.
const SOUNDS = {
  rifle() {
    if (!sample('rifle', { variants: 4, gain: 0.85, jitter: 0.04 })) { noise(0.09, 3400, 0.45); tone(240, 60, 0.08, 0.35, 'sawtooth'); }
    tone(110, 45, 0.09, 0.35);
    if (Math.random() < 0.6) sample('shell', { variants: 2, gain: 0.18, jitter: 0.15, delay: 0.32 });
  },
  pistol() {
    if (!sample('pistol', { variants: 3, gain: 0.9, jitter: 0.04 })) { noise(0.12, 2600, 0.5); tone(320, 70, 0.1, 0.4, 'square'); }
    tone(140, 55, 0.08, 0.3);
    sample('shell', { variants: 2, gain: 0.16, jitter: 0.15, delay: 0.36 });
  },
  sniper() {
    // Tir grave et long, puis la culasse.
    if (!sample('sniper', { variants: 3, gain: 1, rate: 0.84, jitter: 0.02 })) { noise(0.45, 1800, 0.8); tone(160, 35, 0.35, 0.6, 'sawtooth'); }
    tone(90, 30, 0.3, 0.7); noise(0.7, 900, 0.22, 'lowpass', 0.05);
    sample('bolt', { gain: 0.5, rate: 0.9, delay: 0.5 });
  },
  empty() { sample('empty', { gain: 0.8 }) || tone(900, 700, 0.03, 0.15, 'square'); },
  reload(weapon) {
    const ok = weapon === 'pistol' ? sample('reload-pistol', { gain: 0.9, rate: 1.3 })
      : weapon === 'sniper' ? sample('reload-rifle', { gain: 0.9, rate: 0.62 })
        : sample('reload-rifle', { gain: 0.9, rate: 0.8 });
    if (!ok) tone(500, 300, 0.05, 0.2, 'square');
  },
  reloadEnd(weapon) {
    const ok = weapon === 'sniper' ? sample('bolt', { gain: 0.6, rate: 0.9 }) : sample('swap', { gain: 0.7, rate: 1.15 });
    if (!ok) tone(700, 900, 0.05, 0.2, 'square');
  },
  swap() { sample('swap', { gain: 0.8, jitter: 0.05 }) || noise(0.06, 5000, 0.12, 'highpass'); },
  hit() { sample('hit', { gain: 0.75, rate: 1.1, jitter: 0.05 }) || tone(1400, 1100, 0.05, 0.25, 'triangle'); },
  head() { sample('head', { gain: 0.9, rate: 1.25 }) || tone(1900, 1500, 0.07, 0.3, 'triangle'); sample('hit', { gain: 0.5, rate: 1.4 }); },
  kill() { sample('kill', { gain: 0.8 }) || (tone(660, 660, 0.09, 0.25, 'triangle'), tone(990, 990, 0.14, 0.25, 'triangle', 0.09)); },
  heal() { sample('heal', { gain: 0.7 }) || tone(440, 880, 0.3, 0.2); },
  supply() { sample('supply', { gain: 0.7 }) || (tone(520, 520, 0.08, 0.2, 'triangle'), tone(780, 780, 0.08, 0.2, 'triangle', 0.1)); },
  ui() { sample('ui', { gain: 0.5, jitter: 0.03 }); },
  deny() { sample('deny', { gain: 0.5 }) || tone(220, 160, 0.12, 0.2, 'square'); },
  hurt() { noise(0.18, 700, 0.6); tone(140, 60, 0.18, 0.5); },
  radar() { tone(1200, 1200, 0.06, 0.18, 'sine'); tone(1200, 1200, 0.06, 0.12, 'sine', 0.18); tone(1200, 1200, 0.06, 0.07, 'sine', 0.36); },
  beep() { tone(880, 880, 0.08, 0.2, 'square'); },
  go() { tone(1320, 1320, 0.35, 0.25, 'square'); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.2, 0.25, 'triangle', i * 0.13)); },
  dead() { tone(300, 50, 0.9, 0.5, 'sawtooth'); },
};

export function play(name, arg) {
  if (!ctx || ctx.state !== 'running') return;
  try { SOUNDS[name]?.(arg); } catch { /* ignore */ }
}

export function buzz(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* ignore */ }
}
