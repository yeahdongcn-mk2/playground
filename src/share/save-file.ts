/**
 * Versioned save-file contract for the local `playground:v1:` namespace.
 *
 * A save file is one UTF-8 JSON document:
 *
 * `{ format: "playground-arcade-save", version: 1, app: "playground-arcade",
 *    exportedAt: <milliseconds>, keys: { "<full localStorage key>": "<value>" } }`
 *
 * `keys` carries exactly the `playground:v1:` keys this product owns, with
 * string names and string values, written in dictionary order. An empty save is
 * legal. The export entry takes `exportedAt` from the caller, so this module
 * never reads a clock, and none of the three functions reads a global
 * `localStorage`, the DOM or the network: the storage object is always passed
 * in, which keeps them testable and replayable.
 *
 * A save is only written after the whole document has been validated:
 * {@link applySaveFile} parses first and only then touches storage, so a
 * rejected file leaves every existing key byte-for-byte unchanged. The replace
 * mode deletes every current `playground:v1:` key and writes the save's keys;
 * other namespaces are never read for deletion and never touched.
 *
 * The module has no runtime imports and no runtime dependencies.
 */

/** Format marker written into and required from every save file. */
export const SAVE_FILE_FORMAT = 'playground-arcade-save';

/** Save-file schema version written into and required from every save file. */
export const SAVE_FILE_VERSION = 1;

/** Application marker written into and required from every save file. */
export const SAVE_FILE_APP = 'playground-arcade';

/** Hard ceiling on one serialized save file, in UTF-8 bytes. */
export const SAVE_FILE_MAX_BYTES = 524_288;

/** Hard ceiling on the number of keys one save file may carry. */
export const SAVE_FILE_MAX_KEYS = 200;

/** Prefix of every localStorage key a save file may carry. */
export const SAVE_FILE_KEY_PREFIX = 'playground:v1:';

/**
 * Names that would replace an object's prototype if they were assigned as keys
 * on a normal object. A save file that carries one of them is rejected.
 */
const FORBIDDEN_KEY_NAMES: readonly string[] = [
  '__proto__',
  'constructor',
  'prototype',
];

/**
 * The storage surface {@link exportSaveFile} and {@link applySaveFile} need.
 *
 * It is the enumerable subset of the browser `Storage` interface, so a real
 * `localStorage` can be passed directly. Tests substitute an in-memory object.
 */
export interface SaveFileStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Stable machine code for why a save file was rejected. */
export type SaveFileErrorCode =
  | 'storage-unavailable'
  | 'invalid-input'
  | 'invalid-json'
  | 'invalid-format'
  | 'unsupported-version'
  | 'invalid-app'
  | 'invalid-exported-at'
  | 'invalid-keys'
  | 'invalid-key'
  | 'prototype-key'
  | 'invalid-value'
  | 'too-many-keys'
  | 'too-large'
  | 'unsupported-mode';

/** A rejected save or storage operation; `reason` is always non-empty. */
export interface SaveFileFailure {
  readonly ok: false;
  readonly code: SaveFileErrorCode;
  readonly reason: string;
}

/** A validated save file, with its keys held in a prototype-free `Map`. */
export interface ParsedSaveFile {
  readonly format: typeof SAVE_FILE_FORMAT;
  readonly version: typeof SAVE_FILE_VERSION;
  readonly app: typeof SAVE_FILE_APP;
  readonly exportedAt: number;
  readonly keys: ReadonlyMap<string, string>;
}

/** A successfully parsed save file. */
export interface SaveFileParseSuccess {
  readonly ok: true;
  readonly save: ParsedSaveFile;
}

/** Outcome of {@link parseSaveFile}. */
export type SaveFileParseResult = SaveFileParseSuccess | SaveFileFailure;

/** Caller-injected export timestamp, in milliseconds since the epoch. */
export interface SaveFileExportOptions {
  readonly exportedAt: number;
}

/** A successfully serialized save file. */
export interface SaveFileExportSuccess {
  readonly ok: true;
  /** The exact UTF-8 JSON text, ready to download as a file. */
  readonly text: string;
  readonly exportedAt: number;
  readonly keyCount: number;
}

/** Outcome of {@link exportSaveFile}. */
export type SaveFileExportResult = SaveFileExportSuccess | SaveFileFailure;

/** Supported write modes. Only a full replacement is part of the contract. */
export interface SaveFileApplyOptions {
  readonly mode: 'replace';
}

/** Counts returned by a successful replace, measured on the real storage. */
export interface SaveFileApplySuccess {
  readonly ok: true;
  /** Number of keys written from the save file. */
  readonly written: number;
  /** Number of previously stored `playground:v1:` keys deleted. */
  readonly removed: number;
}

/** Outcome of {@link applySaveFile}. */
export type SaveFileApplyResult = SaveFileApplySuccess | SaveFileFailure;

function failure(code: SaveFileErrorCode, reason: string): SaveFileFailure {
  return { ok: false, code, reason };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** UTF-8 byte length of a string, matching the bytes a download would write. */
function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * True when a save text is over the byte ceiling.
 *
 * UTF-8 never uses fewer bytes than the same string's UTF-16 length, so an
 * oversized string is rejected by its length before any encoding allocation.
 * That keeps validation bounded even for an accidental multi-megabyte input.
 */
function exceedsByteCeiling(text: string): boolean {
  return (
    text.length > SAVE_FILE_MAX_BYTES ||
    utf8ByteLength(text) > SAVE_FILE_MAX_BYTES
  );
}

/** True when `key` is a prototype-polluting name behind the save namespace. */
function isForbiddenKey(key: string): boolean {
  const name = key.startsWith(SAVE_FILE_KEY_PREFIX)
    ? key.slice(SAVE_FILE_KEY_PREFIX.length)
    : key;
  return FORBIDDEN_KEY_NAMES.includes(name);
}

/**
 * Snapshot every `playground:v1:` key and value currently in `storage`.
 *
 * The key list is taken first, so removing keys while iterating cannot skip a
 * later key because the storage's indices shifted.
 */
function readPrefixedKeys(
  storage: SaveFileStorage,
): Map<string, string> {
  const keys = new Map<string, string>();
  const count = storage.length;
  for (let index = 0; index < count; index += 1) {
    const key = storage.key(index);
    if (key === null || !key.startsWith(SAVE_FILE_KEY_PREFIX)) {
      continue;
    }
    const value = storage.getItem(key);
    if (value !== null) {
      keys.set(key, value);
    }
  }
  return keys;
}

/** All keys currently in `storage`, captured before any removal or write. */
function readAllKeys(storage: SaveFileStorage): string[] {
  const keys: string[] = [];
  const count = storage.length;
  for (let index = 0; index < count; index += 1) {
    const key = storage.key(index);
    if (key !== null) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Serialize one save deterministically: fixed header order, keys in dictionary
 * order and no whitespace. The same keys and timestamp always produce the same
 * bytes.
 */
function serializeSave(
  exportedAt: number,
  keys: ReadonlyMap<string, string>,
): string {
  const record: Record<string, string> = Object.create(
    null,
  ) as Record<string, string>;
  for (const key of [...keys.keys()].sort()) {
    const value = keys.get(key);
    if (value !== undefined) {
      record[key] = value;
    }
  }
  return JSON.stringify({
    format: SAVE_FILE_FORMAT,
    version: SAVE_FILE_VERSION,
    app: SAVE_FILE_APP,
    exportedAt,
    keys: record,
  });
}

/**
 * Best-effort rollback after a failed replacement.
 *
 * The replacement removes old keys before writing new ones, so a quota error
 * halfway through could otherwise leave the player with less data than before.
 * Restoring the snapshot keeps a failed apply from destroying what was already
 * stored. If storage keeps throwing, the original failure is still returned.
 */
function restorePrefixedKeys(
  storage: SaveFileStorage,
  previous: ReadonlyMap<string, string>,
): void {
  try {
    for (const key of readAllKeys(storage)) {
      if (key.startsWith(SAVE_FILE_KEY_PREFIX)) {
        storage.removeItem(key);
      }
    }
    for (const [key, value] of previous) {
      storage.setItem(key, value);
    }
  } catch {
    // Storage is unavailable; keep the original failure instead of a second one.
  }
}

/**
 * Parse and validate one save file without touching any storage.
 *
 * Rejection is ordered so a caller gets the most specific reason: JSON shape,
 * format, version, app, timestamp, `keys` shape, key count, then each key and
 * value. Every failure carries a non-empty {@link SaveFileFailure.reason}.
 */
export function parseSaveFile(text: string): SaveFileParseResult {
  if (typeof text !== 'string') {
    return failure('invalid-input', 'The save file must be a string.');
  }
  if (exceedsByteCeiling(text)) {
    return failure(
      'too-large',
      `The save file exceeds ${SAVE_FILE_MAX_BYTES} bytes.`,
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return failure('invalid-json', 'The save file is not valid JSON.');
  }

  if (!isRecord(payload)) {
    return failure('invalid-format', 'The save file must be a JSON object.');
  }
  if (payload.format !== SAVE_FILE_FORMAT) {
    return failure(
      'invalid-format',
      `The save file format must be "${SAVE_FILE_FORMAT}".`,
    );
  }
  if (payload.version !== SAVE_FILE_VERSION) {
    return failure(
      'unsupported-version',
      `The save file version must be ${SAVE_FILE_VERSION}.`,
    );
  }
  if (payload.app !== SAVE_FILE_APP) {
    return failure(
      'invalid-app',
      `The save file app must be "${SAVE_FILE_APP}".`,
    );
  }
  if (
    typeof payload.exportedAt !== 'number' ||
    !Number.isInteger(payload.exportedAt) ||
    payload.exportedAt < 0
  ) {
    return failure(
      'invalid-exported-at',
      'The save file exportedAt must be a non-negative integer timestamp.',
    );
  }

  if (!isRecord(payload.keys)) {
    return failure('invalid-keys', 'The save file keys must be an object.');
  }

  const keyNames = Object.keys(payload.keys);
  if (keyNames.length > SAVE_FILE_MAX_KEYS) {
    return failure(
      'too-many-keys',
      `The save file has more than ${SAVE_FILE_MAX_KEYS} keys.`,
    );
  }

  const keys = new Map<string, string>();
  for (const key of keyNames.sort()) {
    if (!key.startsWith(SAVE_FILE_KEY_PREFIX)) {
      return failure(
        'invalid-key',
        `The save file key "${key}" is outside "${SAVE_FILE_KEY_PREFIX}".`,
      );
    }
    if (isForbiddenKey(key)) {
      return failure(
        'prototype-key',
        `The save file key "${key}" is not allowed.`,
      );
    }
    const value = payload.keys[key];
    if (typeof value !== 'string') {
      return failure(
        'invalid-value',
        `The save file value for "${key}" must be a string.`,
      );
    }
    keys.set(key, value);
  }

  return {
    ok: true,
    save: {
      format: SAVE_FILE_FORMAT,
      version: SAVE_FILE_VERSION,
      app: SAVE_FILE_APP,
      exportedAt: payload.exportedAt,
      keys,
    },
  };
}

/**
 * Read every `playground:v1:` key from `storage` and serialize one save file.
 *
 * `exportedAt` is the caller's timestamp; this function never reads a clock.
 * Keys outside the namespace, and values that disappeared while reading, are
 * not exported. A save that would exceed the key or byte ceiling is rejected
 * instead of producing a file {@link parseSaveFile} would refuse.
 */
export function exportSaveFile(
  storage: SaveFileStorage | null,
  options: SaveFileExportOptions,
): SaveFileExportResult {
  if (storage === null) {
    return failure('storage-unavailable', 'Browser storage is unavailable.');
  }
  if (!Number.isInteger(options.exportedAt) || options.exportedAt < 0) {
    return failure(
      'invalid-exported-at',
      'exportedAt must be a non-negative integer timestamp.',
    );
  }

  let keys: Map<string, string>;
  try {
    keys = readPrefixedKeys(storage);
  } catch {
    return failure('storage-unavailable', 'Could not read browser storage.');
  }

  if (keys.size > SAVE_FILE_MAX_KEYS) {
    return failure(
      'too-many-keys',
      `There are more than ${SAVE_FILE_MAX_KEYS} saved keys to export.`,
    );
  }
  for (const key of keys.keys()) {
    if (isForbiddenKey(key)) {
      return failure(
        'prototype-key',
        `The stored key "${key}" is not allowed in a save file.`,
      );
    }
  }

  const text = serializeSave(options.exportedAt, keys);
  if (exceedsByteCeiling(text)) {
    return failure(
      'too-large',
      `The save file would exceed ${SAVE_FILE_MAX_BYTES} bytes.`,
    );
  }

  return {
    ok: true,
    text,
    exportedAt: options.exportedAt,
    keyCount: keys.size,
  };
}

/**
 * Validate a whole save file and replace the local `playground:v1:` data.
 *
 * Validation always runs to completion before the first storage mutation, so a
 * rejected file changes nothing. On success every current `playground:v1:` key
 * is removed, then the save's keys are written in dictionary order. Keys in any
 * other namespace are left untouched. If a write fails halfway, the previous
 * keys are restored on a best-effort basis and the failure is returned.
 */
export function applySaveFile(
  storage: SaveFileStorage | null,
  text: string,
  options: SaveFileApplyOptions,
): SaveFileApplyResult {
  if (storage === null) {
    return failure('storage-unavailable', 'Browser storage is unavailable.');
  }
  if (options.mode !== 'replace') {
    return failure(
      'unsupported-mode',
      'Only the replace save mode is supported.',
    );
  }

  const parsed = parseSaveFile(text);
  if (!parsed.ok) {
    return parsed;
  }

  let previous: Map<string, string>;
  try {
    previous = readPrefixedKeys(storage);
  } catch {
    return failure('storage-unavailable', 'Could not read browser storage.');
  }

  try {
    for (const key of previous.keys()) {
      storage.removeItem(key);
    }
    for (const [key, value] of parsed.save.keys) {
      storage.setItem(key, value);
    }
  } catch {
    restorePrefixedKeys(storage, previous);
    return failure(
      'storage-unavailable',
      'Could not write the save file to browser storage.',
    );
  }

  return {
    ok: true,
    written: parsed.save.keys.size,
    removed: previous.size,
  };
}
