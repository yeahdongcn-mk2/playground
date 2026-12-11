/**
 * Share-link codec for one Zhen Sha ghost run ("幽灵链接").
 *
 * A ghost link carries everything needed to replay a finished duel on another
 * device: the schema version, the seed and opening wind-up both duels share,
 * the recorded logical inputs at absolute fixed ticks, and the recorded
 * result. The payload is a versioned JSON object encoded as unpadded
 * base64url, so the link can travel through chat and be pasted back.
 *
 * The JSON fields are written in one fixed order and every input is a compact
 * `[actionIndex, tick]` pair, so the same run always produces exactly the same
 * code. The codec follows the same handwritten base64url helpers as
 * `challenge-link.ts` and `report-link.ts`; no platform base64 dependency is
 * added.
 *
 * This module is pure apart from {@link ghostSettlementUrl}'s optional
 * `document` lookup: it never reads a clock, storage, randomness or the
 * network. Decoding never throws: it returns a discriminated result with a
 * stable code that is either a transport problem of this codec or one of the
 * ghost contract's own validation codes. The decoded run is rebuilt through
 * `validateGhostRun`, so unknown wire fields never reach a replayed run.
 */

import {
  GHOST_ACTIONS,
  GHOST_MAX_INPUTS,
  GHOST_RUN_VERSION,
  GHOST_VALIDATION_ERROR_CODES,
  validateGhostRun,
  type GhostInput,
  type GhostRun,
} from './ghost-contract';

/** Schema version written to and accepted from a ghost link. */
export const GHOST_LINK_VERSION = GHOST_RUN_VERSION;

/**
 * Hard ceiling on one encoded ghost code, applied before any decoding work.
 *
 * A typical 100-input duel encodes to well under two kilobytes, so the
 * ceiling covers ordinary recordings with room to spare. A recording near
 * `GHOST_MAX_INPUTS` would encode past this ceiling, so `encodeGhostLink`
 * throws `TypeError` for it rather than producing a code decoding rejects.
 */
export const GHOST_LINK_MAX_CODE_LENGTH = 8192;

/** The only game a ghost link may open. */
export const GHOST_LINK_GAME_ID = 'zhen-sha';

/** Every stable reason a ghost code can be rejected. */
export const GHOST_LINK_ERROR_CODES = [
  'not-a-string',
  'empty',
  'too-long',
  'invalid-base64url',
  'invalid-utf8',
  'invalid-json',
  ...GHOST_VALIDATION_ERROR_CODES,
] as const;

/** Stable rejection code returned by {@link decodeGhostLink}. */
export type GhostLinkErrorCode = (typeof GHOST_LINK_ERROR_CODES)[number];

/** A rejected ghost code; the code is stable and the message is fixed. */
export interface GhostLinkError {
  readonly ok: false;
  readonly code: GhostLinkErrorCode;
  readonly message: string;
}

/** A successfully decoded ghost run. */
export interface GhostLinkSuccess {
  readonly ok: true;
  readonly run: GhostRun;
}

/** Discriminated outcome of {@link decodeGhostLink}. */
export type GhostLinkDecodeResult = GhostLinkSuccess | GhostLinkError;

/** Options for {@link ghostSettlementUrl}. */
export interface GhostSettlementUrlOptions {
  /** Document whose page path is used. Defaults to the global document. */
  readonly document?: Document;
  /**
   * Absolute page URL used instead of `document.baseURI`. The current query
   * and hash are dropped, just like the document-derived path.
   */
  readonly baseUrl?: string;
}

/** The exact wire shape, in a fixed field order. */
interface GhostWirePayload {
  readonly version: number;
  readonly seed: number;
  readonly firstTelegraphTicks: number;
  readonly inputs: readonly (readonly [number, number])[];
  readonly result: {
    readonly status: string;
    readonly elapsedMs: number;
    readonly perfects: number;
  };
}

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/*
 * The base64url helpers below mirror the private helpers in challenge-link.ts
 * and report-link.ts: this module owns its wire codec and does not import
 * another codec's private implementation. The canonicality masks reject
 * non-zero unused bits, so every accepted code has exactly one spelling and
 * the source text cannot smuggle in padding or standard-base64 characters.
 */

/** Mask left over in a two-character final quantum after removing data bits. */
const BASE64_URL_TWO_CHAR_PAD_MASK = 0x0f;

/** Mask left over in a three-character final quantum after removing data bits. */
const BASE64_URL_THREE_CHAR_PAD_MASK = 0x03;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failure(
  code: GhostLinkErrorCode,
  message: string,
): GhostLinkError {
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
 * accepted code has exactly one canonical spelling.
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

function encodeJson(payload: unknown): string {
  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new TypeError('无法编码幽灵链接：幽灵内容无法序列化');
  }
  return bytesToBase64Url(new TextEncoder().encode(json));
}

/**
 * Turn the compact wire inputs back into contract inputs.
 *
 * The length is checked before any element, so a payload carrying too many
 * inputs always reports `too-many-inputs` instead of whichever malformed pair
 * happens to come first.
 */
function inputsFromWire(
  value: unknown,
): { readonly ok: true; readonly inputs: GhostInput[] } | GhostLinkError {
  if (!Array.isArray(value)) {
    return failure('inputs', '幽灵链接的 inputs 必须是数组');
  }
  if (value.length > GHOST_MAX_INPUTS) {
    return failure(
      'too-many-inputs',
      `幽灵记录最多包含 ${GHOST_MAX_INPUTS} 个输入`,
    );
  }

  const inputs: GhostInput[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const pair: unknown = value[index];
    if (!Array.isArray(pair) || pair.length !== 2) {
      return failure(
        'input',
        `幽灵链接 inputs[${index}] 必须是 [动作索引, tick] 对`,
      );
    }
    const actionIndex: unknown = pair[0];
    const action =
      typeof actionIndex === 'number' && Number.isInteger(actionIndex)
        ? GHOST_ACTIONS[actionIndex]
        : undefined;
    if (action === undefined) {
      return failure(
        'action',
        `幽灵链接 inputs[${index}] 的动作索引必须是 0-${GHOST_ACTIONS.length - 1} 的整数`,
      );
    }
    // The tick is validated with every other field by `validateGhostRun`.
    inputs.push({ action, tick: pair[1] as number });
  }
  return { ok: true, inputs };
}

/**
 * Rebuild a run from decoded JSON.
 *
 * Only the contract's known top-level fields are read; nested inputs are
 * converted from action indices, and the result is passed through as an
 * untrusted value so `validateGhostRun` owns every field check and rebuilds a
 * clean result. Unknown wire fields therefore never enter the accepted run.
 *
 * The input envelope is checked before the contract's seed and opening fields:
 * the pairs must be mapped into contract inputs before validation can run, so
 * a payload malformed in both places reports `inputs` or `too-many-inputs`
 * first. Every code still belongs to the contract's stable set.
 */
function runFromWire(value: unknown): GhostLinkDecodeResult {
  if (!isRecord(value)) {
    return failure('not-object', '幽灵记录必须是对象');
  }
  if (value.version !== GHOST_LINK_VERSION) {
    return failure(
      'version',
      `幽灵记录版本必须是 ${GHOST_LINK_VERSION}`,
    );
  }

  const converted = inputsFromWire(value.inputs);
  if (!converted.ok) {
    return converted;
  }

  const validation = validateGhostRun({
    version: value.version,
    seed: value.seed,
    firstTelegraphTicks: value.firstTelegraphTicks,
    inputs: converted.inputs,
    result: value.result,
  });
  if (!validation.ok) {
    return failure(validation.code, validation.message);
  }
  return { ok: true, run: validation.run };
}

/** Build the exact wire object for one validated run. */
function wireFromRun(run: GhostRun): GhostWirePayload {
  return {
    version: GHOST_LINK_VERSION,
    seed: run.seed,
    firstTelegraphTicks: run.firstTelegraphTicks,
    inputs: run.inputs.map(
      (input): readonly [number, number] => [
        GHOST_ACTIONS.indexOf(input.action),
        input.tick,
      ],
    ),
    result: {
      status: run.result.status,
      elapsedMs: run.result.elapsedMs,
      perfects: run.result.perfects,
    },
  };
}

/**
 * Encode one ghost run into a shareable base64url code.
 *
 * The run is validated first, so a malformed recording is a programming error
 * and throws `TypeError` instead of producing a code decoding would reject.
 * The result is deterministic for the same run.
 */
export function encodeGhostLink(run: GhostRun): string {
  const validation = validateGhostRun(run);
  if (!validation.ok) {
    throw new TypeError(`无法编码幽灵链接：${validation.message}`);
  }

  const code = encodeJson(wireFromRun(validation.run));
  if (code.length > GHOST_LINK_MAX_CODE_LENGTH) {
    throw new TypeError(
      `无法编码幽灵链接：编码后超过 ${GHOST_LINK_MAX_CODE_LENGTH} 个字符`,
    );
  }
  return code;
}

/**
 * Decode a ghost code without ever throwing.
 *
 * A non-string, empty, overlong, malformed base64url, invalid UTF-8 or
 * non-JSON code reports its own stable error. A well-formed payload then goes
 * through the ghost contract's version and field validation, so unknown
 * versions, bad seeds, malformed inputs and impossible results report the same
 * stable codes and messages as {@link validateGhostRun}.
 */
export function decodeGhostLink(code: unknown): GhostLinkDecodeResult {
  if (typeof code !== 'string') {
    return failure('not-a-string', '幽灵链接必须是字符串');
  }
  if (code.length === 0) {
    return failure('empty', '幽灵链接为空');
  }
  if (code.length > GHOST_LINK_MAX_CODE_LENGTH) {
    return failure(
      'too-long',
      `幽灵链接超过 ${GHOST_LINK_MAX_CODE_LENGTH} 个字符`,
    );
  }

  const bytes = base64UrlToBytes(code);
  if (bytes === null) {
    return failure('invalid-base64url', '幽灵链接不是合法的 base64url');
  }

  let text: string;
  try {
    // Keeping a leading byte-order mark in the text makes JSON.parse reject
    // it. Otherwise the decoder would strip the mark and accept a second byte
    // spelling of the same payload.
    text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
  } catch {
    return failure('invalid-utf8', '幽灵链接不是合法的 UTF-8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure('invalid-json', '幽灵链接内容不是合法的 JSON');
  }

  return runFromWire(parsed);
}

/**
 * Build the canonical `#/games/zhen-sha?ghost=<code>` href for one code.
 *
 * The code is already a URL-safe value, so callers must not pass arbitrary
 * user text here. Route parsing belongs to the caller.
 */
export function ghostHref(code: string): string {
  return `#/games/${GHOST_LINK_GAME_ID}?ghost=${code}`;
}

/** The document the settlement URL helper uses when none is injected. */
function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('生成幽灵链接需要在浏览器文档中创建');
  }
  return document;
}

/**
 * Build the absolute ghost URL for one finished run.
 *
 * The link keeps the current page path (origin + pathname, honouring
 * `document.baseURI`) and appends the canonical
 * `#/games/zhen-sha?ghost=<code>` hash. The current query and hash are dropped
 * so a copied link never carries a game's transient `?debug=` state or its old
 * route. The payload is encoded immediately, so an invalid run fails fast at
 * the call site instead of producing a link the route would reject.
 */
export function ghostSettlementUrl(
  run: GhostRun,
  options: GhostSettlementUrlOptions = {},
): string {
  const base = new URL(
    options.baseUrl ?? requireDocument(options.document).baseURI,
  );
  base.search = '';
  base.hash = '';
  return `${base.href}${ghostHref(encodeGhostLink(run))}`;
}
