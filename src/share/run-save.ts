/**
 * Shared resume-save contract ("续玩存档") for the six complete games.
 *
 * One unfinished round is stored behind one namespaced `StorageService` key,
 * `<gameId>.run` (full localStorage key `playground:v1:<gameId>.run`), as a
 * single JSON envelope:
 *
 * `{ version: 1, gameId, mode: 'normal' | 'daily', daily?: 'YYYY-MM-DD',
 *    savedAt: <finite milliseconds>, state: <game JSON state> }`
 *
 * Snake, Tetris, 2048, Breakout, Minesweeper and Zhen Sha share the envelope;
 * `blank` is not a resumable game. The mode comes from the game start value:
 * no start or a plain start is `normal`, a daily start without a challenge or
 * ghost is `daily`, and any challenge link or ghost replay is not resumable at
 * all (`null`). A daily envelope must carry a real `YYYY-MM-DD` calendar day;
 * a normal envelope may omit `daily`.
 *
 * The module owns only the key, envelope, mode mapping and storage rules. The
 * game's own state shape is validated by the caller's `validateState`
 * function, so games never share a snapshot schema. The module itself validates
 * that `state` is a non-null plain object and that the serialized state fits
 * {@link RUN_SAVE_MAX_BYTES} UTF-8 bytes.
 *
 * Corrupt data is self-healing and strictly local: invalid JSON, a wrong
 * version or game id, an invalid mode/daily/savedAt/state, a state rejected by
 * `validateState`, an oversized payload or a storage value that is not valid
 * JSON all make the read return `null` after removing only the requested
 * `<gameId>.run` key. Other saved keys (preferences, best scores, reports,
 * daily records, achievements, ghosts and another game's run) are never read
 * for deletion and stay byte-for-byte unchanged. When the caller supplies an
 * expected `{ mode, daily }` and the stored envelope belongs to another mode or
 * day, the read returns `null` without deleting the key, so opening a game
 * normally never clears a daily round.
 *
 * Storage failures are silent: a throwing or unavailable store makes a read
 * return `null`, a write return `false` and a clear a no-op. The module never
 * reads a clock, DOM, network or randomness and has no runtime imports or
 * runtime dependencies: `savedAt` is caller-injected and browser storage is
 * always passed in.
 */

/** Schema version written to and accepted from every run save. */
export const RUN_SAVE_VERSION = 1;

/** Hard ceiling on one serialized game state, in UTF-8 bytes. */
export const RUN_SAVE_MAX_BYTES = 65_536;

/** The six complete games whose unfinished runs can be saved, in registry order. */
export const RUN_SAVE_GAME_IDS = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const);

/** A game id that can own a run save. */
export type RunSaveGameId = (typeof RUN_SAVE_GAME_IDS)[number];

/** The two resumable round modes. Challenge and ghost rounds have no mode. */
export type RunSaveMode = 'normal' | 'daily';

/** One unfinished round's stored envelope. */
export interface RunSaveEntry<TState = unknown> {
  readonly version: typeof RUN_SAVE_VERSION;
  readonly gameId: RunSaveGameId;
  readonly mode: RunSaveMode;
  /** Local calendar day key; required for `daily`, optional for `normal`. */
  readonly daily?: string;
  /** Caller-injected save time in milliseconds since the epoch. */
  readonly savedAt: number;
  readonly state: TState;
}

/**
 * Input accepted by {@link writeRunSave}.
 *
 * `gameId` is passed separately and `version` is fixed, but a full
 * {@link RunSaveEntry} is accepted too: when `version` or `gameId` is present
 * it must match the requested game and version, otherwise the write fails.
 */
export interface RunSaveWriteInput<TState = unknown> {
  readonly version?: typeof RUN_SAVE_VERSION;
  readonly gameId?: RunSaveGameId;
  readonly mode: RunSaveMode;
  readonly daily?: string;
  readonly savedAt: number;
  readonly state: TState;
}

/**
 * Minimal start shape needed for the mode mapping.
 *
 * `GameStart` from `core/game` satisfies this structurally: `challenge` and
 * `ghost` disable resume, while `daily` selects the daily mode.
 */
export interface RunSaveStart {
  readonly daily?: string;
  readonly challenge?: unknown;
  readonly ghost?: unknown;
}

/** Caller-supplied mode and day the stored envelope must match. */
export interface RunSaveExpected {
  readonly mode: RunSaveMode;
  readonly daily?: string;
}

/**
 * Namespaced storage surface used by this module.
 *
 * `StorageService` from `core/storage` satisfies it directly and applies the
 * `playground:v1:` namespace. Reads return `fallback` when the key is absent.
 */
export interface NamespacedRunSaveStorage {
  getString(key: string, fallback: string): string;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * Raw localStorage-like surface accepted by this module.
 *
 * This is the same enumerable subset `save-file` uses, so a browser
 * `localStorage` or an in-memory fake can be passed directly for export /
 * import round trips. Keys are written as `playground:v1:<gameId>.run`.
 */
export interface RawRunSaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Either storage surface accepted by the run-save helpers. */
export type RunSaveStorage = NamespacedRunSaveStorage | RawRunSaveStorage;

/**
 * Caller-provided validator for the game's own state.
 *
 * It may be a type guard (`state is TState`), a normaliser returning the clean
 * state, or a predicate returning `true`/`false`. A result of `null`, `false`
 * or `undefined` rejects the state and makes the reader self-heal the key.
 */
export type RunSaveStateValidator<TState = unknown> = (
  state: unknown,
) => TState | boolean | null;

/** Non-JSON sentinel so a stored empty string is corrupt, not absent. */
const ABSENT_VALUE = '\u0000absent';

/** Namespace prefix applied when a raw localStorage-like object is passed. */
const RAW_STORAGE_PREFIX = 'playground:v1:';

/** Exactly four digits for the year, two for the month and two for the day. */
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True only for plain objects with an `Object.prototype` or `null` prototype. */
function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  try {
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/** True when `value` is one of the six resumable game ids. */
function isRunSaveGameId(value: unknown): value is RunSaveGameId {
  return (
    typeof value === 'string' &&
    (RUN_SAVE_GAME_IDS as readonly string[]).includes(value)
  );
}

/**
 * True when `value` is a real calendar day in `YYYY-MM-DD` form.
 *
 * The same strict check as the daily-round contract: years below 100 are
 * shifted by the 400-year Gregorian cycle because `Date.UTC` maps them to
 * 1900-1999, and rebuilding the instant rejects normalising inputs such as
 * `2026-02-30` or `2026-13-01`.
 */
function isCalendarDateKey(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const match = DATE_KEY_PATTERN.exec(value);
  if (match === null) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcYear = year < 100 ? year + 400 : year;
  const probe = new Date(Date.UTC(utcYear, month - 1, day));
  return (
    probe.getUTCFullYear() === utcYear &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/** UTF-8 byte length of a string, matching the bytes the store and export see. */
function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Un-namespaced storage key for one game's run save.
 *
 * Through `StorageService` the full localStorage key is
 * `playground:v1:<gameId>.run`.
 */
export function runSaveStorageKey(gameId: RunSaveGameId): string {
  return `${gameId}.run`;
}

/**
 * Resumable mode for one game start, or `null` when the round must not use
 * the resume-save key at all.
 *
 * No start (or a plain start) is `normal`. A daily start is `daily` only when
 * it carries no challenge or ghost; any challenge-link or ghost-replay round
 * returns `null` so it never reads, writes or clears another round's save.
 */
export function runSaveModeForStart(
  start?: RunSaveStart | null,
): RunSaveMode | null {
  if (start === undefined || start === null) {
    return 'normal';
  }
  if (start.challenge !== undefined || start.ghost !== undefined) {
    return null;
  }
  return start.daily !== undefined ? 'daily' : 'normal';
}

/** Read one stored raw value, using fallback for an absent key. */
function readStoredValue(
  storage: RunSaveStorage,
  key: string,
  fallback: string,
): string {
  const namespaced = storage as Partial<NamespacedRunSaveStorage>;
  if (typeof namespaced.getString === 'function') {
    return (storage as NamespacedRunSaveStorage).getString(key, fallback);
  }
  const raw = storage as Partial<RawRunSaveStorage>;
  if (typeof raw.getItem === 'function') {
    const value = (storage as RawRunSaveStorage).getItem(
      `${RAW_STORAGE_PREFIX}${key}`,
    );
    return typeof value === 'string' ? value : fallback;
  }
  throw new TypeError('Unsupported storage object.');
}

/** Write one stored raw value on whichever storage surface was passed. */
function writeStoredValue(
  storage: RunSaveStorage,
  key: string,
  value: string,
): void {
  const namespaced = storage as Partial<NamespacedRunSaveStorage>;
  if (typeof namespaced.set === 'function') {
    (storage as NamespacedRunSaveStorage).set(key, value);
    return;
  }
  const raw = storage as Partial<RawRunSaveStorage>;
  if (typeof raw.setItem === 'function') {
    (storage as RawRunSaveStorage).setItem(
      `${RAW_STORAGE_PREFIX}${key}`,
      value,
    );
    return;
  }
  throw new TypeError('Unsupported storage object.');
}

/** Remove one stored raw value on whichever storage surface was passed. */
function removeStoredValue(storage: RunSaveStorage, key: string): void {
  const namespaced = storage as Partial<NamespacedRunSaveStorage>;
  if (typeof namespaced.remove === 'function') {
    (storage as NamespacedRunSaveStorage).remove(key);
    return;
  }
  const raw = storage as Partial<RawRunSaveStorage>;
  if (typeof raw.removeItem === 'function') {
    (storage as RawRunSaveStorage).removeItem(`${RAW_STORAGE_PREFIX}${key}`);
    return;
  }
  throw new TypeError('Unsupported storage object.');
}

/** Remove only the requested game's run key; storage errors stay silent. */
function removeRunSaveKey(storage: RunSaveStorage, key: string): void {
  try {
    removeStoredValue(storage, key);
  } catch {
    // Storage can be unavailable; self-healing is best-effort.
  }
}

interface DecodedRunSave {
  readonly entry: RunSaveEntry<unknown>;
}

/**
 * Serialize one normalized envelope, returning `null` instead of throwing when
 * the state contains a circular reference, a BigInt or another non-JSON value.
 */
function serializeRunSave(entry: RunSaveEntry<unknown>): string | null {
  try {
    const text = JSON.stringify(entry);
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

/**
 * UTF-8 byte length of the serialized game state, or `null` when the state is
 * not JSON-serializable.
 */
function serializedStateByteLength(state: unknown): number | null {
  try {
    const text = JSON.stringify(state);
    return typeof text === 'string' ? utf8ByteLength(text) : null;
  } catch {
    return null;
  }
}

/** Rebuild one clean envelope from parsed JSON, or `null` when corrupt. */
function decodeRunSave(
  raw: string,
  gameId: RunSaveGameId,
): DecodedRunSave | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) {
    return null;
  }
  if (parsed.version !== RUN_SAVE_VERSION) {
    return null;
  }
  if (parsed.gameId !== gameId) {
    return null;
  }

  const mode = parsed.mode;
  if (mode !== 'normal' && mode !== 'daily') {
    return null;
  }
  const daily = parsed.daily;
  if (daily !== undefined && !isCalendarDateKey(daily)) {
    return null;
  }
  if (mode === 'daily' && daily === undefined) {
    return null;
  }

  const savedAt = parsed.savedAt;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
    return null;
  }

  const state = parsed.state;
  if (!isPlainObject(state)) {
    return null;
  }
  const stateBytes = serializedStateByteLength(state);
  if (stateBytes === null || stateBytes > RUN_SAVE_MAX_BYTES) {
    return null;
  }

  const entry: RunSaveEntry<unknown> = {
    version: RUN_SAVE_VERSION,
    gameId,
    mode,
    ...(daily !== undefined ? { daily } : {}),
    savedAt,
    state,
  };
  if (serializeRunSave(entry) === null) {
    return null;
  }
  return { entry };
}

/** True when a validated envelope satisfies the caller's expected mode/day. */
function matchesExpected(
  entry: RunSaveEntry<unknown>,
  expected: RunSaveExpected | undefined,
): boolean {
  if (expected === undefined || expected === null) {
    return true;
  }
  if (entry.mode !== expected.mode) {
    return false;
  }
  if (expected.daily !== undefined || expected.mode === 'daily') {
    return entry.daily === expected.daily;
  }
  return true;
}

/**
 * Read one game's unfinished round.
 *
 * A missing key, an unreadable store, a structurally invalid envelope, a state
 * rejected by `validateState` or an oversized state all return `null`. Invalid
 * stored data removes only the requested `<gameId>.run` key; a storage read
 * failure leaves the key untouched and returns `null` without throwing. When
 * `expected` is supplied and the valid envelope has another mode or day, the
 * read returns `null` without removing the key.
 *
 * On success the returned envelope carries the validator's result as `state`
 * (or the parsed state when the validator returns `true`).
 */
export function readRunSave<TState>(
  storage: RunSaveStorage,
  gameId: RunSaveGameId,
  validateState: (state: unknown) => state is TState,
  expected?: RunSaveExpected,
): RunSaveEntry<TState> | null;
export function readRunSave<TState = unknown>(
  storage: RunSaveStorage,
  gameId: RunSaveGameId,
  validateState: (state: unknown) => TState | null | false,
  expected?: RunSaveExpected,
): RunSaveEntry<TState> | null;
export function readRunSave<TState = unknown>(
  storage: RunSaveStorage,
  gameId: RunSaveGameId,
  validateState: RunSaveStateValidator<TState>,
  expected?: RunSaveExpected,
): RunSaveEntry<TState> | null {
  if (!isRunSaveGameId(gameId) || typeof validateState !== 'function') {
    return null;
  }
  const key = runSaveStorageKey(gameId);

  let raw: string;
  try {
    raw = readStoredValue(storage, key, ABSENT_VALUE);
  } catch {
    return null;
  }
  if (raw === ABSENT_VALUE) {
    return null;
  }

  const decoded = decodeRunSave(raw, gameId);
  if (decoded === null) {
    removeRunSaveKey(storage, key);
    return null;
  }
  if (!matchesExpected(decoded.entry, expected)) {
    return null;
  }

  let validation: TState | boolean | null;
  try {
    validation = validateState(decoded.entry.state);
  } catch {
    validation = false;
  }
  if (validation === null || validation === false || validation === undefined) {
    removeRunSaveKey(storage, key);
    return null;
  }

  const state = validation === true ? decoded.entry.state : validation;
  return { ...decoded.entry, state: state as TState };
}

/**
 * Validate and write one game's unfinished round.
 *
 * Returns `true` only after the canonical envelope was handed to the store.
 * Invalid fields, an oversized state, a non-serializable state or a
 * throwing store return `false` and leave every existing key untouched
 * (invalid input is rejected before any storage call). `version` and `gameId`
 * are optional on `entry`; when present they must match the requested game
 * and {@link RUN_SAVE_VERSION}. Only `<gameId>.run` is written.
 */
export function writeRunSave<TState = unknown>(
  storage: RunSaveStorage,
  gameId: RunSaveGameId,
  entry: RunSaveWriteInput<TState>,
): boolean {
  if (!isRunSaveGameId(gameId)) {
    return false;
  }
  if (!isPlainObject(entry)) {
    return false;
  }
  if (entry.version !== undefined && entry.version !== RUN_SAVE_VERSION) {
    return false;
  }
  if (entry.gameId !== undefined && entry.gameId !== gameId) {
    return false;
  }

  const mode = entry.mode;
  if (mode !== 'normal' && mode !== 'daily') {
    return false;
  }
  const daily = entry.daily;
  if (daily !== undefined && !isCalendarDateKey(daily)) {
    return false;
  }
  if (mode === 'daily' && daily === undefined) {
    return false;
  }

  const savedAt = entry.savedAt;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
    return false;
  }

  const state: unknown = entry.state;
  if (!isPlainObject(state)) {
    return false;
  }
  const stateBytes = serializedStateByteLength(state);
  if (stateBytes === null || stateBytes > RUN_SAVE_MAX_BYTES) {
    return false;
  }

  const envelope: RunSaveEntry<unknown> = {
    version: RUN_SAVE_VERSION,
    gameId,
    mode,
    ...(daily !== undefined ? { daily } : {}),
    savedAt,
    state,
  };
  const serialized = serializeRunSave(envelope);
  if (serialized === null) {
    return false;
  }

  try {
    writeStoredValue(storage, runSaveStorageKey(gameId), serialized);
  } catch {
    return false;
  }
  return true;
}

/**
 * Remove one game's unfinished round.
 *
 * Only `<gameId>.run` is removed; every other key is untouched. Storage errors
 * are swallowed so clearing never interrupts a game.
 */
export function clearRunSave(
  storage: RunSaveStorage,
  gameId: RunSaveGameId,
): void {
  if (!isRunSaveGameId(gameId)) {
    return;
  }
  removeRunSaveKey(storage, runSaveStorageKey(gameId));
}
