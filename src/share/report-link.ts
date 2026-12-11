/**
 * Share-link codec for a finished game's report card ("战报深链").
 *
 * A report link carries only the seven summary fields of the shared
 * {@link ReportCard}: game id, title, result, headline number, at most three
 * supporting numbers, a caller-formatted time label and an accent colour. It
 * never carries the board, the replay or a high-score table, so the same short
 * code is enough to re-render the card on another device.
 *
 * The wire format is a versioned JSON object encoded as unpadded base64url.
 * Chinese titles and time labels go through {@link TextEncoder} /
 * {@link TextDecoder}, so the bytes are UTF-8 rather than the Latin-1 bytes a
 * platform base64 helper would produce from the JSON text.
 *
 * This module is pure: it imports only the report-card contract and the shared
 * unpadded base64url codec, and never reads a clock, storage, the DOM or the
 * network. Encoding is deterministic for a given card, and decoding never
 * throws for malformed input.
 */

import { bytesToBase64Url, base64UrlToBytes } from './base64url';
import {
  REPORT_CARD_MAX_SECONDARY_NUMBERS,
  isReportCardKnownGameId,
  type ReportCard,
} from './report-card';

/** Current payload version. A decoder rejects every other value. */
export const REPORT_LINK_VERSION = 1;

/** Hard ceiling on one encoded code, applied before any decoding work. */
export const REPORT_LINK_MAX_CODE_LENGTH = 2048;

/** Upper bound on the title and time label, in UTF-16 code units. */
export const REPORT_LINK_MAX_TEXT_LENGTH = 120;

/** Why {@link decodeReportLink} rejected a code. */
export type ReportLinkErrorCode =
  | 'not-a-string'
  | 'empty'
  | 'too-long'
  | 'invalid-base64url'
  | 'invalid-utf8'
  | 'invalid-json'
  | 'invalid-payload'
  | 'unsupported-version'
  | 'unknown-game'
  | 'invalid-field';

/** A rejected link, with a stable machine code and a human-readable message. */
export interface ReportLinkError {
  readonly ok: false;
  readonly code: ReportLinkErrorCode;
  readonly message: string;
}

/** Discriminated outcome of {@link decodeReportLink}. */
export type ReportLinkDecodeResult =
  | { readonly ok: true; readonly card: ReportCard }
  | ReportLinkError;

/** The exact fields carried on the wire, in a fixed order. */
interface ReportLinkPayload {
  readonly version: number;
  readonly gameId: string;
  readonly gameTitle: string;
  readonly result: string;
  readonly primaryNumber: number;
  readonly secondaryNumbers: readonly number[];
  readonly timeLabel: string;
  readonly accent: string;
}

/** Same accepted accent shape as the report-card contract. */
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= 0
  );
}

function isLinkText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= REPORT_LINK_MAX_TEXT_LENGTH
  );
}

function failure(
  code: ReportLinkErrorCode,
  message: string,
): ReportLinkError {
  return { ok: false, code, message };
}

function encodeJson(payload: ReportLinkPayload): string {
  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new TypeError('无法编码战报链接：战报卡无法序列化');
  }
  return bytesToBase64Url(new TextEncoder().encode(json));
}

/**
 * Validate the decoded payload and rebuild a card.
 *
 * Every field is checked against the shared report-card rules: the game must be
 * one of the registered ids, the result and accent must be in range, numbers
 * must be finite and non-negative, the supporting-number list must not exceed
 * the card budget, and text must be non-blank and within the link budget.
 */
function cardFromPayload(payload: unknown): ReportLinkDecodeResult {
  if (!isRecord(payload)) {
    return failure('invalid-payload', '战报链接内容必须是 JSON 对象');
  }

  if (payload.version !== REPORT_LINK_VERSION) {
    return failure(
      'unsupported-version',
      `战报链接版本不受支持（需要 ${REPORT_LINK_VERSION}）`,
    );
  }

  const rawGameId = payload.gameId;
  if (typeof rawGameId !== 'string') {
    return failure('invalid-field', 'gameId 缺失或不是字符串');
  }
  if (!isReportCardKnownGameId(rawGameId)) {
    return failure('unknown-game', `战报链接包含未知游戏：${rawGameId}`);
  }

  const result = payload.result;
  if (result !== 'won' && result !== 'lost' && result !== 'ended') {
    return failure('invalid-field', 'result 必须是 won、lost 或 ended');
  }

  const primaryNumber = payload.primaryNumber;
  if (!isNonNegativeFiniteNumber(primaryNumber)) {
    return failure('invalid-field', 'primaryNumber 必须是非负有限数字');
  }

  const rawSecondaryNumbers = payload.secondaryNumbers;
  if (!Array.isArray(rawSecondaryNumbers)) {
    return failure('invalid-field', 'secondaryNumbers 必须是数组');
  }
  const secondarySource: readonly unknown[] = rawSecondaryNumbers;
  if (secondarySource.length > REPORT_CARD_MAX_SECONDARY_NUMBERS) {
    return failure(
      'invalid-field',
      `secondaryNumbers 不能超过 ${REPORT_CARD_MAX_SECONDARY_NUMBERS} 项`,
    );
  }
  const secondaryNumbers: number[] = [];
  for (const value of secondarySource) {
    if (!isNonNegativeFiniteNumber(value)) {
      return failure('invalid-field', 'secondaryNumbers 只能包含非负有限数字');
    }
    secondaryNumbers.push(value);
  }

  const gameTitle = payload.gameTitle;
  if (!isLinkText(gameTitle)) {
    return failure(
      'invalid-field',
      `gameTitle 必须是 1-${REPORT_LINK_MAX_TEXT_LENGTH} 个字符的字符串`,
    );
  }

  const timeLabel = payload.timeLabel;
  if (!isLinkText(timeLabel)) {
    return failure(
      'invalid-field',
      `timeLabel 必须是 1-${REPORT_LINK_MAX_TEXT_LENGTH} 个字符的字符串`,
    );
  }

  const accent = payload.accent;
  if (typeof accent !== 'string' || !HEX_COLOR.test(accent)) {
    return failure('invalid-field', 'accent 必须是 3、6 或 8 位十六进制颜色');
  }

  return {
    ok: true,
    card: {
      gameId: rawGameId,
      gameTitle,
      result,
      primaryNumber,
      secondaryNumbers,
      timeLabel,
      accent,
    },
  };
}

/**
 * Encode one report card into a shareable base64url code.
 *
 * Only the seven summary fields are serialised. The result is deterministic for
 * the same input and contains no board, replay or high-score data.
 *
 * The card must describe a real finished game. The report-summary placeholder
 * (`gameId: 'unknown'`) is an error fallback, not a shareable result, so a
 * caller must not encode it. Any malformed value is a programming error, so
 * this function throws `TypeError` instead of silently producing a link that
 * decoding would reject.
 */
export function encodeReportLink(card: ReportCard): string {
  if (!isRecord(card)) {
    throw new TypeError('无法编码战报链接：战报卡必须是对象');
  }

  const payload: ReportLinkPayload = {
    version: REPORT_LINK_VERSION,
    gameId: card.gameId,
    gameTitle: card.gameTitle,
    result: card.result,
    primaryNumber: card.primaryNumber,
    secondaryNumbers: card.secondaryNumbers,
    timeLabel: card.timeLabel,
    accent: card.accent,
  };

  const assessed = cardFromPayload(payload);
  if (!assessed.ok) {
    throw new TypeError(`无法编码战报链接：${assessed.message}`);
  }

  const code = encodeJson(payload);
  if (code.length > REPORT_LINK_MAX_CODE_LENGTH) {
    throw new TypeError(
      `无法编码战报链接：编码后超过 ${REPORT_LINK_MAX_CODE_LENGTH} 个字符`,
    );
  }
  return code;
}

/**
 * Decode a shareable code back into a report card without ever throwing.
 *
 * Malformed base64url, invalid UTF-8, non-JSON text, unknown versions, unknown
 * games, out-of-range fields and overlong codes all return a discriminated
 * error result with a stable `code`.
 */
export function decodeReportLink(code: string): ReportLinkDecodeResult {
  if (typeof code !== 'string') {
    return failure('not-a-string', '战报链接必须是非空字符串');
  }
  if (code.length === 0) {
    return failure('empty', '战报链接为空');
  }
  if (code.length > REPORT_LINK_MAX_CODE_LENGTH) {
    return failure(
      'too-long',
      `战报链接超过 ${REPORT_LINK_MAX_CODE_LENGTH} 个字符`,
    );
  }

  const bytes = base64UrlToBytes(code);
  if (bytes === null) {
    return failure('invalid-base64url', '战报链接不是合法的 base64url');
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return failure('invalid-utf8', '战报链接不是合法的 UTF-8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure('invalid-json', '战报链接内容不是合法的 JSON');
  }

  return cardFromPayload(parsed);
}

/**
 * Build the canonical `#/report/<game>/<code>` href for one code.
 *
 * The game id comes from a known report card (not from the encoder) and the
 * code is `encodeReportLink` output, so both are already URL-safe path
 * segments. Callers must not pass arbitrary user text here.
 */
export function reportHref(gameId: string, code: string): string {
  return `#/report/${gameId}/${code}`;
}
