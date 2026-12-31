// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  cellContent,
  cellLabel,
  cellVisual,
  createClickSuppressor,
  createRovingFocus,
  onlineCellVisual,
  type CellPosition,
  type CellVisualCell,
  type RovingCellGrid,
} from './board-shared';

function cell(overrides: Partial<CellVisualCell> = {}): CellVisualCell {
  return { revealed: false, flagged: false, mine: false, ...overrides };
}

function position(row: number, col: number): CellPosition {
  return { row, col };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('cellVisual', () => {
  it('keeps hidden, flagged and revealed states without exposing mines', () => {
    expect(cellVisual(cell())).toBe('hidden');
    expect(cellVisual(cell({ flagged: true }))).toBe('flagged');
    expect(cellVisual(cell({ revealed: true }))).toBe('revealed');
    expect(cellVisual(cell({ mine: true }))).toBe('hidden');
    expect(cellVisual(cell({ mine: true, flagged: true }))).toBe('flagged');
    expect(cellVisual(null)).toBe('hidden');
    expect(cellVisual(undefined)).toBe('hidden');
  });

  it('exposes unflagged, flagged and exploded mines when exposeMines is on', () => {
    expect(cellVisual(cell({ mine: true }), { exposeMines: true })).toBe('mine');
    expect(
      cellVisual(cell({ mine: true, flagged: true }), { exposeMines: true }),
    ).toBe('flagged');
    expect(
      cellVisual(cell({ mine: true, revealed: true }), { exposeMines: true }),
    ).toBe('exploded');
    expect(
      cellVisual(cell({ mine: true, revealed: true, flagged: true }), {
        exposeMines: true,
      }),
    ).toBe('exploded');
    expect(cellVisual(cell({ flagged: true }), { exposeMines: true })).toBe(
      'flagged',
    );
    expect(cellVisual(cell({ revealed: true }), { exposeMines: true })).toBe(
      'revealed',
    );
  });

  it('matches solo play: mines appear only on a lost game', () => {
    const soloVisual = (state: CellVisualCell, status: 'ready' | 'playing' | 'won' | 'lost') =>
      cellVisual(state, { exposeMines: status === 'lost' });

    expect(soloVisual(cell({ mine: true }), 'ready')).toBe('hidden');
    expect(soloVisual(cell({ mine: true }), 'playing')).toBe('hidden');
    expect(soloVisual(cell({ mine: true }), 'won')).toBe('hidden');
    expect(soloVisual(cell({ mine: true }), 'lost')).toBe('mine');
    expect(soloVisual(cell({ mine: true, flagged: true }), 'lost')).toBe('flagged');
    expect(soloVisual(cell({ mine: true, revealed: true }), 'lost')).toBe('exploded');
  });
});

describe('onlineCellVisual', () => {
  it('ignores the final snapshot until the room has ended', () => {
    const mine = cell({ mine: true });
    expect(onlineCellVisual(cell(), mine, false)).toBe('hidden');
    expect(onlineCellVisual(cell({ flagged: true }), mine, false)).toBe('flagged');
    expect(onlineCellVisual(cell({ revealed: true }), mine, false)).toBe('revealed');
    expect(onlineCellVisual(undefined, mine, false)).toBe('hidden');
  });

  it('keeps the redacted snapshot states when the final board has no entry', () => {
    expect(onlineCellVisual(cell({ revealed: true, mine: true }), undefined, true)).toBe(
      'revealed',
    );
    expect(onlineCellVisual(cell({ flagged: true }), undefined, true)).toBe('flagged');
    expect(onlineCellVisual(cell({ mine: true }), undefined, true)).toBe('hidden');
    expect(onlineCellVisual(undefined, undefined, true)).toBe('hidden');
  });

  it('paints final mines and revealed safe cells only once ended', () => {
    expect(onlineCellVisual(cell(), cell({ mine: true }), true)).toBe('mine');
    expect(
      onlineCellVisual(cell(), cell({ mine: true, flagged: true }), true),
    ).toBe('flagged');
    expect(
      onlineCellVisual(cell(), cell({ mine: true, revealed: true }), true),
    ).toBe('exploded');
    expect(onlineCellVisual(cell(), cell({ revealed: true }), true)).toBe('revealed');
    expect(onlineCellVisual(cell(), cell({ flagged: true }), true)).toBe('flagged');
    expect(onlineCellVisual(cell(), cell(), true)).toBe('hidden');
    expect(onlineCellVisual(undefined, cell({ mine: true }), true)).toBe('mine');
  });
});

describe('cellContent', () => {
  it('maps each visual state to its text', () => {
    expect(cellContent('hidden', 3)).toBe('');
    expect(cellContent('flagged', 3)).toBe('⚑');
    expect(cellContent('mine', 3)).toBe('✹');
    expect(cellContent('exploded', 3)).toBe('✹');
    expect(cellContent('revealed', 0)).toBe('');
    expect(cellContent('revealed', 1)).toBe('1');
    expect(cellContent('revealed', 8)).toBe('8');
  });
});

describe('cellLabel', () => {
  it('announces one-based positions for every shared state', () => {
    expect(cellLabel(0, 0, 'hidden', 0)).toBe('第 1 行第 1 列，未翻开');
    expect(cellLabel(1, 2, 'flagged', 0)).toBe('第 2 行第 3 列，已插旗');
    expect(cellLabel(1, 2, 'revealed', 0)).toBe(
      '第 2 行第 3 列，已翻开，周围没有地雷',
    );
    expect(cellLabel(1, 2, 'revealed', 3)).toBe(
      '第 2 行第 3 列，已翻开，周围 3 颗雷',
    );
    expect(cellLabel(1, 2, 'mine', 0)).toBe('第 2 行第 3 列，地雷');
    expect(cellLabel(1, 2, 'exploded', 0)).toBe('第 2 行第 3 列，地雷');
  });

  it('keeps the solo and online end-of-game wording differences explicit', () => {
    // Solo keeps a correct flag silent about the mine even after a loss.
    expect(cellLabel(0, 0, 'flagged', 0)).toBe('第 1 行第 1 列，已插旗');
    // Online end-only final snapshot confirms the flagged mine.
    expect(cellLabel(0, 0, 'flagged', 0, { flaggedMine: true })).toBe(
      '第 1 行第 1 列，已插旗，地雷',
    );
    // Online says "踩中的地雷"; solo says "地雷".
    expect(cellLabel(0, 0, 'exploded', 0, { explodedWording: 'mine' })).toBe(
      '第 1 行第 1 列，地雷',
    );
    expect(cellLabel(0, 0, 'exploded', 0, { explodedWording: 'exploded' })).toBe(
      '第 1 行第 1 列，踩中的地雷',
    );
  });
});

interface FocusGrid {
  readonly buttons: HTMLButtonElement[][];
}

function makeFocusGrid(rows: number, cols: number): FocusGrid {
  const container = document.createElement('div');
  const buttons: HTMLButtonElement[][] = [];
  for (let row = 0; row < rows; row += 1) {
    const rowButtons: HTMLButtonElement[] = [];
    for (let col = 0; col < cols; col += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.row = String(row);
      button.dataset.col = String(col);
      rowButtons.push(button);
      container.append(button);
    }
    buttons.push(rowButtons);
  }
  document.body.append(container);
  return { buttons };
}

function buttonAt(grid: HTMLButtonElement[][], row: number, col: number): HTMLButtonElement {
  const button = grid[row]?.[col];
  if (!button) {
    throw new Error(`missing focus button at ${row},${col}`);
  }
  return button;
}

function tabStops(grid: HTMLButtonElement[][]): HTMLButtonElement[] {
  return grid.flat().filter((button) => button.tabIndex === 0);
}

describe('createRovingFocus', () => {
  it('applies exactly one tab stop at the current cell', () => {
    const { buttons } = makeFocusGrid(3, 3);
    const focus = createRovingFocus(() => buttons);

    focus.apply();
    expect(focus.row).toBe(0);
    expect(focus.col).toBe(0);
    expect(tabStops(buttons)).toEqual([buttonAt(buttons, 0, 0)]);
    expect(buttonAt(buttons, 2, 2).tabIndex).toBe(-1);
  });

  it('focuses cells, updates the tab stop and ignores absent cells', () => {
    const { buttons } = makeFocusGrid(3, 3);
    const focus = createRovingFocus(() => buttons);

    expect(focus.focusCell(1, 2)).toBe(true);
    expect(focus.row).toBe(1);
    expect(focus.col).toBe(2);
    expect(document.activeElement).toBe(buttonAt(buttons, 1, 2));
    expect(tabStops(buttons)).toEqual([buttonAt(buttons, 1, 2)]);

    const active = document.activeElement;
    expect(focus.focusCell(3, 0)).toBe(false);
    expect(focus.focusCell(0, -1)).toBe(false);
    expect(focus.row).toBe(1);
    expect(focus.col).toBe(2);
    expect(document.activeElement).toBe(active);
    expect(tabStops(buttons)).toEqual([buttonAt(buttons, 1, 2)]);
  });

  it('moves the tab stop without moving DOM focus for setCurrent', () => {
    const { buttons } = makeFocusGrid(2, 2);
    const focus = createRovingFocus(() => buttons);
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();

    focus.setCurrent(1, 1);
    expect(focus.row).toBe(1);
    expect(focus.col).toBe(1);
    expect(document.activeElement).toBe(outside);
    expect(tabStops(buttons)).toEqual([buttonAt(buttons, 1, 1)]);
  });

  it('moves with arrow deltas and clamps at the grid edges', () => {
    const { buttons } = makeFocusGrid(3, 3);
    const focus = createRovingFocus(() => buttons);
    focus.focusCell(0, 0);

    expect(focus.move(0, 0, -1, 0)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 0, 0));
    expect(focus.move(0, 0, 0, -1)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 0, 0));

    expect(focus.move(0, 0, 0, 1)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 0, 1));
    expect(focus.move(0, 1, 1, 0)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 1, 1));
    expect(focus.move(1, 1, 0, -1)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 1, 0));
    expect(focus.move(1, 0, -1, 0)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 0, 0));
    expect(focus.move(0, 0, 1, 1)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 1, 1));
    expect(focus.move(2, 2, 1, 0)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 2, 2));
    expect(focus.row).toBe(2);
    expect(focus.col).toBe(2);
  });

  it('focuses the first and last existing cell of a row for Home and End', () => {
    const { buttons } = makeFocusGrid(3, 3);
    const focus = createRovingFocus(() => buttons);
    focus.focusCell(1, 1);

    expect(focus.focusRowEdge(1, false)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 1, 0));
    expect(focus.focusRowEdge(1, true)).toBe(true);
    expect(document.activeElement).toBe(buttonAt(buttons, 1, 2));
  });

  it('skips missing cells in ragged rows and reports an empty row', () => {
    const present = document.createElement('button');
    const grid: (HTMLButtonElement | undefined)[][] = [
      [undefined, present, undefined],
      [],
    ];
    document.body.append(present);
    const focus = createRovingFocus(() => grid);

    expect(focus.focusRowEdge(0, false)).toBe(true);
    expect(document.activeElement).toBe(present);
    expect(focus.focusRowEdge(0, true)).toBe(true);
    expect(document.activeElement).toBe(present);

    expect(focus.focusRowEdge(1, false)).toBe(false);
    expect(focus.row).toBe(0);
    expect(focus.col).toBe(1);
    focus.apply();
    expect(present.tabIndex).toBe(0);
  });

  it('reads the grid lazily and resets an invalid stop after a smaller rebuild', () => {
    const first = makeFocusGrid(3, 3);
    let cells: RovingCellGrid = first.buttons;
    const focus = createRovingFocus(() => cells);
    expect(focus.focusCell(2, 2)).toBe(true);

    const rebuilt = makeFocusGrid(2, 2);
    cells = rebuilt.buttons;
    focus.apply();
    expect(focus.row).toBe(0);
    expect(focus.col).toBe(0);
    expect(tabStops(rebuilt.buttons)).toEqual([buttonAt(rebuilt.buttons, 0, 0)]);
    expect(buttonAt(rebuilt.buttons, 1, 1).tabIndex).toBe(-1);
  });

  it('resets the roving tab stop to (0, 0)', () => {
    const { buttons } = makeFocusGrid(2, 2);
    const focus = createRovingFocus(() => buttons);
    focus.focusCell(1, 1);

    focus.reset();
    expect(focus.row).toBe(0);
    expect(focus.col).toBe(0);
    expect(tabStops(buttons)).toEqual([buttonAt(buttons, 0, 0)]);
  });
});

describe('createClickSuppressor', () => {
  it('has no token by default and ignores keyboard activation', () => {
    const suppressor = createClickSuppressor();
    expect(suppressor.hasPending()).toBe(false);
    expect(suppressor.matches(position(0, 0))).toBe(false);
    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(false);
    expect(suppressor.consumeClick(null, 1)).toBe(false);

    suppressor.suppressNextClick(1, position(1, 2));
    expect(suppressor.hasPending()).toBe(true);
    expect(suppressor.matches(position(1, 2))).toBe(true);
    expect(suppressor.matches(position(2, 1))).toBe(false);
    expect(suppressor.matches(null)).toBe(false);

    // Keyboard activation has detail 0 and never consumes the token.
    expect(suppressor.consumeClick(position(1, 2), 0)).toBe(false);
    expect(suppressor.hasPending()).toBe(true);
    // A click on another cell belongs to another finger and does not spend it.
    expect(suppressor.consumeClick(position(2, 1), 1)).toBe(false);
    expect(suppressor.hasPending()).toBe(true);
  });

  it('swallows and spends the release click of the same cell', () => {
    const suppressor = createClickSuppressor();
    suppressor.suppressNextClick(7, position(1, 2));

    expect(suppressor.consumeClick(position(1, 2), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
    expect(suppressor.consumeClick(position(1, 2), 1)).toBe(false);
  });

  it('swallows the next click on a detached token once its finger lifts', () => {
    const suppressor = createClickSuppressor();
    suppressor.suppressNextClick(3, null);

    expect(suppressor.hasPending()).toBe(true);
    expect(suppressor.matches(position(0, 0))).toBe(false);
    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
  });

  it('keeps a still-held detached token from hiding another finger reveal', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(3);
    suppressor.suppressNextClick(3, null);

    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(false);
    expect(suppressor.hasPending()).toBe(true);

    suppressor.endPointer(3);
    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
  });

  it('swallows a background click and only spends a token once its finger lifts', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(1);
    suppressor.suppressNextClick(1, position(1, 1));

    expect(suppressor.consumeClick(null, 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(true);

    suppressor.endPointer(1);
    expect(suppressor.consumeClick(null, 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
    expect(suppressor.consumeClick(null, 1)).toBe(false);
  });

  it('spends only the first lifted detached token on a background click', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(1);
    suppressor.suppressNextClick(1, null);
    suppressor.suppressNextClick(2, null);

    expect(suppressor.consumeClick(null, 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(true);
    // The held pointer's token is still first in iteration order; a later
    // background click must keep swallowing until its finger lifts.
    expect(suppressor.matches(position(0, 0))).toBe(false);
    suppressor.endPointer(1);
    expect(suppressor.consumeClick(null, 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
  });

  it('spends a lifted detached token before an earlier stale cell token', () => {
    const suppressor = createClickSuppressor();
    suppressor.suppressNextClick(1, position(1, 1));
    suppressor.suppressNextClick(2, null);

    // The background click must spend the detached token (pointer 2), not the
    // earlier non-null token (pointer 1); otherwise the leftover detached token
    // swallows the next real cell click.
    expect(suppressor.consumeClick(null, 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(true);
    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(false);
    expect(suppressor.hasPending()).toBe(true);

    // The earlier cell token is still pending for its own cell, and a later
    // background click can finally drop it.
    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
  });

  it('swallows a still-held finger click without spending its token', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(1);
    suppressor.suppressNextClick(1, position(1, 1));

    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(true);

    suppressor.endPointer(1);
    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
  });

  it('keeps a still-held token across another press unless the press is the same cell', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(1);
    suppressor.suppressNextClick(1, position(1, 1));

    suppressor.preparePointerDown(2, position(0, 0));
    expect(suppressor.hasPending()).toBe(true);
    expect(suppressor.matches(position(1, 1))).toBe(true);
    // The second finger's own cell click reveals normally.
    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(false);

    // A press on the same cell is ambiguous, so the new press wins.
    suppressor.preparePointerDown(2, position(1, 1));
    expect(suppressor.hasPending()).toBe(false);
    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(false);
  });

  it('drops stale and own tokens before a new press', () => {
    const suppressor = createClickSuppressor();
    suppressor.suppressNextClick(1, position(1, 1));
    suppressor.preparePointerDown(2, position(0, 0));
    expect(suppressor.hasPending()).toBe(false);
    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(false);

    suppressor.beginPointer(7);
    suppressor.suppressNextClick(7, position(1, 1));
    suppressor.preparePointerDown(7, position(0, 0));
    expect(suppressor.hasPending()).toBe(false);
  });

  it('prefers a matching cell token over a detached token', () => {
    const suppressor = createClickSuppressor();
    suppressor.suppressNextClick(1, null);
    suppressor.suppressNextClick(2, position(1, 1));

    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(true);
    expect(suppressor.matches(position(1, 1))).toBe(false);
    expect(suppressor.consumeClick(position(0, 0), 1)).toBe(true);
    expect(suppressor.hasPending()).toBe(false);
  });

  it('drops one cancelled pointer without touching another pointer', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(1);
    suppressor.suppressNextClick(1, position(1, 1));
    suppressor.beginPointer(2);
    suppressor.suppressNextClick(2, position(2, 2));

    suppressor.clearPointer(1);
    expect(suppressor.matches(position(1, 1))).toBe(false);
    expect(suppressor.matches(position(2, 2))).toBe(true);

    // Pointer 1 lost its liveness, so its next token is stale.
    suppressor.suppressNextClick(1, position(1, 1));
    suppressor.preparePointerDown(3, position(0, 0));
    expect(suppressor.matches(position(1, 1))).toBe(false);
    expect(suppressor.matches(position(2, 2))).toBe(true);
  });

  it('clears tokens and pointer liveness', () => {
    const suppressor = createClickSuppressor();
    suppressor.beginPointer(1);
    suppressor.suppressNextClick(1, position(1, 1));
    suppressor.suppressNextClick(2, position(2, 2));

    suppressor.clear();
    expect(suppressor.hasPending()).toBe(false);
    expect(suppressor.matches(position(1, 1))).toBe(false);
    expect(suppressor.consumeClick(position(1, 1), 1)).toBe(false);

    // Pointer 1 is no longer live, so a fresh token for it is stale.
    suppressor.suppressNextClick(1, position(1, 1));
    suppressor.preparePointerDown(2, position(0, 0));
    expect(suppressor.hasPending()).toBe(false);
  });

  it('supports the online single-token pattern with matches and clear', () => {
    const suppressor = createClickSuppressor();
    suppressor.suppressNextClick(0, position(1, 2));
    expect(suppressor.matches(position(1, 2))).toBe(true);
    expect(suppressor.matches(position(0, 0))).toBe(false);
    suppressor.clear();
    expect(suppressor.hasPending()).toBe(false);

    // A click on another cell consumes nothing and clears the token.
    suppressor.suppressNextClick(0, position(1, 2));
    expect(suppressor.matches(position(0, 0))).toBe(false);
    suppressor.clear();
    expect(suppressor.hasPending()).toBe(false);

    // A same-cell click clears the token too; the board swallows the click.
    suppressor.suppressNextClick(0, position(1, 2));
    expect(suppressor.matches(position(1, 2))).toBe(true);
    suppressor.clear();
    expect(suppressor.hasPending()).toBe(false);
  });
});
