/**
 * Shared contract for a finished game's report summary ("战报摘要").
 *
 * A summary is exactly the read-only {@link ReportSummary} shape the report
 * card renders, so a game can describe its result without importing the
 * renderer, the export code or the card module. Six real games implement the
 * contract through {@link ReportSummaryAdapter}; the blank example game is
 * deliberately absent because it has no result to report.
 *
 * The fallback values live in the import-free report-card contract so the
 * entry and every lazy chunk load one shared copy.
 */

import type { ReportCard, ReportCardResult } from './report-card';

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

export {
  REPORT_SUMMARY_GAME_IDS,
  REPORT_SUMMARY_PLACEHOLDER,
  isReportSummaryGameId,
  isTimeLabel,
  reportSummaryPlaceholder,
} from './report-card';

/**
 * Loose record and count guards re-exported from the shared validation module
 * so report adapters keep one import site and never carry local copies.
 */
export { isCount, isRecord } from '../core/validation';

/** True for a non-negative, finite duration in milliseconds. */
export { isNonNegativeFinite as isElapsedMs } from '../core/validation';
