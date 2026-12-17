/**
 * Shared achievement contract ("成就") with a versioned local progress store.
 *
 * The catalogue is the single list of 18 badges the pages and the shared
 * settlement wiring consume: six games each get a first-round and a ten-round
 * badge, plus six global badges for breadth, total rounds and daily check-ins.
 * Progress is independent of the "recent" report history and daily record
 * lists, so clearing those lists never lowers an achievement count.
 *
 * Progress lives behind one `StorageService` key as
 * `{ version: 1, plays: { "<gameId>": <non-negative integer> }, dailyDays:
 * <non-negative integer> }`. Reading never trusts a partially valid payload:
 * corrupt JSON, an unknown version, a non-object `plays` or an invalid
 * `dailyDays` discards the whole value and removes the key, while an unknown
 * game id is ignored and an invalid known count reads as 0. The empty progress
 * (0 rounds / 0 days) is a legal value and keeps its key.
 *
 * A backing storage read that throws is reported as failed rather than folded
 * into empty progress, so writers skip the update instead of overwriting
 * existing counts. A missing key still starts from empty progress and a corrupt
 * payload is still discarded and removed.
 *
 * Every helper here is deterministic and side-effect free apart from the
 * explicit `StorageService` argument: the module never reads a clock, the DOM,
 * randomness or the network, and storage failures are silent. Evaluation is a
 * pure function of the progress object, so the same input always produces the
 * same 18 results.
 */

import type { StorageService } from '../core/storage';

/** The six games that carry achievements, in registry order. */
export const ACHIEVEMENT_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

/** A game id the achievement contract tracks. */
export type AchievementGameId = (typeof ACHIEVEMENT_GAME_IDS)[number];

/** Number of badges in {@link ACHIEVEMENT_CATALOG}. */
export const ACHIEVEMENT_TOTAL = 18;

/** Namespaced key that holds the whole progress record. */
export const ACHIEVEMENT_PROGRESS_STORAGE_KEY = 'achievement.progress';

/** Schema version written to and accepted from storage. */
export const ACHIEVEMENT_PROGRESS_VERSION = 1;

/** One badge definition; globals carry `gameId: null`. */
export interface AchievementDefinition {
  readonly id: string;
  readonly gameId: AchievementGameId | null;
  readonly title: string;
  readonly condition: string;
  readonly target: number;
}

/** One badge's clamped progress and unlock state. */
export interface AchievementEvaluation {
  readonly id: string;
  readonly unlocked: boolean;
  readonly progress: number;
  readonly target: number;
}

/**
 * Validated local achievement progress.
 *
 * Every one of the six games is present with a non-negative integer count, so
 * consumers never have to treat a missing key as "unknown". Writes persist the
 * same six keys, including zero counts; reads still accept a sparse payload.
 */
export interface AchievementProgress {
  readonly version: typeof ACHIEVEMENT_PROGRESS_VERSION;
  readonly plays: Readonly<Record<AchievementGameId, number>>;
  readonly dailyDays: number;
}

/**
 * Outcome of reading the stored achievement progress.
 *
 * `ok` carries the validated stored progress, `missing` starts from empty
 * progress without touching the key, `corrupt` discards and removes the stored
 * payload before returning empty progress, and `failed` means the backing store
 * threw, so the existing key is left untouched and writers must skip writing.
 */
export type AchievementProgressSnapshot =
  | {
      readonly status: 'ok';
      readonly progress: AchievementProgress;
    }
  | {
      readonly status: 'missing';
      readonly progress: AchievementProgress;
    }
  | {
      readonly status: 'corrupt';
      readonly progress: AchievementProgress;
    }
  | {
      readonly status: 'failed';
      readonly progress: null;
    };

/** Chinese display title for each tracked game. */
const GAME_TITLES: Readonly<Record<AchievementGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

/** A count stored in progress: a finite, non-negative integer. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when `value` is one of the six tracked games. */
function isAchievementGameId(value: unknown): value is AchievementGameId {
  return (
    typeof value === 'string' &&
    (ACHIEVEMENT_GAME_IDS as readonly string[]).includes(value)
  );
}

function defineAchievement(
  definition: AchievementDefinition,
): AchievementDefinition {
  return Object.freeze({ ...definition });
}

const GAME_ACHIEVEMENTS: readonly AchievementDefinition[] =
  ACHIEVEMENT_GAME_IDS.flatMap((gameId) => {
    const title = GAME_TITLES[gameId];
    return [
      defineAchievement({
        id: `${gameId}.first`,
        gameId,
        title: `${title}·首局`,
        condition: `在「${title}」完成 1 局`,
        target: 1,
      }),
      defineAchievement({
        id: `${gameId}.ten`,
        gameId,
        title: `${title}·十局`,
        condition: `在「${title}」完成 10 局`,
        target: 10,
      }),
    ];
  });

const GLOBAL_ACHIEVEMENTS: readonly AchievementDefinition[] = [
  defineAchievement({
    id: 'all-games',
    gameId: null,
    title: '六款全能',
    condition: '集齐 6 款游戏各完成至少 1 局',
    target: 6,
  }),
  defineAchievement({
    id: 'plays-10',
    gameId: null,
    title: '十局成就',
    condition: '累计完成 10 局',
    target: 10,
  }),
  defineAchievement({
    id: 'plays-50',
    gameId: null,
    title: '五十局成就',
    condition: '累计完成 50 局',
    target: 50,
  }),
  defineAchievement({
    id: 'daily-3',
    gameId: null,
    title: '三日打卡',
    condition: '每日一局累计打卡 3 天',
    target: 3,
  }),
  defineAchievement({
    id: 'daily-10',
    gameId: null,
    title: '十日打卡',
    condition: '每日一局累计打卡 10 天',
    target: 10,
  }),
  defineAchievement({
    id: 'daily-30',
    gameId: null,
    title: '三十日打卡',
    condition: '每日一局累计打卡 30 天',
    target: 30,
  }),
];

/**
 * The complete badge catalogue, in contract order.
 *
 * The first twelve entries are the per-game `first` / `ten` pairs in
 * {@link ACHIEVEMENT_GAME_IDS} order; the last six are the global badges.
 */
export const ACHIEVEMENT_CATALOG: readonly AchievementDefinition[] =
  Object.freeze([...GAME_ACHIEVEMENTS, ...GLOBAL_ACHIEVEMENTS]);

/** A fresh progress value with every count at 0. */
function emptyProgress(): AchievementProgress {
  const plays = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    plays[gameId] = 0;
  }
  return {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays,
    dailyDays: 0,
  };
}

/** Copy exactly the six tracked counts so stray keys never reach storage. */
function snapshotPlays(
  plays: Readonly<Record<AchievementGameId, number>>,
): Record<AchievementGameId, number> {
  const snapshot = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    snapshot[gameId] = plays[gameId];
  }
  return snapshot;
}

/**
 * Parse and validate one raw storage value.
 *
 * Returns `null` for any payload the module did not write: corrupt JSON, a
 * non-object root, a version other than 1, a non-object `plays` or an invalid
 * `dailyDays`. An unknown game id inside `plays` is ignored, and an invalid
 * count for a known game reads as 0 without discarding the rest.
 */
function decodeProgress(raw: string): AchievementProgress | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed) || parsed.version !== ACHIEVEMENT_PROGRESS_VERSION) {
    return null;
  }
  const rawPlays = parsed.plays;
  if (!isPlainObject(rawPlays)) {
    return null;
  }
  if (!isCount(parsed.dailyDays)) {
    return null;
  }

  const plays = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    const value = rawPlays[gameId];
    plays[gameId] = isCount(value) ? value : 0;
  }
  return {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays,
    dailyDays: parsed.dailyDays,
  };
}

/** Persist progress in the fixed storage shape; failures stay silent. */
function writeProgress(
  progress: AchievementProgress,
  storage: StorageService,
): void {
  const payload = {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays: snapshotPlays(progress.plays),
    dailyDays: progress.dailyDays,
  };
  try {
    storage.set(ACHIEVEMENT_PROGRESS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage can be unavailable (private mode, quota). Games must keep working.
  }
}

/**
 * Read and validate the local achievement progress while preserving the reason
 * an empty result was returned.
 *
 * A missing key returns `missing` with empty progress. A corrupt or
 * unsupported payload returns `corrupt` with empty progress and removes the
 * key, so a bad value cannot keep poisoning later reads. A non-empty key always
 * parses to `ok` progress; the empty progress itself is legal and is never
 * removed. When the backing store throws, `failed` leaves the key untouched so
 * a writer can skip its update without losing existing counts.
 */
export function readAchievementProgressSnapshot(
  storage: StorageService,
): AchievementProgressSnapshot {
  const result = storage.readStringResult(ACHIEVEMENT_PROGRESS_STORAGE_KEY);
  if (result.status === 'failed') {
    return { status: 'failed', progress: null };
  }
  if (result.status === 'missing') {
    return { status: 'missing', progress: emptyProgress() };
  }

  const decoded = decodeProgress(result.value);
  if (decoded === null) {
    try {
      storage.remove(ACHIEVEMENT_PROGRESS_STORAGE_KEY);
    } catch {
      // Ignore unavailable storage.
    }
    return { status: 'corrupt', progress: emptyProgress() };
  }
  return { status: 'ok', progress: decoded };
}

/**
 * Read and validate the local achievement progress.
 *
 * A missing key returns the empty progress. A corrupt or unsupported payload
 * returns the empty progress and removes the key, so a bad value cannot keep
 * poisoning later reads. A failed read also returns the empty progress without
 * touching the key; write paths use {@link readAchievementProgressSnapshot} to
 * skip their update instead. The empty progress itself is legal and is never
 * removed.
 */
export function readAchievementProgress(
  storage: StorageService,
): AchievementProgress {
  const snapshot = readAchievementProgressSnapshot(storage);
  return snapshot.status === 'failed' ? emptyProgress() : snapshot.progress;
}

/**
 * Add one finished round for `gameId`.
 *
 * Only the six tracked games count; any other id is a no-op. The stored
 * payload is re-read first so every other game and the daily count survive the
 * write. A failed read skips the write so a transient storage error can never
 * overwrite existing progress; a missing key starts from empty progress and a
 * corrupt payload is removed and replaced. A full or throwing storage is
 * silently skipped.
 */
export function recordAchievementPlay(
  gameId: string,
  storage: StorageService,
): void {
  if (!isAchievementGameId(gameId)) {
    return;
  }
  const snapshot = readAchievementProgressSnapshot(storage);
  if (snapshot.status === 'failed') {
    return;
  }
  const progress = snapshot.progress;
  writeProgress(
    {
      ...progress,
      plays: {
        ...progress.plays,
        [gameId]: progress.plays[gameId] + 1,
      },
    },
    storage,
  );
}

/**
 * Add one daily check-in day.
 *
 * The daily count is independent of which game was played; the stored payload
 * is re-read first so all six round counts survive the write. A failed read
 * skips the write so a transient storage error can never overwrite existing
 * progress; a missing key starts from empty progress and a corrupt payload is
 * removed and replaced. A full or throwing storage is silently skipped.
 */
export function recordAchievementDailyDay(storage: StorageService): void {
  const snapshot = readAchievementProgressSnapshot(storage);
  if (snapshot.status === 'failed') {
    return;
  }
  const progress = snapshot.progress;
  writeProgress(
    { ...progress, dailyDays: progress.dailyDays + 1 },
    storage,
  );
}

/** Read one count defensively from an untrusted progress object. */
function readCount(value: unknown): number {
  return isCount(value) ? value : 0;
}

/**
 * True when `progress` holds at least one recorded round or daily check-in.
 *
 * Settlement views use this shared predicate to recognize a read/write that
 * round-tripped instead of guessing from empty progress.
 */
export function hasRecordedAchievementProgress(
  progress: AchievementProgress,
): boolean {
  if (readCount(progress?.dailyDays) > 0) {
    return true;
  }
  const rawPlays: unknown = progress?.plays;
  if (!isPlainObject(rawPlays)) {
    return false;
  }
  return ACHIEVEMENT_GAME_IDS.some((gameId) => readCount(rawPlays[gameId]) > 0);
}

/**
 * Pick the aggregate count one global badge reads.
 *
 * The catalogue is fixed, so every global id is listed explicitly. An unknown
 * id returns 0 (a locked badge) instead of silently borrowing another metric.
 */
function globalBadgeProgress(
  badgeId: string,
  playedGames: number,
  totalPlays: number,
  dailyDays: number,
): number {
  if (badgeId === 'all-games') {
    return playedGames;
  }
  if (badgeId === 'plays-10' || badgeId === 'plays-50') {
    return totalPlays;
  }
  if (
    badgeId === 'daily-3' ||
    badgeId === 'daily-10' ||
    badgeId === 'daily-30'
  ) {
    return dailyDays;
  }
  return 0;
}

/**
 * Evaluate every badge against `progress`, in catalogue order.
 *
 * Per-game badges use that game's count, `all-games` uses the number of games
 * with at least one round, the `plays-*` badges use the six-game total and the
 * `daily-*` badges use `dailyDays`. Each result's `progress` is clamped to
 * `[0, target]`, and `unlocked` is true exactly when it reaches the target.
 * The input is never modified and repeated calls are deep-equal.
 */
export function evaluateAchievements(
  progress: AchievementProgress,
): AchievementEvaluation[] {
  const rawPlays: unknown = progress?.plays;
  const stored = isPlainObject(rawPlays) ? rawPlays : {};
  const counts = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    counts[gameId] = readCount(stored[gameId]);
  }
  const countValues = ACHIEVEMENT_GAME_IDS.map((gameId) => counts[gameId]);
  const playedGames = countValues.filter((count) => count > 0).length;
  const totalPlays = countValues.reduce((sum, count) => sum + count, 0);
  const dailyDays = readCount(progress?.dailyDays);

  return ACHIEVEMENT_CATALOG.map((definition) => {
    const value =
      definition.gameId !== null
        ? counts[definition.gameId]
        : globalBadgeProgress(
            definition.id,
            playedGames,
            totalPlays,
            dailyDays,
          );

    const clamped = Math.min(Math.max(value, 0), definition.target);
    return {
      id: definition.id,
      unlocked: clamped >= definition.target,
      progress: clamped,
      target: definition.target,
    };
  });
}

/**
 * Count unlocked badges, from 0 to {@link ACHIEVEMENT_TOTAL}.
 *
 * The total is computed from {@link evaluateAchievements} so it always agrees
 * with the per-badge `unlocked` flags.
 */
export function unlockedAchievementCount(
  progress: AchievementProgress,
): number {
  return evaluateAchievements(progress).filter((result) => result.unlocked)
    .length;
}
