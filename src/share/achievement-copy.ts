/**
 * User-visible copy for achievement feedback units.
 *
 * The pure rule module `achievement-feedback.ts` returns stable unit keys
 * (`rounds` / `days` / `games`) and never carries user-visible wording. This
 * module owns the only unit label table, so the settlement feedback and the
 * achievements wall always render the same Chinese copy.
 *
 * Everything here is deterministic and side-effect free: the module reads no
 * clock, storage, DOM, randomness or network, and it never mutates its inputs.
 */

import type { AchievementUnit } from './achievement-feedback';

/** Chinese label shown for each stable achievement unit key. */
export const ACHIEVEMENT_UNIT_LABELS: Readonly<Record<AchievementUnit, string>> =
  Object.freeze({
    rounds: '局',
    days: '天',
    games: '款',
  });

/**
 * Map one stable unit key to its user-visible label.
 *
 * Unknown runtime keys fall back to the rounds label 「局」, matching the pure
 * rule module's default for an unknown badge id, so a future unit key never
 * leaks a raw identifier into visible copy. Only the table's own keys count,
 * so inherited prototype names such as `toString` or `__proto__` fall back
 * too instead of leaking a function or object into visible copy.
 */
export function achievementUnitLabel(unit: AchievementUnit): string {
  return Object.hasOwn(ACHIEVEMENT_UNIT_LABELS, unit)
    ? ACHIEVEMENT_UNIT_LABELS[unit]
    : ACHIEVEMENT_UNIT_LABELS.rounds;
}
