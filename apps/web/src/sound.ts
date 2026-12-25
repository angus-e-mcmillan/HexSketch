/**
 * View > Sound Effects: a few very quiet, very short sounds, made on the spot
 * (there are no recordings to load). They answer the hand, as a pencil does:
 * a tick when a bond lands, a softer one when something goes. Off until asked
 * for, since drawing is done in libraries and shared offices.
 */
export type Sound = 'bond' | 'ring' | 'label' | 'remove' | 'undo' | 'copy' | 'done';

interface Note { at: number; from: number; to: number; ms: number; gain: number; type: OscillatorType }

/** Pitches in Hz, times in ms, loudness of 1 being as loud as it goes. */
export const SOUNDS: Readonly<Record<Sound, readonly Note[]>> = {
  bond: [{ at: 0, from: 1250, to: 760, ms: 34, gain: 0.05, type: 'triangle' }],
  ring: [{ at: 0, from: 1050, to: 700, ms: 34, gain: 0.045, type: 'triangle' }, { at: 38, from: 1500, to: 1050, ms: 42, gain: 0.04, type: 'triangle' }],
  label: [{ at: 0, from: 1650, to: 1350, ms: 24, gain: 0.032, type: 'triangle' }],
  remove: [{ at: 0, from: 520, to: 230, ms: 60, gain: 0.05, type: 'sine' }],
  undo: [{ at: 0, from: 620, to: 840, ms: 45, gain: 0.035, type: 'sine' }],
  copy: [{ at: 0, from: 880, to: 880, ms: 55, gain: 0.03, type: 'sine' }, { at: 60, from: 1320, to: 1320, ms: 90, gain: 0.03, type: 'sine' }],
  done: [{ at: 0, from: 659, to: 659, ms: 150, gain: 0.028, type: 'sine' }, { at: 110, from: 988, to: 988, ms: 320, gain: 0.028, type: 'sine' }],
};

/** Put a sound's notes on an audio context, starting at `t0` seconds. */
export function schedule(ctx: BaseAudioContext, sound: Sound, t0: number): void {
  for (const n of SOUNDS[sound]) {
    const osc = ctx.createOscillator(), amp = ctx.createGain();
    const t = t0 + n.at / 1000, end = t + n.ms / 1000;
    osc.type = n.type;
    osc.frequency.setValueAtTime(n.from, t);
    osc.frequency.exponentialRampToValueAtTime(n.to, end);
    // Up in 2 ms and away: a note that starts or stops dead clicks.
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(n.gain, t + 0.002);
    amp.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(amp).connect(ctx.destination);
    osc.start(t);
    osc.stop(end + 0.01);
  }
}

let ctx: AudioContext | null = null;
let last = 0;
let on = false;

export function setSounds(enabled: boolean): void { on = enabled; }

/** Play a sound, if they are on. Sounds closer together than a hand can draw are one. */
export function play(sound: Sound): void {
  if (!on || typeof AudioContext === 'undefined') return;
  const now = performance.now();
  if (now - last < 45) return;
  last = now;
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') void ctx.resume();
    schedule(ctx, sound, ctx.currentTime + 0.001);
  } catch { /* no audio device: silence is fine */ }
}

/** What a drawing amounts to, for telling what kind of change was just made. */
export interface Tally { edits: number; atoms: number; bonds: number; objects: number; labels: string }

/** The sound for the step from one state of the drawing to the next, or null for none. */
export function soundFor(a: Tally, b: Tally): Sound | null {
  if (a.edits === b.edits) return null;
  if (b.edits < a.edits) return 'undo';
  const size = (t: Tally) => t.atoms + t.bonds + t.objects;
  if (size(b) < size(a)) return 'remove';
  if (size(b) > size(a)) return b.bonds - a.bonds >= 3 ? 'ring' : 'bond';
  return a.labels !== b.labels ? 'label' : null;
}
