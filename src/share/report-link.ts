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
 * This module is pure: it imports only the report-card contract and never
 * reads a clock, storage, the DOM or the network. Encoding is deterministic for
 * a given card, and decoding never throws for malformed input.
 */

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

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Same accepted accent shape as the report-card contract. */
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Mask left over in a two-character final quantum after removing data bits. */
const BASE64_URL_TWO_CHAR_PAD_MASK = 0x0f;

/** Mask left over in a three-character final quantum after removing data bits. */
const BASE64_URL_THREE_CHAR_PAD_MASK = 0x03;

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

/** Value of one base64url alphabet character, or -1 when it is not one. */
function base64UrlValue(char: string): number {
  const code = char.charCodeAt(0);
  if (code >= 65 && code <= 90) {
    return code - 65;
  }
  if (code >= 97 && code <= 122) {
    return code - 71;
  }
  if (code >= 48 && code <= 57) {
    return code + 4;
  }
  if (char === '-') {
    return 62;
  }
  if (char === '_') {
    return 63;
  }
  return -1;
}

/** Encode bytes as unpadded base64url without platform base64 helpers. */
function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const hasSecond = index + 1 < bytes.length;
    const second = hasSecond ? (bytes[index + 1] ?? 0) : 0;
    const hasThird = index + 2 < bytes.length;
    const third = hasThird ? (bytes[index + 2] ?? 0) : 0;
    const quantum = (first << 16) | (second << 8) | third;

    out += BASE64URL_ALPHABET[(quantum >> 18) & 0x3f] ?? '';
    out += BASE64URL_ALPHABET[(quantum >> 12) & 0x3f] ?? '';
    if (hasSecond) {
      out += BASE64URL_ALPHABET[(quantum >> 6) & 0x3f] ?? '';
    }
    if (hasThird) {
      out += BASE64URL_ALPHABET[quantum & 0x3f] ?? '';
    }
  }
  return out;
}

/**
 * Decode unpadded base64url, or return `null` for anything else.
 *
 * The final-quantum masks reject encodings with non-zero unused bits, so an
 * accepted code has exactly one canonical spelling and the source text cannot
 * smuggle in padding or standard-base64 characters.
 */
function base64UrlToBytes(code: string): Uint8Array | null {
  if (code.length % 4 === 1) {
    return null;
  }

  const bytes: number[] = [];
  for (let index = 0; index < code.length; index += 4) {
    const chunk = code.slice(index, index + 4);
    const first = base64UrlValue(chunk[0] ?? '');
    const second = base64UrlValue(chunk[1] ?? '');
    if (first < 0 || second < 0) {
      return null;
    }

    bytes.push((first << 2) | (second >> 4));

    if (chunk.length === 2) {
      if ((second & BASE64_URL_TWO_CHAR_PAD_MASK) !== 0) {
        return null;
      }
      continue;
    }

    const third = base64UrlValue(chunk[2] ?? '');
    if (third < 0) {
      return null;
    }
    bytes.push(((second & 0x0f) << 4) | (third >> 2));

    if (chunk.length === 3) {
      if ((third & BASE64_URL_THREE_CHAR_PAD_MASK) !== 0) {
        return null;
      }
      continue;
    }

    const fourth = base64UrlValue(chunk[3] ?? '');
    if (fourth < 0) {
      return null;
    }
    bytes.push(((third & 0x03) << 6) | fourth);
  }
  return Uint8Array.from(bytes);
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
