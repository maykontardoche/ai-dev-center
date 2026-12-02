'use client';

/**
 * Sons de alerta sintetizados com Web Audio (sem arquivos externos).
 * O navegador só libera áudio após um clique do usuário: o contexto é "destravado" no
 * primeiro gesto. Preferência (ligado/desligado e volume) fica no localStorage.
 */
export type SoundName = 'attention' | 'approve' | 'reject' | 'success' | 'error' | 'delegate' | 'done' | 'start';

const KEY = 'adc.sounds';
let ctx: AudioContext | null = null;
let unlocked = false;

interface Prefs {
  enabled: boolean;
  volume: number;
}

export function getSoundPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { enabled: true, volume: 0.6, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    /* storage indisponível */
  }
  return { enabled: true, volume: 0.6 };
}

export function setSoundPrefs(p: Partial<Prefs>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...getSoundPrefs(), ...p }));
  } catch {
    /* storage indisponível */
  }
  window.dispatchEvent(new Event('adc-sound-prefs'));
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  return ctx;
}

/** Chamar uma vez no app: libera o áudio no primeiro clique/tecla. */
export function installSoundUnlock() {
  if (typeof window === 'undefined' || unlocked) return;
  const unlock = () => {
    const a = audio();
    void a?.resume();
    unlocked = true;
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

function tone(a: AudioContext, out: AudioNode, freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.3, glideTo?: number) {
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, start + dur);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gain, start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(out);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

const SCORES: Record<SoundName, Array<[freq: number, at: number, dur: number, type?: OscillatorType, gain?: number, glide?: number]>> = {
  // "Ding-dong" duplo, bem audível: algo precisa da sua decisão.
  attention: [
    [880, 0, 0.22, 'triangle', 0.35],
    [659, 0.2, 0.32, 'triangle', 0.35],
    [880, 0.62, 0.22, 'triangle', 0.3],
    [659, 0.82, 0.38, 'triangle', 0.3],
  ],
  // Acorde ascendente brilhante.
  approve: [
    [523, 0, 0.14, 'sine', 0.3],
    [659, 0.09, 0.14, 'sine', 0.3],
    [784, 0.18, 0.28, 'sine', 0.32],
    [1047, 0.27, 0.35, 'sine', 0.22],
  ],
  // Dois tons graves descendentes.
  reject: [
    [330, 0, 0.18, 'sawtooth', 0.12, 260],
    [220, 0.2, 0.32, 'sawtooth', 0.12, 170],
  ],
  success: [
    [660, 0, 0.12, 'sine', 0.25],
    [990, 0.1, 0.22, 'sine', 0.22],
  ],
  error: [
    [196, 0, 0.25, 'square', 0.1],
    [185, 0.28, 0.35, 'square', 0.1],
  ],
  // "Plim" curto quando o orquestrador delega trabalho.
  delegate: [[1318, 0, 0.12, 'sine', 0.14]],
  start: [
    [440, 0, 0.1, 'sine', 0.18],
    [660, 0.08, 0.16, 'sine', 0.18],
  ],
  // Pequena fanfarra: missão concluída.
  done: [
    [523, 0, 0.12, 'triangle', 0.3],
    [659, 0.12, 0.12, 'triangle', 0.3],
    [784, 0.24, 0.12, 'triangle', 0.3],
    [1047, 0.36, 0.45, 'triangle', 0.32],
    [784, 0.36, 0.45, 'sine', 0.18],
  ],
};

let lastPlayed = 0;

export function playSound(name: SoundName, force = false) {
  const prefs = getSoundPrefs();
  if (!prefs.enabled && !force) return;
  const a = audio();
  if (!a) return;
  // Evita "metralhadora" de sons quando vários eventos chegam juntos.
  const now = Date.now();
  if (!force && name !== 'attention' && now - lastPlayed < 250) return;
  lastPlayed = now;
  void a.resume();
  const master = a.createGain();
  master.gain.value = Math.max(0, Math.min(1, prefs.volume));
  master.connect(a.destination);
  const t0 = a.currentTime + 0.02;
  for (const [f, at, dur, type, gain, glide] of SCORES[name]) tone(a, master, f, t0 + at, dur, type, gain, glide);
}
