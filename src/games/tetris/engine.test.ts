import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  gravityMsForLevel,
  levelForLines,
  lineClearScore,
  ROTATIONS,
  TETROMINO_TYPES,
  TetrisEngine,
  tetrominoCells,
  validateTetrisEngineSnapshot,
  type ActivePieceSnapshot,
  type BoardCell,
  type Cell,
  type Rotation,
  type ResumableRng,
  type TetrominoType,
  type TetrisEngineOptions,
  type TetrisEngineSnapshot,
} from './engine';

const WIDTH = 10;
const HEIGHT = 20;

function emptyBoard(width = WIDTH, height = HEIGHT): BoardCell[][] {
  return Array.from({ length: height }, () =>
    Array.from({ length: width }, (): BoardCell => null),
  );
}

function filledRow(width = WIDTH, holes: readonly number[] = []): BoardCell[] {
  return Array.from({ length: width }, (_, x): BoardCell =>
    holes.includes(x) ? null : 'I',
  );
}

function boardWithFilledRows(
  rows: readonly number[],
  holes: readonly number[] = [],
): BoardCell[][] {
  const board = emptyBoard();
  for (const y of rows) {
    board[y] = filledRow(WIDTH, holes);
  }
  return board;
}

function makeEngine(options: TetrisEngineOptions = {}): TetrisEngine {
  return new TetrisEngine({ rng: createSeededRng(1), ...options });
}

function activePiece(engine: TetrisEngine): ActivePieceSnapshot {
  const active = engine.state.active;
  if (!active) {
    throw new Error('Expected an active piece.');
  }
  return active;
}

function cellKey(cell: Cell): string {
  return `${cell.x},${cell.y}`;
}

function sortedCellKeys(cells: readonly Cell[]): string[] {
  return cells.map(cellKey).sort();
}

/** Pure geometric rotation inside a square box, used to cross-check shape tables. */
function rotateCW(cells: readonly Cell[], box: number): Cell[] {
  return cells.map((cell) => ({ x: box - 1 - cell.y, y: cell.x }));
}

const SPAWN_X: Readonly<Record<TetrominoType, number>> = {
  I: 3,
  O: 4,
  T: 3,
  S: 3,
  Z: 3,
  J: 3,
  L: 3,
};

const PIECE_BOX: Readonly<Record<TetrominoType, number>> = {
  I: 4,
  O: 2,
  T: 3,
  S: 3,
  Z: 3,
  J: 3,
  L: 3,
};

describe('tetromino definitions', () => {
  it('defines all seven pieces with four unique cells in each rotation', () => {
    expect(TETROMINO_TYPES).toEqual(['I', 'O', 'T', 'S', 'Z', 'J', 'L']);

    for (const type of TETROMINO_TYPES) {
      for (const rotation of ROTATIONS) {
        const cells = tetrominoCells(type, rotation);
        expect(cells).toHaveLength(4);
        expect(new Set(cells.map(cellKey)).size).toBe(4);
        for (const cell of cells) {
          expect(cell.x).toBeGreaterThanOrEqual(0);
          expect(cell.x).toBeLessThan(PIECE_BOX[type]);
          expect(cell.y).toBeGreaterThanOrEqual(0);
          expect(cell.y).toBeLessThan(PIECE_BOX[type]);
        }
      }
    }
  });

  it('spawns every piece at the top centre', () => {
    for (const type of TETROMINO_TYPES) {
      const engine = makeEngine({ initialPiece: type });
      const active = activePiece(engine);
      const x = SPAWN_X[type];

      expect(engine.state.status).toBe('ready');
      expect(active.type).toBe(type);
      expect(active.rotation).toBe(0);
      expect({ x: active.x, y: active.y }).toEqual({ x, y: 0 });
      expect(active.cells).toEqual(
        tetrominoCells(type, 0).map((cell) => ({ x: cell.x + x, y: cell.y })),
      );
    }
  });

  it('matches the conventional spawn cells for every piece', () => {
    const expected: Readonly<Record<TetrominoType, readonly Cell[]>> = {
      I: [
        { x: 3, y: 1 },
        { x: 4, y: 1 },
        { x: 5, y: 1 },
        { x: 6, y: 1 },
      ],
      O: [
        { x: 4, y: 0 },
        { x: 5, y: 0 },
        { x: 4, y: 1 },
        { x: 5, y: 1 },
      ],
      T: [
        { x: 4, y: 0 },
        { x: 3, y: 1 },
        { x: 4, y: 1 },
        { x: 5, y: 1 },
      ],
      S: [
        { x: 4, y: 0 },
        { x: 5, y: 0 },
        { x: 3, y: 1 },
        { x: 4, y: 1 },
      ],
      Z: [
        { x: 3, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 1 },
        { x: 5, y: 1 },
      ],
      J: [
        { x: 3, y: 0 },
        { x: 3, y: 1 },
        { x: 4, y: 1 },
        { x: 5, y: 1 },
      ],
      L: [
        { x: 5, y: 0 },
        { x: 3, y: 1 },
        { x: 4, y: 1 },
        { x: 5, y: 1 },
      ],
    };

    for (const type of TETROMINO_TYPES) {
      const engine = makeEngine({ initialPiece: type });
      expect(sortedCellKeys(activePiece(engine).cells)).toEqual(
        sortedCellKeys(expected[type]),
      );
    }
  });

  it('rotates every piece with a consistent clockwise transform', () => {
    for (const type of TETROMINO_TYPES) {
      const box = PIECE_BOX[type];
      let expected = tetrominoCells(type, 0);
      for (const rotation of ROTATIONS.slice(1)) {
        expected = rotateCW(expected, box);
        expect(sortedCellKeys(tetrominoCells(type, rotation))).toEqual(
          sortedCellKeys(expected),
        );
      }

      let fullTurn = tetrominoCells(type, 0);
      for (let step = 0; step < 4; step += 1) {
        fullTurn = rotateCW(fullTurn, box);
      }
      expect(sortedCellKeys(fullTurn)).toEqual(sortedCellKeys(tetrominoCells(type, 0)));
    }
  });
});

describe('TetrisEngine lifecycle', () => {
  it('stays idle until started', () => {
    const engine = makeEngine({ initialPiece: 'T' });

    expect(engine.state.status).toBe('ready');
    expect(engine.state.score).toBe(0);
    expect(engine.state.lines).toBe(0);
    expect(engine.state.level).toBe(1);
    expect(engine.moveLeft()).toBe(false);
    expect(engine.softDrop()).toBe(false);
    expect(engine.rotate()).toBe(false);
    expect(engine.step()).toBe('idle');
    expect(engine.hardDrop()).toBeNull();

    engine.start();
    expect(engine.state.status).toBe('running');
    expect(engine.step()).toBe('moved');
  });

  it('toggles pause only between running and paused', () => {
    const engine = makeEngine({ initialPiece: 'T' });

    engine.togglePause();
    expect(engine.state.status).toBe('ready');
    engine.start();
    engine.togglePause();
    expect(engine.state.status).toBe('paused');
    expect(engine.step()).toBe('idle');
    engine.togglePause();
    expect(engine.state.status).toBe('running');
    expect(engine.step()).toBe('moved');
  });

  it('freezes movement, rotation and dropping while paused', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    engine.start();
    expect(engine.softDrop()).toBe(true);
    const activeBefore = activePiece(engine);

    engine.pause();
    expect(engine.state.status).toBe('paused');
    expect(engine.moveLeft()).toBe(false);
    expect(engine.moveRight()).toBe(false);
    expect(engine.rotate()).toBe(false);
    expect(engine.softDrop()).toBe(false);
    expect(engine.hardDrop()).toBeNull();
    expect(engine.step()).toBe('idle');
    expect(engine.state.active).toEqual(activeBefore);

    engine.resume();
    expect(engine.state.status).toBe('running');
    expect(engine.softDrop()).toBe(true);
  });

  it('resets score, lines, level, gravity and board on restart', () => {
    const initial = boardWithFilledRows([19], [5]);
    const engine = makeEngine({
      initialBoard: initial,
      initialPiece: { type: 'I', rotation: 1, x: 3 },
      linesPerLevel: 1,
    });
    engine.start();

    expect(engine.hardDrop()?.scoreGained).toBe(100);
    expect(engine.state.score).toBe(100);
    expect(engine.state.lines).toBe(1);
    expect(engine.state.level).toBe(2);
    engine.pause();

    engine.restart();
    const state = engine.state;
    expect(state.status).toBe('ready');
    expect(state.score).toBe(0);
    expect(state.lines).toBe(0);
    expect(state.level).toBe(1);
    expect(state.gravityMs).toBe(800);
    expect(state.board).toEqual(initial);
    expect(state.active?.type).toBe('I');
    expect(state.active?.rotation).toBe(1);
    expect(state.active?.x).toBe(3);

    engine.start();
    expect(engine.state.status).toBe('running');
  });

  it('rebuilds the RNG from a seed so a seeded restart matches a new engine', () => {
    const engine = makeEngine();
    engine.start();
    expect(engine.hardDrop()).not.toBeNull();
    expect(engine.hardDrop()).not.toBeNull();

    engine.restart(42);
    const fresh = new TetrisEngine({ rng: createSeededRng(42) });
    expect(engine.state).toEqual(fresh.state);
    expect(engine.state.status).toBe('ready');

    engine.start();
    fresh.start();
    expect(engine.state.active).toEqual(fresh.state.active);
    expect(engine.state.next).toBe(fresh.state.next);
  });

  it('treats seed 0 as a valid seed instead of continuing the current RNG', () => {
    const engine = makeEngine();
    engine.restart(2024);

    engine.restart(0);

    // 0 is a valid uint32. An `if (seed)` guard would skip the reseed and keep
    // the 2024 sequence instead of matching a fresh seed-0 engine.
    const fresh = new TetrisEngine({ rng: createSeededRng(0) });
    expect(engine.state).toEqual(fresh.state);
  });

  it('deals a different sequence for a different seed than continuing the old RNG', () => {
    const collect = (engine: TetrisEngine): string[] => {
      engine.start();
      const sequence: string[] = [];
      for (let i = 0; i < 7; i += 1) {
        sequence.push(`${activePiece(engine).type}:${engine.state.next}`);
        expect(engine.hardDrop()).not.toBeNull();
      }
      return sequence;
    };
    const restartWithSeed = (seed: number): TetrisEngine => {
      const engine = makeEngine();
      engine.restart(seed);
      return engine;
    };

    const from42 = collect(restartWithSeed(42));
    const from7 = collect(restartWithSeed(7));
    const continued = makeEngine();
    continued.restart();
    const fromContinuation = collect(continued);

    expect(from42).not.toEqual(from7);
    expect(from42).not.toEqual(fromContinuation);
    expect(from7).not.toEqual(fromContinuation);
    expect(from42).toEqual(collect(new TetrisEngine({ rng: createSeededRng(42) })));
  });

  it('keeps advancing the current RNG stream when restarted without a seed', () => {
    const seeded = createSeededRng(1);
    let draws = 0;
    const engine = new TetrisEngine({
      rng: () => {
        draws += 1;
        return seeded();
      },
    });
    const drawsAfterFirstRound = draws;
    expect(drawsAfterFirstRound).toBeGreaterThan(0);

    engine.restart();
    expect(draws).toBeGreaterThan(drawsAfterFirstRound);

    // A restarted round continues the stream instead of rewinding: it deals the
    // bag a new engine would deal after the same number of draws.
    const continuationRng = createSeededRng(1);
    for (let i = 0; i < drawsAfterFirstRound; i += 1) {
      continuationRng();
    }
    const continuation = new TetrisEngine({ rng: continuationRng });
    expect(engine.state).toEqual(continuation.state);
    expect(engine.state.status).toBe('ready');
  });

  it('returns defensive snapshots', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    const snapshot = engine.state;
    const row = snapshot.board[19] as unknown as BoardCell[];
    row[0] = 'I';
    const cells = (snapshot.active as ActivePieceSnapshot).cells as unknown as Cell[];
    cells[0] = { x: 99, y: 99 };

    expect(engine.state.board[19]?.[0]).toBeNull();
    expect(activePiece(engine).cells[0]?.x).not.toBe(99);
  });
});

describe('TetrisEngine movement and rotation', () => {
  it('moves left and right and stops at the walls', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    engine.start();

    for (let i = 0; i < 3; i += 1) {
      expect(engine.moveLeft()).toBe(true);
    }
    expect(activePiece(engine).x).toBe(0);
    expect(engine.moveLeft()).toBe(false);

    for (let i = 0; i < 7; i += 1) {
      expect(engine.moveRight()).toBe(true);
    }
    expect(activePiece(engine).x).toBe(7);
    expect(engine.moveRight()).toBe(false);
  });

  it('blocks horizontal movement against locked cells', () => {
    const board = emptyBoard();
    board[1]![2] = 'J';
    const engine = makeEngine({ initialBoard: board, initialPiece: 'T' });
    engine.start();

    expect(engine.moveLeft()).toBe(false);
    expect(activePiece(engine).x).toBe(3);
  });

  it('rotates clockwise and counter-clockwise through all four states', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    engine.start();

    const seen = new Set<number>();
    for (let i = 0; i < 4; i += 1) {
      expect(engine.rotate('cw')).toBe(true);
      seen.add(activePiece(engine).rotation);
    }
    expect(seen.size).toBe(4);
    expect(activePiece(engine).rotation).toBe(0);

    expect(engine.rotate('ccw')).toBe(true);
    expect(activePiece(engine).rotation).toBe(3);
  });

  it('leaves the O piece footprint unchanged when rotated', () => {
    const engine = makeEngine({ initialPiece: 'O' });
    engine.start();
    const before = sortedCellKeys(activePiece(engine).cells);

    expect(engine.rotate()).toBe(true);
    expect(sortedCellKeys(activePiece(engine).cells)).toEqual(before);
  });

  it('kicks an I piece away from the left wall when rotating', () => {
    const engine = makeEngine({
      initialPiece: { type: 'I', rotation: 1, x: -2, y: 5 },
    });
    engine.start();
    expect(activePiece(engine).cells.every((cell) => cell.x === 0)).toBe(true);

    expect(engine.rotate('ccw')).toBe(true);
    const after = activePiece(engine);
    expect(after.rotation).toBe(0);
    expect(after.x).toBe(0);
    expect(after.cells.map((cell) => cell.x)).toEqual([0, 1, 2, 3]);
  });

  it('kicks an I piece away from the right wall when rotating', () => {
    const engine = makeEngine({
      initialPiece: { type: 'I', rotation: 3, x: 8, y: 5 },
    });
    engine.start();
    expect(activePiece(engine).cells.every((cell) => cell.x === 9)).toBe(true);

    expect(engine.rotate('cw')).toBe(true);
    const after = activePiece(engine);
    expect(after.rotation).toBe(0);
    expect(after.x).toBe(6);
  });

  it('kicks a flat I piece up two rows off the floor when rotating', () => {
    for (const direction of ['cw', 'ccw'] as const) {
      const engine = makeEngine({
        initialPiece: { type: 'I', rotation: 0, x: 3, y: 18 },
      });
      engine.start();
      expect(activePiece(engine).cells.map((cell) => cell.y)).toEqual([19, 19, 19, 19]);

      expect(engine.rotate(direction)).toBe(true);
      const after = activePiece(engine);
      expect(after.rotation).toBe(direction === 'cw' ? 1 : 3);
      expect(after.y).toBe(16);
      expect(after.cells.map((cell) => cell.y)).toEqual([16, 17, 18, 19]);
    }
  });

  it('keeps the piece unchanged when rotation and every kick are blocked', () => {
    const board = emptyBoard();
    for (let y = 4; y <= 9; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        board[y]![x] = 'I';
      }
    }
    // Carve out the active T piece so the starting position itself is legal.
    for (const cell of tetrominoCells('T', 0)) {
      board[5 + cell.y]![3 + cell.x] = null;
    }

    const engine = makeEngine({
      initialBoard: board,
      initialPiece: { type: 'T', x: 3, y: 5 },
    });
    engine.start();
    const before = activePiece(engine);

    expect(engine.rotate()).toBe(false);
    expect(activePiece(engine)).toEqual(before);
  });
});

describe('TetrisEngine dropping', () => {
  it('soft drops one cell at a time and stops on the floor', () => {
    const engine = makeEngine({ initialPiece: 'T' });
    engine.start();

    expect(engine.softDrop()).toBe(true);
    expect(activePiece(engine).y).toBe(1);

    while (activePiece(engine).y < 18) {
      expect(engine.softDrop()).toBe(true);
    }
    expect(activePiece(engine).y).toBe(18);
    expect(engine.softDrop()).toBe(false);
    expect(engine.state.status).toBe('running');

    const preview = engine.state.next;
    expect(engine.step()).toBe('locked');
    expect(engine.state.active?.type).toBe(preview);
    expect(engine.state.board[19]?.[3]).toBe('T');
    expect(engine.state.board[19]?.[4]).toBe('T');
    expect(engine.state.board[19]?.[5]).toBe('T');
  });

  it('hard drops to the floor, locks and spawns the previewed piece', () => {
    const engine = makeEngine({ initialPiece: 'O' });
    engine.start();
    const preview = engine.state.next;

    const result = engine.hardDrop();
    expect(result).not.toBeNull();
    expect(result?.rowsDropped).toBe(18);
    expect(result?.clearedLines).toBe(0);
    expect(result?.scoreGained).toBe(0);
    expect(result?.gameOver).toBe(false);
    expect(engine.state.active?.type).toBe(preview);
    expect(engine.state.board[18]?.[4]).toBe('O');
    expect(engine.state.board[18]?.[5]).toBe('O');
    expect(engine.state.board[19]?.[4]).toBe('O');
    expect(engine.state.board[19]?.[5]).toBe('O');
  });

  it('stops a hard drop on top of the locked stack', () => {
    const board = emptyBoard();
    board[19]![4] = 'Z';
    const engine = makeEngine({ initialBoard: board, initialPiece: 'O' });
    engine.start();

    expect(engine.hardDrop()?.rowsDropped).toBe(17);
    expect(engine.state.board[17]?.[4]).toBe('O');
    expect(engine.state.board[18]?.[4]).toBe('O');
    expect(engine.state.board[18]?.[5]).toBe('O');
    expect(engine.state.board[19]?.[4]).toBe('Z');
  });
});

describe('TetrisEngine line clears and scoring', () => {
  it.each([
    { cleared: 1, rows: [19], score: 100 },
    { cleared: 2, rows: [18, 19], score: 300 },
    { cleared: 3, rows: [17, 18, 19], score: 500 },
    { cleared: 4, rows: [16, 17, 18, 19], score: 800 },
  ])('clears $cleared row(s) for $score points', ({ cleared, rows, score }) => {
    const engine = makeEngine({
      initialBoard: boardWithFilledRows(rows, [5]),
      initialPiece: { type: 'I', rotation: 1, x: 3 },
    });
    engine.start();

    const result = engine.hardDrop();
    expect(result?.clearedLines).toBe(cleared);
    expect(result?.scoreGained).toBe(score);
    expect(engine.state.lines).toBe(cleared);
    expect(engine.state.score).toBe(score);
    expect(engine.state.level).toBe(1);
    if (cleared === 4) {
      expect(
        engine.state.board.every((row) => row.every((cell) => cell === null)),
      ).toBe(true);
    }
  });

  it('reports a line clear from a gravity lock and shifts rows above it', () => {
    const board = boardWithFilledRows([19], [5]);
    board[18]![0] = 'J';
    const engine = makeEngine({
      initialBoard: board,
      initialPiece: { type: 'I', rotation: 1, x: 3, y: 16 },
    });
    engine.start();

    expect(engine.step()).toBe('cleared');
    expect(engine.state.lines).toBe(1);
    expect(engine.state.score).toBe(100);
    expect(engine.state.level).toBe(1);
    expect(engine.state.board[19]?.[0]).toBe('J');
    expect(engine.state.board[19]?.[5]).toBe('I');
    expect(engine.state.board[18]?.[5]).toBe('I');
  });

  it('compacts multiple cleared rows and preserves blocks above them', () => {
    const board = boardWithFilledRows([17, 18, 19], [5]);
    board[15]![0] = 'J';
    board[16]![1] = 'L';
    const engine = makeEngine({
      initialBoard: board,
      initialPiece: { type: 'I', rotation: 1, x: 3, y: 16 },
    });
    engine.start();

    expect(engine.step()).toBe('cleared');
    expect(engine.state.lines).toBe(3);
    expect(engine.state.score).toBe(500);
    // Rows 15 and 16 move down by three once rows 17-19 disappear.
    expect(engine.state.board[18]?.[0]).toBe('J');
    expect(engine.state.board[19]?.[1]).toBe('L');
    expect(engine.state.board[19]?.[5]).toBe('I');
    expect(
      engine.state.board
        .slice(0, 18)
        .every((row) => row.every((cell) => cell === null)),
    ).toBe(true);
  });

  it('raises the level and speeds up gravity as lines clear', () => {
    const engine = makeEngine({
      initialBoard: boardWithFilledRows([19], [5]),
      initialPiece: { type: 'I', rotation: 1, x: 3 },
      linesPerLevel: 1,
    });
    engine.start();
    expect(engine.state.gravityMs).toBe(800);

    const result = engine.hardDrop();
    expect(result?.levelUp).toBe(true);
    expect(engine.state.lines).toBe(1);
    expect(engine.state.level).toBe(2);
    expect(engine.state.gravityMs).toBe(730);
  });

  it('derives levels, gravity and scores from cleared lines', () => {
    expect(levelForLines(0, 10)).toBe(1);
    expect(levelForLines(9, 10)).toBe(1);
    expect(levelForLines(10, 10)).toBe(2);
    expect(levelForLines(25, 10)).toBe(3);

    const gravity = { initialGravityMs: 800, gravityStepMs: 70, minGravityMs: 80 };
    expect(gravityMsForLevel(1, gravity)).toBe(800);
    expect(gravityMsForLevel(2, gravity)).toBe(730);
    expect(gravityMsForLevel(20, gravity)).toBe(80);

    expect(lineClearScore(0, 5)).toBe(0);
    expect(lineClearScore(1, 1)).toBe(100);
    expect(lineClearScore(2, 1)).toBe(300);
    expect(lineClearScore(3, 1)).toBe(500);
    expect(lineClearScore(4, 1)).toBe(800);
    expect(lineClearScore(4, 3)).toBe(2_400);
    expect(lineClearScore(5, 5)).toBe(0);
  });

  it('scores a clear with the level that was active before the clear', () => {
    const board = emptyBoard();
    board[19] = filledRow(WIDTH, [0, 1]);
    for (let x = 2; x <= 8; x += 1) {
      board[18]![x] = 'I';
    }

    const engine = makeEngine({
      initialBoard: board,
      initialPiece: { type: 'O', x: 0, y: 0 },
      nextQueue: ['I'],
      linesPerLevel: 1,
    });
    engine.start();

    const first = engine.hardDrop();
    expect(first?.clearedLines).toBe(1);
    expect(first?.scoreGained).toBe(100);
    expect(engine.state.level).toBe(2);
    expect(engine.state.active?.type).toBe('I');

    // Place the next I in column 9 to complete the shifted bottom row.
    expect(engine.rotate('cw')).toBe(true);
    for (let i = 0; i < 4; i += 1) {
      expect(engine.moveRight()).toBe(true);
    }
    const second = engine.hardDrop();
    expect(second?.clearedLines).toBe(1);
    expect(second?.scoreGained).toBe(200);
    expect(engine.state.score).toBe(300);
    expect(engine.state.lines).toBe(2);
    expect(engine.state.level).toBe(3);
  });
});

describe('TetrisEngine game over', () => {
  it('ends the game when the next piece cannot spawn at the top', () => {
    const board = emptyBoard();
    // Leave the T spawn cells open, fill the row below the spawn area so the
    // piece locks immediately, and block the following O spawn via the lock.
    board[1] = filledRow(WIDTH, [0, 3, 4, 5]);
    board[2]![3] = 'I';
    board[2]![4] = 'I';
    board[2]![5] = 'I';

    const engine = makeEngine({
      initialBoard: board,
      initialPiece: { type: 'T', x: 3, y: 0 },
      nextQueue: ['O'],
    });
    engine.start();

    expect(engine.step()).toBe('gameover');
    expect(engine.state.status).toBe('gameover');
    expect(engine.state.active).toBeNull();
    expect(engine.state.lines).toBe(0);

    expect(engine.moveLeft()).toBe(false);
    expect(engine.rotate()).toBe(false);
    expect(engine.softDrop()).toBe(false);
    expect(engine.step()).toBe('idle');
    expect(engine.hardDrop()).toBeNull();
    engine.start();
    expect(engine.state.status).toBe('gameover');

    engine.restart();
    expect(engine.state.status).toBe('ready');
    expect(engine.state.active?.type).toBe('T');
    expect(engine.state.lines).toBe(0);
  });

  it('treats a starting stack that blocks spawn as game over', () => {
    const board = emptyBoard();
    board[0]![4] = 'I';
    board[1]![3] = 'I';
    board[1]![4] = 'I';
    board[1]![5] = 'I';

    const engine = makeEngine({ initialBoard: board, initialPiece: 'T' });
    expect(engine.state.status).toBe('gameover');
    expect(engine.state.active).toBeNull();

    engine.start();
    expect(engine.state.status).toBe('gameover');
  });
});

describe('TetrisEngine piece sequence', () => {
  it('deals each of the seven pieces exactly once per bag', () => {
    const engine = makeEngine();
    engine.start();

    const drawn: TetrominoType[] = [];
    for (let i = 0; i < 7; i += 1) {
      drawn.push(activePiece(engine).type);
      expect(engine.hardDrop()).not.toBeNull();
    }

    expect(drawn).toHaveLength(7);
    expect(new Set(drawn).size).toBe(7);
    for (const type of TETROMINO_TYPES) {
      expect(drawn).toContain(type);
    }
  });

  it('spawns exactly the previewed piece', () => {
    const engine = makeEngine();
    engine.start();

    for (let i = 0; i < 4; i += 1) {
      const preview = engine.state.next;
      expect(engine.hardDrop()).not.toBeNull();
      expect(engine.state.active?.type).toBe(preview);
    }
  });

  it('honours an injected next queue and falls back to the bag when it runs out', () => {
    const engine = new TetrisEngine({
      initialPiece: 'I',
      nextQueue: ['T', 'O', 'S'],
      rng: createSeededRng(4),
    });
    expect(engine.state.active?.type).toBe('I');
    expect(engine.state.next).toBe('T');

    engine.start();
    engine.hardDrop();
    expect(engine.state.active?.type).toBe('T');
    expect(engine.state.next).toBe('O');

    engine.hardDrop();
    expect(engine.state.active?.type).toBe('O');
    expect(engine.state.next).toBe('S');

    engine.hardDrop();
    expect(engine.state.active?.type).toBe('S');
    expect(TETROMINO_TYPES).toContain(engine.state.next);
    const fromBag = engine.state.next;

    engine.hardDrop();
    expect(engine.state.active?.type).toBe(fromBag);
  });

  it('restores the injected queue on restart and consumes it before the 7-bag', () => {
    const engine = new TetrisEngine({
      initialPiece: 'I',
      nextQueue: ['T', 'O', 'S'],
      rng: createSeededRng(4),
    });
    engine.start();
    engine.hardDrop();
    expect(engine.state.active?.type).toBe('T');
    expect(engine.state.next).toBe('O');

    engine.restart(42);
    const fresh = new TetrisEngine({
      initialPiece: 'I',
      nextQueue: ['T', 'O', 'S'],
      rng: createSeededRng(42),
    });
    expect(engine.state).toEqual(fresh.state);
    expect(engine.state.status).toBe('ready');
    expect(engine.state.active?.type).toBe('I');
    expect(engine.state.next).toBe('T');

    engine.start();
    engine.hardDrop();
    expect(engine.state.active?.type).toBe('T');
    expect(engine.state.next).toBe('O');
    engine.hardDrop();
    expect(engine.state.active?.type).toBe('O');
    expect(engine.state.next).toBe('S');

    engine.restart();
    expect(engine.state.status).toBe('ready');
    expect(engine.state.active?.type).toBe('I');
    expect(engine.state.next).toBe('T');
  });

  it('produces the same sequence for the same seed', () => {
    const first = new TetrisEngine({ rng: createSeededRng(42) });
    const second = new TetrisEngine({ rng: createSeededRng(42) });
    first.start();
    second.start();

    for (let i = 0; i < 8; i += 1) {
      expect(first.state.active?.type).toBe(second.state.active?.type);
      expect(first.state.next).toBe(second.state.next);
      first.hardDrop();
      second.hardDrop();
    }
  });

  it('rejects invalid boards and configuration', () => {
    expect(() => new TetrisEngine({ width: 3 })).toThrow(/at least 4/);
    expect(() => new TetrisEngine({ linesPerLevel: 0 })).toThrow(/positive integer/);
    expect(() => new TetrisEngine({ minGravityMs: 1_000 })).toThrow(/cannot exceed/);
    expect(() => new TetrisEngine({ initialBoard: [] })).toThrow(/height/);
    expect(() => new TetrisEngine({ initialBoard: emptyBoard(9, 20) })).toThrow(/width/);
  });

  it('rejects invalid injected board, queue and piece data', () => {
    const board = emptyBoard();
    board[0]![0] = 'X' as unknown as BoardCell;
    expect(() => new TetrisEngine({ initialBoard: board })).toThrow(
      /Unknown tetromino type/,
    );
    expect(
      () => new TetrisEngine({ nextQueue: ['X' as unknown as TetrominoType] }),
    ).toThrow(/Unknown tetromino type/);
    expect(
      () => new TetrisEngine({ initialPiece: { type: 'T', rotation: 4 as Rotation } }),
    ).toThrow(/rotation/);
    expect(
      () => new TetrisEngine({ initialPiece: { type: 'T', x: 1.5 } }),
    ).toThrow(/integers/);
  });
});

describe('TetrisEngine snapshot and restore', () => {
  function jsonRoundTrip<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
  }

  it('restores a seeded round and continues exactly like the uninterrupted engine', () => {
    const original = makeEngine({
      rng: createSeededRng(91),
      initialBoard: boardWithFilledRows([19], [4, 5]),
      initialPiece: 'O',
      linesPerLevel: 1,
      initialGravityMs: 500,
      gravityStepMs: 40,
      minGravityMs: 60,
    });
    original.start();

    // Clear one line so score, lines, level and gravityMs are non-default,
    // then play a few pieces so the 7-bag is partially consumed and the
    // active piece is off its spawn position.
    expect(original.hardDrop()?.clearedLines).toBe(1);
    expect(original.state.score).toBe(100);
    expect(original.state.level).toBe(2);
    expect(original.state.gravityMs).toBe(460);
    expect(original.hardDrop()).not.toBeNull();
    expect(original.hardDrop()).not.toBeNull();
    expect(original.moveLeft()).toBe(true);
    expect(original.rotate('cw')).toBe(true);
    expect(original.softDrop()).toBe(true);

    const saved = jsonRoundTrip(original.snapshot());
    expect(saved.rngState).toEqual(expect.any(Number));
    expect(saved.bag.length).toBeGreaterThan(0);
    expect(saved.queue.length).toBeGreaterThanOrEqual(1);
    expect(saved.active).not.toBeNull();
    expect(saved.config).toMatchObject({
      linesPerLevel: 1,
      initialGravityMs: 500,
      gravityStepMs: 40,
      minGravityMs: 60,
    });

    const restored = TetrisEngine.fromSnapshot(saved);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());

    for (let i = 0; i < 12; i += 1) {
      expect(restored.moveLeft()).toBe(original.moveLeft());
      expect(restored.state).toEqual(original.state);

      expect(restored.rotate('cw')).toBe(original.rotate('cw'));
      expect(restored.state).toEqual(original.state);

      expect(restored.softDrop()).toBe(original.softDrop());
      expect(restored.state).toEqual(original.state);

      const originalDrop = original.hardDrop();
      const restoredDrop = restored.hardDrop();
      expect(restoredDrop).toEqual(originalDrop);
      expect(restored.state).toEqual(original.state);
      expect(restored.snapshot()).toEqual(original.snapshot());
    }
  });

  it('preserves paused status, injected starting state, queue and restart output', () => {
    const initialBoard = boardWithFilledRows([19], [5]);
    const original = new TetrisEngine({
      rng: createSeededRng(7),
      initialBoard,
      initialPiece: { type: 'T', rotation: 2, x: 3, y: 4 },
      nextQueue: ['T', 'O', 'S'],
    });
    original.start();
    original.softDrop();
    original.pause();

    const restored = TetrisEngine.fromSnapshot(
      jsonRoundTrip(original.snapshot()),
    );
    expect(restored.state).toEqual(original.state);
    expect(restored.state.status).toBe('paused');
    expect(restored.step()).toBe('idle');
    expect(restored.state).toEqual(original.state);

    original.resume();
    restored.resume();
    expect(restored.hardDrop()).toEqual(original.hardDrop());
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());

    original.restart();
    restored.restart();
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.state.active).toMatchObject({
      type: 'T',
      rotation: 2,
      x: 3,
      y: 4,
    });
    expect(restored.state.next).toBe('T');
    expect(restored.state.board).toEqual(initialBoard);
  });

  it('preserves a game-over snapshot without spawning anything', () => {
    const board = emptyBoard();
    board[0]![4] = 'I';
    board[1]![3] = 'I';
    board[1]![4] = 'I';
    board[1]![5] = 'I';
    const original = makeEngine({ initialBoard: board, initialPiece: 'T' });
    expect(original.state.status).toBe('gameover');

    const restored = TetrisEngine.fromSnapshot(
      jsonRoundTrip(original.snapshot()),
    );
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.step()).toBe('idle');
    expect(restored.hardDrop()).toBeNull();
  });

  it('exposes and restores seeded RNG progress', () => {
    const rng = createSeededRng(123);
    rng();
    const savedState = rng.getState();
    const expected = [rng(), rng(), rng()];

    const copy = createSeededRng(0);
    copy.setState(savedState);
    expect([copy(), copy(), copy()]).toEqual(expected);
    expect(copy.getState()).toBe(rng.getState());
    expect(() => rng.setState(-1)).toThrow(/uint32/);
    expect(() => rng.setState(0x1_0000_0000)).toThrow(/uint32/);
    expect(() => rng.setState(1.5)).toThrow(/uint32/);
  });

  it('restores a non-resumable snapshot with the supplied rng for later bags', () => {
    const original = new TetrisEngine({ initialPiece: 'I' });
    original.start();
    const saved = jsonRoundTrip(original.snapshot());
    expect(saved.rngState).toBeNull();

    const backing = createSeededRng(42);
    let draws = 0;
    const supplied: ResumableRng = Object.assign(
      (): number => {
        draws += 1;
        return backing();
      },
      {
        getState: (): number => backing.getState(),
        setState: (state: number): void => {
          backing.setState(state);
        },
      },
    );

    const restored = TetrisEngine.fromSnapshot(saved, { rng: supplied });
    expect(restored.state).toEqual(original.state);

    // While the saved bag still has pieces, no randomness is drawn: the queue
    // and board must continue exactly as the original round.
    for (let i = 0; i < 3; i += 1) {
      expect(restored.hardDrop()).toEqual(original.hardDrop());
      expect(restored.state).toEqual(original.state);
    }
    expect(draws).toBe(0);

    // Exhausting the saved bag draws from the supplied rng; the sequence must
    // match a mulberry32 stream initialized with the same state.
    const reference = TetrisEngine.fromSnapshot(restored.snapshot());
    for (let i = 0; i < 8; i += 1) {
      expect(restored.hardDrop()).toEqual(reference.hardDrop());
      expect(restored.state).toEqual(reference.state);
      expect(restored.snapshot()).toEqual(reference.snapshot());
    }
    expect(draws).toBeGreaterThan(0);
  });

  it('keeps a custom resumable rng sequence and ignores plain rng callbacks', () => {
    const createCustomRng = (seed: number): ResumableRng => {
      let state = seed >>> 0;
      const rng = (() => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
        return state / 4_294_967_296;
      }) as ResumableRng;
      rng.getState = () => state;
      rng.setState = (nextState: number) => {
        state = nextState >>> 0;
      };
      return rng;
    };

    const original = new TetrisEngine({
      rng: createCustomRng(9),
      initialPiece: 'I',
    });
    original.start();
    original.hardDrop();
    original.hardDrop();
    const saved = jsonRoundTrip(original.snapshot());
    expect(saved.rngState).toEqual(expect.any(Number));

    // Supplying the same custom implementation restores its state instead of
    // silently rebuilding mulberry32 from the numeric rngState.
    const restored = TetrisEngine.fromSnapshot(saved, {
      rng: createCustomRng(0),
    });
    expect(restored.snapshot()).toEqual(original.snapshot());
    for (let i = 0; i < 12; i += 1) {
      expect(restored.hardDrop()).toEqual(original.hardDrop());
      expect(restored.state).toEqual(original.state);
      expect(restored.snapshot()).toEqual(original.snapshot());
    }

    // Without a resumable rng the engine falls back to mulberry32; a plain
    // callback is ignored when rngState is recorded.
    const fallback = TetrisEngine.fromSnapshot(saved);
    let plainCalls = 0;
    const ignored = TetrisEngine.fromSnapshot(saved, {
      rng: () => {
        plainCalls += 1;
        return 0.5;
      },
    });
    expect(ignored.snapshot()).toEqual(fallback.snapshot());
    for (let i = 0; i < 12; i += 1) {
      expect(ignored.hardDrop()).toEqual(fallback.hardDrop());
      expect(ignored.snapshot()).toEqual(fallback.snapshot());
    }
    expect(plainCalls).toBe(0);
  });

  it('returns defensive snapshots and restores from defensive copies', () => {
    const original = makeEngine();
    original.start();
    original.hardDrop();
    const clean = jsonRoundTrip(original.snapshot());
    const saved = original.snapshot();
    const restored = TetrisEngine.fromSnapshot(saved);

    const board = saved.board as BoardCell[][];
    board[0]![0] = 'I';
    const queue = saved.queue as TetrominoType[];
    queue[0] = 'I';
    const bag = saved.bag as TetrominoType[];
    bag.length = 0;

    expect(original.snapshot()).toEqual(clean);
    expect(restored.snapshot()).toEqual(clean);

    restored.moveLeft();
    expect(original.snapshot()).toEqual(clean);
  });

  it('validates snapshots and rejects corrupt persisted data', () => {
    const snapshot = makeEngine().snapshot();
    expect(validateTetrisEngineSnapshot(snapshot)).toEqual(snapshot);

    const badBoard = emptyBoard();
    badBoard[0]![0] = 'X' as unknown as BoardCell;
    const active = snapshot.active;
    if (!active) {
      throw new Error('Expected the default snapshot to have an active piece.');
    }
    const activeCell = tetrominoCells(active.type, active.rotation)[0];
    if (!activeCell) {
      throw new Error('Expected the active piece to occupy cells.');
    }
    const overlappingBoard = emptyBoard();
    overlappingBoard[active.y + activeCell.y]![
      active.x + activeCell.x
    ] = active.type;
    const corruptions: unknown[] = [
      null,
      { ...snapshot, config: { ...snapshot.config, width: 3 } },
      { ...snapshot, board: badBoard },
      { ...snapshot, next: 'I', queue: ['T'] },
      { ...snapshot, rngState: -1 },
      { ...snapshot, rngState: 0x1_0000_0000 },
      { ...snapshot, status: 'won' },
      { ...snapshot, score: -1 },
      { ...snapshot, lines: 1.5 },
      { ...snapshot, level: 0 },
      { ...snapshot, gravityMs: 0 },
      { ...snapshot, bag: ['I', 'I'] },
      { ...snapshot, active: { ...snapshot.active, type: 'X' } },
      { ...snapshot, active: null },
      { ...snapshot, status: 'running', active: null },
      { ...snapshot, status: 'paused', active: null },
      { ...snapshot, status: 'gameover' },
      { ...snapshot, active: { ...active, x: WIDTH } },
      { ...snapshot, active: { ...active, y: -100 } },
      { ...snapshot, board: overlappingBoard },
      { ...snapshot, initialPiece: 'not-a-piece' },
    ];

    for (const corrupt of corruptions) {
      expect(validateTetrisEngineSnapshot(corrupt)).toBeNull();
      expect(() => TetrisEngine.fromSnapshot(corrupt)).toThrow(
        /Invalid Tetris engine snapshot/,
      );
    }
  });

  it('accepts legal active placements and paused snapshots', () => {
    const hugging = makeEngine({
      initialPiece: { type: 'I', rotation: 1, x: -2, y: 5 },
    });
    expect(validateTetrisEngineSnapshot(hugging.snapshot())).toEqual(
      hugging.snapshot(),
    );

    const paused = makeEngine();
    paused.start();
    paused.pause();
    const snapshot = paused.snapshot();
    expect(snapshot.status).toBe('paused');
    expect(validateTetrisEngineSnapshot(snapshot)).toEqual(snapshot);
  });

  it('serializes a full snapshot as plain JSON data', () => {
    const snapshot: TetrisEngineSnapshot = makeEngine().snapshot();
    expect(jsonRoundTrip(snapshot)).toEqual(snapshot);
  });
});
