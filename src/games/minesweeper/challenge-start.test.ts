// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AudioService } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { MinesweeperSnapshot } from './engine';
import { minesweeperGame } from './index';

/** Small in-memory store; these tests never touch real browser storage. */
class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

/** One mounted round, kept so `afterEach` can always release it. */
interface MountedRound {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
}

const rounds: MountedRound[] = [];

function createServices(): GameServices {
  return {
    storage: new StorageService(new MemoryStore()),
    // The view only calls play / unlock; sound output is not under test here.
    audio: { play: vi.fn(), unlock: vi.fn() } as unknown as AudioService,
    reduceMotion: false,
  };
}

/** Mount through the game module so the index start pass-through is exercised. */
async function mount(start?: GameStart): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await minesweeperGame.mount(
    root,
    createServices(),
    new AbortController().signal,
    start,
  );
  rounds.push({ root, handle });
  return root;
}

function clickCell(root: HTMLElement, row: number, col: number): void {
  const button = root.querySelector<HTMLButtonElement>(
    `[data-testid="cell-${row}-${col}"]`,
  );
  if (!button) {
    throw new Error(`Expected cell ${row},${col}`);
  }
  button.click();
}

interface TestDebugApi {
  readonly getState: () => MinesweeperSnapshot;
}

/** Engine snapshot through the dev-only seam the other view tests already use. */
function gameState(): MinesweeperSnapshot {
  const api = (window as unknown as { __playground?: TestDebugApi }).__playground;
  if (!api) {
    throw new Error('Expected the minesweeper debug API');
  }
  return api.getState();
}

/** The deterministic part of a snapshot; elapsed time is wall-clock, not seeded. */
interface PureState {
  readonly rows: number;
  readonly cols: number;
  readonly mineCount: number;
  readonly flaggedCount: number;
  readonly remainingMines: number;
  readonly status: MinesweeperSnapshot['status'];
  readonly explodedCell: MinesweeperSnapshot['explodedCell'];
  readonly board: MinesweeperSnapshot['board'];
}

function pureState(state: MinesweeperSnapshot): PureState {
  return {
    rows: state.rows,
    cols: state.cols,
    mineCount: state.mineCount,
    flaggedCount: state.flaggedCount,
    remainingMines: state.remainingMines,
    status: state.status,
    explodedCell: state.explodedCell,
    board: state.board,
  };
}

/** Row-major `row,col` list of the mines the first reveal planted. */
function minePositions(state: MinesweeperSnapshot): string[] {
  const positions: string[] = [];
  for (const row of state.board) {
    for (const cell of row) {
      if (cell.mine) {
        positions.push(`${cell.row},${cell.col}`);
      }
    }
  }
  return positions;
}

function destroyRound(root: HTMLElement): void {
  const index = rounds.findIndex((round) => round.root === root);
  if (index === -1) {
    throw new Error('Expected the mounted round');
  }
  rounds.splice(index, 1)[0]?.handle.destroy();
  root.remove();
}

/**
 * Open one round, reveal a fixed first cell (which plants the mines) and
 * return the resulting state. The round is destroyed immediately, so the next
 * mount starts its seeded PRNG from the same point.
 */
async function openRound(
  start: GameStart,
  reveal: { row: number; col: number },
): Promise<MinesweeperSnapshot> {
  const root = await mount(start);
  clickCell(root, reveal.row, reveal.col);
  const state = gameState();
  destroyRound(root);
  return state;
}

afterEach(() => {
  for (const { root, handle } of rounds.splice(0)) {
    handle.destroy();
    root.remove();
  }
  window.location.hash = '';
  delete (window as unknown as { __playground?: TestDebugApi }).__playground;
});

describe('minesweeper challenge start', () => {
  // One case mounts and reveals three preset boards; under concurrent load the
  // loop can exceed the 5 s default, so it carries an explicit 30 s budget.
  it('maps each shared difficulty onto the existing preset board', async () => {
    const cases = [
      { difficulty: 'easy', rows: 9, cols: 9, mines: 10 },
      { difficulty: 'normal', rows: 16, cols: 16, mines: 40 },
      { difficulty: 'hard', rows: 16, cols: 30, mines: 99 },
    ] as const;

    for (const { difficulty, rows, cols, mines } of cases) {
      const state = await openRound(
        { seed: 0x51ee7, config: { difficulty } },
        { row: 0, col: 0 },
      );
      expect({
        rows: state.rows,
        cols: state.cols,
        mineCount: state.mineCount,
      }).toEqual({ rows, cols, mineCount: mines });
      expect(minePositions(state)).toHaveLength(mines);
    }
  }, 30_000);

  it('opens the same difficulty round twice from the same start', async () => {
    const start: GameStart = {
      seed: 0x5eed5eed,
      config: { difficulty: 'normal' },
    };
    const first = pureState(await openRound(start, { row: 8, col: 8 }));
    const second = pureState(await openRound(start, { row: 8, col: 8 }));

    expect(first.mineCount).toBe(40);
    expect(second).toEqual(first);
  });

  it('opens the same custom board twice from the same start', async () => {
    const start: GameStart = {
      seed: 0xbadf00d,
      config: { board: { rows: 6, cols: 7, mines: 8, firstClickSafe: true } },
    };
    const first = pureState(await openRound(start, { row: 3, col: 3 }));
    const second = pureState(await openRound(start, { row: 3, col: 3 }));

    expect(first).toMatchObject({ rows: 6, cols: 7, mineCount: 8 });
    expect(second).toEqual(first);
  });

  it('places a different minefield for a different seed', async () => {
    const board = { rows: 6, cols: 6, mines: 8, firstClickSafe: true } as const;
    const first = await openRound({ seed: 1, config: { board } }, { row: 3, col: 3 });
    const second = await openRound({ seed: 2, config: { board } }, { row: 3, col: 3 });

    expect(minePositions(first)).toHaveLength(8);
    expect(minePositions(second)).toHaveLength(8);
    expect(minePositions(second)).not.toEqual(minePositions(first));
  });

  it('prefers the challenge start and seed over the debug query', async () => {
    window.location.hash =
      '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&seed=99';
    const board = { rows: 6, cols: 6, mines: 8, firstClickSafe: true } as const;
    const first = await openRound({ seed: 11, config: { board } }, { row: 3, col: 3 });
    const second = await openRound({ seed: 12, config: { board } }, { row: 3, col: 3 });

    expect({
      rows: first.rows,
      cols: first.cols,
      mineCount: first.mineCount,
    }).toEqual({ rows: 6, cols: 6, mineCount: 8 });
    // A debug seed would have produced the same field for both starts.
    expect(minePositions(second)).not.toEqual(minePositions(first));
  });

  it('keeps the default opening when no start is passed', async () => {
    const root = await mount();
    const initial = gameState();

    expect(initial.status).toBe('ready');
    expect({
      rows: initial.rows,
      cols: initial.cols,
      mineCount: initial.mineCount,
    }).toEqual({ rows: 9, cols: 9, mineCount: 10 });
    expect(
      root
        .querySelector('[data-testid="difficulty-beginner"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');

    clickCell(root, 4, 4);
    const playing = gameState();
    expect(['playing', 'won']).toContain(playing.status);
    expect(minePositions(playing)).toHaveLength(10);
  });

  it('keeps the existing debug opening when no start is passed', async () => {
    window.location.hash =
      '#/games/minesweeper?debug=1&rows=5&cols=6&mineCount=3&safeFirst=0';
    await mount();
    const state = gameState();

    expect({
      rows: state.rows,
      cols: state.cols,
      mineCount: state.mineCount,
    }).toEqual({ rows: 5, cols: 6, mineCount: 3 });
  });
});
