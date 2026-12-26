// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService, SOUND_TONES, type SoundEvent } from './audio';
import { StorageService, type KeyValueStore } from './storage';

// The service is driven through its public API with a fake WebAudio graph. An
// implementation that still only knows start/blip/reset fails at
// play('reveal'), so these cases genuinely cover the new events.
class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();
  setCalls = 0;
  failWrites = false;

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.setCalls += 1;
    if (this.failWrites) {
      throw new Error('quota exceeded');
    }
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

interface ParamEvent {
  readonly kind: 'set' | 'ramp';
  readonly value: number;
  readonly at: number;
}

class FakeParam {
  readonly events: ParamEvent[] = [];

  setValueAtTime(value: number, at: number): void {
    this.events.push({ kind: 'set', value, at });
  }

  exponentialRampToValueAtTime(value: number, at: number): void {
    this.events.push({ kind: 'ramp', value, at });
  }
}

class FakeOscillator {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeParam();
  disconnectCalls = 0;
  private readonly listeners = new Map<string, Array<() => void>>();

  connect(): void {}

  disconnect(): void {
    this.disconnectCalls += 1;
  }

  addEventListener(type: string, listener: () => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener();
    }
  }

  start(): void {}

  stop(): void {}
}

class FakeGain {
  readonly gain = new FakeParam();
  disconnectCalls = 0;

  connect(): void {}

  disconnect(): void {
    this.disconnectCalls += 1;
  }
}

class FakeAudioContext {
  static readonly instances: FakeAudioContext[] = [];

  readonly oscillators: FakeOscillator[] = [];
  readonly gains: FakeGain[] = [];
  readonly destination: unknown = {};
  state: AudioContextState = 'running';
  currentTime = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createOscillator(): FakeOscillator {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }

  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  resume(): Promise<void> {
    return Promise.resolve();
  }
}

class ClosedAudioContext extends FakeAudioContext {
  constructor() {
    super();
    this.state = 'closed';
  }
}

const originalAudioContext = window.AudioContext;
const STORAGE_PREFIX = 'playground:v1:';
const SOUND_KEY = `${STORAGE_PREFIX}settings.sound`;
const VOLUME_KEY = `${STORAGE_PREFIX}settings.volume`;
const network = {
  fetch: vi.fn(),
  xhr: vi.fn(),
  ws: vi.fn(),
};

beforeEach(() => {
  FakeAudioContext.instances.length = 0;
  network.fetch.mockClear();
  network.xhr.mockClear();
  network.ws.mockClear();
  vi.stubGlobal('fetch', network.fetch);
  vi.stubGlobal('XMLHttpRequest', network.xhr);
  vi.stubGlobal('WebSocket', network.ws);
  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: FakeAudioContext,
  });
});

afterEach(() => {
  if (originalAudioContext) {
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: originalAudioContext,
    });
  } else {
    Reflect.deleteProperty(window, 'AudioContext');
  }
  expect(network.fetch).not.toHaveBeenCalled();
  expect(network.xhr).not.toHaveBeenCalled();
  expect(network.ws).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function createServiceWithStore(
  sound: 'on' | 'off' = 'on',
  volume: string | null = null,
): { store: MemoryStore; audio: AudioService } {
  const store = new MemoryStore();
  if (sound === 'off') {
    store.setItem(`${STORAGE_PREFIX}settings.sound`, 'off');
  }
  if (volume !== null) {
    store.setItem(VOLUME_KEY, volume);
  }
  return { store, audio: new AudioService(new StorageService(store)) };
}

function createService(sound: 'on' | 'off' = 'on', volume: string | null = null): AudioService {
  return createServiceWithStore(sound, volume).audio;
}

function requireFirst<T>(values: readonly T[]): T {
  const [first] = values;
  if (first === undefined) {
    throw new Error('Expected at least one value');
  }
  return first;
}

function requireLast<T>(values: readonly T[]): T {
  const last = values.at(-1);
  if (last === undefined) {
    throw new Error('Expected at least one value');
  }
  return last;
}

function valueAt<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) {
    throw new Error(`Expected a value at index ${index}`);
  }
  return value;
}

// Only event names live here: every tone parameter is read from the exported
// SOUND_TONES table, so the test never duplicates the parameter table.
const REQUIRED_SOUND_EVENTS: readonly SoundEvent[] = [
  'start',
  'blip',
  'reset',
  'win',
  'gameOver',
  'eat',
  'die',
  'rotate',
  'lock',
  'lineClear',
  'levelUp',
  'slide',
  'merge',
  'paddleHit',
  'brickHit',
  'lifeLost',
  'levelClear',
  'reveal',
  'flag',
  'mine',
  'perfect',
  'normal',
  'miss',
  'hit',
  'strike',
  'break',
  'finisher',
  'lose',
];
const SOUND_EVENT_NAMES = Object.keys(SOUND_TONES) as SoundEvent[];

function basePeakGains(event: SoundEvent): number[] {
  const tone = SOUND_TONES[event];
  return tone.frequencies.map(() => tone.gain);
}

interface ToneSignature {
  readonly frequencies: readonly number[];
  readonly types: readonly OscillatorType[];
  readonly durations: readonly number[];
  readonly peakGains: readonly number[];
}

/** Play one event and read back the scheduled oscillators and envelopes. */
function capture(event: SoundEvent, volume: string | null = null): ToneSignature {
  createService('on', volume).play(event);
  const context = requireLast(FakeAudioContext.instances);
  return {
    frequencies: context.oscillators.map(
      (oscillator) => requireFirst(oscillator.frequency.events).value,
    ),
    types: context.oscillators.map((oscillator) => oscillator.type),
    durations: context.gains.map((gain) => {
      const events = gain.gain.events;
      return requireLast(events).at - requireFirst(events).at;
    }),
    peakGains: context.gains.map((gain) =>
      Math.max(...gain.gain.events.map((event) => event.value)),
    ),
  };
}

function peakGainsOf(context: FakeAudioContext): number[] {
  return context.gains.map((gain) =>
    Math.max(...gain.gain.events.map((event) => event.value)),
  );
}

function durationOf(signature: ToneSignature): number {
  return requireFirst(signature.durations);
}

function peakGainOf(signature: ToneSignature): number {
  return Math.max(...signature.peakGains);
}

describe('AudioService mute gate', () => {
  it('does not create an AudioContext or oscillator when sound is persisted off', () => {
    const audio = createService('off');

    for (const event of SOUND_EVENT_NAMES) {
      expect(() => audio.play(event), event).not.toThrow();
    }
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('does not create nodes when disabled before the first sound', () => {
    const audio = createService();
    audio.setEnabled(false);

    expect(() => audio.play('flag')).not.toThrow();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('stops scheduling nodes after setEnabled(false)', () => {
    const audio = createService();
    audio.play('blip');
    const context = requireLast(FakeAudioContext.instances);
    const oscillators = context.oscillators.length;
    const gains = context.gains.length;
    expect(oscillators).toBe(1);

    audio.setEnabled(false);

    expect(() => {
      audio.play('reveal');
      audio.play('win');
    }).not.toThrow();
    expect(context.oscillators).toHaveLength(oscillators);
    expect(context.gains).toHaveLength(gains);
    expect(FakeAudioContext.instances).toHaveLength(1);
  });
});

describe('AudioService sound persistence contract', () => {
  it('syncEnabled updates only the in-memory gate and never writes storage', () => {
    const { store, audio } = createServiceWithStore();
    store.setItem(SOUND_KEY, 'maybe');
    const writesBefore = store.setCalls;
    expect(audio.enabled).toBe(true);

    audio.syncEnabled(false);
    expect(audio.enabled).toBe(false);
    expect(store.getItem(SOUND_KEY)).toBe('maybe');
    expect(store.setCalls).toBe(writesBefore);

    audio.syncEnabled(true);
    expect(audio.enabled).toBe(true);
    expect(store.getItem(SOUND_KEY)).toBe('maybe');
    expect(store.setCalls).toBe(writesBefore);

    const missing = createServiceWithStore();
    const missingWrites = missing.store.setCalls;
    missing.audio.syncEnabled(false);
    expect(missing.audio.enabled).toBe(false);
    expect(missing.store.getItem(SOUND_KEY)).toBeNull();
    expect(missing.store.setCalls).toBe(missingWrites);

    missing.audio.syncEnabled(true);
    expect(missing.audio.enabled).toBe(true);
    expect(missing.store.getItem(SOUND_KEY)).toBeNull();
    expect(missing.store.setCalls).toBe(missingWrites);
  });

  it('setEnabled and toggle persist the canonical on/off value', () => {
    const { store, audio } = createServiceWithStore();
    const writesBefore = store.setCalls;

    audio.setEnabled(false);
    expect(audio.enabled).toBe(false);
    expect(store.getItem(SOUND_KEY)).toBe('off');
    expect(store.setCalls).toBe(writesBefore + 1);

    audio.setEnabled(true);
    expect(audio.enabled).toBe(true);
    expect(store.getItem(SOUND_KEY)).toBe('on');
    expect(store.setCalls).toBe(writesBefore + 2);

    expect(audio.toggle()).toBe(false);
    expect(audio.enabled).toBe(false);
    expect(store.getItem(SOUND_KEY)).toBe('off');
    expect(store.setCalls).toBe(writesBefore + 3);
  });
});

describe('Minesweeper sound events', () => {
  it('schedules four distinct tones', () => {
    const signatures = (['reveal', 'flag', 'win', 'mine'] as const).map((event) => capture(event));
    const unique = new Set(signatures.map((signature) => JSON.stringify(signature)));

    expect(unique.size).toBe(4);
  });

  it('keeps the reveal light and the flag very short', () => {
    const reveal = capture('reveal');
    const flag = capture('flag');

    expect(reveal.frequencies).toHaveLength(1);
    expect(durationOf(flag)).toBeLessThan(durationOf(reveal));
    expect(peakGainOf(reveal)).toBeLessThan(peakGainOf(capture('win')));
    expect(peakGainOf(reveal)).toBeLessThan(peakGainOf(capture('mine')));
  });

  it('runs the win tone upwards', () => {
    const { frequencies } = capture('win');

    expect(frequencies.length).toBeGreaterThan(1);
    for (let index = 1; index < frequencies.length; index += 1) {
      expect(valueAt(frequencies, index)).toBeGreaterThan(valueAt(frequencies, index - 1));
    }
  });

  it('runs the mine tone downwards', () => {
    const { frequencies } = capture('mine');

    expect(frequencies.length).toBeGreaterThan(1);
    for (let index = 1; index < frequencies.length; index += 1) {
      expect(valueAt(frequencies, index)).toBeLessThan(valueAt(frequencies, index - 1));
    }
  });
});

describe('SoundEvent contract', () => {
  it('provides every required semantic event in the exported table', () => {
    for (const event of REQUIRED_SOUND_EVENTS) {
      expect(SOUND_TONES[event], event).toBeDefined();
    }
  });

  it('gives every event a frequency sequence, duration, waveform and base gain', () => {
    for (const event of SOUND_EVENT_NAMES) {
      const tone = SOUND_TONES[event];
      expect(tone.frequencies.length, event).toBeGreaterThan(0);
      for (const frequency of tone.frequencies) {
        expect(Number.isFinite(frequency) && frequency > 0, event).toBe(true);
      }
      expect(tone.duration, event).toBeGreaterThan(0);
      expect(
        ['sine', 'square', 'sawtooth', 'triangle'],
        event,
      ).toContain(tone.type);
      expect(tone.gain, event).toBeGreaterThan(0);
    }
  });

  it('keeps every pair of events distinct across all tone parameters', () => {
    const signatures = SOUND_EVENT_NAMES.map((event) =>
      JSON.stringify(SOUND_TONES[event]),
    );

    expect(new Set(signatures).size).toBe(SOUND_EVENT_NAMES.length);
  });

  it('schedules every exported tone exactly as declared', () => {
    for (const event of SOUND_EVENT_NAMES) {
      const tone = SOUND_TONES[event];
      const signature = capture(event);
      expect(signature.frequencies, event).toEqual([...tone.frequencies]);
      expect(signature.types, event).toEqual(
        tone.frequencies.map(() => tone.type),
      );
      expect(signature.durations, event).toHaveLength(tone.frequencies.length);
      for (const duration of signature.durations) {
        expect(duration, event).toBeCloseTo(tone.duration, 10);
      }
      expect(signature.peakGains, event).toHaveLength(tone.frequencies.length);
      for (const gain of signature.peakGains) {
        expect(gain, event).toBeCloseTo(tone.gain, 10);
      }
    }
  });
});

describe('AudioService volume contract', () => {
  it('uses the exported base gain for every tone at volume 100', () => {
    for (const event of SOUND_EVENT_NAMES) {
      expect(capture(event, '100').peakGains, event).toEqual(basePeakGains(event));
      expect(capture(event).peakGains, event).toEqual(basePeakGains(event));
    }
  });

  it('scales every gain to half at volume 50', () => {
    for (const event of SOUND_EVENT_NAMES) {
      const base = capture(event, '100');
      const half = capture(event, '50');
      expect(half.frequencies, event).toEqual(base.frequencies);
      expect(half.types, event).toEqual(base.types);
      expect(half.durations, event).toEqual(base.durations);
      expect(half.peakGains, event).toHaveLength(base.peakGains.length);
      half.peakGains.forEach((gain, index) => {
        expect(gain, event).toBeCloseTo(valueAt(base.peakGains, index) / 2, 10);
      });
    }
  });

  it('stays silent and creates no AudioContext or oscillator at volume 0', () => {
    const audio = createService('on', '0');

    for (const event of SOUND_EVENT_NAMES) {
      expect(() => audio.play(event), event).not.toThrow();
    }
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('stops scheduling nodes after setVolume(0)', () => {
    const audio = createService();
    audio.play('blip');
    const context = requireLast(FakeAudioContext.instances);
    const oscillators = context.oscillators.length;
    const gains = context.gains.length;
    expect(oscillators).toBe(1);

    audio.setVolume(0);

    expect(() => {
      audio.play('reveal');
      audio.play('win');
    }).not.toThrow();
    expect(context.oscillators).toHaveLength(oscillators);
    expect(context.gains).toHaveLength(gains);
    expect(FakeAudioContext.instances).toHaveLength(1);
  });

  it('stays silent when settings.sound is off even with a nonzero volume', () => {
    const audio = createService('off', '50');

    expect(() => audio.play('blip')).not.toThrow();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('falls back to 100 for missing, invalid or out-of-range stored volume without writing back', () => {
    const missing = createServiceWithStore();
    expect(missing.audio.volume).toBe(100);
    expect(missing.store.getItem(VOLUME_KEY)).toBeNull();
    expect(missing.store.setCalls).toBe(0);

    const invalidValues = ['', 'abc', '-1', '101', '12.5', '1e2', '050', ' 50 ', 'NaN'];
    for (const raw of invalidValues) {
      const { store, audio } = createServiceWithStore('on', raw);
      const writesAfterSetup = store.setCalls;

      expect(audio.volume, raw).toBe(100);
      audio.play('blip');
      const context = requireLast(FakeAudioContext.instances);
      expect(peakGainsOf(context), raw).toEqual(basePeakGains('blip'));
      expect(store.getItem(VOLUME_KEY), raw).toBe(raw);
      expect(store.setCalls, raw).toBe(writesAfterSetup);
    }
  });

  it('writes valid setVolume values to settings.volume and applies them to later sounds', () => {
    const { store, audio } = createServiceWithStore();
    const base = capture('win', '100').peakGains;

    audio.setVolume(50);
    expect(store.getItem(VOLUME_KEY)).toBe('50');
    expect(audio.volume).toBe(50);
    audio.play('win');
    const context = requireLast(FakeAudioContext.instances);
    expect(peakGainsOf(context)).toHaveLength(base.length);
    peakGainsOf(context).forEach((gain, index) => {
      expect(gain).toBeCloseTo(valueAt(base, index) * 0.5, 10);
    });

    audio.setVolume('25');
    expect(store.getItem(VOLUME_KEY)).toBe('25');
    expect(audio.volume).toBe(25);
    audio.setVolume(0);
    expect(store.getItem(VOLUME_KEY)).toBe('0');
    expect(audio.volume).toBe(0);
    audio.setVolume(100);
    expect(store.getItem(VOLUME_KEY)).toBe('100');
    expect(audio.volume).toBe(100);
  });

  it('normalizes invalid setVolume input to 100 without persisting a dirty value', () => {
    const invalidValues: unknown[] = [
      -1,
      101,
      12.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      'abc',
      '',
      '101',
      '12.5',
      '050',
      '1e2',
      null,
      undefined,
      true,
    ];

    for (const value of invalidValues) {
      const { store, audio } = createServiceWithStore();
      const label = String(value);
      expect(audio.setVolume(value), label).toBe(100);
      expect(store.getItem(VOLUME_KEY), label).toBe('100');
      expect(audio.volume, label).toBe(100);
    }
  });

  it('returns the effective volume and leaves storage unchanged when the write is swallowed', () => {
    const { store, audio } = createServiceWithStore();
    store.failWrites = true;

    expect(audio.setVolume(50)).toBe(100);
    expect(audio.volume).toBe(100);
    expect(store.getItem(VOLUME_KEY)).toBeNull();
    expect(store.setCalls).toBe(1);

    const persisted = createServiceWithStore('on', '25');
    persisted.store.failWrites = true;

    expect(persisted.audio.setVolume(50)).toBe(25);
    expect(persisted.audio.volume).toBe(25);
    expect(persisted.store.getItem(VOLUME_KEY)).toBe('25');
    expect(persisted.store.setCalls).toBe(2);
  });

  it('does not create an AudioContext when setting volume', () => {
    const { audio } = createServiceWithStore();

    audio.setVolume(35);
    audio.setVolume('abc');
    expect(FakeAudioContext.instances).toHaveLength(0);

    audio.play('blip');
    expect(FakeAudioContext.instances).toHaveLength(1);
    audio.setVolume(0);
    expect(FakeAudioContext.instances).toHaveLength(1);
  });
});

describe('AudioService context degradation', () => {
  it('stays silent without throwing when AudioContext is missing', () => {
    Reflect.deleteProperty(window, 'AudioContext');
    const audio = createService();

    for (const event of SOUND_EVENT_NAMES) {
      expect(() => audio.play(event), event).not.toThrow();
    }
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('stays silent without throwing when the AudioContext constructor throws', () => {
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: function ThrowingAudioContext(): never {
        throw new Error('audio blocked');
      },
    });
    const audio = createService();

    for (const event of SOUND_EVENT_NAMES) {
      expect(() => audio.play(event), event).not.toThrow();
    }
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('stays silent without throwing when the context is closed', () => {
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: ClosedAudioContext,
    });
    const audio = createService();

    for (const event of SOUND_EVENT_NAMES) {
      expect(() => audio.play(event), event).not.toThrow();
    }
    expect(FakeAudioContext.instances.length).toBeGreaterThan(0);
    for (const context of FakeAudioContext.instances) {
      expect(context.oscillators).toHaveLength(0);
      expect(context.gains).toHaveLength(0);
    }
  });
});

describe('AudioService node cleanup', () => {
  it('disconnects each oscillator and its gain when the oscillator ends', () => {
    const audio = createService();
    audio.play('win');
    const context = requireLast(FakeAudioContext.instances);

    expect(context.oscillators.length).toBeGreaterThan(1);
    expect(context.gains).toHaveLength(context.oscillators.length);
    for (const oscillator of context.oscillators) {
      expect(oscillator.disconnectCalls).toBe(0);
      oscillator.emit('ended');
      expect(oscillator.disconnectCalls).toBe(1);
    }
    for (const gain of context.gains) {
      expect(gain.disconnectCalls).toBe(1);
    }
  });
});

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'core', 'audio.ts'),
  'utf8',
);

describe('AudioService module boundary', () => {
  it('only imports the storage service and the shared settings contract', () => {
    const specifiers = Array.from(
      SOURCE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
      (match) => match[1],
    ).sort();
    expect(specifiers).toEqual(['../share/settings', './storage']);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
    expect(SOURCE).not.toMatch(/\bgames\//);
  });
});
