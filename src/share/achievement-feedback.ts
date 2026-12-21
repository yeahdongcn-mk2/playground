/**
 * Derived achievement feedback contract.
 *
 * Pure helpers over the shared achievement catalogue and progress evaluation:
 * every page consumes the same answer for "which badges unlocked in this
 * settlement" and "which badge is closest next", so the unit key (rounds, days
 * or games) and tie-breaking never drift per view. User-visible unit labels
 * live in a separate shared copy module; this pure rule module never carries
 * copy.
 *
 * Everything here is deterministic and side-effect free: the module reads no
 * clock, storage, DOM, randomness or network, and it never mutates its inputs.
 */

import {
  ACHIEVEMENT_CATALOG,
  evaluateAchievements,
  type AchievementDefinition,
  type AchievementEvaluation,
  type AchievementProgress,
} from './achievements';

/** Stable unit key for a badge's remaining progress; copy is mapped by views. */
export type AchievementUnit = 'rounds' | 'days' | 'games';

/** One badge unlocked by moving from `before` to `after`. */
export interface AchievementHighlight {
  readonly definition: AchievementDefinition;
  readonly evaluation: AchievementEvaluation;
}

/** The closest locked badge and how far it is from unlocking. */
export interface NextAchievement {
  readonly definition: AchievementDefinition;
  readonly evaluation: AchievementEvaluation;
  readonly remaining: number;
  readonly unit: AchievementUnit;
}

const DAILY_ACHIEVEMENT_IDS: ReadonlySet<string> = new Set([
  'daily-3',
  'daily-10',
  'daily-30',
]);

/** Index evaluated results by badge id. */
function evaluationsById(
  progress: AchievementProgress,
): ReadonlyMap<string, AchievementEvaluation> {
  return new Map(
    evaluateAchievements(progress).map((evaluation) => [
      evaluation.id,
      evaluation,
    ]),
  );
}

/**
 * Report badges unlocked in `after` that were locked in `before`.
 *
 * Entries keep {@link ACHIEVEMENT_CATALOG} order and carry both the badge
 * definition and its `after` evaluation. Identical or decreased progress
 * unlocks nothing, so the result is empty; one settlement can unlock several
 * badges at once.
 */
export function newlyUnlockedAchievements(
  before: AchievementProgress,
  after: AchievementProgress,
): readonly AchievementHighlight[] {
  const beforeById = evaluationsById(before);
  const afterById = evaluationsById(after);
  const highlights: AchievementHighlight[] = [];

  for (const definition of ACHIEVEMENT_CATALOG) {
    const evaluation = afterById.get(definition.id);
    if (evaluation === undefined || !evaluation.unlocked) continue;
    if (beforeById.get(definition.id)?.unlocked === true) continue;
    highlights.push({ definition, evaluation });
  }

  return highlights;
}

/**
 * Pick the locked badge with the smallest remaining progress.
 *
 * Remaining is `target - progress` using the same clamped progress as
 * {@link evaluateAchievements}; equal remaining keeps catalogue order. Missing
 * or invalid progress counts as 0, so malformed input never throws. Returns
 * `null` once all badges are unlocked.
 */
export function nextAchievement(
  progress: AchievementProgress,
): NextAchievement | null {
  const evaluations = evaluationsById(progress);
  let next: NextAchievement | null = null;

  for (const definition of ACHIEVEMENT_CATALOG) {
    const evaluation = evaluations.get(definition.id);
    if (evaluation === undefined || evaluation.unlocked) continue;
    const remaining = evaluation.target - evaluation.progress;
    if (remaining <= 0 || !Number.isInteger(remaining)) continue;
    if (next === null || remaining < next.remaining) {
      next = {
        definition,
        evaluation,
        remaining,
        unit: achievementUnit(definition),
      };
    }
  }

  return next;
}

/**
 * The stable unit key a badge counts in: `days` for `daily-*`, `games` for
 * `all-games`, and `rounds` for every other badge in the catalogue.
 */
export function achievementUnit(
  definition: AchievementDefinition,
): AchievementUnit {
  if (definition.id === 'all-games') return 'games';
  if (DAILY_ACHIEVEMENT_IDS.has(definition.id)) return 'days';
  return 'rounds';
}
