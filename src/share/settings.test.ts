import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOTION_SETTING_VALUES,
  SETTINGS_DEFAULTS,
  SETTINGS_STORAGE_KEYS,
  SOUND_SETTING_VALUES,
  parseMotionSetting,
  parseSettings,
  parseSoundSetting,
  parseVolumeSetting,
  resolveReduceMotion,
} from './settings';

const SOURCE = readFileSync(new URL('./settings.ts', import.meta.url), 'utf8');

const network = {
  fetch: vi.fn(),
  xhr: vi.fn(),
  ws: vi.fn(),
};

beforeEach(() => {
  network.fetch.mockClear();
  network.xhr.mockClear();
  network.ws.mockClear();
  vi.stubGlobal('fetch', network.fetch);
  vi.stubGlobal('XMLHttpRequest', network.xhr);
  vi.stubGlobal('WebSocket', network.ws);
});

afterEach(() => {
  expect(network.fetch).not.toHaveBeenCalled();
  expect(network.xhr).not.toHaveBeenCalled();
  expect(network.ws).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('settings contract constants', () => {
  it('fixes the three logical keys and the defaults', () => {
    expect(SETTINGS_STORAGE_KEYS).toEqual({
      sound: 'settings.sound',
      volume: 'settings.volume',
      motion: 'settings.motion',
    });
    expect(SETTINGS_DEFAULTS).toEqual({
      sound: 'on',
      volume: 100,
      motion: 'system',
    });
    expect(SOUND_SETTING_VALUES).toEqual(['on', 'off']);
    expect(MOTION_SETTING_VALUES).toEqual(['system', 'reduce']);
    expect(Object.isFrozen(SETTINGS_DEFAULTS)).toBe(true);
    expect(Object.isFrozen(SETTINGS_STORAGE_KEYS)).toBe(true);
  });

  it('stays a pure module without imports', () => {
    expect(SOURCE).not.toMatch(/^\s*import\s/m);
    expect(SOURCE).not.toMatch(/^\s*export\s+[\s\S]*?\bfrom\s+['"]/m);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
    expect(SOURCE).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document|window|Date|performance)\b/);
  });
});

describe('parseSoundSetting', () => {
  it.each([
    ['on', 'on'],
    ['off', 'off'],
  ] as const)('returns the valid on/off value %s unchanged', (input, expected) => {
    expect(parseSoundSetting(input)).toBe(expected);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty string', ''],
    ['whitespace', ' '],
    ['uppercase ON', 'ON'],
    ['uppercase OFF', 'OFF'],
    ['boolean true', true],
    ['boolean false', false],
    ['number zero', 0],
    ['legacy true', 'true'],
    ['unknown', 'muted'],
    ['object', { value: 'off' }],
  ])('falls back to on for %s', (_label, input) => {
    expect(parseSoundSetting(input)).toBe('on');
  });
});

describe('parseVolumeSetting', () => {
  it.each([
    ['0', 0],
    ['1', 1],
    ['9', 9],
    ['10', 10],
    ['42', 42],
    ['99', 99],
    ['100', 100],
    [0, 0],
    [1, 1],
    [42, 42],
    [100, 100],
  ])('accepts the valid integer volume %s', (input, expected) => {
    expect(parseVolumeSetting(input)).toBe(expected);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty string', ''],
    ['whitespace', ' '],
    ['not a number', 'abc'],
    ['decimal string', '12.5'],
    ['negative string', '-1'],
    ['above maximum string', '101'],
    ['exponent string', '1e2'],
    ['plus sign', '+50'],
    ['leading zero', '050'],
    ['single leading zero', '01'],
    ['padded string', ' 50 '],
    ['trailing decimal', '50.0'],
    ['NaN string', 'NaN'],
    ['boolean', true],
    ['object', { volume: 50 }],
    ['array', [50]],
    ['negative number', -1],
    ['above maximum number', 101],
    ['fractional number', 50.5],
    ['NaN number', Number.NaN],
    ['positive infinity', Number.POSITIVE_INFINITY],
    ['negative infinity', Number.NEGATIVE_INFINITY],
  ])('falls back to 100 for %s', (_label, input) => {
    expect(parseVolumeSetting(input)).toBe(100);
  });
});

describe('parseMotionSetting', () => {
  it.each([
    ['system', 'system'],
    ['reduce', 'reduce'],
  ] as const)('returns the valid motion value %s unchanged', (input, expected) => {
    expect(parseMotionSetting(input)).toBe(expected);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty string', ''],
    ['whitespace', ' '],
    ['uppercase SYSTEM', 'SYSTEM'],
    ['uppercase REDUCE', 'REDUCE'],
    ['unknown', 'auto'],
    ['boolean', true],
    ['number', 0],
    ['object', { motion: 'reduce' }],
  ])('falls back to system for %s', (_label, input) => {
    expect(parseMotionSetting(input)).toBe('system');
  });
});

describe('parseSettings', () => {
  it('normalizes all three raw values at once', () => {
    expect(
      parseSettings({
        sound: 'off',
        volume: '37',
        motion: 'reduce',
      }),
    ).toEqual({ sound: 'off', volume: 37, motion: 'reduce' });
  });

  it('fills every missing or invalid field with its default', () => {
    expect(parseSettings({})).toEqual(SETTINGS_DEFAULTS);
    expect(
      parseSettings({
        sound: 'maybe',
        volume: '101',
        motion: 'auto',
      }),
    ).toEqual(SETTINGS_DEFAULTS);
    expect(
      parseSettings({
        sound: 'off',
        volume: '',
        motion: 'reduce',
      }),
    ).toEqual({ sound: 'off', volume: 100, motion: 'reduce' });
  });
});

describe('resolveReduceMotion', () => {
  it.each([
    ['reduce + system prefers reduce', 'reduce', true, true],
    ['reduce + system prefers no reduction', 'reduce', false, true],
    ['system + system prefers reduce', 'system', true, true],
    ['system + system prefers no reduction', 'system', false, false],
  ] as const)(
    'resolves %s',
    (_label, motion, systemPrefersReducedMotion, expected) => {
      expect(resolveReduceMotion({ motion, systemPrefersReducedMotion })).toBe(
        expected,
      );
    },
  );

  it('only treats an exact true system preference as reduced motion', () => {
    expect(
      resolveReduceMotion({
        motion: 'system',
        systemPrefersReducedMotion: 'yes' as unknown as boolean,
      }),
    ).toBe(false);
    expect(
      resolveReduceMotion({
        motion: 'auto' as unknown as 'system' | 'reduce',
        systemPrefersReducedMotion: true,
      }),
    ).toBe(false);
  });
});
