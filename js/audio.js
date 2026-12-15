// Petits effets sonores synthétisés (aucun fichier audio à charger).

let ctx = null;
let noiseBuf = null;

export function unlockAudio() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* pas de son, tant pis */ }
}

function noise(dur, freq, gain, type = 'lowpass') {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
  const g = ctx.createGain(); const t = ctx.currentTime;
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(ctx.destination); src.start(t, Math.random() * 0.5, dur);
}

function tone(f0, f1, dur, gain, type = 'sine', delay = 0) {
  const o = ctx.createOscillator(); o.type = type;
  const g = ctx.createGain(); const t = ctx.currentTime + delay;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.02);
}

const SOUNDS = {
  pistol() { noise(0.12, 2600, 0.5); tone(320, 70, 0.1, 0.4, 'square'); },
  rifle() { noise(0.09, 3400, 0.45); tone(240, 60, 0.08, 0.35, 'sawtooth'); },
  sniper() { noise(0.45, 1800, 0.8); tone(160, 35, 0.35, 0.6, 'sawtooth'); },
  empty() { tone(900, 700, 0.03, 0.15, 'square'); },
  reload() { tone(500, 300, 0.05, 0.2, 'square'); tone(700, 900, 0.05, 0.2, 'square', 0.22); },
  swap() { noise(0.06, 5000, 0.12, 'highpass'); },
  hit() { tone(1400, 1100, 0.05, 0.25, 'triangle'); },
  head() { tone(1900, 1500, 0.07, 0.3, 'triangle'); tone(2500, 2000, 0.07, 0.2, 'triangle', 0.05); },
  hurt() { noise(0.18, 700, 0.6); tone(140, 60, 0.18, 0.5); },
  kill() { tone(660, 660, 0.09, 0.25, 'triangle'); tone(990, 990, 0.14, 0.25, 'triangle', 0.09); },
  heal() { tone(440, 880, 0.3, 0.2); },
  supply() { tone(520, 520, 0.08, 0.2, 'triangle'); tone(780, 780, 0.08, 0.2, 'triangle', 0.1); },
  radar() { tone(1200, 1200, 0.06, 0.18, 'sine'); tone(1200, 1200, 0.06, 0.12, 'sine', 0.18); tone(1200, 1200, 0.06, 0.07, 'sine', 0.36); },
  beep() { tone(880, 880, 0.08, 0.2, 'square'); },
  go() { tone(1320, 1320, 0.35, 0.25, 'square'); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, f, 0.2, 0.25, 'triangle', i * 0.13)); },
  dead() { tone(300, 50, 0.9, 0.5, 'sawtooth'); },
};

export function play(name) {
  if (!ctx || ctx.state !== 'running') return;
  try { SOUNDS[name]?.(); } catch { /* ignore */ }
}

export function buzz(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* ignore */ }
}
