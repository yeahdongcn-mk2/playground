/**
 * Shared contract for the challenge comparison card ("挑战比较卡").
 *
 * One finished round can be compared with a friend's challenge target: the
 * comparison says whether you won, lost, tied or could not be compared, and why.
 * This module owns only the result types, the stable outcome copy, the
 * incomparable-reason enum, the per-game direction table and the comparison
 * function signature. The comparison logic, the link codec and the result block
 * live in later modules and consume this contract.
 *
 * The module is deliberately pure: it loads only the report-summary contract
 * (from which it derives the six reportable games), never reads a clock,
 * randomness, storage, the browser or the network. The same comparison always
 * describes the same round.
 */

import type { REPORT_SUMMARY_GAME_IDS } from './report-summary';
import type { ReportCardGameId } from './report-card';

/** A game id that has a report summary and can therefore be compared. */
export type ChallengeReportableGameId =
  (typeof REPORT_SUMMARY_GAME_IDS)[number];

/** Every outcome a challenge comparison can produce, in display order. */
export const CHALLENGE_OUTCOMES = [
  'win',
  'loss',
  'tie',
  'incomparable',
] as const;

/**
 * Outcome of comparing your round with a friend's target.
 *
 * `win` / `loss` / `tie` mean the two rounds were comparable, `incomparable`
 * means the comparison could not be decided and
 * {@link ChallengeIncomparableComparison.reason} explains why.
 */
export type ChallengeOutcome = (typeof CHALLENGE_OUTCOMES)[number];

/**
 * The only copy each outcome may show.
 *
 * These four labels are the stable, user-visible outcome words: 胜 / 负 / 平 /
 * 无法比较. Renderers must read them from here instead of inventing their own
 * wording, so the same outcome never reads differently in two places.
 */
export const CHALLENGE_OUTCOME_LABELS = Object.freeze({
  win: '胜',
  loss: '负',
  tie: '平',
  incomparable: '无法比较',
} as const satisfies Readonly<Record<ChallengeOutcome, string>>);

/**
 * Why two rounds could not be compared, in check order, and in the four
 * categories the comparison must report.
 *
 * - `target-missing`: there is no friend target at all.
 * - `unsupported-game`: a side's game id is not one of the six reportable games.
 * - `game-mismatch`: the two rounds are from different games.
 * - `invalid-field`: a comparable field is missing or malformed.
 *
 * The first matching reason wins when several apply, so the order above is the
 * contract later comparison code follows.
 */
export const CHALLENGE_INCOMPARABLE_REASONS = [
  'target-missing',
  'unsupported-game',
  'game-mismatch',
  'invalid-field',
] as const;

/** One reason an outcome can be `incomparable`. */
export type ChallengeIncomparableReason =
  (typeof CHALLENGE_INCOMPARABLE_REASONS)[number];

/** The two possible rules for reading a game's headline number. */
export const CHALLENGE_PRIMARY_DIRECTIONS = [
  'higher-is-better',
  'lower-is-better',
] as const;

/**
 * Which way a game's primary number is read.
 *
 * `higher-is-better` means a larger number wins; `lower-is-better` means a
 * smaller number wins.
 */
export type ChallengePrimaryDirection =
  (typeof CHALLENGE_PRIMARY_DIRECTIONS)[number];

/**
 * The fixed primary-number direction for each of the six reportable games.
 *
 * Minesweeper is the only lower-is-better game because its headline number is
 * the clear time; the other five report scores, where a larger number is better.
 * The record is keyed by {@link ChallengeReportableGameId}, so adding a game to
 * {@link REPORT_SUMMARY_GAME_IDS} without a direction fails the type check.
 */
export const CHALLENGE_PRIMARY_DIRECTIONS_BY_GAME = Object.freeze({
  snake: 'higher-is-better',
  tetris: 'higher-is-better',
  '2048': 'higher-is-better',
  breakout: 'higher-is-better',
  minesweeper: 'lower-is-better',
  'zhen-sha': 'higher-is-better',
} as const satisfies Readonly<
  Record<ChallengeReportableGameId, ChallengePrimaryDirection>
>);

/**
 * The display fields one side of a challenge comparison needs.
 *
 * The shape is a subset of the shared report card, so a finished round's
 * `ReportSummary` can be passed straight in. `gameId` is the raw
 * {@link ReportCardGameId}, not proof that the round is comparable: see
 * {@link CompareChallenge} for the validation and narrowing the comparison
 * implementation must perform. `timeLabel` is the caller's already-formatted
 * text: this module never formats or reads a clock.
 */
export interface ChallengeSide {
  readonly gameId: ReportCardGameId;
  readonly gameTitle: string;
  readonly primaryNumber: number;
  readonly timeLabel: string;
}

/** Two rounds that were compared; `target` is guaranteed to be present. */
export interface ChallengeComparableComparison {
  readonly outcome: Extract<ChallengeOutcome, 'win' | 'loss' | 'tie'>;
  /** Always `null`: a comparable result has no incomparable reason. */
  readonly reason: null;
  readonly yours: ChallengeSide;
  readonly target: ChallengeSide;
}

/** Two rounds that could not be compared; `reason` says why. */
export interface ChallengeIncomparableComparison {
  readonly outcome: Extract<ChallengeOutcome, 'incomparable'>;
  readonly reason: ChallengeIncomparableReason;
  readonly yours: ChallengeSide;
  /** `null` only when the target itself is missing. */
  readonly target: ChallengeSide | null;
}

/**
 * The full result of one comparison.
 *
 * Aliases {@link ChallengeComparableComparison} and
 * {@link ChallengeIncomparableComparison}: a renderer switches on `outcome` and
 * then reads a non-null `target` or a concrete `reason` without extra checks.
 * Both variants always carry your side; the friend's side is `null` only when
 * the target is missing.
 */
export type ChallengeComparison =
  | ChallengeComparableComparison
  | ChallengeIncomparableComparison;

/**
 * Signature of the pure comparison function later implemented as
 * `compareChallenge`.
 *
 * `yours` is this round's side, `target` is the friend's target or `null` when
 * none was supplied. Both arrive as raw card snapshots: the implementation
 * validates each game id against {@link REPORT_SUMMARY_GAME_IDS} itself,
 * reports `unsupported-game` when either side is outside it and narrows the id
 * to {@link ChallengeReportableGameId} before reading the direction table. The
 * function must not read a clock, storage or the network; it returns
 * {@link ChallengeComparison} and can report every incomparable reason in
 * {@link CHALLENGE_INCOMPARABLE_REASONS}.
 */
export type CompareChallenge = (
  yours: ChallengeSide,
  target: ChallengeSide | null,
) => ChallengeComparison;
