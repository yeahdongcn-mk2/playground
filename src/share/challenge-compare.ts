/**
 * Pure comparison behind the challenge comparison card ("挑战比较卡").
 *
 * One finished round is compared with a friend's target: the comparison says
 * whether you won, lost, tied or could not be compared, and why. This module
 * implements the {@link CompareChallenge} signature owned by
 * `challenge-contract.ts` and reads the per-game direction from
 * {@link CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME}: minesweeper is lower-is-better
 * because its headline number is the clear time, the other five games are
 * higher-is-better because they report scores.
 *
 * The check order is the contract's, and the first matching reason wins:
 *
 * 1. no target at all -> `target-missing`;
 * 2. either game id outside {@link REPORT_SUMMARY_GAME_IDS} ->
 *    `unsupported-game`;
 * 3. two different games -> `game-mismatch`;
 * 4. a malformed display field -> `invalid-field`.
 *
 * The function is pure: it reads no clock, randomness, storage, DOM or
 * network, mutates neither side, and returns a fresh result object. The same
 * two sides always describe the same outcome, so the module runs unchanged in
 * Node and in the browser.
 */

import {
  CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME,
  type ChallengeComparableComparison,
  type ChallengeComparison,
  type ChallengeIncomparableComparison,
  type ChallengeReportableGameId,
  type ChallengeSide,
} from './challenge-contract';
import { REPORT_SUMMARY_GAME_IDS } from './report-summary';

/** True when `gameId` is one of the six games that implement a report summary. */
function isChallengeReportableGameId(
  gameId: unknown,
): gameId is ChallengeReportableGameId {
  return (
    typeof gameId === 'string' &&
    (REPORT_SUMMARY_GAME_IDS as readonly string[]).includes(gameId)
  );
}

/** True when `value` is a string with at least one non-whitespace character. */
function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * True when every display field an incomparable result needs is usable.
 *
 * `primaryNumber` must be a finite number: `NaN`, `±Infinity` and non-numbers
 * cannot be ordered, so they are reported as `invalid-field` instead of
 * silently producing a meaningless win or loss. Titles and time labels must be
 * non-blank strings, because a blank one cannot label the card's two sides.
 */
function hasValidFields(side: ChallengeSide): boolean {
  return (
    isNonEmptyText(side.gameTitle) &&
    Number.isFinite(side.primaryNumber) &&
    isNonEmptyText(side.timeLabel)
  );
}

/** One `incomparable` result; `target` is `null` only for a missing target. */
function incomparable(
  reason: ChallengeIncomparableComparison['reason'],
  yours: ChallengeSide,
  target: ChallengeSide | null,
): ChallengeIncomparableComparison {
  return { outcome: 'incomparable', reason, yours, target };
}

/**
 * Compares this round's side with a friend's target.
 *
 * Returns `win` / `loss` / `tie` when both sides are the same reportable game
 * with usable fields, and `incomparable` with the first matching contract
 * reason otherwise. A comparable result always carries both sides and a `null`
 * reason; an incomparable result carries your side, the actual target unless
 * the target itself is missing, and the concrete reason.
 *
 * `yours` and `target` are returned by reference, never copied or mutated, so
 * a renderer can use the exact snapshot it already holds.
 */
export function compareChallenge(
  yours: ChallengeSide,
  target: ChallengeSide | null,
): ChallengeComparison {
  if (target === null) {
    return incomparable('target-missing', yours, null);
  }

  const yourGameId = yours.gameId;
  const targetGameId = target.gameId;

  if (
    !isChallengeReportableGameId(yourGameId) ||
    !isChallengeReportableGameId(targetGameId)
  ) {
    return incomparable('unsupported-game', yours, target);
  }
  if (yourGameId !== targetGameId) {
    return incomparable('game-mismatch', yours, target);
  }
  if (!hasValidFields(yours) || !hasValidFields(target)) {
    return incomparable('invalid-field', yours, target);
  }

  if (yours.primaryNumber === target.primaryNumber) {
    return { outcome: 'tie', reason: null, yours, target };
  }

  const direction = CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME[yourGameId];
  const targetIsBetter =
    direction === 'higher-is-better'
      ? target.primaryNumber > yours.primaryNumber
      : target.primaryNumber < yours.primaryNumber;

  const outcome: ChallengeComparableComparison['outcome'] = targetIsBetter
    ? 'loss'
    : 'win';
  return { outcome, reason: null, yours, target };
}
