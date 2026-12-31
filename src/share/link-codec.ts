/**
 * Shared transport codec for the three share-link wire formats.
 *
 * Challenge, ghost and report links all carry one versioned JSON object as
 * unpadded base64url over UTF-8 bytes. The three modules used to keep their
 * own JSON/UTF-8/base64url pipeline; this module is the single implementation.
 * Each link keeps its own length ceilings, payload validation, error codes and
 * exact Chinese error copy, passing its three transport messages in and
 * mapping the returned code straight back to its own result union.
 *
 * The base64url, UTF-8, report-card wire validation and transport codecs live
 * here so the three links share one pure implementation. It imports only the
 * pure base64url, report-card contract and core validation helpers, touches no
 * DOM, storage, clock, randomness or network, and decoding never throws for
 * malformed input.
 */

import { isNonNegativeFinite } from '../core/validation';
import { base64UrlToBytes, bytesToBase64Url } from './base64url';
import {
  REPORT_CARD_MAX_SECONDARY_NUMBERS,
  isReportCardAccent,
  isReportCardKnownGameId,
  type ReportCard,
} from './report-card';

const UTF8_ENCODER = new TextEncoder();

/** Encode one string to its UTF-8 bytes. */
export function encodeUtf8(text: string): Uint8Array {
  return UTF8_ENCODER.encode(text);
}

/** Exact UTF-8 byte length of a string, matching stored and exported bytes. */
export function utf8ByteLength(text: string): number {
  return encodeUtf8(text).length;
}

/** Options for {@link decodeUtf8}. */
export interface DecodeUtf8Options {
  /** Keep a leading U+FEFF in the decoded text instead of stripping it. */
  readonly preserveBom?: boolean;
}

/**
 * Decode UTF-8 bytes, throwing on invalid input.
 *
 * `preserveBom` keeps a leading byte-order mark so JSON parsing can reject it.
 */
export function decodeUtf8(
  bytes: Uint8Array,
  options: DecodeUtf8Options = {},
): string {
  return new TextDecoder('utf-8', {
    fatal: true,
    ignoreBOM: options.preserveBom === true,
  }).decode(bytes);
}

/** One link-specific rejection code and its exact error copy. */
export interface ReportCardWireError<TCode extends string = string> {
  readonly code: TCode;
  readonly message: string;
}

/** Content-field validation order presets for {@link validateReportCardWire}. */
export type ReportCardWireFieldOrder = 'text-first' | 'result-first';

type ReportCardWireField =
  | 'gameTitle'
  | 'result'
  | 'primaryNumber'
  | 'secondaryNumbers'
  | 'timeLabel'
  | 'accent';

const REPORT_CARD_WIRE_FIELD_ORDERS: Readonly<
  Record<ReportCardWireFieldOrder, readonly ReportCardWireField[]>
> = {
  'text-first': [
    'gameTitle',
    'result',
    'primaryNumber',
    'secondaryNumbers',
    'timeLabel',
    'accent',
  ],
  'result-first': [
    'result',
    'primaryNumber',
    'secondaryNumbers',
    'gameTitle',
    'timeLabel',
    'accent',
  ],
};

/** Link-specific configuration for {@link validateReportCardWire}. */
export interface ReportCardWireOptions<TCode extends string> {
  /** Maximum UTF-16 code units accepted for `gameTitle` and `timeLabel`. */
  readonly maxTextLength: number;
  /** Prefix prepended to every generated field message (e.g. `战报卡 `). */
  readonly messagePrefix: string;
  /** Error code used for every field failure (e.g. `invalid-field`). */
  readonly invalidFieldCode: TCode;
  /** Failure used when `gameId` is missing or not a string. */
  readonly missingGameId: ReportCardWireError<TCode>;
  /** Failure used when `gameId` is a string outside the report-card games. */
  readonly unknownGame: (rawGameId: string) => ReportCardWireError<TCode>;
  /** When set, the card game id must equal this outer game id. */
  readonly expectedGameId?: string;
  /** Failure used when `expectedGameId` is set and the card disagrees. */
  readonly gameMismatch?: ReportCardWireError<TCode>;
  /**
   * Content-field validation order; defaults to `'text-first'` (challenge link
   * order). Report links pass `'result-first'` to keep their historical
   * first-error code and copy for multi-field payloads.
   */
  readonly fieldOrder?: ReportCardWireFieldOrder;
}

/** Validated card or the first link-specific field failure. */
export type ReportCardWireResult<TCode extends string = string> =
  | { readonly ok: true; readonly card: ReportCard }
  | ({ readonly ok: false } & ReportCardWireError<TCode>);

function isLinkText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

/**
 * Validate one report-card-shaped record and rebuild the seven known fields.
 *
 * The game id is checked first (missing, unknown, optional outer-game match);
 * the remaining content fields run in {@link ReportCardWireOptions.fieldOrder}
 * so each link keeps its historical first-error message. Extra properties are
 * dropped, so the accepted card is the one callers can safely reuse.
 */
export function validateReportCardWire<TCode extends string>(
  value: Readonly<Record<string, unknown>>,
  options: ReportCardWireOptions<TCode>,
): ReportCardWireResult<TCode> {
  const rawGameId = value.gameId;
  if (typeof rawGameId !== 'string') {
    return { ok: false, ...options.missingGameId };
  }
  if (!isReportCardKnownGameId(rawGameId)) {
    return { ok: false, ...options.unknownGame(rawGameId) };
  }
  if (
    options.expectedGameId !== undefined &&
    rawGameId !== options.expectedGameId &&
    options.gameMismatch !== undefined
  ) {
    return { ok: false, ...options.gameMismatch };
  }

  const prefix = options.messagePrefix;
  const maxTextLength = options.maxTextLength;
  const invalidField = (message: string): ReportCardWireResult<TCode> => ({
    ok: false,
    code: options.invalidFieldCode,
    message: `${prefix}${message}`,
  });

  const card: {
    gameId: typeof rawGameId;
    gameTitle: string;
    result: ReportCard['result'];
    primaryNumber: number;
    secondaryNumbers: number[];
    timeLabel: string;
    accent: string;
  } = {
    gameId: rawGameId,
    gameTitle: '',
    result: 'ended',
    primaryNumber: 0,
    secondaryNumbers: [],
    timeLabel: '',
    accent: '#000',
  };

  const order =
    REPORT_CARD_WIRE_FIELD_ORDERS[options.fieldOrder ?? 'text-first'];
  for (const field of order) {
    switch (field) {
      case 'gameTitle': {
        const gameTitle = value.gameTitle;
        if (!isLinkText(gameTitle, maxTextLength)) {
          return invalidField(
            `gameTitle 必须是 1-${maxTextLength} 个字符的字符串`,
          );
        }
        card.gameTitle = gameTitle;
        break;
      }
      case 'result': {
        const result = value.result;
        if (result !== 'won' && result !== 'lost' && result !== 'ended') {
          return invalidField('result 必须是 won、lost 或 ended');
        }
        card.result = result;
        break;
      }
      case 'primaryNumber': {
        const primaryNumber = value.primaryNumber;
        if (!isNonNegativeFinite(primaryNumber)) {
          return invalidField('primaryNumber 必须是非负有限数字');
        }
        card.primaryNumber = primaryNumber;
        break;
      }
      case 'secondaryNumbers': {
        const rawSecondaryNumbers = value.secondaryNumbers;
        if (!Array.isArray(rawSecondaryNumbers)) {
          return invalidField('secondaryNumbers 必须是数组');
        }
        const secondarySource: readonly unknown[] = rawSecondaryNumbers;
        if (secondarySource.length > REPORT_CARD_MAX_SECONDARY_NUMBERS) {
          return invalidField(
            `secondaryNumbers 不能超过 ${REPORT_CARD_MAX_SECONDARY_NUMBERS} 项`,
          );
        }
        const secondaryNumbers: number[] = [];
        for (const candidate of secondarySource) {
          if (!isNonNegativeFinite(candidate)) {
            return invalidField('secondaryNumbers 只能包含非负有限数字');
          }
          secondaryNumbers.push(candidate);
        }
        card.secondaryNumbers = secondaryNumbers;
        break;
      }
      case 'timeLabel': {
        const timeLabel = value.timeLabel;
        if (!isLinkText(timeLabel, maxTextLength)) {
          return invalidField(
            `timeLabel 必须是 1-${maxTextLength} 个字符的字符串`,
          );
        }
        card.timeLabel = timeLabel;
        break;
      }
      case 'accent': {
        const accent = value.accent;
        if (!isReportCardAccent(accent)) {
          return invalidField('accent 必须是 3、6 或 8 位十六进制颜色');
        }
        card.accent = accent;
        break;
      }
    }
  }

  return { ok: true, card };
}

/** Stable transport error codes shared by every share-link format. */
export type LinkCodecErrorCode =
  | 'invalid-base64url'
  | 'invalid-utf8'
  | 'invalid-json';

/** Localized failure copy for one link format's transport errors. */
export interface LinkCodecMessages {
  readonly invalidBase64Url: string;
  readonly invalidUtf8: string;
  readonly invalidJson: string;
}

/** Outcome of decoding one link's transport layer. */
export type LinkCodecDecodeResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      readonly code: LinkCodecErrorCode;
      readonly message: string;
    };

/**
 * Encode one already-validated payload as base64url(UTF-8(JSON)).
 *
 * `unencodableMessage` is the link-specific `TypeError` message used when
 * `JSON.stringify` returns `undefined`.
 */
export function encodeLinkPayload(
  payload: unknown,
  unencodableMessage: string,
): string {
  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new TypeError(unencodableMessage);
  }
  return bytesToBase64Url(encodeUtf8(json));
}

/**
 * Decode base64url(UTF-8(JSON)) into one unknown JSON value.
 *
 * `preserveBom` keeps a leading byte-order mark in the decoded text so
 * `JSON.parse` rejects it instead of accepting a second byte spelling of the
 * same payload. Every failure returns the link's own message with the shared
 * stable transport code; nothing is thrown.
 */
export function decodeLinkPayload(
  code: string,
  messages: LinkCodecMessages,
  preserveBom = false,
): LinkCodecDecodeResult {
  const bytes = base64UrlToBytes(code);
  if (bytes === null) {
    return {
      ok: false,
      code: 'invalid-base64url',
      message: messages.invalidBase64Url,
    };
  }

  let text: string;
  try {
    text = decodeUtf8(bytes, { preserveBom });
  } catch {
    return { ok: false, code: 'invalid-utf8', message: messages.invalidUtf8 };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: 'invalid-json', message: messages.invalidJson };
  }

  return { ok: true, value: parsed };
}
