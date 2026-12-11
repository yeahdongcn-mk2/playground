/**
 * Versioned local ghost ledger ("幽灵账本").
 *
 * One finished Zhen Sha duel's frozen {@link GhostRun} plus the caller-injected
 * save time becomes one ledger entry. The whole list lives behind the single
 * `StorageService` key `ghost.history` (full key `playground:v1:ghost.history`)
 * as `{ version: 1, entries: [{ game, at, run }] }`, so the settlement writer
 * (#1101 t2), the ghost wall (#1102) and the hub entry (#1103) share one
 * storage contract.
 *
 * The module owns only the data shape and the storage rules. It never reads a
 * clock, the DOM or the network: `append` takes the time directly, and browser
 * storage arrives through `core/storage`'s `createBrowserStorage` factory. A
 * stored run is always rebuilt through `validateGhostRun`, so corrupt JSON, an
 * old payload version, invalid fields, another game's entry or an oversized
 * run can never leak into a replayed ghost. A payload this module cannot read
 * at all falls back to an empty ledger and the key is removed; an individually
 * bad entry is skipped while the rest of the ledger stays readable. Every
 * public method stays silent when storage is missing, full or throwing.
 *
 * Two independent retention rules bound what the key holds: at most
 * {@link GHOST_LEDGER_LIMIT} entries, and at most
 * {@link GHOST_LEDGER_MAX_BYTES} UTF-8 bytes for the whole
 * `{ version, entries }` payload. The byte budget keeps the ledger a small,
 * fixed fraction of the save-file ceiling even when every retained run is
 * close to the ghost contract's own size limit, so the rest of the save file
 * (reports, daily records, achievements) still exports. The entry count alone
 * cannot guarantee that, because a single legal 2048-input run serializes to
 * roughly 74 KiB.
 *
 * The only storage key this module reads or writes is
 * {@link GHOST_LEDGER_STORAGE_KEY}; the report history, daily records and
 * achievement progress keep their own keys and shapes untouched.
 */

import { createBrowserStorage, type StorageService } from '../core/storage';
import { validateGhostRun, type GhostRun } from './ghost-contract';

/** Namespaced key that holds the whole ledger list. */
export const GHOST_LEDGER_STORAGE_KEY = 'ghost.history';

/** Schema version written to and accepted from storage. */
export const GHOST_LEDGER_VERSION = 1;

/** Maximum number of runs kept; appending drops the oldest beyond this. */
export const GHOST_LEDGER_LIMIT = 20;

/**
 * Maximum UTF-8 byte size of the whole `{ version, entries }` payload.
 *
 * {@link GHOST_LEDGER_LIMIT} alone cannot bound storage: the ghost contract
 * accepts 2048 inputs per run, so 20 maximal runs would serialize to over
 * 1 MiB and make the 512 KiB save file unexportable. Both `append` and `read`
 * therefore drop the oldest entries until the serialized payload fits this
 * budget, while always keeping at least the newest valid run even when that
 * single run is larger than the budget.
 */
export const GHOST_LEDGER_MAX_BYTES = 32_768;

/** The only game whose runs the ledger stores. */
export const GHOST_LEDGER_GAME_ID = 'zhen-sha';

/** Game id carried by every accepted ledger entry. */
export type GhostLedgerGameId = typeof GHOST_LEDGER_GAME_ID;

/** One saved run: the frozen duel and the caller-injected time it was saved at. */
export interface GhostLedgerEntry {
  readonly game: GhostLedgerGameId;
  /** Caller-injected save time in milliseconds since the epoch. */
  readonly at: number;
  readonly run: GhostRun;
}

interface StoredGhostLedger {
  readonly version: typeof GHOST_LEDGER_VERSION;
  readonly entries: readonly GhostLedgerEntry[];
}

/** Non-JSON sentinel so a stored empty string is treated as corrupt, not absent. */
const ABSENT_VALUE = '\u0000absent';

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUsableTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Canonical fingerprint of one validated run.
 *
 * Two recordings with the same version, seed, opening, input schedule and
 * result produce the same string, regardless of object identity or JSON key
 * order. The ledger uses it to decide whether a run is already present, so a
 * replayed or re-settled duel does not add a duplicate entry. Unknown extra
 * properties never participate because `append` fingerprints the run that
 * `validateGhostRun` rebuilt.
 */
export function ghostRunFingerprint(run: GhostRun): string {
  return JSON.stringify([
    run.version,
    run.seed,
    run.firstTelegraphTicks,
    run.inputs.map((input) => [input.action, input.tick]),
    [run.result.status, run.result.elapsedMs, run.result.perfects],
  ]);
}

/**
 * Rebuild one stored entry, or `null` when it does not belong in the ledger.
 *
 * The entry's game, time and run are all checked: a hand-edited payload with
 * another game id, a non-finite time, or a run the ghost contract rejects
 * (for example one with more than `GHOST_MAX_INPUTS` inputs) is skipped
 * instead of making the whole ledger unreadable. The accepted value is the
 * clean run validation rebuilt, so stray keys never reach a consumer.
 */
function decodeEntry(value: unknown): GhostLedgerEntry | null {
  if (!isPlainObject(value)) {
    return null;
  }
  if (value.game !== GHOST_LEDGER_GAME_ID) {
    return null;
  }
  const at = value.at;
  if (!isUsableTime(at)) {
    return null;
  }
  const validation = validateGhostRun(value.run);
  if (!validation.ok) {
    return null;
  }
  return {
    game: GHOST_LEDGER_GAME_ID,
    at,
    run: validation.run,
  };
}

/**
 * Parse and validate one raw storage value.
 *
 * Returns `null` only when the payload itself is not one this module wrote:
 * corrupt JSON, a non-object, an unknown version or a non-array `entries`.
 * The reader treats `null` as unusable data and removes the key instead of
 * partially trusting it. Inside a well-formed list, individually invalid
 * entries are skipped, a repeated run fingerprint keeps its first appearance
 * and the caller still receives every readable run.
 */
function decodeEntries(raw: string): GhostLedgerEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed) || parsed.version !== GHOST_LEDGER_VERSION) {
    return null;
  }
  const rawEntries = parsed.entries;
  if (!Array.isArray(rawEntries)) {
    return null;
  }

  const seen = new Set<string>();
  const entries: GhostLedgerEntry[] = [];
  for (const rawEntry of rawEntries as readonly unknown[]) {
    const entry = decodeEntry(rawEntry);
    if (entry === null) {
      continue;
    }
    const fingerprint = ghostRunFingerprint(entry.run);
    if (seen.has(fingerprint)) {
      continue;
    }
    seen.add(fingerprint);
    entries.push(entry);
  }
  return entries;
}

/**
 * Newest injected time first; equal times keep their array order.
 *
 * The sort is stable, so {@link GhostLedger.append} prepends a new record
 * before sorting: a later save at the same instant therefore stays above the
 * older save and survives the 20-record cap instead of being sliced off as
 * the last equal-time entry.
 */
function sortNewestFirst(
  entries: readonly GhostLedgerEntry[],
): GhostLedgerEntry[] {
  return [...entries].sort((left, right) => right.at - left.at);
}

/** Serialize a ledger exactly as it is written to storage. */
function serializeLedger(entries: readonly GhostLedgerEntry[]): string {
  const payload: StoredGhostLedger = {
    version: GHOST_LEDGER_VERSION,
    entries,
  };
  return JSON.stringify(payload);
}

/** UTF-8 byte length of a string, matching the bytes storage and export see. */
function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Drop the oldest entries until the serialized payload fits
 * {@link GHOST_LEDGER_MAX_BYTES}.
 *
 * `entries` must already be newest-first. The newest entry is never dropped:
 * one individually valid run can be larger than the whole budget, and that
 * single run is still better than an empty ledger. `pop` therefore only runs
 * while at least two entries remain, so the ledger shrinks from the oldest
 * end and keeps the payload's at-descending order.
 */
function trimToByteBudget(
  entries: readonly GhostLedgerEntry[],
): GhostLedgerEntry[] {
  const retained = [...entries];
  while (
    retained.length > 1 &&
    utf8ByteLength(serializeLedger(retained)) > GHOST_LEDGER_MAX_BYTES
  ) {
    retained.pop();
  }
  return retained;
}

/**
 * Local, versioned ghost ledger backed by one `StorageService` key.
 *
 * Every method is safe when storage is missing, full or throwing: reads fall
 * back to an empty list, writes are skipped and clearing is best-effort, so a
 * finished duel never breaks because its ghost cannot be saved. A returned
 * `true` from {@link GhostLedger.append} means the run is one of the retained
 * entries, not that the store definitely kept it.
 */
export class GhostLedger {
  private readonly storage: StorageService;

  constructor(storage: StorageService) {
    this.storage = storage;
  }

  /**
   * Append one finished run and apply both retention rules: keep only the
   * newest {@link GHOST_LEDGER_LIMIT} entries, then drop the oldest until the
   * serialized payload fits {@link GHOST_LEDGER_MAX_BYTES}.
   *
   * `at` is the caller-injected save time; the module never consults a global
   * clock. The run is validated with the shared ghost contract before it is
   * fingerprinted, so an invalid or oversized recording is ignored instead of
   * poisoning a later read. A run already present by fingerprint is ignored
   * even when `at` differs, and its original save time is kept. Returns true
   * only when the run is one of the retained entries: a run whose injected
   * time is older than every entry of an already full ledger is rejected
   * instead of rewriting the same list. The just-appended run is the newest,
   * so the byte budget can never evict it; it is kept even when it exceeds the
   * budget on its own.
   */
  append(run: GhostRun, at: number): boolean {
    if (!isUsableTime(at)) {
      return false;
    }
    const validation = validateGhostRun(run);
    if (!validation.ok) {
      return false;
    }

    const entries = this.read();
    const fingerprint = ghostRunFingerprint(validation.run);
    if (entries.some((entry) => ghostRunFingerprint(entry.run) === fingerprint)) {
      return false;
    }

    // Prepend before the stable descending sort so a save whose time ties
    // older entries stays ahead of them and survives the cap.
    const newest: GhostLedgerEntry = {
      game: GHOST_LEDGER_GAME_ID,
      at,
      run: validation.run,
    };
    const limited = sortNewestFirst([newest, ...entries]).slice(
      0,
      GHOST_LEDGER_LIMIT,
    );
    const retained = trimToByteBudget(limited);
    if (!retained.includes(newest)) {
      return false;
    }
    this.write(retained);
    return true;
  }

  /** Every retained entry, newest injected time first. */
  list(): GhostLedgerEntry[] {
    return this.read();
  }

  /** The most recent entry, or `null` when the ledger is empty. */
  latest(): GhostLedgerEntry | null {
    return this.read()[0] ?? null;
  }

  /**
   * Remove the whole ledger.
   *
   * Only this module's key is removed, so the report history, daily records,
   * achievements and a game's best score stay untouched.
   */
  clear(): void {
    try {
      this.storage.remove(GHOST_LEDGER_STORAGE_KEY);
    } catch {
      // Storage can be unavailable; clearing is best-effort.
    }
  }

  private read(): GhostLedgerEntry[] {
    let raw: string;
    try {
      raw = this.storage.getString(GHOST_LEDGER_STORAGE_KEY, ABSENT_VALUE);
    } catch {
      return [];
    }
    if (raw === ABSENT_VALUE) {
      return [];
    }

    const decoded = decodeEntries(raw);
    if (decoded === null) {
      this.clear();
      return [];
    }
    const limited = sortNewestFirst(decoded).slice(0, GHOST_LEDGER_LIMIT);
    const retained = trimToByteBudget(limited);
    // An oversized ledger written by an older/hand-edited client must not stay
    // oversized: persist the trimmed payload so the next save export fits.
    // `raw` is only rewritten when it is over budget and the retained payload
    // differs, so an ordinary read never writes.
    if (
      utf8ByteLength(raw) > GHOST_LEDGER_MAX_BYTES &&
      serializeLedger(retained) !== raw
    ) {
      this.write(retained);
    }
    return retained;
  }

  private write(entries: readonly GhostLedgerEntry[]): void {
    try {
      this.storage.set(GHOST_LEDGER_STORAGE_KEY, serializeLedger(entries));
    } catch {
      // A full or unavailable store silently skips the write.
    }
  }
}

/** Create a ghost ledger for Zhen Sha, defaulting to browser storage. */
export function createGhostLedger(
  storage: StorageService = createBrowserStorage(),
): GhostLedger {
  return new GhostLedger(storage);
}
