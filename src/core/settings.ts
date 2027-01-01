/**
 * Storage-backed user settings service.
 *
 * Reads and writes the shared settings contract (`settings.sound`,
 * `settings.volume`, `settings.motion`, `settings.textScale`) through
 * `StorageService`. Missing or invalid stored values resolve to the shared
 * defaults without rewriting or deleting the key. Writes normalize through the shared parsers, so a dirty
 * value is never persisted. Backing-store failures are swallowed and leave the
 * effective settings unchanged. The service issues no network requests and
 * never imports games or engines.
 */

import type { StorageService } from './storage';
import {
  SETTINGS_STORAGE_KEYS,
  parseMotionSetting,
  parseSettings,
  parseSoundSetting,
  parseTextScaleSetting,
  parseVolumeSetting,
  type MotionSetting,
  type Settings,
  type SoundSetting,
  type TextScaleSetting,
  type VolumeSetting,
} from '../share/settings';

/**
 * Called with the effective settings after a setter changes a value or
 * {@link SettingsService.refresh} publishes a fresh snapshot.
 */
export type SettingsListener = (settings: Settings) => void;

/** Cancels one subscription created by {@link SettingsService.subscribe}. */
export type SettingsUnsubscribe = () => void;

export class SettingsService {
  private readonly storage: StorageService;
  private readonly listeners = new Set<SettingsListener>();

  constructor(storage: StorageService) {
    this.storage = storage;
  }

  /**
   * Read the current effective settings from storage.
   *
   * A missing key, an unavailable store, a failing read or an invalid stored
   * value resolves to the shared default. Nothing is written back and no key
   * is removed.
   */
  read(): Settings {
    return parseSettings({
      sound: this.readRaw(SETTINGS_STORAGE_KEYS.sound),
      volume: this.readRaw(SETTINGS_STORAGE_KEYS.volume),
      motion: this.readRaw(SETTINGS_STORAGE_KEYS.motion),
      textScale: this.readRaw(SETTINGS_STORAGE_KEYS.textScale),
    });
  }

  /** Current effective settings, read fresh from storage. */
  get settings(): Settings {
    return this.read();
  }

  /** Current effective sound preference. */
  get sound(): SoundSetting {
    return parseSoundSetting(this.readRaw(SETTINGS_STORAGE_KEYS.sound));
  }

  /** Current effective volume percentage. */
  get volume(): VolumeSetting {
    return parseVolumeSetting(this.readRaw(SETTINGS_STORAGE_KEYS.volume));
  }

  /** Current effective motion preference. */
  get motion(): MotionSetting {
    return parseMotionSetting(this.readRaw(SETTINGS_STORAGE_KEYS.motion));
  }

  /** Current effective body text-scale preference. */
  get textScale(): TextScaleSetting {
    return parseTextScaleSetting(
      this.readRaw(SETTINGS_STORAGE_KEYS.textScale),
    );
  }

  /**
   * Normalize and persist the sound preference.
   *
   * Invalid input normalizes to `on` before writing, so storage never receives
   * a dirty value. Subscribers are notified only when the effective value
   * changes. Returns the effective value after the attempted write.
   */
  setSound(value: unknown): SoundSetting {
    const before = this.sound;
    const next = parseSoundSetting(value);
    this.writeKey(SETTINGS_STORAGE_KEYS.sound, next);
    const after = this.sound;
    if (after !== before) {
      this.emit();
    }
    return after;
  }

  /**
   * Normalize and persist the volume preference.
   *
   * Invalid input normalizes to `100` before writing, so storage never
   * receives a dirty value. Subscribers are notified only when the effective
   * value changes. Returns the effective value after the attempted write.
   */
  setVolume(value: unknown): VolumeSetting {
    const before = this.volume;
    const next = parseVolumeSetting(value);
    this.writeKey(SETTINGS_STORAGE_KEYS.volume, String(next));
    const after = this.volume;
    if (after !== before) {
      this.emit();
    }
    return after;
  }

  /**
   * Normalize and persist the motion preference.
   *
   * Invalid input normalizes to `system` before writing, so storage never
   * receives a dirty value. Subscribers are notified only when the effective
   * value changes. Returns the effective value after the attempted write.
   */
  setMotion(value: unknown): MotionSetting {
    const before = this.motion;
    const next = parseMotionSetting(value);
    this.writeKey(SETTINGS_STORAGE_KEYS.motion, next);
    const after = this.motion;
    if (after !== before) {
      this.emit();
    }
    return after;
  }

  /**
   * Normalize and persist the body text-scale preference.
   *
   * Invalid input normalizes to `normal` before writing, so storage never
   * receives a dirty value. Subscribers are notified only when the effective
   * value changes. Returns the effective value after the attempted write.
   */
  setTextScale(value: unknown): TextScaleSetting {
    const before = this.textScale;
    const next = parseTextScaleSetting(value);
    this.writeKey(SETTINGS_STORAGE_KEYS.textScale, next);
    const after = this.textScale;
    if (after !== before) {
      this.emit();
    }
    return after;
  }

  /**
   * Re-read the effective settings and publish a fresh snapshot.
   *
   * Use this after an external write that bypassed the setters, such as a
   * save-file import replacing storage directly. Storage is only read: nothing
   * is written back or removed, and a failing read still resolves to the shared
   * defaults. Every subscriber receives the snapshot, with listener failures
   * isolated exactly like the setter notifications. Returns the refreshed
   * snapshot.
   */
  refresh(): Settings {
    const snapshot = this.read();
    this.publish(snapshot);
    return snapshot;
  }

  /**
   * Subscribe to effective setting updates made through this service.
   *
   * The listener receives the complete effective settings snapshot after a
   * setter persists a changed value or `refresh()` publishes a fresh snapshot.
   * Listener failures are isolated. The returned function cancels this
   * subscription; calling it more than once is safe.
   */
  subscribe(listener: SettingsListener): SettingsUnsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private readRaw(key: string): string {
    try {
      return this.storage.getString(key, '');
    } catch {
      return '';
    }
  }

  private writeKey(key: string, value: string): void {
    try {
      this.storage.set(key, value);
    } catch {
      // StorageService already swallows backing-store failures; stay silent.
    }
  }

  private emit(): void {
    this.publish(this.read());
  }

  private publish(snapshot: Settings): void {
    for (const listener of Array.from(this.listeners)) {
      if (!this.listeners.has(listener)) {
        continue;
      }
      try {
        listener(snapshot);
      } catch {
        // A consumer failure must not break the setter or other subscribers.
      }
    }
  }
}
