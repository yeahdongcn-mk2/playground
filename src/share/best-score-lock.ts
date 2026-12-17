/**
 * Cross-tab serialised best-score writer for the four local games.
 *
 * This module owns the asynchronous write half of the shared best-score
 * contract while `src/share/best-scores.ts` stays the synchronous read/write
 * contract. It exports `recordBestScore` with the same validation, tier and
 * legacy comparison, strictly-greater write, new-key-only write and read-back
 * verification semantics as the synchronous function, but wraps the
 * read-modify-write critical section in the Web Locks API so two tabs using
 * this module cannot interleave their reads and writes.
 *
 * The validation and critical-section sequence mirror `best-scores.ts` without
 * importing its writer, so this module remains the self-contained write path
 * once the legacy synchronous API is retired.
 *
 * All four games share the single fixed lock name {@link BEST_SCORE_LOCK_NAME}.
 * The lock manager can be injected through {@link BestScoreLockOptions.locks}
 * for tests; passing `undefined` uses the ambient `navigator.locks` of the
 * current document and passing `null` forces the lock-free path.
 *
 * Degradation is explicit and observable: when `navigator.locks` is absent or
 * the lock request fails, the write still runs lock-free and the module marks
 * the degradation through {@link getBestScoreLockStatus},
 * {@link subscribeBestScoreLockStatus} and the optional `onFallback` callback.
 * {@link getBestScoreLockCapability} probes support without writing.
 *
 * A degraded (lock-free) read-modify-write can still lose a higher score
 * written by another tab between its read and its write, because `localStorage`
 * gives no atomic compare-and-set. Even with the lock, a writer that does not
 * participate in this module's lock (for example the legacy synchronous
 * `recordBestScore`, or an older page) can overwrite the value after the
 * read-back succeeds. The module silences invalid inputs and storage errors and
 * reports them as `false`, and it writes only the selected game and tier's new
 * key, never the legacy key or any other key.
 */

import type { StorageService } from '../core/storage';
import {
  BEST_SCORE_GAME_IDS,
  bestScoreStorageKey,
  readBestScore,
  type BestScoreDifficulty,
  type BestScoreGameId,
} from './best-scores';
import { DIFFICULTY_TIERS } from './difficulty';

/**
 * Fixed Web Locks name shared by every game and tier.
 *
 * Using one name serialises all best-score writes across the four games, so a
 * tab cannot interleave a read-modify-write with another tab's writer in this
 * module. The name is origin-scoped and never changes at runtime.
 */
export const BEST_SCORE_LOCK_NAME = 'playground:v1:best-scores';

/**
 * Minimal structural surface of the Web Locks `LockManager` used here.
 *
 * `navigator.locks` satisfies this shape; tests inject a controllable
 * implementation of it to queue, gate or reject lock requests deterministically.
 */
export interface BestScoreLockManager {
  request<T>(name: string, callback: () => T | Promise<T>): Promise<T>;
}

/** Why a best-score write ran without the Web Locks critical section. */
export type BestScoreLockFallbackReason =
  | 'unsupported'
  | 'lock-request-failed';

/** Result of probing whether a lock manager is available for writing. */
export interface BestScoreLockCapability {
  readonly supported: boolean;
  readonly lockName: string;
}

/**
 * Observable degradation state for the current document.
 *
 * `degraded` stays false until a valid record call actually falls back, then
 * stays true until {@link resetBestScoreLockStatus}, so it is a sticky record
 * that at least one call ran without the lock, not a live support signal.
 * `fallbackReason` records the most recent cause and `degradedAttempts` counts
 * every validated record call that ran without the lock in this document,
 * including calls that declined to write because the score was not strictly
 * greater. Calls that inject a lock manager through
 * {@link BestScoreLockOptions.locks} update this status too, because it tracks
 * the paths actually used. The capability probe remains the source of truth
 * for whether the ambient `navigator.locks` currently exists.
 */
export interface BestScoreLockStatus {
  readonly degraded: boolean;
  readonly fallbackReason: BestScoreLockFallbackReason | null;
  readonly degradedAttempts: number;
}

/** Optional seams for {@link recordBestScore}. */
export interface BestScoreLockOptions {
  /**
   * Lock manager to use instead of the ambient `navigator.locks`.
   *
   * Omit (`undefined`) to resolve the ambient lock manager on each call, pass
   * `null` to force lock-free writes, or pass a Web Locks compatible manager.
   */
  readonly locks?: BestScoreLockManager | null;
  /** Called after a validated record call falls back to lock-free access. */
  readonly onFallback?: (reason: BestScoreLockFallbackReason) => void;
}

type BestScoreLockListener = (status: BestScoreLockStatus) => void;

const GAME_IDS: readonly string[] = BEST_SCORE_GAME_IDS;
const DIFFICULTY_VALUES: readonly string[] = DIFFICULTY_TIERS;
const NON_NEGATIVE_INTEGER = /^\d+$/;

let lockStatus: BestScoreLockStatus = {
  degraded: false,
  fallbackReason: null,
  degradedAttempts: 0,
};
const lockListeners = new Set<BestScoreLockListener>();

function isBestScoreGameId(value: unknown): value is BestScoreGameId {
  return typeof value === 'string' && GAME_IDS.includes(value);
}

function isBestScoreDifficulty(value: unknown): value is BestScoreDifficulty {
  return typeof value === 'string' && DIFFICULTY_VALUES.includes(value);
}

function isValidScore(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

/** Parse one stored raw score with the same rules as the sync contract. */
function parseStoredScore(raw: unknown): number | null {
  if (typeof raw !== 'string' || !NON_NEGATIVE_INTEGER.test(raw)) {
    return null;
  }
  const score = Number(raw);
  return Number.isSafeInteger(score) && score >= 0 ? score : null;
}

function isLockManager(value: unknown): value is BestScoreLockManager {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value !== 'object' && typeof value !== 'function') {
    return false;
  }
  try {
    return typeof (value as { request?: unknown }).request === 'function';
  } catch {
    return false;
  }
}

/** Resolve the lock manager for one call, tolerating throwing getters. */
function resolveLocks(
  options: BestScoreLockOptions,
): BestScoreLockManager | null {
  try {
    return options.locks === undefined ? resolveAmbientLocks() : options.locks;
  } catch {
    return null;
  }
}

/** Resolve the ambient `navigator.locks` without assuming it exists. */
function resolveAmbientLocks(): BestScoreLockManager | null {
  try {
    const navigatorLike = (
      globalThis as { navigator?: { locks?: unknown } }
    ).navigator;
    const locks = navigatorLike?.locks;
    return isLockManager(locks) ? locks : null;
  } catch {
    return null;
  }
}

/**
 * Probe whether a Web Locks implementation is available.
 *
 * With no argument the ambient `navigator.locks` is inspected; pass an explicit
 * manager or `null` to probe that source instead. Probing never locks, writes
 * or mutates the observable degradation status.
 */
export function getBestScoreLockCapability(
  locks?: BestScoreLockManager | null,
): BestScoreLockCapability {
  const resolved = locks === undefined ? resolveAmbientLocks() : locks;
  return {
    supported: isLockManager(resolved),
    lockName: BEST_SCORE_LOCK_NAME,
  };
}

/** Return a snapshot of the current document's observable degradation state. */
export function getBestScoreLockStatus(): BestScoreLockStatus {
  return { ...lockStatus };
}

/**
 * Subscribe to degradation status changes.
 *
 * The listener receives a fresh snapshot after each degraded attempt and after
 * {@link resetBestScoreLockStatus}; listener errors are ignored. Returns an
 * unsubscribe function.
 */
export function subscribeBestScoreLockStatus(
  listener: BestScoreLockListener,
): () => void {
  lockListeners.add(listener);
  return () => {
    lockListeners.delete(listener);
  };
}

/** Reset the observable degradation status, for example between test cases. */
export function resetBestScoreLockStatus(): void {
  lockStatus = {
    degraded: false,
    fallbackReason: null,
    degradedAttempts: 0,
  };
  notifyLockListeners();
}

function notifyLockListeners(): void {
  const snapshot = getBestScoreLockStatus();
  for (const listener of Array.from(lockListeners)) {
    try {
      listener(snapshot);
    } catch {
      // Observers must never break a best-score write.
    }
  }
}

function markLockFallback(
  reason: BestScoreLockFallbackReason,
  options: BestScoreLockOptions,
): void {
  lockStatus = {
    degraded: true,
    fallbackReason: reason,
    degradedAttempts: lockStatus.degradedAttempts + 1,
  };
  notifyLockListeners();
  try {
    options.onFallback?.(reason);
  } catch {
    // Observers must never break a best-score write.
  }
}

/**
 * Read, compare, write and verify one best score inside the critical section.
 *
 * Validation has already happened before locking. Storage reads never throw
 * through `readBestScore`, writes are wrapped because `StorageService.set`
 * swallows write failures, and the read-back check catches storage errors.
 */
function writeBestScoreInCriticalSection(
  storage: StorageService,
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
  score: number,
): boolean {
  const current = readBestScore(storage, gameId, difficulty);
  if (score <= current) {
    return false;
  }
  const newKey = bestScoreStorageKey(gameId, difficulty);
  try {
    storage.set(newKey, score);
  } catch {
    return false;
  }
  try {
    return parseStoredScore(storage.getString(newKey, '')) === score;
  } catch {
    return false;
  }
}

/**
 * Record a new best score for one game and difficulty tier, serialised across
 * tabs with the Web Locks API.
 *
 * The validation, current-score comparison (including the normal tier's legacy
 * fallback for snake and 2048), strictly-greater write, new-key-only write and
 * read-back verification match the synchronous `recordBestScore` contract.
 * Invalid input and unavailable or throwing storage resolve to `false` without
 * throwing.
 *
 * Valid writes run inside {@link BEST_SCORE_LOCK_NAME}. When no lock manager is
 * available the write degrades to lock-free read/write, marks the observable
 * degradation status with reason `unsupported` and still returns its result.
 * When the lock request fails before running the critical section, the write
 * degrades to lock-free read/write with reason `lock-request-failed`. A write
 * whose critical section already ran is never executed twice: its outcome is
 * returned and it is not recorded as a fallback, because it did run under the
 * lock. As documented in the module comment, degraded lock-free writes can
 * still lose a higher score written by another tab between the read and the
 * write.
 */
export async function recordBestScore(
  storage: StorageService,
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
  score: number,
  options: BestScoreLockOptions = {},
): Promise<boolean> {
  if (
    !isBestScoreGameId(gameId) ||
    !isBestScoreDifficulty(difficulty) ||
    !isValidScore(score)
  ) {
    return false;
  }

  const locks = resolveLocks(options);
  const critical = (): boolean =>
    writeBestScoreInCriticalSection(storage, gameId, difficulty, score);

  if (!isLockManager(locks)) {
    markLockFallback('unsupported', options);
    return critical();
  }

  let executed = false;
  let outcome = false;
  try {
    const lockOutcome = await locks.request(BEST_SCORE_LOCK_NAME, () => {
      executed = true;
      outcome = critical();
      return outcome;
    });
    if (!executed) {
      markLockFallback('lock-request-failed', options);
      return critical();
    }
    return typeof lockOutcome === 'boolean' ? lockOutcome : outcome;
  } catch {
    if (executed) {
      return outcome;
    }
    markLockFallback('lock-request-failed', options);
    return critical();
  }
}
