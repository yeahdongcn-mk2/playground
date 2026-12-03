/**
 * Pure adapter from one Zhen Sha settlement to the shared report-card contract.
 *
 * The engine owns the duel numbers and `settlement.ts` owns the battle seal;
 * this module is the single place that projects those numbers onto
 * `src/share/report-card.ts`. It validates every runtime input before mapping,
 * so a malformed call falls back to the shared placeholder card instead of
 * throwing. The caller supplies the already formatted time label and this
 * module never reads the wall clock, so identical inputs always normalise to
 * identical cards.
 *
 * The mapping is fixed:
 * - game id and title identify the game on every card;
 * - a won or lost duel keeps that result, while a duel that is still playing
 *   becomes "ended"; an unrecognised status falls back to the placeholder;
 * - the headline number is the perfect-parry count;
 * - the three supporting numbers are elapsed seconds, boss phase and the
 *   number of blade-light arcs;
 * - the accent is the game's own gold.
 */

import {
  REPORT_CARD_PLACEHOLDER,
  normalizeReportCard,
  type ReportCard,
  type ReportCardResult,
} from '../../share/report-card';
import type { ZhenShaStatus } from './engine';
import type { ZhenShaSettlement } from './settlement';

/** Display title carried by every Zhen Sha report card. */
export const ZHEN_SHA_REPORT_CARD_TITLE = '镇煞';

/** Zhen Sha's gold accent, matching the seal and the registry metadata. */
export const ZHEN_SHA_REPORT_CARD_ACCENT = '#f6c453';

/** Seconds carry one decimal place, matching the seal's elapsed readout. */
const ELAPSED_DECIMALS = 1;

/** Every status a caller may hand in; anything else is malformed input. */
const VALID_STATUSES: readonly ZhenShaStatus[] = ['playing', 'won', 'lost'];

/** The validated numbers the card is built from. */
interface SettlementNumbers {
  readonly perfects: number;
  readonly elapsedSeconds: number;
  readonly bossPhase: number;
  readonly slashCount: number;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a whole, non-negative count such as perfect parries. */
function isCount(value: unknown, minimum = 0): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum
  );
}

/** True for a non-negative, finite duration in milliseconds. */
function isElapsedMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** True for a status the engine can actually report. */
function isStatus(value: unknown): value is ZhenShaStatus {
  return (
    typeof value === 'string' &&
    (VALID_STATUSES as readonly string[]).includes(value)
  );
}

function isTimeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Map a finished or still-running duel to the shared result. */
function toResult(status: ZhenShaStatus): ReportCardResult {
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
 * Validate the settlement at runtime.
 *
 * Returns null when any number needed for the card is missing or unusable.
 * An empty slash trail is treated as malformed input: a real duel always
 * records at least the win/lose event that its seal draws a trail from.
 */
function readSettlement(settlement: unknown): SettlementNumbers | null {
  if (!isRecord(settlement)) {
    return null;
  }

  const { perfects, elapsedMs, boss, slashes } = settlement;
  if (!isCount(perfects) || !isElapsedMs(elapsedMs)) {
    return null;
  }

  if (!isRecord(boss)) {
    return null;
  }
  const { name, phase } = boss;
  if (typeof name !== 'string' || name.trim().length === 0) {
    return null;
  }
  if (!isCount(phase, 1)) {
    return null;
  }

  if (!Array.isArray(slashes) || slashes.length === 0) {
    return null;
  }

  return {
    perfects,
    elapsedSeconds: toElapsedSeconds(elapsedMs),
    bossPhase: phase,
    slashCount: slashes.length,
  };
}

/** A fresh copy of the shared placeholder, so callers never share one array. */
function placeholderCard(): ReportCard {
  return { ...REPORT_CARD_PLACEHOLDER, secondaryNumbers: [] };
}

/**
 * Project one settlement plus its final status onto the shared report card.
 *
 * `timeLabel` is formatted by the caller; this function never reads a clock.
 * Missing fields, an unrecognised status and an empty slash trail all return
 * {@link REPORT_CARD_PLACEHOLDER} instead of throwing. The normaliser adds a
 * second guard so a card that reaches a renderer is always usable.
 */
export function toReportCard(
  settlement: ZhenShaSettlement,
  status: ZhenShaStatus,
  timeLabel: string,
): ReportCard {
  try {
    const numbers = readSettlement(settlement);
    if (numbers === null || !isStatus(status) || !isTimeLabel(timeLabel)) {
      return placeholderCard();
    }

    return normalizeReportCard({
      gameId: 'zhen-sha',
      gameTitle: ZHEN_SHA_REPORT_CARD_TITLE,
      result: toResult(status),
      primaryNumber: numbers.perfects,
      secondaryNumbers: [
        numbers.elapsedSeconds,
        numbers.bossPhase,
        numbers.slashCount,
      ],
      timeLabel,
      accent: ZHEN_SHA_REPORT_CARD_ACCENT,
    });
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return placeholderCard();
  }
}
