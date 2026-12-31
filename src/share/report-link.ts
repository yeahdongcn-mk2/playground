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
 * This module is pure: it imports the shared validation, report-card contract,
 * link codec and card-wire validation helpers, and never reads a clock,
 * storage, the DOM or the network. Encoding is deterministic for a given card,
 * and decoding never throws for malformed input.
 */

import { isRecord } from '../core/validation';
import type { ReportCard } from './report-card';
import { messageFailure as failure } from './failure';
import { decodeLinkPayload, encodeLinkPayload } from './link-codec';
import { validateReportCardWire } from './report-card-wire';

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

function encodeJson(payload: ReportLinkPayload): string {
  return encodeLinkPayload(payload, '无法编码战报链接：战报卡无法序列化');
}

/**
 * Validate the decoded payload and rebuild a card.
 *
 * Every field is checked against the shared report-card wire rules: the game
 * must be one of the registered ids, the result and accent must be in range,
 * numbers must be finite and non-negative, the supporting-number list must not
 * exceed the card budget, and text must be non-blank and within the link
 * budget.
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

  const assessed = validateReportCardWire(payload, {
    maxTextLength: REPORT_LINK_MAX_TEXT_LENGTH,
    messagePrefix: '',
    invalidFieldCode: 'invalid-field',
    // Report links historically checked result, numbers and text in this
    // order; keep their first-error code and copy for multi-field payloads.
    fieldOrder: 'result-first',
    missingGameId: {
      code: 'invalid-field',
      message: 'gameId 缺失或不是字符串',
    },
    unknownGame: (rawGameId) => ({
      code: 'unknown-game',
      message: `战报链接包含未知游戏：${rawGameId}`,
    }),
  });
  if (!assessed.ok) {
    return failure(assessed.code, assessed.message);
  }
  return { ok: true, card: assessed.card };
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

  const decoded = decodeLinkPayload(code, {
    invalidBase64Url: '战报链接不是合法的 base64url',
    invalidUtf8: '战报链接不是合法的 UTF-8',
    invalidJson: '战报链接内容不是合法的 JSON',
  });
  if (!decoded.ok) {
    return failure(decoded.code, decoded.message);
  }

  return cardFromPayload(decoded.value);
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
