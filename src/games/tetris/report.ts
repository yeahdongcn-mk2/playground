/**
 * Pure adapter from one Tetris final state to the shared report summary.
 *
 * The engine already exposes everything a card needs: the score, the cleared
 * line count and the level. This module is the single place that projects
 * those fields onto `src/share/report-summary.ts`; it never changes engine
 * state, reads a clock, touches the page or writes storage.
 *
 * The mapping is fixed:
 * - game id, title and the registry's violet accent identify the game;
 * - "gameover" is a loss and every non-terminal status becomes "ended";
 * - the headline number is the score;
 * - the two supporting numbers are the cleared lines and the current level.
 */

import {
  reportSummaryPlaceholder,
  type ReportCardResult,
  type ReportSummaryAdapter,
} from '../../share/report-summary';
import type { TetrisSnapshot, TetrisStatus } from './engine';

/** Display title carried by every Tetris report summary. */
export const TETRIS_REPORT_SUMMARY_TITLE = '俄罗斯方块';

/** Tetris's violet accent, matching the registry metadata. */
export const TETRIS_REPORT_SUMMARY_ACCENT = '#c084fc';

/** Every status the engine can report; anything else is malformed input. */
const VALID_STATUSES: readonly TetrisStatus[] = [
  'ready',
  'running',
  'paused',
  'gameover',
];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a whole, non-negative number such as a score or line count. */
function isCount(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  );
}

/** True for a level the engine can actually be on. */
function isLevel(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** True for a status the engine can actually report. */
function isStatus(value: unknown): value is TetrisStatus {
  return (
    typeof value === 'string' &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

/** True for a caller-formatted label that carries at least one character. */
function isTimeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Map a finished or still-running Tetris round to the shared result. */
function toResult(status: TetrisStatus): ReportCardResult {
  return status === 'gameover' ? 'lost' : 'ended';
}

/** The validated values the summary is built from. */
interface TetrisSummaryFields {
  readonly result: ReportCardResult;
  readonly score: number;
  readonly lines: number;
  readonly level: number;
  readonly timeLabel: string;
}

/**
 * Validate the snapshot at runtime and read the card-visible numbers.
 *
 * Returns null when the snapshot cannot describe a card, so a malformed or
 * unknown input falls back to the shared placeholder instead of throwing.
 */
function readSummary(
  finalState: unknown,
  timeLabel: unknown,
): TetrisSummaryFields | null {
  if (!isRecord(finalState) || !isTimeLabel(timeLabel)) {
    return null;
  }

  const { score, lines, level, status } = finalState;
  if (!isCount(score) || !isCount(lines) || !isLevel(level) || !isStatus(status)) {
    return null;
  }

  return {
    result: toResult(status),
    score,
    lines,
    level,
    timeLabel: timeLabel.trim(),
  };
}

/**
 * Project one Tetris snapshot plus its caller-formatted time label onto the
 * shared report summary.
 *
 * The function is pure and deterministic: the same snapshot and label always
 * produce the same summary, and two calls never share the number array. A
 * malformed snapshot, an unknown status or a blank label returns a fresh copy
 * of the shared placeholder.
 */
export const toReportSummary: ReportSummaryAdapter<TetrisSnapshot> = (
  finalState,
  timeLabel,
) => {
  try {
    const fields = readSummary(finalState, timeLabel);
    if (fields === null) {
      return reportSummaryPlaceholder();
    }

    return {
      gameId: 'tetris',
      gameTitle: TETRIS_REPORT_SUMMARY_TITLE,
      result: fields.result,
      primaryNumber: fields.score,
      secondaryNumbers: [fields.lines, fields.level],
      timeLabel: fields.timeLabel,
      accent: TETRIS_REPORT_SUMMARY_ACCENT,
    };
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
};
