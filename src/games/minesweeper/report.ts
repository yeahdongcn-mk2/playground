/**
 * Pure adapter from one Minesweeper snapshot to the shared report summary.
 *
 * The engine owns the board, the clock and the status; this module is the only
 * place that projects them onto `src/share/report-summary.ts`. Every field the
 * summary reads is validated at runtime, so a malformed or unknown snapshot
 * falls back to the shared placeholder instead of throwing. The caller supplies
 * the already formatted time label and this module never reads the wall clock,
 * the DOM or storage, so identical inputs always produce identical summaries.
 *
 * The mapping is fixed:
 * - game id and title identify the game on every card;
 * - a won or lost game keeps that result, while a ready or still-playing game
 *   becomes "ended";
 * - the headline number is the elapsed time in seconds, rounded to one decimal
 *   place (zero is always positive zero, never -0);
 * - the three supporting numbers are the mine count (difficulty), the cell
 *   count (board size) and the remaining mine count; flags may exceed the mine
 *   count, so a negative remainder is shown as zero;
 * - the accent is the game's own pink.
 */

import {
  reportSummaryPlaceholder,
  type ReportSummary,
  type ReportSummaryAdapter,
} from '../../share/report-summary';
import type { MinesweeperSnapshot, MinesweeperStatus } from './engine';

/** Display title carried by every Minesweeper report summary. */
export const MINESWEEPER_REPORT_TITLE = '扫雷';

/** Minesweeper's accent, matching the registry metadata and the board. */
export const MINESWEEPER_REPORT_ACCENT = '#f472b6';

/** Seconds carry one decimal place, matching the game's clock readout. */
const ELAPSED_DECIMALS = 1;

/** Every status the engine can report; anything else is malformed input. */
const VALID_STATUSES: readonly MinesweeperStatus[] = [
  'ready',
  'playing',
  'won',
  'lost',
];

/** The validated facts the summary is built from. */
interface SnapshotFacts {
  readonly status: MinesweeperStatus;
  readonly elapsedSeconds: number;
  readonly mineCount: number;
  readonly cellCount: number;
  readonly remainingMines: number;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a whole, safe integer. */
function isSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** True for a whole safe integer, optionally with a minimum. */
function isCount(value: unknown, minimum = 0): value is number {
  return isSafeInteger(value) && value >= minimum;
}

/** True for a non-negative, finite duration in milliseconds. */
function isElapsedMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** True for a status the engine can actually report. */
function isStatus(value: unknown): value is MinesweeperStatus {
  return (
    typeof value === 'string' &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

/** Trim a caller label and reject a missing or blank one. */
function readTimeLabel(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const label = value.trim();
  return label.length === 0 ? null : label;
}

/** Map a finished or still-running game to the shared result. */
function toResult(status: MinesweeperStatus): ReportSummary['result'] {
  if (status === 'won') {
    return 'won';
  }
  if (status === 'lost') {
    return 'lost';
  }
  return 'ended';
}

/** Convert milliseconds to seconds rounded to one decimal, without negative zero. */
function toElapsedSeconds(elapsedMs: number): number {
  const scale = 10 ** ELAPSED_DECIMALS;
  const seconds = Math.round(elapsedMs / (1000 / scale)) / scale;
  return seconds === 0 ? 0 : seconds;
}

/**
 * Validate the snapshot fields the summary reads.
 *
 * Returns null when a required value is missing or unusable. The board itself
 * is deliberately not read: the summary is derived from the counters, so a
 * cell layout cannot change it and validating every cell would only make the
 * adapter more expensive without changing the result.
 */
function readSnapshot(snapshot: unknown): SnapshotFacts | null {
  if (!isRecord(snapshot)) {
    return null;
  }

  const { rows, cols, mineCount, remainingMines, elapsedMs, status } = snapshot;
  if (!isCount(rows, 1) || !isCount(cols, 1) || !isCount(mineCount, 1)) {
    return null;
  }
  if (!isStatus(status) || !isElapsedMs(elapsedMs)) {
    return null;
  }
  if (!isSafeInteger(remainingMines)) {
    return null;
  }

  const cellCount = rows * cols;
  if (!Number.isSafeInteger(cellCount) || mineCount >= cellCount) {
    return null;
  }

  return {
    status,
    elapsedSeconds: toElapsedSeconds(elapsedMs),
    mineCount,
    cellCount,
    remainingMines: Math.max(0, remainingMines),
  };
}

/**
 * Project one Minesweeper snapshot plus its caller-formatted time label onto
 * the shared report summary.
 *
 * A malformed snapshot, an unknown status or a blank time label returns the
 * shared placeholder instead of throwing; the defensive catch also keeps a
 * hostile getter from escaping. The fallback is a fresh object on every call,
 * so two calls are deep-equal without sharing their number arrays.
 */
export const toReportSummary: ReportSummaryAdapter<MinesweeperSnapshot> = (
  finalState,
  timeLabel,
) => {
  try {
    const facts = readSnapshot(finalState as unknown);
    const label = readTimeLabel(timeLabel);
    if (facts === null || label === null) {
      return reportSummaryPlaceholder();
    }

    return {
      gameId: 'minesweeper',
      gameTitle: MINESWEEPER_REPORT_TITLE,
      result: toResult(facts.status),
      primaryNumber: facts.elapsedSeconds,
      secondaryNumbers: [
        facts.mineCount,
        facts.cellCount,
        facts.remainingMines,
      ],
      timeLabel: label,
      accent: MINESWEEPER_REPORT_ACCENT,
    };
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
};
