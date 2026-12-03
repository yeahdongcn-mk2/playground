/**
 * Single entry point that turns one game's final state into a report summary.
 *
 * Each real game owns a pure `report.ts` adapter with its own snapshot type.
 * This module is the only place that maps a public `gameId` onto the matching
 * adapter, so callers never have to switch on the game themselves and a future
 * game can be wired in one place.
 *
 * The dispatcher is deliberately a thin, defensive shell:
 * - an unknown `gameId` or a `finalState` that is not a non-array object
 *   returns the shared placeholder;
 * - when an adapter falls back (it returns the placeholder id "unknown"), the
 *   dispatcher returns a fresh shared placeholder instead of that adapter copy;
 * - a thrown error can never escape.
 *
 * It never reads the clock, the page or storage, never writes anything and
 * never mutates the state it is handed, so the same input always produces a
 * deep-equal summary.
 */

import {
  REPORT_SUMMARY_GAME_IDS,
  reportSummaryPlaceholder,
  type ReportSummary,
} from '../share/report-summary';
import type { Game2048Snapshot } from './2048/engine';
import { toReportSummary as to2048ReportSummary } from './2048/report';
import type { BreakoutSnapshot } from './breakout/engine';
import { toReportSummary as toBreakoutReportSummary } from './breakout/report';
import type { MinesweeperSnapshot } from './minesweeper/engine';
import { toReportSummary as toMinesweeperReportSummary } from './minesweeper/report';
import type { SnakeSnapshot } from './snake/engine';
import { toReportSummary as toSnakeReportSummary } from './snake/report';
import type { TetrisSnapshot } from './tetris/engine';
import { toReportSummary as toTetrisReportSummary } from './tetris/report';
import type { ZhenShaReportState } from './zhen-sha/report';
import { toReportSummary as toZhenShaReportSummary } from './zhen-sha/report';

/** One real game id the dispatcher can serve, in shared-contract order. */
export type ReportSummaryGameId = (typeof REPORT_SUMMARY_GAME_IDS)[number];

/** One adapter call behind the id lookup; the state is validated downstream. */
type ReportSummaryDispatch = (
  finalState: unknown,
  timeLabel: string,
) => ReportSummary;

/**
 * The six adapters, keyed by the ids the shared contract already publishes.
 *
 * The values are wrapped in local functions so one map can hold adapters with
 * different snapshot types without weakening their public types.
 */
const ADAPTERS: Readonly<Record<ReportSummaryGameId, ReportSummaryDispatch>> =
  {
    snake: (finalState, timeLabel) =>
      toSnakeReportSummary(finalState as SnakeSnapshot, timeLabel),
    tetris: (finalState, timeLabel) =>
      toTetrisReportSummary(finalState as TetrisSnapshot, timeLabel),
    '2048': (finalState, timeLabel) =>
      to2048ReportSummary(finalState as Game2048Snapshot, timeLabel),
    breakout: (finalState, timeLabel) =>
      toBreakoutReportSummary(finalState as BreakoutSnapshot, timeLabel),
    minesweeper: (finalState, timeLabel) =>
      toMinesweeperReportSummary(finalState as MinesweeperSnapshot, timeLabel),
    'zhen-sha': (finalState, timeLabel) =>
      toZhenShaReportSummary(finalState as ZhenShaReportState, timeLabel),
  };

/** True when `value` is one of the ids the shared contract publishes. */
function isReportSummaryGameId(
  value: unknown,
): value is ReportSummaryGameId {
  return (
    typeof value === 'string' &&
    (REPORT_SUMMARY_GAME_IDS as readonly string[]).includes(value)
  );
}

/**
 * True when a value can carry a snapshot.
 *
 * Arrays, functions and `null` are rejected: a real snapshot is always a
 * non-array object, and the adapters' own readers make the same distinction.
 */
function isObjectState(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Project one game's final state onto the shared report summary.
 *
 * `gameId` selects the adapter, `finalState` is that game's own snapshot and
 * `timeLabel` is the caller-formatted time text, so this module never owns
 * "now". An unknown id, a non-object state or an adapter fallback all return a
 * fresh `reportSummaryPlaceholder()`, and consecutive calls are deep-equal.
 */
export function toReportSummary(
  gameId: unknown,
  finalState: unknown,
  timeLabel: string,
): ReportSummary {
  try {
    if (!isReportSummaryGameId(gameId) || !isObjectState(finalState)) {
      return reportSummaryPlaceholder();
    }

    const adapter = ADAPTERS[gameId];
    const summary = adapter(finalState, timeLabel);
    // The adapters signal their fallback with the placeholder game id.
    return summary.gameId === gameId ? summary : reportSummaryPlaceholder();
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
}
