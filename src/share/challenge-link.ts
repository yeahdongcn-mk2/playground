/**
 * Share-link codec for a deterministic game challenge ("挑战链接").
 *
 * A challenge link carries everything the other side needs to start the same
 * round: which of the six complete games to open, the seed that drives its
 * randomness, the start configuration, and the challenger's finished
 * {@link ReportCard} so the settlement screen can compare both results.
 *
 * The wire format is a versioned JSON object encoded as unpadded base64url.
 * The JSON fields are written in one fixed order, so the same challenge always
 * produces exactly the same code. Chinese titles and time labels go through
 * {@link TextEncoder} / {@link TextDecoder}, so the bytes are UTF-8 rather
 * than the Latin-1 bytes a platform base64 helper would produce from the JSON
 * text.
 *
 * This module is pure: it imports only the report-card contract and never
 * reads a clock, storage, the page or the network. Decoding returns a
 * discriminated error result with a stable code instead of throwing, and
 * encoding rejects a malformed challenge with `TypeError`.
 */

import {
  REPORT_CARD_MAX_SECONDARY_NUMBERS,
  REPORT_CARD_UNKNOWN_GAME_ID,
  isReportCardKnownGameId,
  type ReportCard,
} from './report-card';

/** Current payload version. A decoder rejects every other value. */
export const CHALLENGE_LINK_VERSION = 1;

/** Hard ceiling on one encoded code, applied before any decoding work. */
export const CHALLENGE_LINK_MAX_CODE_LENGTH = 1024;

/**
 * Upper bound on a card title or time label, in UTF-16 code units.
 *
 * A challenge code is capped at 1024 characters while it embeds a whole report
 * card. Sixty-four units per text field keeps even a two-field card inside
 * that ceiling with room for the numbers; the report-card deep link itself
 * keeps its own, larger text budget.
 */
export const CHALLENGE_LINK_MAX_TEXT_LENGTH = 64;

/** Largest seed the wire format can carry. */
export const CHALLENGE_MAX_SEED = 0xffffffff;

/**
 * The six complete games a challenge may open, in registry order.
 *
 * The blank example, the report-card placeholder and unknown ids are excluded
 * on purpose: they are not real games that can be replayed from a seed.
 */
export const CHALLENGE_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

/** A game id a challenge link may target. */
export type ChallengeGameId = (typeof CHALLENGE_GAME_IDS)[number];

/** Difficulty tiers shared by every challenge-enabled game. */
export const CHALLENGE_DIFFICULTIES = ['easy', 'normal', 'hard'] as const;

/** One difficulty tier a challenge may request. */
export type ChallengeDifficulty = (typeof CHALLENGE_DIFFICULTIES)[number];

/** Smallest board rows a minesweeper challenge may carry. */
export const CHALLENGE_BOARD_MIN_ROWS = 5;
/** Largest board rows a minesweeper challenge may carry. */
export const CHALLENGE_BOARD_MAX_ROWS = 30;
/** Smallest board columns a minesweeper challenge may carry. */
export const CHALLENGE_BOARD_MIN_COLS = 5;
/** Largest board columns a minesweeper challenge may carry. */
export const CHALLENGE_BOARD_MAX_COLS = 30;

/**
 * Exact minesweeper board carried by a custom challenge.
 *
 * The bounds mirror the minesweeper engine's own configuration rules (5-30
 * rows and columns, a positive mine count that fits outside the first-click
 * safe zone), so an accepted link can always start the round instead of
 * failing later inside the game.
 */
export interface ChallengeBoardConfig {
  readonly rows: number;
  readonly cols: number;
  readonly mines: number;
  readonly firstClickSafe: boolean;
}

/**
 * Start configuration of one challenge.
 *
 * Every game accepts a difficulty tier. Minesweeper additionally accepts an
 * exact custom board, which replaces the tier preset; carrying both at once is
 * ambiguous and therefore rejected.
 */
export type ChallengeStartConfig =
  | { readonly difficulty: ChallengeDifficulty }
  | { readonly board: ChallengeBoardConfig };

/** One fully validated challenge. */
export interface ChallengeLinkPayload {
  readonly gameId: ChallengeGameId;
  readonly seed: number;
  readonly config: ChallengeStartConfig;
  readonly card: ReportCard;
}

/** Why {@link decodeChallengeLink} rejected a code. */
export type ChallengeLinkErrorCode =
  | 'not-a-string'
  | 'empty'
  | 'too-long'
  | 'invalid-base64url'
  | 'invalid-utf8'
  | 'invalid-json'
  | 'invalid-payload'
  | 'unsupported-version'
  | 'unknown-game'
  | 'unsupported-game'
  | 'game-mismatch'
  | 'invalid-field';

/** A rejected link, with a stable machine code and a human-readable message. */
export interface ChallengeLinkError {
  readonly ok: false;
  readonly code: ChallengeLinkErrorCode;
  readonly message: string;
}

/** A successfully decoded challenge. */
export type ChallengeLinkSuccess = { readonly ok: true } & ChallengeLinkPayload;

/** Discriminated outcome of {@link decodeChallengeLink}. */
export type ChallengeLinkDecodeResult =
  | ChallengeLinkSuccess
  | ChallengeLinkError;

/** The exact fields carried on the wire, in a fixed order. */
interface ChallengeWirePayload {
  readonly version: number;
  readonly gameId: string;
  readonly seed: number;
  readonly config: ChallengeWireConfig;
  readonly card: ChallengeWireCard;
}

interface ChallengeWireConfig {
  readonly difficulty?: string;
  readonly board?: ChallengeWireBoard;
}

interface ChallengeWireBoard {
  readonly rows: number;
  readonly cols: number;
  readonly mines: number;
  readonly firstClickSafe: boolean;
}

interface ChallengeWireCard {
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

/*
 * The base64url helpers below mirror the private helpers in report-link.ts
 * because this module owns its own wire codec and this change leaves the
 * report-card deep link untouched. The duplicated canonicality masks are
 * simple and covered by the tests; a future refactor can extract one shared
 * helper if a third wire format appears.
 */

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
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isSeed(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return false;
  }
  return value >= 0 && value <= CHALLENGE_MAX_SEED;
}

function isChallengeText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= CHALLENGE_LINK_MAX_TEXT_LENGTH
  );
}

function isChallengeDifficulty(value: unknown): value is ChallengeDifficulty {
  return (
    typeof value === 'string' &&
    (CHALLENGE_DIFFICULTIES as readonly string[]).includes(value)
  );
}

/** True when `value` is one of the six challenge-enabled game ids. */
export function isChallengeGameId(
  value: unknown,
): value is ChallengeGameId {
  return (
    typeof value === 'string' &&
    (CHALLENGE_GAME_IDS as readonly string[]).includes(value)
  );
}

function failure(
  code: ChallengeLinkErrorCode,
  message: string,
): ChallengeLinkError {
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

function encodeJson(payload: unknown): string {
  const json = JSON.stringify(payload);
  if (json === undefined) {
    throw new TypeError('无法编码挑战链接：挑战内容无法序列化');
  }
  return bytesToBase64Url(new TextEncoder().encode(json));
}

/** Validate one custom board and rebuild it in the fixed field order. */
function boardFromWire(
  value: unknown,
): { readonly ok: true; readonly board: ChallengeBoardConfig } | ChallengeLinkError {
  if (!isRecord(value)) {
    return failure('invalid-field', '开局配置的 board 必须是对象');
  }

  const { rows, cols, mines, firstClickSafe } = value;
  if (
    !Number.isInteger(rows) ||
    (rows as number) < CHALLENGE_BOARD_MIN_ROWS ||
    (rows as number) > CHALLENGE_BOARD_MAX_ROWS
  ) {
    return failure(
      'invalid-field',
      `board.rows 必须是 ${CHALLENGE_BOARD_MIN_ROWS}-${CHALLENGE_BOARD_MAX_ROWS} 的整数`,
    );
  }
  if (
    !Number.isInteger(cols) ||
    (cols as number) < CHALLENGE_BOARD_MIN_COLS ||
    (cols as number) > CHALLENGE_BOARD_MAX_COLS
  ) {
    return failure(
      'invalid-field',
      `board.cols 必须是 ${CHALLENGE_BOARD_MIN_COLS}-${CHALLENGE_BOARD_MAX_COLS} 的整数`,
    );
  }

  const cells = (rows as number) * (cols as number);
  if (!Number.isInteger(mines) || (mines as number) <= 0 || (mines as number) >= cells) {
    return failure(
      'invalid-field',
      `board.mines 必须是 1-${cells - 1} 的整数`,
    );
  }
  if (firstClickSafe !== true && firstClickSafe !== false) {
    return failure('invalid-field', 'board.firstClickSafe 必须是布尔值');
  }
  if (firstClickSafe) {
    const safeCapacity =
      Math.min(rows as number, 3) * Math.min(cols as number, 3);
    if ((mines as number) > cells - safeCapacity) {
      return failure(
        'invalid-field',
        `board.mines 必须容得下 ${safeCapacity} 格首次点击安全区`,
      );
    }
  }

  return {
    ok: true,
    board: {
      rows: rows as number,
      cols: cols as number,
      mines: mines as number,
      firstClickSafe,
    },
  };
}

/** Validate the start configuration for one game and rebuild it canonically. */
function configFromWire(
  gameId: ChallengeGameId,
  value: unknown,
): { readonly ok: true; readonly config: ChallengeStartConfig } | ChallengeLinkError {
  if (!isRecord(value)) {
    return failure('invalid-field', '挑战链接缺少开局配置');
  }

  const hasDifficulty = value.difficulty !== undefined;
  const hasBoard = value.board !== undefined;
  if (hasDifficulty === hasBoard) {
    return failure(
      'invalid-field',
      '开局配置必须且只能包含 difficulty 或 board 其中一项',
    );
  }

  if (hasBoard) {
    if (gameId !== 'minesweeper') {
      return failure('invalid-field', '只有扫雷挑战可以携带自定义棋盘');
    }
    const assessed = boardFromWire(value.board);
    if (!assessed.ok) {
      return assessed;
    }
    return { ok: true, config: { board: assessed.board } };
  }

  if (!isChallengeDifficulty(value.difficulty)) {
    return failure(
      'invalid-field',
      `difficulty 必须是 ${CHALLENGE_DIFFICULTIES.join('、')} 之一`,
    );
  }
  return { ok: true, config: { difficulty: value.difficulty } };
}

/** Validate the initiator's report card and rebuild it in the fixed order. */
function cardFromWire(
  gameId: ChallengeGameId,
  value: unknown,
): { readonly ok: true; readonly card: ReportCard } | ChallengeLinkError {
  if (!isRecord(value)) {
    return failure('invalid-field', '挑战链接缺少战报卡');
  }

  const rawGameId = value.gameId;
  if (typeof rawGameId !== 'string' || !isReportCardKnownGameId(rawGameId)) {
    return failure('invalid-field', '战报卡 gameId 缺失或不是已知游戏');
  }
  if (rawGameId !== gameId) {
    return failure('game-mismatch', '战报卡游戏与挑战链接游戏不一致');
  }

  const gameTitle = value.gameTitle;
  if (!isChallengeText(gameTitle)) {
    return failure(
      'invalid-field',
      `战报卡 gameTitle 必须是 1-${CHALLENGE_LINK_MAX_TEXT_LENGTH} 个字符的字符串`,
    );
  }

  const result = value.result;
  if (result !== 'won' && result !== 'lost' && result !== 'ended') {
    return failure('invalid-field', '战报卡 result 必须是 won、lost 或 ended');
  }

  const primaryNumber = value.primaryNumber;
  if (!isNonNegativeFiniteNumber(primaryNumber)) {
    return failure('invalid-field', '战报卡 primaryNumber 必须是非负有限数字');
  }

  const rawSecondaryNumbers = value.secondaryNumbers;
  if (!Array.isArray(rawSecondaryNumbers)) {
    return failure('invalid-field', '战报卡 secondaryNumbers 必须是数组');
  }
  const secondarySource: readonly unknown[] = rawSecondaryNumbers;
  if (secondarySource.length > REPORT_CARD_MAX_SECONDARY_NUMBERS) {
    return failure(
      'invalid-field',
      `战报卡 secondaryNumbers 不能超过 ${REPORT_CARD_MAX_SECONDARY_NUMBERS} 项`,
    );
  }
  const secondaryNumbers: number[] = [];
  for (const candidate of secondarySource) {
    if (!isNonNegativeFiniteNumber(candidate)) {
      return failure(
        'invalid-field',
        '战报卡 secondaryNumbers 只能包含非负有限数字',
      );
    }
    secondaryNumbers.push(candidate);
  }

  const timeLabel = value.timeLabel;
  if (!isChallengeText(timeLabel)) {
    return failure(
      'invalid-field',
      `战报卡 timeLabel 必须是 1-${CHALLENGE_LINK_MAX_TEXT_LENGTH} 个字符的字符串`,
    );
  }

  const accent = value.accent;
  if (typeof accent !== 'string' || !HEX_COLOR.test(accent)) {
    return failure(
      'invalid-field',
      '战报卡 accent 必须是 3、6 或 8 位十六进制颜色',
    );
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

/** Validate one decoded JSON payload and rebuild it canonically. */
function challengeFromWire(value: unknown): ChallengeLinkDecodeResult {
  if (!isRecord(value)) {
    return failure('invalid-payload', '挑战链接内容必须是 JSON 对象');
  }

  if (value.version !== CHALLENGE_LINK_VERSION) {
    return failure(
      'unsupported-version',
      `挑战链接版本不受支持（需要 ${CHALLENGE_LINK_VERSION}）`,
    );
  }

  const rawGameId = value.gameId;
  if (typeof rawGameId !== 'string') {
    return failure('invalid-field', 'gameId 缺失或不是字符串');
  }
  if (!isChallengeGameId(rawGameId)) {
    if (
      isReportCardKnownGameId(rawGameId) ||
      rawGameId === REPORT_CARD_UNKNOWN_GAME_ID
    ) {
      return failure(
        'unsupported-game',
        `该游戏不提供挑战链接：${rawGameId}`,
      );
    }
    return failure('unknown-game', `挑战链接包含未知游戏：${rawGameId}`);
  }

  const seed = value.seed;
  if (!isSeed(seed)) {
    return failure(
      'invalid-field',
      `seed 必须是 0-${CHALLENGE_MAX_SEED} 的整数`,
    );
  }

  const configAssessed = configFromWire(rawGameId, value.config);
  if (!configAssessed.ok) {
    return configAssessed;
  }

  const cardAssessed = cardFromWire(rawGameId, value.card);
  if (!cardAssessed.ok) {
    return cardAssessed;
  }

  return {
    ok: true,
    gameId: rawGameId,
    seed,
    config: configAssessed.config,
    card: cardAssessed.card,
  };
}

/** Build the exact wire object for one validated challenge. */
function wireFromChallenge(challenge: ChallengeLinkPayload): ChallengeWirePayload {
  const config: ChallengeWireConfig =
    'board' in challenge.config
      ? {
          board: {
            rows: challenge.config.board.rows,
            cols: challenge.config.board.cols,
            mines: challenge.config.board.mines,
            firstClickSafe: challenge.config.board.firstClickSafe,
          },
        }
      : { difficulty: challenge.config.difficulty };

  return {
    version: CHALLENGE_LINK_VERSION,
    gameId: challenge.gameId,
    seed: challenge.seed,
    config,
    card: {
      gameId: challenge.card.gameId,
      gameTitle: challenge.card.gameTitle,
      result: challenge.card.result,
      primaryNumber: challenge.card.primaryNumber,
      secondaryNumbers: [...challenge.card.secondaryNumbers],
      timeLabel: challenge.card.timeLabel,
      accent: challenge.card.accent,
    },
  };
}

/** Copy only the recognised config keys so extra input fields never count. */
function rawConfig(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const copy: { difficulty?: unknown; board?: unknown } = {};
  if (value.difficulty !== undefined) {
    copy.difficulty = value.difficulty;
  }
  if (value.board !== undefined) {
    copy.board = value.board;
  }
  return copy;
}

/** Copy only the seven report-card fields so extra input fields never count. */
function rawCard(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  return {
    gameId: value.gameId,
    gameTitle: value.gameTitle,
    result: value.result,
    primaryNumber: value.primaryNumber,
    secondaryNumbers: value.secondaryNumbers,
    timeLabel: value.timeLabel,
    accent: value.accent,
  };
}

/**
 * Encode one challenge into a shareable base64url code.
 *
 * The result is deterministic for the same challenge and carries no board,
 * replay or high-score data. A malformed challenge is a programming error, so
 * this function throws `TypeError` instead of producing a code that decoding
 * would reject.
 */
export function encodeChallengeLink(challenge: ChallengeLinkPayload): string {
  if (!isRecord(challenge)) {
    throw new TypeError('无法编码挑战链接：挑战必须是对象');
  }

  const candidate = {
    version: CHALLENGE_LINK_VERSION,
    gameId: challenge.gameId,
    seed: challenge.seed,
    config: rawConfig(challenge.config),
    card: rawCard(challenge.card),
  };
  const assessed = challengeFromWire(candidate);
  if (!assessed.ok) {
    throw new TypeError(`无法编码挑战链接：${assessed.message}`);
  }

  const code = encodeJson(wireFromChallenge(assessed));
  if (code.length > CHALLENGE_LINK_MAX_CODE_LENGTH) {
    throw new TypeError(
      `无法编码挑战链接：编码后超过 ${CHALLENGE_LINK_MAX_CODE_LENGTH} 个字符`,
    );
  }
  return code;
}

/**
 * Decode a challenge code without ever throwing.
 *
 * Empty, overlong, malformed base64url, invalid UTF-8, non-JSON text,
 * unsupported versions, non-challenge games, mismatched cards and
 * out-of-range fields all return a discriminated error result with a stable
 * `code`.
 */
export function decodeChallengeLink(code: string): ChallengeLinkDecodeResult {
  if (typeof code !== 'string') {
    return failure('not-a-string', '挑战链接必须是非空字符串');
  }
  if (code.length === 0) {
    return failure('empty', '挑战链接为空');
  }
  if (code.length > CHALLENGE_LINK_MAX_CODE_LENGTH) {
    return failure(
      'too-long',
      `挑战链接超过 ${CHALLENGE_LINK_MAX_CODE_LENGTH} 个字符`,
    );
  }

  const bytes = base64UrlToBytes(code);
  if (bytes === null) {
    return failure('invalid-base64url', '挑战链接不是合法的 base64url');
  }

  let text: string;
  try {
    // Keeping a leading byte-order mark in the text makes JSON.parse reject
    // it. Otherwise the decoder would strip the mark and accept a second
    // byte spelling of the same payload.
    text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
  } catch {
    return failure('invalid-utf8', '挑战链接不是合法的 UTF-8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure('invalid-json', '挑战链接内容不是合法的 JSON');
  }

  return challengeFromWire(parsed);
}

/**
 * Build the canonical `#/games/<game>?challenge=<code>` href for one code.
 *
 * The game id and code are already URL-safe path/search values, so callers
 * must not pass arbitrary user text here. Route parsing and the check that the
 * route's game id matches the decoded payload belong to the caller.
 */
export function challengeHref(gameId: string, code: string): string {
  return `#/games/${gameId}?challenge=${code}`;
}
