import {
  SETTINGS_STORAGE_KEYS,
  parseVolumeSetting,
  type VolumeSetting,
} from '../share/settings';
import type { StorageService } from './storage';

export type SoundEvent =
  | 'start'
  | 'blip'
  | 'reset'
  | 'win'
  | 'gameOver'
  | 'eat'
  | 'die'
  | 'rotate'
  | 'lock'
  | 'lineClear'
  | 'levelUp'
  | 'slide'
  | 'merge'
  | 'paddleHit'
  | 'brickHit'
  | 'lifeLost'
  | 'levelClear'
  | 'reveal'
  | 'flag'
  | 'mine'
  | 'perfect'
  | 'normal'
  | 'miss'
  | 'hit'
  | 'strike'
  | 'break'
  | 'finisher'
  | 'lose';

export interface SoundTone {
  readonly frequencies: readonly number[];
  readonly duration: number;
  readonly type: OscillatorType;
  readonly gain: number;
}

/**
 * Single source of truth for every synthesised sound: tests and documentation
 * guards read this exported table instead of copying its parameters. Every
 * event has a fixed, pairwise distinct frequency sequence, duration, waveform
 * and base gain. All tones are synthesised, so no audio assets are added.
 */
export const SOUND_TONES: Readonly<Record<SoundEvent, SoundTone>> = {
  start: { frequencies: [392, 523], duration: 0.12, type: 'triangle', gain: 0.06 },
  blip: { frequencies: [660], duration: 0.06, type: 'sine', gain: 0.04 },
  reset: { frequencies: [523, 392], duration: 0.1, type: 'triangle', gain: 0.05 },
  win: { frequencies: [523, 659, 784], duration: 0.09, type: 'triangle', gain: 0.05 },
  gameOver: { frequencies: [440, 330, 220], duration: 0.16, type: 'sawtooth', gain: 0.055 },
  eat: { frequencies: [740, 988], duration: 0.07, type: 'sine', gain: 0.045 },
  die: { frequencies: [277, 185], duration: 0.18, type: 'sawtooth', gain: 0.065 },
  rotate: { frequencies: [523], duration: 0.035, type: 'square', gain: 0.03 },
  lock: { frequencies: [165, 196], duration: 0.08, type: 'triangle', gain: 0.05 },
  lineClear: { frequencies: [659, 784, 988], duration: 0.1, type: 'square', gain: 0.045 },
  levelUp: { frequencies: [523, 659, 784, 1047], duration: 0.08, type: 'sine', gain: 0.05 },
  slide: { frequencies: [294], duration: 0.03, type: 'sine', gain: 0.025 },
  merge: { frequencies: [440, 554], duration: 0.07, type: 'triangle', gain: 0.04 },
  paddleHit: { frequencies: [349], duration: 0.04, type: 'triangle', gain: 0.035 },
  brickHit: { frequencies: [698, 880], duration: 0.05, type: 'square', gain: 0.04 },
  lifeLost: { frequencies: [311, 233], duration: 0.14, type: 'sawtooth', gain: 0.055 },
  levelClear: { frequencies: [587, 740, 880, 1175], duration: 0.085, type: 'triangle', gain: 0.05 },
  reveal: { frequencies: [880], duration: 0.05, type: 'sine', gain: 0.03 },
  flag: { frequencies: [1175], duration: 0.04, type: 'square', gain: 0.035 },
  mine: { frequencies: [220, 165, 110], duration: 0.12, type: 'sawtooth', gain: 0.06 },
  perfect: { frequencies: [784, 988, 1319], duration: 0.11, type: 'triangle', gain: 0.06 },
  normal: { frequencies: [659, 784], duration: 0.09, type: 'triangle', gain: 0.05 },
  miss: { frequencies: [196, 147], duration: 0.12, type: 'sine', gain: 0.035 },
  hit: { frequencies: [220, 330], duration: 0.06, type: 'square', gain: 0.055 },
  strike: { frequencies: [392, 587], duration: 0.08, type: 'sawtooth', gain: 0.06 },
  break: { frequencies: [262, 196, 131], duration: 0.15, type: 'square', gain: 0.065 },
  finisher: { frequencies: [523, 784, 1047, 1568], duration: 0.13, type: 'triangle', gain: 0.07 },
  lose: { frequencies: [392, 311, 233, 175], duration: 0.2, type: 'sawtooth', gain: 0.06 },
};

/**
 * Tiny synthesised sound bus. No audio assets are downloaded: short WebAudio
 * blips keep the package small and the game playable offline.
 */
export class AudioService {
  private readonly storage: StorageService;
  private context: AudioContext | null = null;
  private enabledState: boolean;

  constructor(storage: StorageService) {
    this.storage = storage;
    // `settings.sound=off` is stored as the string "off" by older clients.
    this.enabledState = storage.getString(SETTINGS_STORAGE_KEYS.sound, 'on') !== 'off';
  }

  get enabled(): boolean {
    return this.enabledState;
  }

  /**
   * Current effective volume percentage, read fresh from storage so missing,
   * malformed or out-of-range values resolve to the shared default (100)
   * without writing anything back.
   */
  get volume(): VolumeSetting {
    return parseVolumeSetting(this.storage.getString(SETTINGS_STORAGE_KEYS.volume, ''));
  }

  /**
   * Normalize and persist the volume preference. Only the canonical value is
   * written, so invalid input falls back to 100 and never persists a dirty
   * value. It changes later sounds immediately and never creates an
   * AudioContext on its own.
   *
   * Returns the effective value after the attempted write. Storage failures
   * are swallowed, so when the write does not persist, the returned value is
   * the previously stored or default volume rather than the normalized input.
   */
  setVolume(value: unknown): VolumeSetting {
    const next = parseVolumeSetting(value);
    this.storage.set(SETTINGS_STORAGE_KEYS.volume, String(next));
    return this.volume;
  }

  /**
   * Apply a user-initiated sound change: update the in-memory gate and persist
   * the canonical `on` / `off` value. Used by the header toggle, the settings
   * page and {@link toggle}.
   */
  setEnabled(enabled: boolean): void {
    this.enabledState = enabled;
    this.storage.set(SETTINGS_STORAGE_KEYS.sound, enabled ? 'on' : 'off');
    if (enabled) {
      this.unlock();
    }
  }

  /**
   * Update only the in-memory enabled state without writing storage. Used to
   * follow refreshed settings (for example after a save import), so an
   * omitted or invalid imported `settings.sound` is never rewritten with a
   * canonical value.
   */
  syncEnabled(enabled: boolean): void {
    this.enabledState = enabled;
    if (enabled) {
      this.unlock();
    }
  }

  toggle(): boolean {
    this.setEnabled(!this.enabledState);
    return this.enabledState;
  }

  /** Browsers only allow audio after a user gesture; call from a real event. */
  unlock(): void {
    if (!this.enabledState) {
      return;
    }
    const context = this.ensureContext();
    if (context && context.state === 'suspended') {
      void context.resume().catch(() => undefined);
    }
  }

  play(event: SoundEvent): void {
    if (!this.enabledState) {
      return;
    }
    const volume = this.volume;
    if (volume === 0) {
      return;
    }
    const context = this.ensureContext();
    if (!context || context.state === 'closed') {
      return;
    }
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
    }

    const tone = SOUND_TONES[event];
    const gain = tone.gain * (volume / 100);
    const start = context.currentTime;
    tone.frequencies.forEach((frequency, index) => {
      const at = start + index * tone.duration;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = tone.type;
      oscillator.frequency.setValueAtTime(frequency, at);
      envelope.gain.setValueAtTime(0.0001, at);
      envelope.gain.exponentialRampToValueAtTime(gain, at + 0.01);
      envelope.gain.exponentialRampToValueAtTime(0.0001, at + tone.duration);
      oscillator.connect(envelope);
      envelope.connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + tone.duration + 0.02);
      oscillator.addEventListener('ended', () => {
        oscillator.disconnect();
        envelope.disconnect();
      });
    });
  }

  private ensureContext(): AudioContext | null {
    if (this.context && this.context.state !== 'closed') {
      return this.context;
    }
    try {
      const Ctor = window.AudioContext;
      if (!Ctor) {
        return null;
      }
      this.context = new Ctor();
      return this.context;
    } catch {
      return null;
    }
  }
}
