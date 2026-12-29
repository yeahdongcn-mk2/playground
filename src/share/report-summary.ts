/**
 * Shared contract for a finished game's report summary ("战报摘要").
 *
 * A summary is exactly the read-only {@link ReportSummary} shape the report
 * card renders, so a game can describe its result without importing the
 * renderer, the export code or the card module. Six real games implement the
 * contract through {@link ReportSummaryAdapter}; the blank example game is
 * deliberately absent because it has no result to report.
 *
 * This module owns only the interface and the explicit fallback. It loads
 * nothing from a game module, never reads a clock, the browser or storage, and
 * the caller supplies `timeLabel`, so the same final state always produces the
 * same summary.
 */

import type { ReportCard, ReportCardResult } from './report-card';
import { REPORT_CARD_PLACEHOLDER } from './report-card';

/** One finished game's summary; identical to the shared report card shape. */
export type ReportSummary = ReportCard;

/**
 * Re-exported so a game adapter can type its outcome without loading the card
 * module. It is the same union the report card uses.
 */
export type { ReportCardResult };

/**
 * Turns one game's final state into a report summary.
 *
 * `finalState` is the game's own snapshot and `timeLabel` is the
 * caller-formatted time text, so the adapter never owns "now" and stays a pure
 * function.
 */
export type ReportSummaryAdapter<State> = (
  finalState: State,
  timeLabel: string,
) => ReportSummary;

/**
 * Game ids that implement the report-summary contract, in registry order.
 *
 * The blank example game is excluded on purpose: it has no result to summarise.
 */
export const REPORT_SUMMARY_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

/**
 * Explicit fallback for an illegal or unknown final state.
 *
 * This is a read-only copy of {@link REPORT_CARD_PLACEHOLDER} with its own
 * array, so the two modules never share mutable structure.
 */
export const REPORT_SUMMARY_PLACEHOLDER: Readonly<ReportSummary> =
  Object.freeze({
    ...REPORT_CARD_PLACEHOLDER,
    secondaryNumbers: Object.freeze([
      ...REPORT_CARD_PLACEHOLDER.secondaryNumbers,
    ]),
  });

/**
 * Builds one fresh placeholder summary.
 *
 * Every call returns a new object with a new `secondaryNumbers` array, so a
 * caller can hold the fallback without aliasing another call's summary. The
 * values are deterministic: two calls are deep-equal.
 */
export function reportSummaryPlaceholder(): ReportSummary {
  return {
    ...REPORT_SUMMARY_PLACEHOLDER,
    secondaryNumbers: [...REPORT_SUMMARY_PLACEHOLDER.secondaryNumbers],
  };
}

/**
 * True for a non-null, non-array object. Report adapters validate untrusted
 * snapshots with this loose record guard before reading fields.
 */
export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a whole safe integer, optionally with a minimum. */
export function isCount(
  value: unknown,
  minimum = 0,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum
  );
}

/** True for a non-negative, finite duration in milliseconds. */
export function isElapsedMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** True for a caller-formatted label that carries at least one character. */
export function isTimeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
