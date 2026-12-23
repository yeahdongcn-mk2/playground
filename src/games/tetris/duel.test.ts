import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TETRIS_CONFIG,
  TETROMINO_TYPES,
  createSeededRng,
  lineClearScore,
  type InitialPiece,
  type TetrominoType,
} from './engine';
import {
  DEFAULT_DUEL_TICK_MS,
  DEFAULT_SOFT_DROP_MS,
  GARBAGE_CELL,
  TetrisDuel,
  type DuelBoard,
  type DuelBoardCell,
  type TetrisDuelOptions,
} from './duel';

const WIDTH = DEFAULT_TETRIS_CONFIG.width;
const HEIGHT = DEFAULT_TETRIS_CONFIG.height;
const CLEAR_COLUMN = 5;
const DUEL_SOURCE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  'duel.ts',
);

function emptyBoard(
  width = WIDTH,
  height = HEIGHT,
): DuelBoardCell[][] {
  return Array.from({ length: height }, () =>
    Array.from({ length: width }, (): DuelBoardCell => null),
  );
}

function filledRow(
  holes: readonly number[] = [],
  width = WIDTH,
): DuelBoardCell[] {
  return Array.from({ length: width }, (_, x): DuelBoardCell =>
    holes.includes(x) ? null : 'T',
  );
}

/**
 * Build a stack whose bottom `lines` rows each need the vertical I column at
 * `CLEAR_COLUMN`, so an I piece placed at rows 16-19 completes exactly those
 * rows on lock.
 */
function lineClearSetup(lines: number): {
  board: DuelBoardCell[][];
  piece: InitialPiece;
} {
  const board = emptyBoard();
  for (let y = HEIGHT - lines; y < HEIGHT; y += 1) {
    board[y] = filledRow([CLEAR_COLUMN]);
  }
  return {
    board,
    piece: { type: 'I', rotation: 1, x: 3, y: 16 },
  };
}

function rowHoleColumn(row: readonly DuelBoardCell[]): number {
  const holes = row.flatMap((cell, x) => (cell === null ? [x] : []));
  expect(holes).toHaveLength(1);
  const hole = holes[0];
  if (hole === undefined) {
    throw new Error('Expected a garbage row hole.');
  }
  return hole;
}

function expectGarbageRow(row: readonly DuelBoardCell[]): void {
  expect(row.filter((cell) => cell === GARBAGE_CELL)).toHaveLength(WIDTH - 1);
  expect(row.filter((cell) => cell === null)).toHaveLength(1);
}

function garbageHoles(board: DuelBoard, rows: number): number[] {
  return board.slice(HEIGHT - rows).map(rowHoleColumn);
}

function activePiece(duel: TetrisDuel, player: 'player1' | 'player2') {
  const active = duel.snapshot()[player].active;
  if (!active) {
    throw new Error(`Expected ${player} to have an active piece.`);
  }
  return active;
}

function makeDuel(options: TetrisDuelOptions = {}): TetrisDuel {
  return new TetrisDuel({ seed: 7, ...options });
}

function sendLines(
  lines: number,
  options: TetrisDuelOptions = {},
): TetrisDuel {
  const setup = lineClearSetup(lines);
  const duel = new TetrisDuel({
    seed: 7,
    initialBoard: { player1: setup.board },
    initialPiece: { player1: setup.piece },
    ...options,
  });
  duel.start();
  const result = duel.hardDrop('player1');
  expect(result?.clearedLines).toBe(lines);
  return duel;
}

describe('TetrisDuel determinism and snapshots', () => {
  it('produces field-identical JSON snapshots for the same seed and inputs', () => {
    const script = (duel: TetrisDuel): void => {
      duel.start();
      expect(duel.moveLeft('player1')).toBe(true);
      expect(duel.moveRight('player1')).toBe(true);
      expect(duel.rotate('player1')).toBe(true);
      duel.setSoftDrop('player2', true);
      duel.advance(120);
      duel.setSoftDrop('player2', false);
      duel.advance(900);
      duel.hardDrop('player1');
      duel.advance(400);
      duel.rotate('player2', 'ccw');
      duel.advance(500);
      duel.pause();
      duel.resume();
    };

    const first = makeDuel({ seed: 123 });
    const second = makeDuel({ seed: 123 });
    script(first);
    script(second);

    const firstSnapshot = first.snapshot();
    const secondSnapshot = second.snapshot();
    expect(secondSnapshot).toEqual(firstSnapshot);
    expect(JSON.parse(JSON.stringify(firstSnapshot))).toEqual(firstSnapshot);
    expect(firstSnapshot.status).toBe('running');
  });

  it('replays the same opening after reset(seed)', () => {
    const fresh = makeDuel({ seed: 321 });
    const played = makeDuel({ seed: 999 });
    played.start();
    played.moveLeft('player1');
    played.advance(900);
    played.hardDrop('player2');

    played.reset(321);
    expect(played.snapshot()).toEqual(fresh.snapshot());
  });

  it('reproduces with an injected RNG', () => {
    const make = (): TetrisDuel => {
      const setup = lineClearSetup(4);
      return new TetrisDuel({
        rng: () => 0.25,
        initialBoard: { player1: setup.board },
        initialPiece: { player1: setup.piece },
      });
    };
    const first = make();
    const second = make();
    first.start();
    second.start();
    expect(first.hardDrop('player1')?.clearedLines).toBe(4);
    expect(second.hardDrop('player1')?.clearedLines).toBe(4);
    expect(first.snapshot()).toEqual(second.snapshot());

    const board = first.snapshot().player2.board;
    expect(garbageHoles(board, 4)).toEqual([2, 2, 2, 2]);
  });

  it('returns defensive snapshot copies isolated from internal state', () => {
    const duel = makeDuel({ seed: 17 });
    duel.start();
    const baseline = duel.snapshot();
    const mutable = duel.snapshot() as unknown as {
      player1: {
        board: DuelBoardCell[][];
        active: { x: number; cells: { x: number; y: number }[] } | null;
      };
    };

    const row = mutable.player1.board[0];
    expect(row).toBeDefined();
    if (!row) {
      throw new Error('Expected a snapshot board row.');
    }
    row[0] = 'I';
    const active = mutable.player1.active;
    expect(active).not.toBeNull();
    if (!active) {
      throw new Error('Expected an active piece in the snapshot.');
    }
    active.x = 99;
    const cell = active.cells[0];
    expect(cell).toBeDefined();
    if (!cell) {
      throw new Error('Expected an active piece cell in the snapshot.');
    }
    cell.x = 99;

    expect(duel.snapshot()).toEqual(baseline);
    expect(baseline.player1.board[0]?.[0]).toBeNull();
  });

  it('keeps the module free of DOM, storage, view and network imports', () => {
    const source = readFileSync(DUEL_SOURCE, 'utf8');
    const specifiers = [
      ...source.matchAll(/\b(?:import|export)\s+[^'"]*?from\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(specifiers).toEqual(['./engine']);
    expect(source).not.toMatch(/\bimport\s*\(/);
    expect(source).not.toMatch(
      /\b(?:window|document|localStorage|sessionStorage|setTimeout|setInterval|requestAnimationFrame|fetch|Date\.now|performance\.now)\b/,
    );
  });
});

describe('TetrisDuel player actions and independent boards', () => {
  it('moves, rotates, soft drops, hard drops and locks the active piece', () => {
    const duel = makeDuel({ initialPiece: { player1: 'T' } });
    duel.start();

    const start = activePiece(duel, 'player1');
    expect(duel.moveLeft('player1')).toBe(true);
    expect(activePiece(duel, 'player1').x).toBe(start.x - 1);
    expect(duel.moveRight('player1')).toBe(true);
    expect(activePiece(duel, 'player1').x).toBe(start.x);
    expect(duel.rotate('player1')).toBe(true);
    expect(activePiece(duel, 'player1').rotation).toBe(1);

    const beforeDrop = activePiece(duel, 'player1');
    expect(duel.softDrop('player1')).toBe(true);
    expect(activePiece(duel, 'player1').y).toBe(beforeDrop.y + 1);
    expect(
      duel.snapshot().player1.board.flat().every((cell) => cell === null),
    ).toBe(true);

    const droppedType = activePiece(duel, 'player1').type;
    const result = duel.hardDrop('player1');
    expect(result).not.toBeNull();
    expect(result?.finished).toBe(false);
    const snapshot = duel.snapshot();
    const locked = snapshot.player1.board.flat().filter((cell) => cell !== null);
    expect(locked).toHaveLength(4);
    expect(locked.every((cell) => cell === droppedType)).toBe(true);
    expect(snapshot.player1.active).not.toBeNull();
  });

  it('locks a resting piece on a gravity tick', () => {
    const duel = makeDuel({
      initialPiece: { player1: { type: 'O', x: 4, y: 18 } },
    });
    duel.start();

    expect(duel.advance(DEFAULT_TETRIS_CONFIG.initialGravityMs)).toBe('locked');
    const snapshot = duel.snapshot();
    expect(
      snapshot.player1.board.flat().filter((cell) => cell !== null),
    ).toHaveLength(4);
    expect(snapshot.player1.active?.y).toBe(0);
  });

  it('does not let one board action disturb the other board', () => {
    const duel = makeDuel({ seed: 77 });
    duel.start();
    const player2Before = duel.snapshot().player2;

    expect(duel.moveLeft('player1')).toBe(true);
    expect(duel.rotate('player1')).toBe(true);
    expect(duel.hardDrop('player1')).not.toBeNull();

    const snapshot = duel.snapshot();
    expect(snapshot.player2).toEqual(player2Before);
    expect(
      snapshot.player1.board.flat().some((cell) => cell !== null),
    ).toBe(true);
    expect(
      snapshot.player2.board.flat().every((cell) => cell === null),
    ).toBe(true);
  });

  it('pauses ticks and actions until resumed', () => {
    const duel = makeDuel();
    duel.start();
    duel.pause();
    expect(duel.snapshot().status).toBe('paused');
    expect(duel.advance(DEFAULT_TETRIS_CONFIG.initialGravityMs)).toBe('idle');
    expect(duel.moveLeft('player1')).toBe(false);
    expect(duel.rotate('player1')).toBe(false);
    expect(duel.softDrop('player1')).toBe(false);
    expect(duel.hardDrop('player1')).toBeNull();
    expect(duel.setSoftDrop('player1', true)).toBe(false);
    expect(activePiece(duel, 'player1').y).toBe(0);

    duel.resume();
    expect(duel.advance(DEFAULT_TETRIS_CONFIG.initialGravityMs)).toBe('moved');
    expect(activePiece(duel, 'player1').y).toBe(1);
  });
});

describe('TetrisDuel scoring and garbage attacks', () => {
  it.each([
    { lines: 1, garbage: 0, score: 100 },
    { lines: 2, garbage: 1, score: 300 },
    { lines: 3, garbage: 2, score: 500 },
    { lines: 4, garbage: 4, score: 800 },
  ])(
    'clears $lines line(s) for $score points and sends $garbage garbage row(s)',
    ({ lines, garbage, score }) => {
      const duel = sendLines(lines, { seed: 11 });
      const snapshot = duel.snapshot();
      expect(snapshot.player1.lines).toBe(lines);
      expect(snapshot.player1.score).toBe(score);
      expect(snapshot.player1.score).toBe(lineClearScore(lines, 1));
      expect(snapshot.player1.level).toBe(1);
      expect(snapshot.player1.gravityMs).toBe(
        DEFAULT_TETRIS_CONFIG.initialGravityMs,
      );
      expect(snapshot.player1.pendingGarbage).toBe(0);
      expect(snapshot.winner).toBeNull();
      expect(snapshot.status).toBe('running');

      const board = snapshot.player2.board;
      for (let offset = 1; offset <= garbage; offset += 1) {
        expectGarbageRow(board[HEIGHT - offset] ?? []);
      }
      for (let y = 0; y < HEIGHT - garbage; y += 1) {
        expect(board[y]?.every((cell) => cell === null)).toBe(true);
      }
    },
  );

  it('inserts garbage at the bottom and pushes the opponent stack up', () => {
    const setup = lineClearSetup(2);
    const opponent = emptyBoard();
    opponent[HEIGHT - 1] = Array.from({ length: WIDTH }, (_, x) =>
      x === 0 ? 'T' : null,
    );
    opponent[HEIGHT - 2] = Array.from({ length: WIDTH }, (_, x) =>
      x === 1 ? 'L' : null,
    );

    const duel = new TetrisDuel({
      seed: 5,
      initialBoard: { player1: setup.board, player2: opponent },
      initialPiece: { player1: setup.piece },
    });
    duel.start();
    expect(duel.hardDrop('player1')?.clearedLines).toBe(2);

    const board = duel.snapshot().player2.board;
    expect(board[HEIGHT - 2]?.[0]).toBe('T');
    expect(board[HEIGHT - 3]?.[1]).toBe('L');
    expectGarbageRow(board[HEIGHT - 1] ?? []);
  });

  it('derives garbage hole columns from the shared seed', () => {
    const first = sendLines(4, { seed: 42 }).snapshot().player2.board;
    const repeat = sendLines(4, { seed: 42 }).snapshot().player2.board;
    const other = sendLines(4, { seed: 43 }).snapshot().player2.board;

    expect(garbageHoles(first, 4)).toEqual(garbageHoles(repeat, 4));
    expect(garbageHoles(other, 4)).not.toEqual(garbageHoles(first, 4));
  });

  it('settles both players clear lines before exchanging garbage in one tick', () => {
    const setup = lineClearSetup(2);
    const duel = new TetrisDuel({
      seed: 9,
      initialBoard: { player1: setup.board, player2: setup.board },
      initialPiece: { player1: setup.piece, player2: setup.piece },
    });
    duel.start();

    expect(duel.advance(DEFAULT_TETRIS_CONFIG.initialGravityMs)).toBe('cleared');
    const snapshot = duel.snapshot();
    expect(snapshot.winner).toBeNull();
    expect(snapshot.status).toBe('running');
    expect(snapshot.player1.lines).toBe(2);
    expect(snapshot.player2.lines).toBe(2);
    expect(snapshot.player1.score).toBe(300);
    expect(snapshot.player2.score).toBe(300);
    expectGarbageRow(snapshot.player1.board[HEIGHT - 1] ?? []);
    expectGarbageRow(snapshot.player2.board[HEIGHT - 1] ?? []);
  });

  it('lifts the opponent active piece when garbage collides but space above is free', () => {
    const setup = lineClearSetup(2);
    const opponent = emptyBoard();
    opponent[6] = filledRow([0, 1, 2, 3, 6, 7, 8, 9]);

    const duel = new TetrisDuel({
      seed: 5,
      initialBoard: { player1: setup.board, player2: opponent },
      initialPiece: {
        player1: setup.piece,
        player2: { type: 'O', x: 4, y: 4 },
      },
    });
    duel.start();

    const result = duel.hardDrop('player1');
    expect(result?.clearedLines).toBe(2);
    expect(result?.finished).toBe(false);
    const snapshot = duel.snapshot();
    expect(snapshot.player1.alive).toBe(true);
    expect(snapshot.player2.alive).toBe(true);
    expect(snapshot.player2.active?.type).toBe('O');
    expect(snapshot.player2.active?.y).toBe(3);
    expect(snapshot.player2.board[5]?.[4]).toBe('T');
    expect(snapshot.winner).toBeNull();
    expect(snapshot.status).toBe('running');
  });

  it('loses when garbage collides with the active piece and no space above is free', () => {
    const setup = lineClearSetup(2);
    const opponent = emptyBoard();
    opponent[2] = filledRow([0, 1, 2, 3, 6, 7, 8, 9]);

    const duel = new TetrisDuel({
      seed: 5,
      initialBoard: { player1: setup.board, player2: opponent },
      initialPiece: {
        player1: setup.piece,
        player2: { type: 'O', x: 4, y: 0 },
      },
    });
    duel.start();

    const result = duel.hardDrop('player1');
    expect(result?.clearedLines).toBe(2);
    expect(result?.finished).toBe(true);
    expect(result?.winner).toBe('player1');
    const snapshot = duel.snapshot();
    expect(snapshot.player1.alive).toBe(true);
    expect(snapshot.player2.alive).toBe(false);
    expect(snapshot.player2.active).toBeNull();
    expect(snapshot.winner).toBe('player1');
    expect(snapshot.status).toBe('over');
  });

  it('loses when inserted garbage pushes the stack above the board', () => {
    const setup = lineClearSetup(2);
    const opponent = emptyBoard();
    const topRow = opponent[0];
    if (topRow) topRow[0] = 'T';
    const duel = new TetrisDuel({
      seed: 5,
      initialBoard: { player1: setup.board, player2: opponent },
      initialPiece: { player1: setup.piece },
    });
    duel.start();

    const result = duel.hardDrop('player1');
    expect(result?.finished).toBe(true);
    expect(result?.winner).toBe('player1');
    const snapshot = duel.snapshot();
    expect(snapshot.winner).toBe('player1');
    expect(snapshot.status).toBe('over');
    expect(snapshot.player1.alive).toBe(true);
    expect(snapshot.player2.alive).toBe(false);
    expect(snapshot.player2.active).toBeNull();

    expect(duel.moveLeft('player2')).toBe(false);
    expect(duel.moveRight('player2')).toBe(false);
    expect(duel.rotate('player2')).toBe(false);
    expect(duel.softDrop('player2')).toBe(false);
    expect(duel.hardDrop('player2')).toBeNull();
    expect(duel.setSoftDrop('player2', true)).toBe(false);
    expect(duel.advance(DEFAULT_DUEL_TICK_MS)).toBe('idle');
  });

  it('draws when both players top out in the same tick', () => {
    const board = emptyBoard();
    const topRow = board[0];
    if (topRow) topRow[4] = 'I';
    const piece: InitialPiece = { type: 'O', x: 4, y: 18 };
    const duel = new TetrisDuel({
      seed: 1,
      initialBoard: { player1: board, player2: board },
      initialPiece: { player1: piece, player2: piece },
      nextQueue: { player1: ['T'], player2: ['T'] },
    });
    duel.start();

    expect(duel.advance(DEFAULT_TETRIS_CONFIG.initialGravityMs)).toBe(
      'finished',
    );
    const snapshot = duel.snapshot();
    expect(snapshot.winner).toBe('draw');
    expect(snapshot.status).toBe('over');
    expect(snapshot.player1.alive).toBe(false);
    expect(snapshot.player2.alive).toBe(false);
    expect(snapshot.player1.active).toBeNull();
    expect(snapshot.player2.active).toBeNull();
  });
});

describe('TetrisDuel validation', () => {
  function boardWithInvalidHeight(): DuelBoard {
    return emptyBoard(WIDTH, HEIGHT - 1);
  }

  function boardWithInvalidRowWidth(): DuelBoard {
    const board = emptyBoard();
    board[0] = Array.from({ length: WIDTH - 1 }, (): DuelBoardCell => null);
    return board;
  }

  function boardWithUnknownCell(): DuelBoard {
    const board = emptyBoard();
    board[0] = Array.from(
      { length: WIDTH },
      (): DuelBoardCell => 'X' as unknown as DuelBoardCell,
    );
    return board;
  }

  it.each<{ name: string; options: TetrisDuelOptions; message: RegExp }>([
    {
      name: 'a width below four',
      options: { width: 3 },
      message: /width must be an integer of at least 4/,
    },
    {
      name: 'a non-integer width',
      options: { width: 10.5 },
      message: /width must be an integer of at least 4/,
    },
    {
      name: 'a height below four',
      options: { height: 3 },
      message: /height must be an integer of at least 4/,
    },
    {
      name: 'a non-integer height',
      options: { height: 20.5 },
      message: /height must be an integer of at least 4/,
    },
    {
      name: 'a non-positive linesPerLevel',
      options: { linesPerLevel: 0 },
      message: /linesPerLevel must be a positive integer/,
    },
    {
      name: 'a non-integer linesPerLevel',
      options: { linesPerLevel: 1.5 },
      message: /linesPerLevel must be a positive integer/,
    },
    {
      name: 'a non-positive initialGravityMs',
      options: { initialGravityMs: 0 },
      message: /initialGravityMs must be positive/,
    },
    {
      name: 'a negative gravityStepMs',
      options: { gravityStepMs: -1 },
      message: /gravityStepMs cannot be negative/,
    },
    {
      name: 'a non-positive minGravityMs',
      options: { minGravityMs: 0 },
      message: /minGravityMs must be positive/,
    },
    {
      name: 'minGravityMs above initialGravityMs',
      options: { initialGravityMs: 500, minGravityMs: 501 },
      message: /minGravityMs cannot exceed initialGravityMs/,
    },
    {
      name: 'a non-positive softDropMs',
      options: { softDropMs: 0 },
      message: /softDropMs must be positive/,
    },
    {
      name: 'an initial board with the wrong height',
      options: { initialBoard: { player1: boardWithInvalidHeight() } },
      message: /initial board height does not match/,
    },
    {
      name: 'an initial board row with the wrong width',
      options: { initialBoard: { player1: boardWithInvalidRowWidth() } },
      message: /initial board row width does not match/,
    },
    {
      name: 'an initial board with an unknown cell',
      options: { initialBoard: { player1: boardWithUnknownCell() } },
      message: /Unknown tetris duel board cell/,
    },
    {
      name: 'an unknown initial piece type',
      options: {
        initialPiece: { player1: 'X' as unknown as TetrominoType },
      },
      message: /Unknown tetromino type/,
    },
    {
      name: 'an out-of-range initial piece rotation',
      options: {
        initialPiece: {
          player1: { type: 'T', rotation: 4 } as unknown as InitialPiece,
        },
      },
      message: /initial piece rotation must be 0, 1, 2 or 3/,
    },
    {
      name: 'non-integer initial piece coordinates',
      options: { initialPiece: { player1: { type: 'T', x: 1.5 } } },
      message: /initial piece coordinates must be integers/,
    },
    {
      name: 'an unknown next queue piece',
      options: {
        nextQueue: { player1: ['X' as unknown as TetrominoType] },
      },
      message: /Unknown tetromino type/,
    },
  ])('rejects $name', ({ options, message }) => {
    expect(() => new TetrisDuel(options)).toThrow(message);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid elapsed interval of %s',
    (elapsedMs) => {
      const duel = makeDuel();
      expect(() => duel.advance(elapsedMs)).toThrow(RangeError);
      expect(() => duel.advance(elapsedMs)).toThrow(
        /elapsedMs must be a non-negative number/,
      );
    },
  );
});

describe('TetrisDuel clocks and level speed', () => {
  it('accumulates gravity per player and follows each level interval', () => {
    const setup = lineClearSetup(1);
    const duel = new TetrisDuel({
      seed: 3,
      linesPerLevel: 1,
      initialBoard: { player1: setup.board },
      initialPiece: { player1: setup.piece, player2: 'O' },
    });
    duel.start();

    const drop = duel.hardDrop('player1');
    expect(drop?.clearedLines).toBe(1);
    expect(drop?.levelUp).toBe(true);
    let snapshot = duel.snapshot();
    expect(snapshot.player1.level).toBe(2);
    expect(snapshot.player1.gravityMs).toBe(730);
    expect(snapshot.player2.gravityMs).toBe(800);

    const player1Y = activePiece(duel, 'player1').y;
    const player2Y = activePiece(duel, 'player2').y;
    duel.advance(730);
    snapshot = duel.snapshot();
    expect(snapshot.player1.active?.y).toBe(player1Y + 1);
    expect(snapshot.player2.active?.y).toBe(player2Y);

    duel.advance(70);
    snapshot = duel.snapshot();
    expect(snapshot.player1.active?.y).toBe(player1Y + 1);
    expect(snapshot.player2.active?.y).toBe(player2Y + 1);
  });

  it('accumulates held soft drop at its fixed interval and locks when blocked', () => {
    const duel = makeDuel({
      seed: 3,
      initialPiece: { player1: 'O', player2: 'O' },
    });
    duel.start();
    expect(duel.setSoftDrop('player1', true)).toBe(true);

    expect(duel.advance(DEFAULT_SOFT_DROP_MS - 1)).toBe('idle');
    expect(activePiece(duel, 'player1').y).toBe(0);
    expect(duel.advance(1)).toBe('moved');
    expect(activePiece(duel, 'player1').y).toBe(1);
    expect(activePiece(duel, 'player2').y).toBe(0);

    expect(duel.setSoftDrop('player1', false)).toBe(true);
    duel.advance(DEFAULT_SOFT_DROP_MS);
    expect(activePiece(duel, 'player1').y).toBe(1);

    const blocked = makeDuel({
      seed: 3,
      initialPiece: { player1: { type: 'O', x: 4, y: 18 } },
    });
    blocked.start();
    blocked.setSoftDrop('player1', true);
    expect(blocked.advance(DEFAULT_SOFT_DROP_MS)).toBe('locked');
    const snapshot = blocked.snapshot();
    expect(
      snapshot.player1.board.flat().filter((cell) => cell !== null),
    ).toHaveLength(4);
    expect(snapshot.player1.active?.y).toBe(0);
  });

  it('uses the seeded generator for the seven-bag piece stream', () => {
    const rngA = createSeededRng(55);
    const rngB = createSeededRng(55);
    const first = new TetrisDuel({ rng: rngA });
    const second = new TetrisDuel({ rng: rngB });
    expect(first.snapshot()).toEqual(second.snapshot());
    first.start();
    second.start();
    first.hardDrop('player1');
    second.hardDrop('player1');
    expect(first.snapshot()).toEqual(second.snapshot());
  });

  it('deals each player a full seven-bag without repeating a piece', () => {
    const duel = makeDuel({ seed: 2024 });
    duel.start();
    const dealt: TetrominoType[] = [];
    for (let index = 0; index < TETROMINO_TYPES.length; index += 1) {
      dealt.push(activePiece(duel, 'player1').type);
      expect(duel.hardDrop('player1')).not.toBeNull();
    }
    expect(new Set(dealt).size).toBe(TETROMINO_TYPES.length);
    expect([...dealt].sort()).toEqual([...TETROMINO_TYPES].sort());
  });
});
