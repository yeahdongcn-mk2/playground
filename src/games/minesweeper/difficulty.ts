/**
 * Minesweeper difficulty presets and custom-board parsing.
 *
 * Pure logic: this module never touches the DOM. Presets and custom boards go
 * through the engine's `validateConfig`; `translateConfigError` mirrors its
 * bounds, mine-count and first-click safe-zone checks in the same order to keep
 * the existing Chinese messages without parsing the error text.
 */
import type { MinesweeperConfig } from './engine';
import {
  MAX_COLS,
  MAX_ROWS,
  MIN_COLS,
  MIN_ROWS,
  validateConfig,
} from './engine';

/** Stable identifier for one of the built-in difficulty presets. */
export type DifficultyId = 'beginner' | 'intermediate' | 'expert';

/** A built-in board setup with a display label. */
export interface DifficultyPreset extends MinesweeperConfig {
  readonly id: DifficultyId;
  /** Human-readable Chinese label shown in the difficulty selector. */
  readonly label: string;
  readonly firstClickSafe: true;
}

/** Preset selected when no other difficulty is chosen. */
export const DEFAULT_DIFFICULTY_ID: DifficultyId = 'beginner';

function preset(
  id: DifficultyId,
  label: string,
  rows: number,
  cols: number,
  mines: number,
): DifficultyPreset {
  return Object.freeze({ id, label, rows, cols, mines, firstClickSafe: true });
}

/** All built-in presets, ordered from the easiest to the hardest. */
export const DIFFICULTY_PRESETS: readonly DifficultyPreset[] = Object.freeze([
  preset('beginner', '初级', 9, 9, 10),
  preset('intermediate', '中级', 16, 16, 40),
  preset('expert', '高级', 16, 30, 99),
]);

/** Look up a preset by its stable id. */
export function getDifficulty(id: DifficultyId): DifficultyPreset {
  const preset = DIFFICULTY_PRESETS.find((candidate) => candidate.id === id);
  if (preset === undefined) {
    throw new RangeError(`Unknown difficulty id: ${String(id)}.`);
  }
  return preset;
}

/**
 * Find the preset matching a board configuration.
 *
 * Returns the preset id so a selector can mark the active difficulty, or
 * `null` when the configuration (including its first-click policy) does not
 * match a preset and is therefore custom.
 */
export function findDifficultyForConfig(config: MinesweeperConfig): DifficultyId | null {
  const preset = DIFFICULTY_PRESETS.find(
    (candidate) =>
      candidate.rows === config.rows &&
      candidate.cols === config.cols &&
      candidate.mines === config.mines &&
      candidate.firstClickSafe === config.firstClickSafe,
  );
  return preset?.id ?? null;
}

/** Successful or rejected result of parsing the custom-difficulty form. */
export type ParseCustomDifficultyResult =
  | { readonly ok: true; readonly config: Readonly<MinesweeperConfig> }
  | { readonly ok: false; readonly message: string };

const FIELD_LABELS = {
  rows: '行数',
  cols: '列数',
  mines: '雷数',
} as const;

type ConfigField = keyof typeof FIELD_LABELS;

type ParsedInteger =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly message: string };

/** Read one form field as an exact integer, never clamping or rounding it. */
function parseIntegerField(raw: string | null | undefined, field: ConfigField): ParsedInteger {
  const text = raw?.trim() ?? '';
  if (text === '') {
    return { ok: false, message: `${FIELD_LABELS[field]}不能为空。` };
  }
  const value = Number(text);
  if (!Number.isInteger(value)) {
    return { ok: false, message: `${FIELD_LABELS[field]}必须是整数。` };
  }
  return { ok: true, value };
}

/** Translate an engine `validateConfig` rejection into a readable Chinese reason. */
function translateConfigError(
  error: unknown,
  config: MinesweeperConfig,
): string {
  if (error instanceof RangeError) {
    const { rows, cols, mines } = config;
    if (rows < MIN_ROWS || rows > MAX_ROWS) {
      return `行数必须是 ${MIN_ROWS} 到 ${MAX_ROWS} 之间的整数。`;
    }
    if (cols < MIN_COLS || cols > MAX_COLS) {
      return `列数必须是 ${MIN_COLS} 到 ${MAX_COLS} 之间的整数。`;
    }
    const cellCount = rows * cols;
    if (mines <= 0) {
      return '雷数必须是正整数。';
    }
    if (mines >= cellCount) {
      return `雷数必须小于格子总数（${cellCount}）。`;
    }
    const safeZone = Math.min(rows, 3) * Math.min(cols, 3);
    if (mines > cellCount - safeZone) {
      return `雷数过多：首点安全区占 ${safeZone} 格，最多只能放 ${cellCount - safeZone} 颗雷。`;
    }
  }
  return `无效的棋盘配置：${error instanceof RangeError ? error.message : ''}`;
}

/**
 * Parse the three custom-difficulty form fields into a validated board.
 *
 * Values are read exactly as entered after trimming surrounding whitespace:
 * blank values, non-integers and decimals are rejected instead of being
 * clamped, truncated or rounded. Once all three are integers, the engine's
 * `validateConfig` enforces the playable bounds, the mine-count rules and the
 * first-click safe-zone capacity; a rejection becomes a Chinese message.
 */
export function parseCustomDifficulty(
  rowsRaw: string | null | undefined,
  colsRaw: string | null | undefined,
  minesRaw: string | null | undefined,
): ParseCustomDifficultyResult {
  const rows = parseIntegerField(rowsRaw, 'rows');
  if (!rows.ok) {
    return rows;
  }
  const cols = parseIntegerField(colsRaw, 'cols');
  if (!cols.ok) {
    return cols;
  }
  const mines = parseIntegerField(minesRaw, 'mines');
  if (!mines.ok) {
    return mines;
  }

  const rawConfig: MinesweeperConfig = {
    rows: rows.value,
    cols: cols.value,
    mines: mines.value,
    firstClickSafe: true,
  };
  try {
    return { ok: true, config: validateConfig(rawConfig) };
  } catch (error) {
    return { ok: false, message: translateConfigError(error, rawConfig) };
  }
}
