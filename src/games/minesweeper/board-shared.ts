/**
 * Board helpers shared by the solo Minesweeper view and the online room board.
 *
 * The two boards render the same cell state machine, text, `aria-label`
 * wording, roving tabindex and touch long-press click suppression, but each
 * view originally carried its own copy. This module owns the shared contract
 * and stays free of view, engine, store and transport imports so both boards
 * can consume it without pulling either runtime into the other.
 *
 * The only intentional wording gap is kept explicit through options:
 * - solo play announces a stepped-on mine as "地雷"; the online room says
 *   "踩中的地雷" (`explodedWording: 'exploded'`);
 * - solo play keeps a correctly flagged mine as "已插旗" after a loss; the
 *   online end-only `finalSnapshot` announces both ("已插旗，地雷") via
 *   `flaggedMine: true`.
 *
 * Typical solo usage:
 *
 * ```ts
 * const visual = cellVisual(cell, { exposeMines: status === 'lost' });
 * const content = cellContent(visual, cell.adjacentMines);
 * const label = cellLabel(cell.row, cell.col, visual, cell.adjacentMines);
 * ```
 *
 * Typical online usage:
 *
 * ```ts
 * const visual = onlineCellVisual(cell, finalCell, ended);
 * const adjacentMines = finalCell?.adjacentMines ?? cell?.adjacentMines ?? 0;
 * const content = cellContent(visual, adjacentMines);
 * const label = cellLabel(row, col, visual, adjacentMines, {
 *   flaggedMine: finalCell?.mine === true,
 *   explodedWording: 'exploded',
 * });
 * ```
 */

/** Visual state of one rendered Minesweeper cell. */
export type CellVisual = 'hidden' | 'flagged' | 'revealed' | 'mine' | 'exploded';

/** The cell facts needed to derive a {@link CellVisual}. */
export interface CellVisualCell {
  readonly revealed: boolean;
  readonly flagged: boolean;
  /** Present on solo cells and online final-snapshot cells, absent when redacted. */
  readonly mine?: boolean;
}

/** Options for {@link cellVisual}. */
export interface CellVisualOptions {
  /**
   * Paint mines even when the cell was not opened. Solo play sets this only
   * for a lost game; the online board sets it for the end-only
   * `finalSnapshot` board. Defaults to `false`.
   */
  readonly exposeMines?: boolean;
}

/**
 * Derive the visual state of one cell.
 *
 * With `exposeMines` off, a mine stays hidden or flagged exactly like a safe
 * cell so a live board cannot leak its layout. With `exposeMines` on, a
 * revealed mine is the exploded one, a correctly flagged mine keeps its flag,
 * and only an unflagged mine is exposed as `mine`.
 */
export function cellVisual(
  cell: CellVisualCell | null | undefined,
  options: CellVisualOptions = {},
): CellVisual {
  if (!cell) {
    return 'hidden';
  }
  if (options.exposeMines === true && cell.mine === true) {
    if (cell.revealed) {
      return 'exploded';
    }
    return cell.flagged ? 'flagged' : 'mine';
  }
  if (cell.revealed) {
    return 'revealed';
  }
  return cell.flagged ? 'flagged' : 'hidden';
}

/**
 * Derive an online cell's visual state, honoring the end-only final snapshot.
 *
 * The redacted snapshot cell is authoritative until `ended` is true; a
 * `finalCell` that arrives early is ignored. Once ended, a cell present in the
 * final board supplies the mine facts and an absent entry falls back to the
 * redacted cell without exposing any mine.
 */
export function onlineCellVisual(
  cell: CellVisualCell | null | undefined,
  finalCell: CellVisualCell | null | undefined,
  ended: boolean,
): CellVisual {
  if (!ended) {
    return cellVisual(cell);
  }
  if (finalCell) {
    return cellVisual(finalCell, { exposeMines: true });
  }
  return cellVisual(cell);
}

/** Text shown inside a rendered cell. */
export function cellContent(visual: CellVisual, adjacentMines: number): string {
  switch (visual) {
    case 'flagged':
      return '⚑';
    case 'mine':
    case 'exploded':
      return '✹';
    case 'revealed':
      return adjacentMines > 0 ? String(adjacentMines) : '';
    case 'hidden':
      return '';
  }
}

/** A zero-based board position. */
export interface CellPosition {
  readonly row: number;
  readonly col: number;
}

/** Options for {@link cellLabel}. */
export interface CellLabelOptions {
  /**
   * Online end-only final board: the flagged cell is confirmed to be a mine,
   * so its label says both "已插旗" and "地雷". Solo play leaves a flagged cell
   * labelled only "已插旗". Defaults to `false`.
   */
  readonly flaggedMine?: boolean;
  /**
   * Wording for an exploded cell. The default (`'mine'`) is solo's "地雷";
   * `'exploded'` is the online room's "踩中的地雷".
   */
  readonly explodedWording?: 'mine' | 'exploded';
}

/**
 * Build the `aria-label` for one cell.
 *
 * Positions are announced one-based ("第 1 行第 1 列"). The visual state owns
 * the remaining wording; callers only opt into the online end-of-game wording
 * differences described on {@link CellLabelOptions}.
 */
export function cellLabel(
  row: number,
  col: number,
  visual: CellVisual,
  adjacentMines: number,
  options: CellLabelOptions = {},
): string {
  const position = `第 ${row + 1} 行第 ${col + 1} 列`;
  switch (visual) {
    case 'flagged':
      return options.flaggedMine === true
        ? `${position}，已插旗，地雷`
        : `${position}，已插旗`;
    case 'revealed':
      return adjacentMines === 0
        ? `${position}，已翻开，周围没有地雷`
        : `${position}，已翻开，周围 ${adjacentMines} 颗雷`;
    case 'mine':
      return `${position}，地雷`;
    case 'exploded':
      return options.explodedWording === 'exploded'
        ? `${position}，踩中的地雷`
        : `${position}，地雷`;
    case 'hidden':
      return `${position}，未翻开`;
  }
}

/** A rectangular or ragged grid of cell elements indexed as `[row][col]`. */
export type RovingCellGrid = readonly (readonly (HTMLElement | undefined)[] | undefined)[];

/** Roving-tabindex and focus movement state for one cell grid. */
export interface RovingFocusController {
  /** Row of the current roving tab stop. */
  readonly row: number;
  /** Column of the current roving tab stop. */
  readonly col: number;
  /**
   * Move the roving tab stop without moving DOM focus, then apply the
   * tabindex. An out-of-range position is normalized to `(0, 0)` by
   * {@link apply}.
   */
  setCurrent(row: number, col: number): void;
  /**
   * Make `(row, col)` the roving tab stop and focus that cell. Returns false
   * (leaving the current stop unchanged) when the cell does not exist.
   */
  focusCell(row: number, col: number): boolean;
  /**
   * Move the roving focus by one delta, clamped to the grid edges, and focus
   * the target cell. Returns false when the target cell does not exist.
   */
  move(row: number, col: number, rowDelta: number, colDelta: number): boolean;
  /**
   * Focus the first (or last) existing cell in a row, used for Home / End.
   * Returns false when the row has no cell.
   */
  focusRowEdge(row: number, fromEnd: boolean): boolean;
  /**
   * Give the current cell `tabIndex = 0` and every other cell `-1`. If the
   * current position has no cell (for example after a smaller rebuild), it
   * resets to `(0, 0)` first.
   */
  apply(): void;
  /** Reset the current position to `(0, 0)` and apply the tabindex. */
  reset(): void;
}

/**
 * Create the shared roving-tabindex controller for one cell grid.
 *
 * `getCells` is read on demand so a view that replaces its cell array on a
 * board rebuild does not have to rebind the controller. The controller owns
 * only the tab stop and focus movement; cell creation and event listeners
 * remain the board's responsibility.
 */
export function createRovingFocus(
  getCells: () => RovingCellGrid,
): RovingFocusController {
  let currentRow = 0;
  let currentCol = 0;

  function apply(): void {
    const cells = getCells();
    if (!cells[currentRow]?.[currentCol]) {
      currentRow = 0;
      currentCol = 0;
    }
    for (let row = 0; row < cells.length; row += 1) {
      const buttons = cells[row];
      if (!buttons) {
        continue;
      }
      for (let col = 0; col < buttons.length; col += 1) {
        const button = buttons[col];
        if (button) {
          button.tabIndex = row === currentRow && col === currentCol ? 0 : -1;
        }
      }
    }
  }

  function focusCell(row: number, col: number): boolean {
    const button = getCells()[row]?.[col];
    if (!button) {
      return false;
    }
    currentRow = row;
    currentCol = col;
    apply();
    button.focus();
    return true;
  }

  return {
    get row(): number {
      return currentRow;
    },
    get col(): number {
      return currentCol;
    },
    setCurrent(row: number, col: number): void {
      currentRow = row;
      currentCol = col;
      apply();
    },
    focusCell,
    move(row: number, col: number, rowDelta: number, colDelta: number): boolean {
      const cells = getCells();
      const rows = cells.length;
      const cols = cells[0]?.length ?? 0;
      if (rows === 0 || cols === 0) {
        return false;
      }
      const nextRow = Math.min(Math.max(row + rowDelta, 0), rows - 1);
      const nextCol = Math.min(Math.max(col + colDelta, 0), cols - 1);
      return focusCell(nextRow, nextCol);
    },
    focusRowEdge(row: number, fromEnd: boolean): boolean {
      const cells = getCells();
      const cols = cells[0]?.length ?? 0;
      for (let step = 0; step < cols; step += 1) {
        const col = fromEnd ? cols - 1 - step : step;
        if (cells[row]?.[col]) {
          return focusCell(row, col);
        }
      }
      return false;
    },
    apply,
    reset(): void {
      currentRow = 0;
      currentCol = 0;
      apply();
    },
  };
}

/**
 * Click suppression state for the synthetic release click after a touch
 * long press.
 *
 * Tokens are keyed by pointer id so a second finger cannot clear the first
 * finger's release click. A token's target is the cell under the hold, or
 * `null` when a rebuild / restart detached it from any particular cell while
 * its finger stayed down.
 */
export interface ClickSuppressor {
  /**
   * Remember that the release click for `pointerId` must not also reveal a
   * cell. Pass `cell: null` for a detached token (restart / rebuild) that
   * swallows the next release click wherever it lands.
   */
  suppressNextClick(pointerId: number, cell: CellPosition | null): void;
  /**
   * Clean up tokens before a new pointerdown is tracked:
   * - drop every token whose finger has already lifted;
   * - keep a still-held finger's token unless this press lands on its own cell
   *   (then the new press wins);
   * - drop this pointer's own token.
   */
  preparePointerDown(pointerId: number, pressedCell: CellPosition | null): void;
  /** Mark a touch pointer as physically down. */
  beginPointer(pointerId: number): void;
  /** Mark a touch pointer as lifted. Keeps its pending release-click token. */
  endPointer(pointerId: number): void;
  /** Drop a cancelled pointer's token and liveness (pointercancel). */
  clearPointer(pointerId: number): void;
  /** Whether at least one release click is still pending. */
  hasPending(): boolean;
  /** Whether a cell-targeted token (not a detached one) names `cell`. */
  matches(cell: CellPosition | null): boolean;
  /**
   * Consume a board click using the solo multi-finger contract.
   *
   * Only `detail > 0` clicks (pointer-mediated releases, never keyboard
   * activation) can be swallowed. Matching a target cell prefers that token,
   * otherwise a lifted detached token is used. A click that misses every cell
   * still belongs to the board and swallows a pending lifted token. Only a
   * token whose finger has lifted is spent; a still-held finger's token stays
   * for its own later release click.
   */
  consumeClick(target: CellPosition | null, detail: number): boolean;
  /** Clear every token and touch-pointer liveness. */
  clear(): void;
}

/**
 * Create the shared click-suppression state for one board.
 *
 * The solo view drives the full multi-pointer API (`preparePointerDown`,
 * `beginPointer` / `endPointer`, `consumeClick`). The online board only needs
 * one release-click token with no finger tracking: it calls
 * `suppressNextClick(pointerId, cell)`, clears on pointerdown / rebuild with
 * `clear()`, and checks `matches(target)` before consuming the token.
 */
export function createClickSuppressor(): ClickSuppressor {
  const tokens = new Map<number, CellPosition | null>();
  const activePointers = new Set<number>();

  function sameCell(a: CellPosition | null, b: CellPosition | null): boolean {
    return a !== null && b !== null && a.row === b.row && a.col === b.col;
  }

  return {
    suppressNextClick(pointerId: number, cell: CellPosition | null): void {
      tokens.set(pointerId, cell);
    },
    preparePointerDown(pointerId: number, pressedCell: CellPosition | null): void {
      for (const [tokenPointerId, suppressed] of tokens) {
        if (activePointers.has(tokenPointerId)) {
          // Keep a still-held finger's token unless this press lands on its
          // own cell: a tap on the same cell is ambiguous, so the new press
          // wins. A detached token stays held the same way.
          if (!sameCell(suppressed, pressedCell)) {
            continue;
          }
        }
        tokens.delete(tokenPointerId);
      }
      tokens.delete(pointerId);
    },
    beginPointer(pointerId: number): void {
      activePointers.add(pointerId);
    },
    endPointer(pointerId: number): void {
      activePointers.delete(pointerId);
    },
    clearPointer(pointerId: number): void {
      activePointers.delete(pointerId);
      tokens.delete(pointerId);
    },
    hasPending(): boolean {
      return tokens.size > 0;
    },
    matches(cell: CellPosition | null): boolean {
      if (cell === null) {
        return false;
      }
      for (const suppressed of tokens.values()) {
        if (suppressed !== null && sameCell(suppressed, cell)) {
          return true;
        }
      }
      return false;
    },
    consumeClick(target: CellPosition | null, detail: number): boolean {
      if (detail <= 0 || tokens.size === 0) {
        return false;
      }
      let matched: number | undefined;
      let detached: number | undefined;
      for (const [pointerId, suppressed] of tokens) {
        if (target !== null && suppressed !== null && sameCell(suppressed, target)) {
          matched = pointerId;
          break;
        }
        if (
          suppressed === null &&
          detached === undefined &&
          !activePointers.has(pointerId)
        ) {
          detached = pointerId;
        }
      }
      const consumed = matched ?? detached;
      if (consumed !== undefined) {
        // Only a lifted finger's token is spent here. Another pointer's click
        // can land on a still-held finger's cell; the click is swallowed, but
        // the token stays for its owner's own release click.
        if (!activePointers.has(consumed)) {
          tokens.delete(consumed);
        }
        return true;
      }
      if (target === null) {
        // The click missed every cell. Consume a token whose finger has
        // already lifted so it cannot swallow a later real click, but keep a
        // still-held token: its release click is still coming.
        for (const pointerId of tokens.keys()) {
          if (!activePointers.has(pointerId)) {
            tokens.delete(pointerId);
            break;
          }
        }
        return true;
      }
      return false;
    },
    clear(): void {
      tokens.clear();
      activePointers.clear();
    },
  };
}
