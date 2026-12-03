/**
 * Pure adapter from one 2048 final snapshot to the shared report summary.
 *
 * The engine owns the board and the score; this module is the only place that
 * projects them onto {@link ReportSummary}. It validates every runtime input
 * before mapping, so a missing, unknown or malformed snapshot returns the
 * shared placeholder summary instead of throwing. The caller supplies the
 * already formatted time label, so the adapter never reads a clock, the DOM or
 * storage and identical inputs always produce identical summaries.
 *
 * The mapping is fixed:
 * - game id and title identify the game on every card;
 * - a game over is a loss, while a snapshot still marked playing becomes
 *   "ended" (the run ended before the engine reached its game-over state);
 * - the headline number is the score;
 * - the two supporting numbers are the largest tile and the empty cell count,
 *   in that order;
 * - the accent is the game's own amber.
 */

import {
  reportSummaryPlaceholder,
  type ReportSummaryAdapter,
} from '../../share/report-summary';
import {
  BOARD_SIZE,
  type Game2048Snapshot,
  type Game2048Status,
} from './engine';

/** Display title carried by every 2048 report summary. */
export const GAME_2048_REPORT_TITLE = '2048';

/** 2048's amber accent, matching the registry metadata. */
export const GAME_2048_REPORT_ACCENT = '#fbbf24';

/** Every status a real 2048 snapshot may carry. */
const VALID_STATUSES: readonly Game2048Status[] = ['playing', 'gameover'];

/** The validated numbers the summary is built from. */
interface SnapshotNumbers {
  readonly score: number;
  readonly maxTile: number;
  readonly emptyCount: number;
  readonly status: Game2048Status;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a whole, non-negative count such as the score. */
function isCount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

/** True for a real engine tile: a power of two of at least 2. */
function isTileValue(value: unknown): value is number {
  if (!isCount(value) || value < 2) {
    return false;
  }
  const exponent = Math.log2(value);
  return Number.isInteger(exponent) && 2 ** exponent === value;
}

/** True for a status the engine can actually report. */
function isStatus(value: unknown): value is Game2048Status {
  return (
    typeof value === 'string' &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

function isTimeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Map a final snapshot status to the shared result. */
function toResult(status: Game2048Status): 'lost' | 'ended' {
  return status === 'gameover' ? 'lost' : 'ended';
}

/**
 * Validate the snapshot at runtime and derive the two supporting numbers.
 *
 * Returns null when the shape is not a real 4x4 engine snapshot. A board with
 * no tiles is rejected too: the engine never produces one, so it is not a
 * usable final state.
 */
function readSnapshot(snapshot: unknown): SnapshotNumbers | null {
  if (!isRecord(snapshot)) {
    return null;
  }

  const { size, board, score, status } = snapshot;
  if (size !== BOARD_SIZE || !isCount(score) || !isStatus(status)) {
    return null;
  }
  if (!Array.isArray(board) || board.length !== BOARD_SIZE) {
    return null;
  }

  let maxTile = 0;
  let emptyCount = 0;
  for (const row of board) {
    if (!Array.isArray(row) || row.length !== BOARD_SIZE) {
      return null;
    }
    for (const cell of row) {
      if (cell === null) {
        emptyCount += 1;
        continue;
      }
      if (!isTileValue(cell)) {
        return null;
      }
      if (cell > maxTile) {
        maxTile = cell;
      }
    }
  }

  if (emptyCount === BOARD_SIZE * BOARD_SIZE) {
    return null;
  }

  return { score, maxTile, emptyCount, status };
}

/**
 * Project one 2048 final snapshot onto the shared report summary.
 *
 * `timeLabel` is formatted by the caller; this function never reads a clock.
 * A malformed snapshot, an unknown status or a blank time label returns
 * {@link reportSummaryPlaceholder} with a fresh number array instead of
 * throwing. The board is read, never modified.
 */
export const toReportSummary: ReportSummaryAdapter<Game2048Snapshot> = (
  finalState,
  timeLabel,
) => {
  try {
    const numbers = readSnapshot(finalState);
    if (numbers === null || !isTimeLabel(timeLabel)) {
      return reportSummaryPlaceholder();
    }

    return {
      gameId: '2048',
      gameTitle: GAME_2048_REPORT_TITLE,
      result: toResult(numbers.status),
      primaryNumber: numbers.score,
      secondaryNumbers: [numbers.maxTile, numbers.emptyCount],
      timeLabel: timeLabel.trim(),
      accent: GAME_2048_REPORT_ACCENT,
    };
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
};
