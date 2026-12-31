/**
 * Pure adapter from one Breakout final snapshot to the shared report summary.
 *
 * The engine owns the score, lives and level; this module is the only place
 * that projects them onto {@link ReportSummary}. It validates every runtime
 * input before mapping, so a missing, unknown or malformed snapshot returns
 * the shared placeholder summary instead of throwing. The caller supplies the
 * already formatted time label, so the adapter never reads a clock, the DOM or
 * storage and identical inputs always produce identical summaries.
 *
 * The mapping is fixed:
 * - game id and title identify the game on every card;
 * - a cleared level is a win, a game over is a loss, and a run that is still
 *   ready or running becomes "ended" (it ended before the engine declared an
 *   outcome);
 * - the headline number is the score;
 * - the two supporting numbers are the level and the remaining lives, in that
 *   order;
 * - the accent is the game's own cyan.
 */

import {
  reportSummaryPlaceholder,
  type ReportSummaryAdapter,
  isRecord,
  isCount,
  isTimeLabel,
} from '../../share/report-summary';
import type { BreakoutSnapshot, BreakoutStatus } from './engine';

/** Display title carried by every Breakout report summary. */
export const BREAKOUT_REPORT_TITLE = '打砖块';

/** Breakout's cyan accent, matching the registry metadata. */
export const BREAKOUT_REPORT_ACCENT = '#22d3ee';

/** Shared result for every status a Breakout snapshot can carry. */
const REPORT_RESULTS: Readonly<
  Record<BreakoutStatus, 'won' | 'lost' | 'ended'>
> = {
  ready: 'ended',
  running: 'ended',
  levelclear: 'won',
  gameover: 'lost',
};

/**
 * Project one Breakout final snapshot onto the shared report summary.
 *
 * `timeLabel` is formatted by the caller; this function never reads a clock.
 * A malformed snapshot, an unknown status or a blank time label returns
 * {@link reportSummaryPlaceholder} with a fresh number array instead of
 * throwing.
 */
export const toReportSummary: ReportSummaryAdapter<BreakoutSnapshot> = (
  finalState,
  timeLabel,
) => {
  try {
    if (!isRecord(finalState)) {
      return reportSummaryPlaceholder();
    }
    const { score, lives, level, status } = finalState;
    if (
      !isCount(score) ||
      !isCount(lives) ||
      !isCount(level, 1) ||
      typeof status !== 'string' ||
      !Object.hasOwn(REPORT_RESULTS, status) ||
      !isTimeLabel(timeLabel)
    ) {
      return reportSummaryPlaceholder();
    }

    return {
      gameId: 'breakout',
      gameTitle: BREAKOUT_REPORT_TITLE,
      result: REPORT_RESULTS[status as BreakoutStatus],
      primaryNumber: score,
      secondaryNumbers: [level, lives],
      timeLabel: timeLabel.trim(),
      accent: BREAKOUT_REPORT_ACCENT,
    };
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
};
