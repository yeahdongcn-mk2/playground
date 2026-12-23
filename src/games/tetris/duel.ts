/**
 * Deterministic two-player Tetris rules.
 *
 * The duel runs two independent 10x20 boards that share one seeded random
 * stream. It never touches the DOM, Canvas, timers, storage or the network:
 * callers drive it with pure actions and a fixed elapsed-time step, then read
 * plain JSON-serializable snapshots.
 *
 * Each player owns their board, active piece, next piece, score, lines, level,
 * gravity interval, soft-drop state and alive flag. Clearing 2/3/4 lines sends
 * 1/2/4 garbage rows to the opponent. Within one advance both players settle
 * their own line clears and scores first, then insert the garbage each sent
 * during that tick. A stack pushed above the board loses; losing both boards in
 * the same tick is a draw.
 */

import {
  DEFAULT_TETRIS_CONFIG,
  TETROMINO_TYPES,
  createSeededRng,
  gravityMsForLevel,
  levelForLines,
  lineClearScore,
  spawnPosition,
  tetrominoCells,
  type ActivePieceSnapshot,
  type BoardCell,
  type InitialPiece,
  type PieceState,
  type Rotation,
  type RotationDirection,
  type TetrisConfig,
  type TetrominoType,
} from './engine';

export type DuelPlayer = 'player1' | 'player2';
export type DuelWinner = DuelPlayer | 'draw' | null;
export type DuelStatus = 'ready' | 'running' | 'paused' | 'over';
export type DuelStepResult = 'idle' | 'moved' | 'locked' | 'cleared' | 'finished';

/** Snapshot marker for a solid garbage cell; never a tetromino type. */
export const GARBAGE_CELL = 'garbage' as const;
export type GarbageCell = typeof GARBAGE_CELL;
export type DuelBoardCell = BoardCell | GarbageCell;
export type DuelBoard = ReadonlyArray<ReadonlyArray<DuelBoardCell>>;

/** Soft drop repeats at this fixed interval, matching the single-player view. */
export const DEFAULT_SOFT_DROP_MS = 45;

/** Default elapsed-time step for `step()` / `tick()`; the engine reads no clock. */
export const DEFAULT_DUEL_TICK_MS = 1000 / 60;

/** Garbage rows sent to the opponent for 0-4 cleared lines. */
export const GARBAGE_ROWS_SENT: readonly number[] = [0, 0, 1, 2, 4];

const PLAYERS: readonly DuelPlayer[] = ['player1', 'player2'];
const EPSILON = 1e-9;

/**
 * Same wall/floor kick order as `TetrisEngine`, so the duel rotates and kicks
 * identically without changing the single-player engine's API.
 */
const KICK_OFFSETS: readonly Readonly<{ x: number; y: number }>[] = [
  { x: 0, y: 0 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: -2, y: 0 },
  { x: 2, y: 0 },
  { x: 0, y: -1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
  { x: 0, y: -2 },
];

export interface DuelPlayerSnapshot {
  /** Row-major locked board; empty cells are `null`, garbage solids are `'garbage'`. */
  readonly board: DuelBoard;
  readonly active: ActivePieceSnapshot | null;
  readonly next: TetrominoType;
  readonly score: number;
  readonly lines: number;
  readonly level: number;
  /** Current gravity interval in milliseconds. */
  readonly gravityMs: number;
  readonly alive: boolean;
  /** Outgoing garbage rows queued for delivery at the end of the current tick. */
  readonly pendingGarbage: number;
  readonly softDropHeld: boolean;
  readonly gravityClock: number;
  readonly softDropClock: number;
}

export interface TetrisDuelSnapshot {
  readonly width: number;
  readonly height: number;
  readonly player1: DuelPlayerSnapshot;
  readonly player2: DuelPlayerSnapshot;
  readonly winner: DuelWinner;
  readonly status: DuelStatus;
}

export interface TetrisDuelOptions extends Partial<TetrisConfig> {
  /** Opening seed for the shared mulberry32 stream; defaults to 0. */
  seed?: number;
  /** Injectable RNG matching `TetrisEngineOptions.rng`; overrides `seed`. */
  rng?: () => number;
  /** Soft-drop repeat interval in milliseconds; defaults to 45. */
  softDropMs?: number;
  /** Custom starting stacks per player, primarily for tests and replays. */
  initialBoard?: Partial<Record<DuelPlayer, DuelBoard>>;
  /** First active pieces per player, primarily for tests and replays. */
  initialPiece?: Partial<Record<DuelPlayer, TetrominoType | InitialPiece>>;
  /** Deterministic upcoming pieces per player, consumed before the 7-bag. */
  nextQueue?: Partial<Record<DuelPlayer, readonly TetrominoType[]>>;
}

export interface DuelDropResult {
  readonly rowsDropped: number;
  readonly clearedLines: number;
  readonly scoreGained: number;
  readonly levelUp: boolean;
  readonly garbageSent: number;
  readonly finished: boolean;
  readonly winner: DuelWinner;
}

interface PlayerState {
  board: DuelBoardCell[][];
  active: PieceState | null;
  next: TetrominoType;
  queue: TetrominoType[];
  bag: TetrominoType[];
  score: number;
  lines: number;
  level: number;
  gravityMs: number;
  alive: boolean;
  pendingGarbage: number;
  softDropHeld: boolean;
  gravityClock: number;
  softDropClock: number;
}

interface LockOutcome {
  readonly cleared: number;
  readonly garbage: number;
}

interface TickStats {
  moved: boolean;
  locked: boolean;
  cleared: boolean;
}

function isTetrominoType(value: unknown): value is TetrominoType {
  return (
    typeof value === 'string' &&
    TETROMINO_TYPES.includes(value as TetrominoType)
  );
}

function assertTetrominoType(value: unknown): asserts value is TetrominoType {
  if (!isTetrominoType(value)) {
    throw new Error(`Unknown tetromino type: ${String(value)}`);
  }
}

function validateConfig(config: TetrisConfig): void {
  if (!Number.isInteger(config.width) || config.width < 4) {
    throw new Error('Tetris duel board width must be an integer of at least 4.');
  }
  if (!Number.isInteger(config.height) || config.height < 4) {
    throw new Error('Tetris duel board height must be an integer of at least 4.');
  }
  if (!Number.isInteger(config.linesPerLevel) || config.linesPerLevel < 1) {
    throw new Error('Tetris duel linesPerLevel must be a positive integer.');
  }
  if (!Number.isFinite(config.initialGravityMs) || config.initialGravityMs <= 0) {
    throw new Error('Tetris duel initialGravityMs must be positive.');
  }
  if (!Number.isFinite(config.gravityStepMs) || config.gravityStepMs < 0) {
    throw new Error('Tetris duel gravityStepMs cannot be negative.');
  }
  if (!Number.isFinite(config.minGravityMs) || config.minGravityMs <= 0) {
    throw new Error('Tetris duel minGravityMs must be positive.');
  }
  if (config.minGravityMs > config.initialGravityMs) {
    throw new Error(
      'Tetris duel minGravityMs cannot exceed initialGravityMs.',
    );
  }
}

function createEmptyRow(width: number): DuelBoardCell[] {
  return Array.from({ length: width }, () => null);
}

function createEmptyBoard(width: number, height: number): DuelBoardCell[][] {
  return Array.from({ length: height }, () => createEmptyRow(width));
}

function normalizeInitialBoard(
  board: DuelBoard | undefined,
  width: number,
  height: number,
): DuelBoardCell[][] {
  if (!board) {
    return createEmptyBoard(width, height);
  }
  if (board.length !== height) {
    throw new Error(
      'Tetris duel initial board height does not match the configured height.',
    );
  }
  return board.map((row) => {
    if (row.length !== width) {
      throw new Error(
        'Tetris duel initial board row width does not match the configured width.',
      );
    }
    return row.map((cell) => {
      if (cell === null || cell === GARBAGE_CELL || isTetrominoType(cell)) {
        return cell;
      }
      throw new Error(`Unknown tetris duel board cell: ${String(cell)}`);
    });
  });
}

function normalizeInitialPiece(
  piece: TetrominoType | InitialPiece | undefined,
  width: number,
): PieceState | null {
  if (piece === undefined) {
    return null;
  }
  const spec: InitialPiece =
    typeof piece === 'string' ? { type: piece } : piece;
  assertTetrominoType(spec.type);
  const rotation = spec.rotation ?? 0;
  if (rotation !== 0 && rotation !== 1 && rotation !== 2 && rotation !== 3) {
    throw new Error('Tetris duel initial piece rotation must be 0, 1, 2 or 3.');
  }
  const position = spawnPosition(spec.type, width);
  const x = spec.x ?? position.x;
  const y = spec.y ?? position.y;
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new Error('Tetris duel initial piece coordinates must be integers.');
  }
  return { type: spec.type, rotation, x, y };
}

function normalizeQueue(
  queue: readonly TetrominoType[] | undefined,
): TetrominoType[] {
  if (!queue) {
    return [];
  }
  const normalized = [...queue];
  for (const type of normalized) {
    assertTetrominoType(type);
  }
  return normalized;
}

function clonePiece(piece: PieceState): PieceState {
  return {
    type: piece.type,
    rotation: piece.rotation,
    x: piece.x,
    y: piece.y,
  };
}

function cloneBoard(board: readonly (readonly DuelBoardCell[])[]): DuelBoardCell[][] {
  return board.map((row) => row.slice());
}

function snapshotActive(piece: PieceState | null): ActivePieceSnapshot | null {
  if (!piece) {
    return null;
  }
  return {
    type: piece.type,
    rotation: piece.rotation,
    x: piece.x,
    y: piece.y,
    cells: tetrominoCells(piece.type, piece.rotation).map((cell) => ({
      x: piece.x + cell.x,
      y: piece.y + cell.y,
    })),
  };
}

function snapshotPlayer(player: PlayerState): DuelPlayerSnapshot {
  return {
    board: cloneBoard(player.board),
    active: snapshotActive(player.active),
    next: player.next,
    score: player.score,
    lines: player.lines,
    level: player.level,
    gravityMs: player.gravityMs,
    alive: player.alive,
    pendingGarbage: player.pendingGarbage,
    softDropHeld: player.softDropHeld,
    gravityClock: player.gravityClock,
    softDropClock: player.softDropClock,
  };
}

function nextRotation(
  rotation: Rotation,
  direction: RotationDirection,
): Rotation {
  const delta = direction === 'cw' ? 1 : 3;
  return ((rotation + delta) % 4) as Rotation;
}

function garbageRowsForCleared(lines: number): number {
  const index = Math.trunc(lines);
  if (index < 0) {
    return 0;
  }
  return GARBAGE_ROWS_SENT[index] ?? 0;
}

export class TetrisDuel {
  readonly width: number;
  readonly height: number;

  private readonly config: TetrisConfig;
  private readonly softDropMs: number;
  private readonly initialBoards: Readonly<
    Record<DuelPlayer, DuelBoardCell[][]>
  >;
  private readonly initialPieces: Readonly<
    Record<DuelPlayer, PieceState | null>
  >;
  private readonly initialQueues: Readonly<
    Record<DuelPlayer, readonly TetrominoType[]>
  >;

  private rng: () => number;
  private player1: PlayerState;
  private player2: PlayerState;
  private status: DuelStatus;
  private winner: DuelWinner;

  constructor(options: TetrisDuelOptions = {}) {
    this.config = {
      width: options.width ?? DEFAULT_TETRIS_CONFIG.width,
      height: options.height ?? DEFAULT_TETRIS_CONFIG.height,
      linesPerLevel: options.linesPerLevel ?? DEFAULT_TETRIS_CONFIG.linesPerLevel,
      initialGravityMs:
        options.initialGravityMs ?? DEFAULT_TETRIS_CONFIG.initialGravityMs,
      gravityStepMs:
        options.gravityStepMs ?? DEFAULT_TETRIS_CONFIG.gravityStepMs,
      minGravityMs: options.minGravityMs ?? DEFAULT_TETRIS_CONFIG.minGravityMs,
    };
    validateConfig(this.config);
    this.width = this.config.width;
    this.height = this.config.height;

    this.softDropMs = options.softDropMs ?? DEFAULT_SOFT_DROP_MS;
    if (!Number.isFinite(this.softDropMs) || this.softDropMs <= 0) {
      throw new Error('Tetris duel softDropMs must be positive.');
    }

    this.initialBoards = {
      player1: normalizeInitialBoard(
        options.initialBoard?.player1,
        this.width,
        this.height,
      ),
      player2: normalizeInitialBoard(
        options.initialBoard?.player2,
        this.width,
        this.height,
      ),
    };
    this.initialPieces = {
      player1: normalizeInitialPiece(options.initialPiece?.player1, this.width),
      player2: normalizeInitialPiece(options.initialPiece?.player2, this.width),
    };
    this.initialQueues = {
      player1: normalizeQueue(options.nextQueue?.player1),
      player2: normalizeQueue(options.nextQueue?.player2),
    };

    this.rng = options.rng ?? createSeededRng(options.seed ?? 0);
    this.player1 = this.initialPlayerState('player1');
    this.player2 = this.initialPlayerState('player2');
    this.status = 'ready';
    this.winner = null;
    this.reset();
  }

  /** Plain, defensive, JSON-serializable snapshot of the current tick state. */
  get state(): TetrisDuelSnapshot {
    return this.snapshot();
  }

  get currentStatus(): DuelStatus {
    return this.status;
  }

  /** Same data as `state`; named for callers that capture a tick snapshot. */
  snapshot(): TetrisDuelSnapshot {
    return {
      width: this.width,
      height: this.height,
      player1: snapshotPlayer(this.player1),
      player2: snapshotPlayer(this.player2),
      winner: this.winner,
      status: this.status,
    };
  }

  /**
   * Restore both openings, clear scores, pending garbage, clocks and alive
   * flags. Passing a seed rebuilds the shared RNG so a reset round matches a
   * fresh duel with the same options and seed; without a seed the existing RNG
   * stream keeps advancing, mirroring `SnakeDuel.reset`.
   */
  reset(seed?: number): void {
    if (seed !== undefined) {
      this.rng = createSeededRng(seed);
    }
    this.player1 = this.freshPlayer('player1');
    this.player2 = this.freshPlayer('player2');
    this.status = 'ready';
    this.winner = null;
    this.evaluateDeaths();
  }

  /** Begin the duel; only an idle `ready` round can start. */
  start(): void {
    if (this.status === 'ready') {
      this.status = 'running';
    }
  }

  /** Pause both players; clocks restart from zero after a resume. */
  pause(): void {
    if (this.status !== 'running') {
      return;
    }
    this.status = 'paused';
    for (const player of PLAYERS) {
      const state = this.playerState(player);
      state.gravityClock = 0;
      state.softDropClock = 0;
      state.softDropHeld = false;
    }
  }

  resume(): void {
    if (this.status === 'paused') {
      this.status = 'running';
    }
  }

  togglePause(): void {
    if (this.status === 'running') {
      this.pause();
    } else if (this.status === 'paused') {
      this.resume();
    }
  }

  moveLeft(player: DuelPlayer): boolean {
    return this.tryMove(player, -1, 0);
  }

  moveRight(player: DuelPlayer): boolean {
    return this.tryMove(player, 1, 0);
  }

  /** Move one cell down without locking, like `TetrisEngine.softDrop`. */
  softDrop(player: DuelPlayer): boolean {
    return this.tryMove(player, 0, 1);
  }

  /**
   * Hold or release soft drop for one player. While held, `advance` repeats a
   * one-row drop every `softDropMs` and locks the piece when it cannot fall.
   */
  setSoftDrop(player: DuelPlayer, held: boolean): boolean {
    if (!this.canAct(player)) {
      return false;
    }
    const state = this.playerState(player);
    if (state.softDropHeld !== held) {
      state.softDropHeld = held;
      state.softDropClock = 0;
    }
    return true;
  }

  /** Rotate one player's active piece with the single-player kick table. */
  rotate(
    player: DuelPlayer,
    direction: RotationDirection = 'cw',
  ): boolean {
    if (!this.canAct(player)) {
      return false;
    }
    const state = this.playerState(player);
    const active = state.active;
    if (!active) {
      return false;
    }
    const rotation = nextRotation(active.rotation, direction);
    for (const offset of KICK_OFFSETS) {
      const candidate: PieceState = {
        type: active.type,
        rotation,
        x: active.x + offset.x,
        y: active.y + offset.y,
      };
      if (!this.collides(state, candidate)) {
        state.active = candidate;
        return true;
      }
    }
    return false;
  }

  /**
   * Drop one player's piece to the floor, lock it, settle its line clear and
   * deliver any garbage it sent to the opponent immediately.
   */
  hardDrop(player: DuelPlayer): DuelDropResult | null {
    if (!this.canAct(player)) {
      return null;
    }
    const state = this.playerState(player);
    const active = state.active;
    if (!active) {
      return null;
    }

    let rowsDropped = 0;
    while (this.tryMoveState(state, 0, 1)) {
      rowsDropped += 1;
    }

    const scoreBefore = state.score;
    const linesBefore = state.lines;
    const levelBefore = state.level;
    const outcome = this.lockActiveState(state);
    const garbageSent = outcome.garbage;
    this.resolveTick();
    return {
      rowsDropped,
      clearedLines: state.lines - linesBefore,
      scoreGained: state.score - scoreBefore,
      levelUp: state.level > levelBefore,
      garbageSent,
      finished: this.status === 'over',
      winner: this.winner,
    };
  }

  /**
   * Advance the duel by a fixed elapsed interval in milliseconds. No wall
   * clock is read; both players accumulate gravity and held soft drop against
   * their own current intervals, then exchange garbage generated this tick.
   */
  advance(elapsedMs: number): DuelStepResult {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
      throw new RangeError('Tetris duel elapsedMs must be a non-negative number.');
    }
    if (this.status !== 'running') {
      return 'idle';
    }

    const stats: TickStats = { moved: false, locked: false, cleared: false };
    for (const player of PLAYERS) {
      this.advancePlayer(player, elapsedMs, stats);
    }
    this.resolveTick();

    if (this.winner !== null) {
      return 'finished';
    }
    if (stats.cleared) {
      return 'cleared';
    }
    if (stats.locked) {
      return 'locked';
    }
    if (stats.moved) {
      return 'moved';
    }
    return 'idle';
  }

  /** Alias for `advance`, defaulting to one fixed simulation tick. */
  step(elapsedMs: number = DEFAULT_DUEL_TICK_MS): DuelStepResult {
    return this.advance(elapsedMs);
  }

  /** Alias for `advance`, named after one simulation tick. */
  tick(elapsedMs: number = DEFAULT_DUEL_TICK_MS): DuelStepResult {
    return this.advance(elapsedMs);
  }

  private playerState(player: DuelPlayer): PlayerState {
    return player === 'player1' ? this.player1 : this.player2;
  }


  private canAct(player: DuelPlayer): boolean {
    if (this.status !== 'running') {
      return false;
    }
    const state = this.playerState(player);
    return state.alive && state.active !== null;
  }

  private initialPlayerState(player: DuelPlayer): PlayerState {
    return {
      board: cloneBoard(this.initialBoards[player]),
      active: null,
      next: 'I',
      queue: [...this.initialQueues[player]],
      bag: [],
      score: 0,
      lines: 0,
      level: 1,
      gravityMs: gravityMsForLevel(1, this.config),
      alive: true,
      pendingGarbage: 0,
      softDropHeld: false,
      gravityClock: 0,
      softDropClock: 0,
    };
  }

  private freshPlayer(player: DuelPlayer): PlayerState {
    const state = this.initialPlayerState(player);
    const initialPiece = this.initialPieces[player];
    if (initialPiece) {
      this.ensureQueue(state, 2);
      state.active = clonePiece(initialPiece);
      state.next = this.peekNext(state);
      if (this.collides(state, state.active)) {
        state.active = null;
        state.alive = false;
      }
      return state;
    }
    this.spawnNext(state);
    return state;
  }

  private tryMove(player: DuelPlayer, dx: number, dy: number): boolean {
    if (!this.canAct(player)) {
      return false;
    }
    return this.tryMoveState(this.playerState(player), dx, dy);
  }

  private tryMoveState(state: PlayerState, dx: number, dy: number): boolean {
    const active = state.active;
    if (!active) {
      return false;
    }
    const candidate: PieceState = {
      type: active.type,
      rotation: active.rotation,
      x: active.x + dx,
      y: active.y + dy,
    };
    if (this.collides(state, candidate)) {
      return false;
    }
    state.active = candidate;
    return true;
  }

  private advancePlayer(
    player: DuelPlayer,
    elapsedMs: number,
    stats: TickStats,
  ): void {
    const state = this.playerState(player);
    if (!state.alive || !state.active) {
      return;
    }
    if (!state.softDropHeld) {
      state.softDropClock = 0;
    }

    let remaining = elapsedMs;
    while (state.alive && state.active) {
      const softWait = state.softDropHeld
        ? Math.max(0, this.softDropMs - state.softDropClock)
        : Infinity;
      const gravityWait = Math.max(0, state.gravityMs - state.gravityClock);
      const wait = Math.min(softWait, gravityWait);

      if (wait > remaining + EPSILON) {
        state.gravityClock += remaining;
        if (state.softDropHeld) {
          state.softDropClock += remaining;
        }
        remaining = 0;
        break;
      }

      const step = Math.min(wait, remaining);
      state.gravityClock += step;
      if (state.softDropHeld) {
        state.softDropClock += step;
      }
      remaining = Math.max(0, remaining - step);

      const softDue =
        state.softDropHeld &&
        state.softDropClock >= this.softDropMs - EPSILON;
      const gravityDue = state.gravityClock >= state.gravityMs - EPSILON;
      if (!softDue && !gravityDue) {
        if (remaining <= EPSILON) {
          remaining = 0;
          break;
        }
        continue;
      }

      if (softDue) {
        state.softDropClock = Math.max(
          0,
          state.softDropClock - this.softDropMs,
        );
        if (this.tryMoveState(state, 0, 1)) {
          stats.moved = true;
          continue;
        }
        const outcome = this.lockActiveState(state);
        stats.locked = true;
        if (outcome.cleared > 0) {
          stats.cleared = true;
        }
        if (!state.alive || !state.active) {
          break;
        }
        continue;
      }

      state.gravityClock = Math.max(0, state.gravityClock - state.gravityMs);
      if (this.tryMoveState(state, 0, 1)) {
        stats.moved = true;
        continue;
      }
      const outcome = this.lockActiveState(state);
      stats.locked = true;
      if (outcome.cleared > 0) {
        stats.cleared = true;
      }
      if (!state.alive || !state.active) {
        break;
      }
    }
  }

  private lockActiveState(state: PlayerState): LockOutcome {
    const active = state.active;
    if (!active) {
      return { cleared: 0, garbage: 0 };
    }
    for (const cell of tetrominoCells(active.type, active.rotation)) {
      const x = active.x + cell.x;
      const y = active.y + cell.y;
      const row = state.board[y];
      if (row) {
        row[x] = active.type;
      }
    }

    const kept = state.board.filter((row) =>
      row.some((cell) => cell === null),
    );
    const cleared = this.height - kept.length;
    while (kept.length < this.height) {
      kept.unshift(createEmptyRow(this.width));
    }
    state.board = kept;

    let garbage = 0;
    if (cleared > 0) {
      const levelBefore = state.level;
      state.score += lineClearScore(cleared, levelBefore);
      state.lines += cleared;
      state.level = levelForLines(state.lines, this.config.linesPerLevel);
      state.gravityMs = gravityMsForLevel(state.level, this.config);
      garbage = garbageRowsForCleared(cleared);
      state.pendingGarbage += garbage;
    }

    this.spawnNext(state);
    return { cleared, garbage };
  }

  private spawnNext(state: PlayerState): void {
    this.ensureQueue(state, 2);
    const type = this.takeNext(state);
    const position = spawnPosition(type, this.width);
    state.active = {
      type,
      rotation: 0,
      x: position.x,
      y: position.y,
    };
    state.next = this.peekNext(state);
    if (this.collides(state, state.active)) {
      state.active = null;
      state.alive = false;
    }
  }

  private resolveTick(): void {
    const pending1 = this.player1.pendingGarbage;
    const pending2 = this.player2.pendingGarbage;
    this.player1.pendingGarbage = 0;
    this.player2.pendingGarbage = 0;

    if (pending1 > 0 && this.player2.alive) {
      this.insertGarbage(this.player2, pending1);
    }
    if (pending2 > 0 && this.player1.alive) {
      this.insertGarbage(this.player1, pending2);
    }
    this.evaluateDeaths();
  }

  private insertGarbage(state: PlayerState, count: number): void {
    if (count <= 0) {
      return;
    }
    const garbageRows: DuelBoardCell[][] = [];
    for (let index = 0; index < count; index += 1) {
      garbageRows.push(this.createGarbageRow());
    }

    const removed = state.board.slice(0, Math.min(count, this.height));
    const overflow = removed.some((row) =>
      row.some((cell) => cell !== null),
    );
    const combined = [...state.board, ...garbageRows];
    state.board = cloneBoard(
      combined.slice(combined.length - this.height),
    );

    if (overflow) {
      state.alive = false;
      state.active = null;
      return;
    }

    if (state.active && this.collides(state, state.active)) {
      let lifted: PieceState | null = null;
      for (let y = state.active.y - 1; y >= 0; y -= 1) {
        const candidate: PieceState = { ...state.active, y };
        if (!this.collides(state, candidate)) {
          lifted = candidate;
          break;
        }
      }
      if (lifted) {
        state.active = lifted;
      } else {
        state.active = null;
        state.alive = false;
      }
    }
  }

  private createGarbageRow(): DuelBoardCell[] {
    const roll = Math.min(1, Math.max(0, this.rng()));
    const hole = Math.min(this.width - 1, Math.floor(roll * this.width));
    return Array.from({ length: this.width }, (_, x) =>
      x === hole ? null : GARBAGE_CELL,
    );
  }

  private evaluateDeaths(): void {
    const alive1 = this.player1.alive;
    const alive2 = this.player2.alive;
    if (alive1 && alive2) {
      return;
    }
    if (!alive1 && !alive2) {
      this.winner = 'draw';
    } else if (!alive1) {
      this.winner = 'player2';
    } else {
      this.winner = 'player1';
    }
    this.status = 'over';
    for (const state of [this.player1, this.player2]) {
      if (state.alive) {
        continue;
      }
      state.active = null;
      state.pendingGarbage = 0;
      state.softDropHeld = false;
      state.gravityClock = 0;
      state.softDropClock = 0;
    }
  }

  private collides(state: PlayerState, piece: PieceState): boolean {
    for (const cell of tetrominoCells(piece.type, piece.rotation)) {
      const x = piece.x + cell.x;
      const y = piece.y + cell.y;
      if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
        return true;
      }
      if (state.board[y]?.[x] !== null) {
        return true;
      }
    }
    return false;
  }

  private ensureQueue(state: PlayerState, minimum: number): void {
    while (state.queue.length < minimum) {
      if (state.bag.length === 0) {
        this.refillBag(state);
      }
      const type = state.bag.shift();
      if (!type) {
        throw new Error('Tetris duel bag is empty.');
      }
      state.queue.push(type);
    }
  }

  private takeNext(state: PlayerState): TetrominoType {
    const type = state.queue.shift();
    if (!type) {
      throw new Error('Tetris duel queue is empty.');
    }
    this.ensureQueue(state, 1);
    return type;
  }

  private peekNext(state: PlayerState): TetrominoType {
    this.ensureQueue(state, 1);
    const type = state.queue[0];
    if (!type) {
      throw new Error('Tetris duel queue is empty.');
    }
    return type;
  }

  /** Standard seven-bag shuffle, sharing the single seeded RNG stream. */
  private refillBag(state: PlayerState): void {
    const bag: TetrominoType[] = [...TETROMINO_TYPES];
    for (let i = bag.length - 1; i > 0; i -= 1) {
      const roll = Math.min(1, Math.max(0, this.rng()));
      const index = Math.min(i, Math.floor(roll * (i + 1)));
      const current = bag[i];
      const target = bag[index];
      if (current && target) {
        bag[i] = target;
        bag[index] = current;
      }
    }
    state.bag = bag;
  }
}
