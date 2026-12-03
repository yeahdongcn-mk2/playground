/**
 * Pure adapter from one Snake final state to the shared report summary.
 *
 * The engine already exposes everything a card needs: the score, the body
 * length and the current tick duration. This module is the single place that
 * projects those fields onto `src/share/report-summary.ts`; it never changes
 * engine state, reads a clock, touches the page or writes storage.
 *
 * The mapping is fixed:
 * - game id, title and the registry's lime accent identify the game;
 * - "won" stays a win, "gameover" is a loss and every non-terminal status
 *   becomes "ended";
 * - the headline number is the score;
 * - the two supporting numbers are the snake's body length and its current
 *   `stepMs` rhythm, both read directly from the snapshot.
 */

import {
  reportSummaryPlaceholder,
  type ReportCardResult,
  type ReportSummaryAdapter,
} from '../../share/report-summary';
import type { SnakeSnapshot, SnakeStatus } from './engine';

/** Display title carried by every Snake report summary. */
export const SNAKE_REPORT_SUMMARY_TITLE = '贪食蛇';

/** Snake's lime accent, matching the registry metadata. */
export const SNAKE_REPORT_SUMMARY_ACCENT = '#a3e635';

/** Every status the engine can report; anything else is malformed input. */
const VALID_STATUSES: readonly SnakeStatus[] = [
  'ready',
  'running',
  'paused',
  'gameover',
  'won',
];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a whole, non-negative number such as a score. */
function isCount(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  );
}

/** True for a positive, finite tick duration in milliseconds. */
function isStepMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** True for a status the engine can actually report. */
function isStatus(value: unknown): value is SnakeStatus {
  return (
    typeof value === 'string' &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

/** True for a caller-formatted label that carries at least one character. */
function isTimeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Map a finished or still-running snake round to the shared result. */
function toResult(status: SnakeStatus): ReportCardResult {
  if (status === 'won') {
    return 'won';
  }
  if (status === 'gameover') {
    return 'lost';
  }
  return 'ended';
}

/** The validated values the summary is built from. */
interface SnakeSummaryFields {
  readonly result: ReportCardResult;
  readonly score: number;
  readonly length: number;
  readonly stepMs: number;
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
): SnakeSummaryFields | null {
  if (!isRecord(finalState) || !isTimeLabel(timeLabel)) {
    return null;
  }

  const { score, snake, status, stepMs } = finalState;
  if (!isCount(score) || !isStatus(status) || !isStepMs(stepMs)) {
    return null;
  }
  if (!Array.isArray(snake) || snake.length === 0) {
    return null;
  }

  return {
    result: toResult(status),
    score,
    length: snake.length,
    stepMs,
    timeLabel: timeLabel.trim(),
  };
}

/**
 * Project one Snake snapshot plus its caller-formatted time label onto the
 * shared report summary.
 *
 * The function is pure and deterministic: the same snapshot and label always
 * produce the same summary, and two calls never share the number array. A
 * malformed snapshot, an unknown status or a blank label returns a fresh copy
 * of the shared placeholder.
 */
export const toReportSummary: ReportSummaryAdapter<SnakeSnapshot> = (
  finalState,
  timeLabel,
) => {
  try {
    const fields = readSummary(finalState, timeLabel);
    if (fields === null) {
      return reportSummaryPlaceholder();
    }

    return {
      gameId: 'snake',
      gameTitle: SNAKE_REPORT_SUMMARY_TITLE,
      result: fields.result,
      primaryNumber: fields.score,
      secondaryNumbers: [fields.length, fields.stepMs],
      timeLabel: fields.timeLabel,
      accent: SNAKE_REPORT_SUMMARY_ACCENT,
    };
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
};
