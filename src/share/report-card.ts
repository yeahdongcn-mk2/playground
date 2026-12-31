/**
 * Read-only contract for the shared report card ("战报卡").
 *
 * A report card freezes the summary of one finished game: which game it was,
 * the outcome, the headline number, up to three supporting numbers, a
 * caller-formatted time label and an accent colour. This module also owns the
 * shared summary game ids / placeholder and accent / time-label predicates so
 * every page and adapter reads one pure copy. It also owns the shared decimal
 * padding helpers used by the report-time label and daily date key, so both
 * read one import-free copy. It loads no other module and never reaches for a
 * clock, randomness, storage or the network, so the same input always
 * normalises to the same card.
 *
 * Drawing and PNG encoding live in later modules; they consume this contract
 * and the option types below, including the injectable canvas factory that lets
 * tests run without a real Canvas implementation.
 */

/** Design width of every exported report card (3:4 portrait). */
export const REPORT_CARD_WIDTH = 1080;

/** Design height of every exported report card (3:4 portrait). */
export const REPORT_CARD_HEIGHT = 1440;

/** Maximum number of supporting numbers one card may carry. */
export const REPORT_CARD_MAX_SECONDARY_NUMBERS = 3;

/** Game ids the shared card currently recognises. */
export const REPORT_CARD_KNOWN_GAME_IDS = [
  '2048',
  'blank',
  'breakout',
  'minesweeper',
  'snake',
  'tetris',
  'zhen-sha',
] as const;

/** A real game id the shared card knows how to label. */
export type ReportCardKnownGameId = (typeof REPORT_CARD_KNOWN_GAME_IDS)[number];

/** Placeholder id used when the caller's game id is missing or unknown. */
export const REPORT_CARD_UNKNOWN_GAME_ID = 'unknown';

/** A game id a normalised card can carry. */
export type ReportCardGameId =
  | ReportCardKnownGameId
  | typeof REPORT_CARD_UNKNOWN_GAME_ID;

/** Outcome of one finished game. */
export type ReportCardResult = 'won' | 'lost' | 'ended';

/** Every outcome the contract accepts, in display order. */
export const REPORT_CARD_RESULTS = ['won', 'lost', 'ended'] as const;

/** Field names reported by {@link ReportCardIssue}. */
export type ReportCardField =
  | 'gameId'
  | 'gameTitle'
  | 'result'
  | 'primaryNumber'
  | 'secondaryNumbers'
  | 'timeLabel'
  | 'accent';

/**
 * Immutable report-card value handed to the renderer and the PNG export.
 *
 * `timeLabel` is supplied by the caller: this module never reads a clock so
 * labels such as "2026-12-03 21:25" stay reproducible in tests and exports.
 * `accent` is a hex colour with 3, 6 or 8 digits.
 */
export interface ReportCard {
  readonly gameId: ReportCardGameId;
  readonly gameTitle: string;
  readonly result: ReportCardResult;
  readonly primaryNumber: number;
  readonly secondaryNumbers: readonly number[];
  readonly timeLabel: string;
  readonly accent: string;
}

/**
 * Fully explicit fallbacks for missing, unknown or malformed fields.
 *
 * The values are exported so adapters, the renderer and the tests all agree on
 * what "the placeholder" means instead of inventing their own defaults.
 */
export const REPORT_CARD_PLACEHOLDER: Readonly<ReportCard> = Object.freeze({
  gameId: REPORT_CARD_UNKNOWN_GAME_ID,
  gameTitle: '未知游戏',
  result: 'ended',
  primaryNumber: 0,
  secondaryNumbers: Object.freeze([]) as readonly number[],
  timeLabel: '时间未知',
  accent: '#857f87',
});

/** Game ids that implement the report-summary contract, in registry order. */
export const REPORT_SUMMARY_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

/**
 * Explicit fallback for an illegal or unknown final-state summary.
 *
 * This is a read-only copy of {@link REPORT_CARD_PLACEHOLDER} with its own
 * array, so the two placeholders never share mutable structure.
 */
export const REPORT_SUMMARY_PLACEHOLDER: Readonly<ReportCard> = Object.freeze({
  ...REPORT_CARD_PLACEHOLDER,
  secondaryNumbers: Object.freeze([
    ...REPORT_CARD_PLACEHOLDER.secondaryNumbers,
  ]),
});

/** Builds one fresh placeholder summary with its own number array. */
export function reportSummaryPlaceholder(): ReportCard {
  return {
    ...REPORT_SUMMARY_PLACEHOLDER,
    secondaryNumbers: [...REPORT_SUMMARY_PLACEHOLDER.secondaryNumbers],
  };
}

/** True for a caller-formatted label that carries at least one character. */
export function isTimeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** True for a supported report-card accent colour string. */
export function isReportCardAccent(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value);
}

/** One field that had to fall back to a placeholder value. */
export interface ReportCardIssue {
  readonly field: ReportCardField;
  readonly reason: string;
}

/** Outcome of {@link validateReportCard}. */
export interface ReportCardValidation {
  readonly ok: boolean;
  readonly issues: readonly ReportCardIssue[];
}

/**
 * Options for drawing a card on an existing 2D context.
 *
 * The design is authored at {@link REPORT_CARD_WIDTH} x
 * {@link REPORT_CARD_HEIGHT} and scaled to the caller's backing size.
 */
export interface ReportCardRenderOptions {
  readonly width?: number;
  readonly height?: number;
}

/**
 * Creates the offscreen canvas that owns one exported report-card bitmap.
 *
 * The renderer accepts this factory instead of creating a canvas itself, so
 * unit tests can inject a fake and no drawing module has to know how a canvas
 * is obtained. The default factory is therefore allowed to be the only place
 * that touches the platform.
 */
export type ReportCardCanvasFactory = (
  width: number,
  height: number,
) => HTMLCanvasElement;

/** Options for encoding a card as PNG bytes. */
export interface ReportCardExportOptions {
  /**
   * Injectable offscreen canvas factory. When omitted, the renderer's default
   * factory is used.
   */
  readonly createCanvas?: ReportCardCanvasFactory;
}

/** Options for downloading a card PNG. */
export interface ReportCardDownloadOptions extends ReportCardExportOptions {
  /**
   * Caller-supplied timestamp used in the file name. The module never reads a
   * wall clock, so the caller owns "now" and tests stay deterministic.
   */
  readonly timestamp: number;
}

/** The accepted accent colour shape: #rgb, #rrggbb or #rrggbbaa. */
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** True when `value` is one of the game ids the shared card recognises. */
export function isReportCardKnownGameId(
  value: unknown,
): value is ReportCardKnownGameId {
  return (
    typeof value === 'string' &&
    (REPORT_CARD_KNOWN_GAME_IDS as readonly string[]).includes(value)
  );
}

/** True when `value` is one of the six report-summary game ids. */
export function isReportSummaryGameId(
  value: unknown,
): value is (typeof REPORT_SUMMARY_GAME_IDS)[number] {
  return (
    typeof value === 'string' &&
    (REPORT_SUMMARY_GAME_IDS as readonly string[]).includes(value)
  );
}

/** Zero-pad one non-negative integer to at least `width` decimal digits. */
export function padDecimal(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/**
 * Join local calendar components as `YYYY-MM-DD` without validating them.
 *
 * Callers that must reject impossible dates validate the result with the
 * strict date-key parser; this helper only owns the shared zero-padding and
 * separator layout.
 */
export function formatDateKeyParts(
  year: number,
  month: number,
  day: number,
): string {
  return `${padDecimal(year, 4)}-${padDecimal(month, 2)}-${padDecimal(day, 2)}`;
}

/** Join local clock components as `HH:mm` with shared zero-padding. */
export function formatClockParts(hours: number, minutes: number): string {
  return `${padDecimal(hours, 2)}:${padDecimal(minutes, 2)}`;
}

interface Assessment {
  readonly card: ReportCard;
  readonly issues: readonly ReportCardIssue[];
}

function asRecord(input: unknown): Readonly<Record<string, unknown>> | null {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Readonly<Record<string, unknown>>)
    : null;
}

/**
 * Mirrors `isNonNegativeFinite` in `core/validation.ts`.
 *
 * This module has no imports by contract, so the tiny predicate is kept local
 * and exported only as a test seam; `tests/unit/shared-layer-contracts.test.ts`
 * pins the two copies equivalent.
 */
export function isNonNegativeFinite(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= 0
  );
}

function readGameId(
  record: Readonly<Record<string, unknown>> | null,
  issues: ReportCardIssue[],
): ReportCardGameId {
  const raw = record?.gameId;
  if (typeof raw !== 'string') {
    issues.push({
      field: 'gameId',
      reason: 'gameId is missing or is not a string',
    });
    return REPORT_CARD_PLACEHOLDER.gameId;
  }

  const value = raw.trim();
  if (!isReportCardKnownGameId(value)) {
    issues.push({
      field: 'gameId',
      reason: 'gameId is not a game the shared card recognises',
    });
    return REPORT_CARD_PLACEHOLDER.gameId;
  }
  return value;
}

function readNonBlankText(
  record: Readonly<Record<string, unknown>> | null,
  issues: ReportCardIssue[],
  field: 'gameTitle' | 'timeLabel',
): string {
  const raw = record?.[field];
  if (typeof raw !== 'string') {
    issues.push({
      field,
      reason: `${field} is missing or is not a string`,
    });
    return REPORT_CARD_PLACEHOLDER[field];
  }

  const value = raw.trim();
  if (value.length === 0) {
    issues.push({ field, reason: `${field} is blank` });
    return REPORT_CARD_PLACEHOLDER[field];
  }
  return value;
}

function readResult(
  record: Readonly<Record<string, unknown>> | null,
  issues: ReportCardIssue[],
): ReportCardResult {
  const raw = record?.result;
  if (raw !== 'won' && raw !== 'lost' && raw !== 'ended') {
    issues.push({
      field: 'result',
      reason: 'result must be "won", "lost" or "ended"',
    });
    return REPORT_CARD_PLACEHOLDER.result;
  }
  return raw;
}

function readPrimaryNumber(
  record: Readonly<Record<string, unknown>> | null,
  issues: ReportCardIssue[],
): number {
  const raw = record?.primaryNumber;
  if (!isNonNegativeFinite(raw)) {
    issues.push({
      field: 'primaryNumber',
      reason: 'primaryNumber must be a finite, non-negative number',
    });
    return REPORT_CARD_PLACEHOLDER.primaryNumber;
  }
  return raw;
}

function readSecondaryNumbers(
  record: Readonly<Record<string, unknown>> | null,
  issues: ReportCardIssue[],
): readonly number[] {
  const raw = record?.secondaryNumbers;
  if (!Array.isArray(raw)) {
    issues.push({
      field: 'secondaryNumbers',
      reason: 'secondaryNumbers is missing or is not an array',
    });
    return [];
  }

  const values = raw as readonly unknown[];
  if (values.length > REPORT_CARD_MAX_SECONDARY_NUMBERS) {
    issues.push({
      field: 'secondaryNumbers',
      reason: 'secondaryNumbers has more than three entries',
    });
  }

  const kept = values.slice(0, REPORT_CARD_MAX_SECONDARY_NUMBERS);
  if (kept.some((value) => !isNonNegativeFinite(value))) {
    issues.push({
      field: 'secondaryNumbers',
      reason: 'secondaryNumbers contains a non-finite or negative number',
    });
  }
  return kept.map((value) =>
    isNonNegativeFinite(value) ? value : REPORT_CARD_PLACEHOLDER.primaryNumber,
  );
}


function readAccent(
  record: Readonly<Record<string, unknown>> | null,
  issues: ReportCardIssue[],
): string {
  const raw = record?.accent;
  if (typeof raw !== 'string') {
    issues.push({
      field: 'accent',
      reason: 'accent is missing or is not a string',
    });
    return REPORT_CARD_PLACEHOLDER.accent;
  }

  const value = raw.trim();
  if (!isReportCardAccent(value)) {
    issues.push({
      field: 'accent',
      reason: 'accent must be a 3, 6 or 8 digit hex colour',
    });
    return REPORT_CARD_PLACEHOLDER.accent;
  }
  return value;
}

/**
 * Normalise any input into a card plus the list of fields that changed.
 *
 * The same field-by-field rules power both exported helpers, so validation and
 * fallback can never disagree.
 */
function assessReportCard(input: unknown): Assessment {
  const record = asRecord(input);
  const issues: ReportCardIssue[] = [];
  const card: ReportCard = {
    gameId: readGameId(record, issues),
    gameTitle: readNonBlankText(record, issues, 'gameTitle'),
    result: readResult(record, issues),
    primaryNumber: readPrimaryNumber(record, issues),
    secondaryNumbers: readSecondaryNumbers(record, issues),
    timeLabel: readNonBlankText(record, issues, 'timeLabel'),
    accent: readAccent(record, issues),
  };
  return { card, issues };
}

/**
 * Check a card without throwing.
 *
 * `ok` is true only when every field is usable as-is. Otherwise each fallback
 * field is named in `issues`, in card field order. A missing or malformed
 * object reports every field; a partial card reports only its missing fields.
 */
export function validateReportCard(input: unknown): ReportCardValidation {
  const { issues } = assessReportCard(input);
  return { ok: issues.length === 0, issues };
}

/**
 * Turn any input into a renderable card without throwing.
 *
 * Missing, unknown and malformed fields are replaced by the explicit values in
 * {@link REPORT_CARD_PLACEHOLDER}: unknown game ids become "unknown", invalid
 * results become "ended", numbers become 0 and text becomes its placeholder.
 * At most {@link REPORT_CARD_MAX_SECONDARY_NUMBERS} supporting numbers survive.
 */
export function normalizeReportCard(input: unknown): ReportCard {
  return assessReportCard(input).card;
}

/**
 * Build the PNG file name for one card and one caller-supplied timestamp.
 *
 * The game id and the timestamp both appear verbatim (an unrecognised id falls
 * back to "unknown"), so the name is stable for a re-export of the same card
 * and caller clock.
 */
export function reportCardPngFilename(
  card: Pick<ReportCard, 'gameId'>,
  timestamp: number,
): string {
  const gameId = isReportCardKnownGameId(card.gameId)
    ? card.gameId
    : REPORT_CARD_UNKNOWN_GAME_ID;
  const stamp = Number.isFinite(timestamp) ? `${timestamp}` : '0';
  return `report-card-${gameId}-${stamp}.png`;
}
