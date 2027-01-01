/**
 * Shared user-settings contract for sound, volume, reduced motion and text
 * scale.
 *
 * Four logical `StorageService` keys hold user preferences under the
 * `playground:v1:` namespace:
 *
 * - `settings.sound`: `on` or `off`, defaulting to `on`. The existing
 *   `on` / `off` shape stays compatible and every other value falls back to
 *   `on`.
 * - `settings.volume`: a canonical decimal integer string from 0 to 100,
 *   defaulting to `100`.
 * - `settings.motion`: `system` or `reduce`, defaulting to `system`.
 * - `settings.textScale`: `normal`, `large` or `xlarge`, defaulting to
 *   `normal`. The central `TEXT_SCALE_ROOT_FONT_PX` map resolves the three
 *   tiers to 16, 20 and 24 CSS px for the shell's root font size.
 *
 * This module is pure: it reads no DOM, clock, storage or network, imports no
 * game view or engine and adds no runtime dependency. Parsers never throw and
 * never write back or delete a key; every missing, empty, malformed or
 * out-of-range value falls back to the documented default.
 */

/** Sound preference values kept compatible with existing `settings.sound`. */
export const SOUND_SETTING_VALUES = ['on', 'off'] as const;

/** Persisted sound preference. */
export type SoundSetting = (typeof SOUND_SETTING_VALUES)[number];

/** Motion preference values. */
export const MOTION_SETTING_VALUES = ['system', 'reduce'] as const;

/** Persisted motion preference. */
export type MotionSetting = (typeof MOTION_SETTING_VALUES)[number];

/** Body text-scale preference values. */
export const TEXT_SCALE_SETTING_VALUES = ['normal', 'large', 'xlarge'] as const;

/** Persisted body text-scale preference. */
export type TextScaleSetting = (typeof TEXT_SCALE_SETTING_VALUES)[number];

/** Central mapping from every text-scale tier to its root font size in px. */
export const TEXT_SCALE_ROOT_FONT_PX = Object.freeze({
  normal: 16,
  large: 20,
  xlarge: 24,
} as const satisfies Readonly<Record<TextScaleSetting, number>>);

/** Inclusive lower bound of a stored volume percentage. */
export const SETTINGS_VOLUME_MIN = 0;

/** Inclusive upper bound of a stored volume percentage. */
export const SETTINGS_VOLUME_MAX = 100;

/** Stored volume percentage, an integer from 0 through 100. */
export type VolumeSetting = number;

/** Logical `StorageService` keys for the four user settings. */
export const SETTINGS_STORAGE_KEYS = Object.freeze({
  sound: 'settings.sound',
  volume: 'settings.volume',
  motion: 'settings.motion',
  textScale: 'settings.textScale',
} as const);

/** Effective normalized settings. */
export interface Settings {
  readonly sound: SoundSetting;
  readonly volume: VolumeSetting;
  readonly motion: MotionSetting;
  readonly textScale: TextScaleSetting;
}

/** Fallback values used for every missing or invalid setting. */
export const SETTINGS_DEFAULTS: Readonly<Settings> = Object.freeze({
  sound: 'on',
  volume: 100,
  motion: 'system',
  textScale: 'normal',
});

/** Raw values read from the four keys, before normalization. */
export interface RawSettings {
  readonly sound?: unknown;
  readonly volume?: unknown;
  readonly motion?: unknown;
  readonly textScale?: unknown;
}

/**
 * Canonical decimal integer 0-100 without signs, whitespace, fractions,
 * exponents or leading zeros. `"50"` is valid; `"050"`, `"1e2"` and `"50.0"`
 * are not.
 */
const VOLUME_SETTING_PATTERN = /^(?:0|[1-9][0-9]?|100)$/;

/**
 * Parse one stored sound preference.
 *
 * `on` and `off` are returned unchanged. Missing values, empty strings,
 * different casing and every other value fall back to `on`; the function never
 * throws and never writes back.
 */
export function parseSoundSetting(value: unknown): SoundSetting {
  return value === 'off' ? 'off' : SETTINGS_DEFAULTS.sound;
}

/**
 * Parse one stored volume preference.
 *
 * Canonical integer strings from `"0"` through `"100"` and whole numbers in
 * the same range normalize to their numeric value. Missing values, empty
 * strings, leading zeros, whitespace, signs, fractions, exponents,
 * non-integers, out-of-range values and every other input fall back to `100`;
 * the function never throws and never writes back.
 */
export function parseVolumeSetting(value: unknown): VolumeSetting {
  if (typeof value === 'number') {
    return Number.isInteger(value) &&
      value >= SETTINGS_VOLUME_MIN &&
      value <= SETTINGS_VOLUME_MAX
      ? value
      : SETTINGS_DEFAULTS.volume;
  }
  if (
    typeof value !== 'string' ||
    !VOLUME_SETTING_PATTERN.test(value)
  ) {
    return SETTINGS_DEFAULTS.volume;
  }
  return Number(value);
}

/**
 * Parse one stored motion preference.
 *
 * `system` and `reduce` are returned unchanged. Missing values, empty strings,
 * other values and every other input fall back to `system`; the function never
 * throws and never writes back.
 */
export function parseMotionSetting(value: unknown): MotionSetting {
  return value === 'reduce' ? 'reduce' : SETTINGS_DEFAULTS.motion;
}

/**
 * Parse one stored text-scale preference.
 *
 * `normal`, `large` and `xlarge` are returned unchanged. Missing values, empty
 * strings, other casing and every other input fall back to `normal`; the
 * function never throws and never writes back or deletes the key.
 */
export function parseTextScaleSetting(value: unknown): TextScaleSetting {
  return value === 'large' || value === 'xlarge'
    ? value
    : SETTINGS_DEFAULTS.textScale;
}

/** Resolve any stored value to its effective text-scale tier. */
export function resolveTextScale(value: unknown): TextScaleSetting {
  return parseTextScaleSetting(value);
}

/** Resolve any stored value to its effective root font size in CSS px. */
export function resolveTextScaleRootFontPx(value: unknown): number {
  return TEXT_SCALE_ROOT_FONT_PX[parseTextScaleSetting(value)];
}

/** Normalize all four raw stored values at once without writing back. */
export function parseSettings(raw: RawSettings): Settings {
  return {
    sound: parseSoundSetting(raw.sound),
    volume: parseVolumeSetting(raw.volume),
    motion: parseMotionSetting(raw.motion),
    textScale: parseTextScaleSetting(raw.textScale),
  };
}

/** Inputs that decide the effective reduced-motion state. */
export interface ReduceMotionOptions {
  readonly motion: MotionSetting;
  readonly systemPrefersReducedMotion: boolean;
}

/**
 * Resolve the effective reduced-motion state.
 *
 * A stored `reduce` preference always wins; `system` defers to the supplied
 * system preference, and `systemPrefersReducedMotion` must be exactly `true`.
 * Every other combination resolves to `false`.
 */
export function resolveReduceMotion({
  motion,
  systemPrefersReducedMotion,
}: ReduceMotionOptions): boolean {
  return (
    motion === 'reduce' ||
    (motion === 'system' && systemPrefersReducedMotion === true)
  );
}
