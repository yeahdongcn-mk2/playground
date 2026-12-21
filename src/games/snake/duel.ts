/**
 * Deterministic two-player Snake rules.
 *
 * The module is framework-agnostic: it never touches the DOM, Canvas, timers,
 * storage or the network. A renderer consumes plain JSON-serializable snapshots
 * and drives the duel by queueing turns and advancing one tick at a time.
 *
 * Both snakes start on the same board from fixed, mirrored positions with the
 * same length and face each other. Every tick they move simultaneously; a
 * single fruit is shared, so eating it grows and scores only the snake that
 * reached it, while the shared step duration speeds up for both.
 */

import {
  createSeededRng,
  DEFAULT_SNAKE_CONFIG,
  DIRECTIONS,
  oppositeDirection,
  type Cell,
  type Direction,
  type SnakeConfig,
} from './engine';

export type DuelPlayer = 'player1' | 'player2';
export type DuelWinner = DuelPlayer | 'draw' | null;
export type DuelStatus = 'ready' | 'running' | 'over';
export type DuelStepResult = 'idle' | 'moved' | 'ate' | 'finished';

export interface DuelPlayerSnapshot {
  /** Segments from head to tail. */
  readonly snake: readonly Cell[];
  readonly direction: Direction;
  readonly score: number;
  readonly alive: boolean;
}

export interface SnakeDuelSnapshot {
  readonly width: number;
  readonly height: number;
  readonly player1: DuelPlayerSnapshot;
  readonly player2: DuelPlayerSnapshot;
  /**
   * Current fruit, or `null` when the board is full: a running round then
   * continues without further growth until a collision.
   */
  readonly food: Cell | null;
  /** Shared duration of one tick, in milliseconds. */
  readonly stepMs: number;
  readonly winner: DuelWinner;
  readonly status: DuelStatus;
}

export interface SnakeDuelOptions extends Partial<SnakeConfig> {
  /** Opening seed for the next-food stream; defaults to 0. */
  seed?: number;
  /** Injectable RNG matching `SnakeEngineOptions.rng`. */
  rng?: () => number;
  /** Custom starting layout for player 1, head first (tests and special modes). */
  initialPlayer1?: readonly Cell[];
  /** Custom starting layout for player 2, head first (tests and special modes). */
  initialPlayer2?: readonly Cell[];
  /** Custom starting directions; omitted custom layouts derive them from the neck. */
  initialDirections?: Partial<Record<DuelPlayer, Direction>>;
  initialFood?: Cell;
}

interface PlayerState {
  snake: Cell[];
  direction: Direction;
  score: number;
  alive: boolean;
  turnQueue: Direction[];
}

function cloneCell(cell: Cell): Cell {
  return { x: cell.x, y: cell.y };
}

function cloneLayout(layout: readonly Cell[]): Cell[] {
  return layout.map(cloneCell);
}

function sameCell(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

function cellKey(cell: Cell): string {
  return `${cell.x},${cell.y}`;
}

function directionFromLayout(layout: readonly Cell[]): Direction {
  const head = layout[0];
  const neck = layout[1];
  if (!head || !neck) {
    return 'right';
  }
  const dx = head.x - neck.x;
  const dy = head.y - neck.y;
  if (dx === 1 && dy === 0) {
    return 'right';
  }
  if (dx === -1 && dy === 0) {
    return 'left';
  }
  if (dx === 0 && dy === 1) {
    return 'down';
  }
  if (dx === 0 && dy === -1) {
    return 'up';
  }
  return 'right';
}

function readDirection(value: unknown, label: string): Direction {
  if (typeof value !== 'string' || !Object.hasOwn(DIRECTIONS, value)) {
    throw new Error(`${label} must be a valid direction.`);
  }
  return value as Direction;
}

function emptyPlayer(): PlayerState {
  return {
    snake: [],
    direction: 'right',
    score: 0,
    alive: true,
    turnQueue: [],
  };
}

function applyQueuedTurn(player: PlayerState): void {
  const queued = player.turnQueue.shift();
  if (queued) {
    player.direction = queued;
  }
}

function snapshotPlayer(player: PlayerState): DuelPlayerSnapshot {
  return {
    snake: player.snake.map(cloneCell),
    direction: player.direction,
    score: player.score,
    alive: player.alive,
  };
}

export class SnakeDuel {
  readonly width: number;
  readonly height: number;

  private config: SnakeConfig;
  private rng: () => number;
  private readonly initialPlayer1: readonly Cell[];
  private readonly initialPlayer2: readonly Cell[];
  private readonly initialDirection1: Direction;
  private readonly initialDirection2: Direction;
  private readonly initialFood: Cell | null;

  private player1: PlayerState;
  private player2: PlayerState;
  private food: Cell | null;
  private stepMs: number;
  private status: DuelStatus;
  private winner: DuelWinner;

  constructor(options: SnakeDuelOptions = {}) {
    this.config = {
      width: options.width ?? DEFAULT_SNAKE_CONFIG.width,
      height: options.height ?? DEFAULT_SNAKE_CONFIG.height,
      initialLength: options.initialLength ?? DEFAULT_SNAKE_CONFIG.initialLength,
      initialStepMs: options.initialStepMs ?? DEFAULT_SNAKE_CONFIG.initialStepMs,
      minStepMs: options.minStepMs ?? DEFAULT_SNAKE_CONFIG.minStepMs,
      speedUpMs: options.speedUpMs ?? DEFAULT_SNAKE_CONFIG.speedUpMs,
      scorePerFood: options.scorePerFood ?? DEFAULT_SNAKE_CONFIG.scorePerFood,
    };
    this.width = this.config.width;
    this.height = this.config.height;
    this.validateConfig();

    // The mirrored defaults only fit side by side when the board is at least
    // twice as wide as one snake; custom layouts are validated against each
    // other instead.
    if (
      options.initialPlayer1 === undefined &&
      options.initialPlayer2 === undefined &&
      this.config.initialLength * 2 > this.width
    ) {
      throw new Error(
        'Snake duel board width must be at least twice the initial snake length.',
      );
    }
    const defaults = this.buildDefaultLayouts();
    const layout1 = cloneLayout(options.initialPlayer1 ?? defaults[0]);
    const layout2 = cloneLayout(options.initialPlayer2 ?? defaults[1]);
    const direction1 = readDirection(
      options.initialDirections?.player1 ??
        (options.initialPlayer1 ? directionFromLayout(layout1) : 'right'),
      'Player 1 initial direction',
    );
    const direction2 = readDirection(
      options.initialDirections?.player2 ??
        (options.initialPlayer2 ? directionFromLayout(layout2) : 'left'),
      'Player 2 initial direction',
    );
    const food = options.initialFood ? cloneCell(options.initialFood) : null;

    this.validateLayout(layout1, layout2, direction1, direction2, food);
    this.initialPlayer1 = layout1.map(cloneCell);
    this.initialPlayer2 = layout2.map(cloneCell);
    this.initialDirection1 = direction1;
    this.initialDirection2 = direction2;
    this.initialFood = food ? cloneCell(food) : null;

    this.rng = options.rng ?? createSeededRng(options.seed ?? 0);
    this.player1 = emptyPlayer();
    this.player2 = emptyPlayer();
    this.food = null;
    this.stepMs = this.config.initialStepMs;
    this.status = 'ready';
    this.winner = null;
    this.reset();
  }

  /** Plain, defensive, JSON-serializable snapshot of the current tick state. */
  get state(): SnakeDuelSnapshot {
    return this.snapshot();
  }

  get currentStatus(): DuelStatus {
    return this.status;
  }

  /** Same data as `state`; named for callers that capture a tick snapshot. */
  snapshot(): SnakeDuelSnapshot {
    return {
      width: this.width,
      height: this.height,
      player1: snapshotPlayer(this.player1),
      player2: snapshotPlayer(this.player2),
      food: this.food ? cloneCell(this.food) : null,
      stepMs: this.stepMs,
      winner: this.winner,
      status: this.status,
    };
  }

  /**
   * Restore the mirrored opening and clear scores, alive flags and queues.
   *
   * Passing a seed rebuilds the RNG from it so a reset round matches a fresh
   * engine built with the same options and seed. Without a seed the current RNG
   * stream keeps advancing, mirroring `SnakeEngine.restart`.
   */
  reset(seed?: number): void {
    if (seed !== undefined) {
      this.rng = createSeededRng(seed);
    }
    this.player1 = {
      snake: cloneLayout(this.initialPlayer1),
      direction: this.initialDirection1,
      score: 0,
      alive: true,
      turnQueue: [],
    };
    this.player2 = {
      snake: cloneLayout(this.initialPlayer2),
      direction: this.initialDirection2,
      score: 0,
      alive: true,
      turnQueue: [],
    };
    this.food = this.initialFood ? cloneCell(this.initialFood) : null;
    this.stepMs = this.config.initialStepMs;
    this.status = 'ready';
    this.winner = null;
    if (this.food === null) {
      this.spawnFood();
    }
  }

  /** Begin the duel; only an idle `ready` round can start. */
  start(): void {
    if (this.status === 'ready') {
      this.status = 'running';
    }
  }

  /**
   * Queue one turn for a player. Turns apply one per tick in order; a 180°
   * reversal (or a repeated direction) is ignored and returns `false`.
   */
  turn(player: DuelPlayer, direction: Direction): boolean {
    if (this.status !== 'running') {
      return false;
    }
    const state = player === 'player1' ? this.player1 : this.player2;
    if (!state.alive || !Object.hasOwn(DIRECTIONS, direction)) {
      return false;
    }
    const last = state.turnQueue.at(-1) ?? state.direction;
    if (direction === last || direction === oppositeDirection(last)) {
      return false;
    }
    if (state.turnQueue.length >= 2) {
      return false;
    }
    state.turnQueue.push(direction);
    return true;
  }

  /** Advance the duel by exactly one simultaneous tick. */
  step(): DuelStepResult {
    if (this.status !== 'running' || !this.player1.alive || !this.player2.alive) {
      return 'idle';
    }

    applyQueuedTurn(this.player1);
    applyQueuedTurn(this.player2);

    const head1 = this.player1.snake[0];
    const head2 = this.player2.snake[0];
    if (!head1 || !head2) {
      throw new Error('Duel snakes must always have a head.');
    }
    const next1 = this.nextHead(head1, this.player1.direction);
    const next2 = this.nextHead(head2, this.player2.direction);

    const targetsFood1 = this.food !== null && sameCell(next1, this.food);
    const targetsFood2 = this.food !== null && sameCell(next2, this.food);
    // A snake that is not growing vacates its tail this tick. Both its own tail
    // and the other snake's vacating tail are therefore free to enter; a snake
    // that eats keeps its tail in place.
    const body1 = targetsFood1 ? this.player1.snake : this.player1.snake.slice(0, -1);
    const body2 = targetsFood2 ? this.player2.snake : this.player2.snake.slice(0, -1);
    const sameNextCell = sameCell(next1, next2);

    let dead1 =
      !this.isInside(next1) ||
      body1.some((cell) => sameCell(cell, next1)) ||
      body2.some((cell) => sameCell(cell, next1)) ||
      sameNextCell;
    let dead2 =
      !this.isInside(next2) ||
      body2.some((cell) => sameCell(cell, next2)) ||
      body1.some((cell) => sameCell(cell, next2)) ||
      sameNextCell;

    // A dead snake does not move, so its tail never vacates. When only one
    // snake would die, the survivor must stay clear of the dead snake's full
    // body as it stands on the board.
    if (dead1 !== dead2) {
      if (!dead1 && this.player2.snake.some((cell) => sameCell(cell, next1))) {
        dead1 = true;
      }
      if (!dead2 && this.player1.snake.some((cell) => sameCell(cell, next2))) {
        dead2 = true;
      }
    }

    if (dead1 && dead2) {
      this.player1.alive = false;
      this.player2.alive = false;
      this.player1.turnQueue = [];
      this.player2.turnQueue = [];
      this.winner = 'draw';
      this.status = 'over';
      return 'finished';
    }

    if (dead1 || dead2) {
      const player1Died = dead1;
      const dead = player1Died ? this.player1 : this.player2;
      const survivor = player1Died ? this.player2 : this.player1;
      const survivorNext = player1Died ? next2 : next1;
      const survivorEats = player1Died ? targetsFood2 : targetsFood1;

      this.player1.turnQueue = [];
      this.player2.turnQueue = [];
      dead.alive = false;
      this.move(survivor, survivorNext, survivorEats);
      this.winner = player1Died ? 'player2' : 'player1';
      this.status = 'over';
      if (survivorEats) {
        this.spawnFood();
      }
      return 'finished';
    }

    this.move(this.player1, next1, targetsFood1);
    this.move(this.player2, next2, targetsFood2);
    const ate = targetsFood1 || targetsFood2;
    if (ate) {
      this.spawnFood();
    }
    return ate ? 'ate' : 'moved';
  }

  /** Alias for `step`, named after one simulation tick. */
  tick(): DuelStepResult {
    return this.step();
  }

  private move(player: PlayerState, next: Cell, eats: boolean): void {
    player.snake.unshift(cloneCell(next));
    if (!eats) {
      player.snake.pop();
      return;
    }
    player.score += this.config.scorePerFood;
    this.stepMs = Math.max(this.config.minStepMs, this.stepMs - this.config.speedUpMs);
  }

  private nextHead(head: Cell, direction: Direction): Cell {
    const delta = DIRECTIONS[direction];
    return { x: head.x + delta.x, y: head.y + delta.y };
  }

  private spawnFood(): void {
    const occupied = new Set<string>();
    for (const cell of this.player1.snake) {
      occupied.add(cellKey(cell));
    }
    for (const cell of this.player2.snake) {
      occupied.add(cellKey(cell));
    }
    const free: Cell[] = [];
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const cell = { x, y };
        if (!occupied.has(cellKey(cell))) {
          free.push(cell);
        }
      }
    }
    if (free.length === 0) {
      this.food = null;
      return;
    }
    const roll = Math.min(1, Math.max(0, this.rng()));
    const index = Math.min(free.length - 1, Math.floor(roll * free.length));
    this.food = free[index] ?? null;
  }

  private buildDefaultLayouts(): [Cell[], Cell[]] {
    const { width, height, initialLength } = this.config;
    const y = Math.floor(height / 2);
    const headX = Math.max(initialLength - 1, Math.floor(width / 4));
    const player1: Cell[] = [];
    for (let index = 0; index < initialLength; index += 1) {
      player1.push({ x: headX - index, y });
    }
    const player2 = player1.map((cell) => ({ x: width - 1 - cell.x, y: cell.y }));
    return [player1, player2];
  }

  private validateConfig(): void {
    const { width, height, initialLength, initialStepMs, minStepMs, speedUpMs, scorePerFood } =
      this.config;
    if (!Number.isInteger(width) || width < 4 || !Number.isInteger(height) || height < 4) {
      throw new Error('Snake duel board must be at least 4x4 cells.');
    }
    if (!Number.isInteger(initialLength) || initialLength < 2) {
      throw new Error('Duel snakes must start with at least 2 segments.');
    }
    if (initialLength * 2 >= width * height) {
      throw new Error('Two duel snakes must leave at least one free cell for food.');
    }
    if (initialStepMs <= 0 || minStepMs <= 0 || minStepMs > initialStepMs) {
      throw new Error('Snake duel step timing is invalid.');
    }
    if (speedUpMs < 0 || scorePerFood < 1) {
      throw new Error('Snake duel scoring config is invalid.');
    }
  }

  private validateLayout(
    layout1: readonly Cell[],
    layout2: readonly Cell[],
    direction1: Direction,
    direction2: Direction,
    food: Cell | null,
  ): void {
    const seen1 = this.validateSnakeLayout(layout1, 'Player 1 initial snake');
    const seen2 = this.validateSnakeLayout(layout2, 'Player 2 initial snake');
    if (layout1.length + layout2.length >= this.width * this.height) {
      throw new Error('Two duel snakes must leave at least one free cell for food.');
    }
    for (const cell of layout2) {
      if (seen1.has(cellKey(cell))) {
        throw new Error('Duel snakes cannot start on the same cell.');
      }
    }
    this.validateInitialDirection(layout1, direction1, 'Player 1 initial direction');
    this.validateInitialDirection(layout2, direction2, 'Player 2 initial direction');
    if (food !== null) {
      if (!this.isIntegerCell(food) || !this.isInside(food)) {
        throw new Error('Initial food is out of bounds.');
      }
      const key = cellKey(food);
      if (seen1.has(key) || seen2.has(key)) {
        throw new Error('Initial food cannot overlap either snake.');
      }
    }
  }

  private validateSnakeLayout(layout: readonly Cell[], label: string): Set<string> {
    if (layout.length < 2) {
      throw new Error(`${label} must contain at least two cells.`);
    }
    if (layout.length >= this.width * this.height) {
      throw new Error(`${label} must leave at least one free cell for food.`);
    }
    const seen = new Set<string>();
    for (const [index, cell] of layout.entries()) {
      if (!this.isIntegerCell(cell) || !this.isInside(cell)) {
        throw new Error(`${label} is out of bounds.`);
      }
      const key = cellKey(cell);
      if (seen.has(key)) {
        throw new Error(`${label} contains duplicate cells.`);
      }
      seen.add(key);
      const previous = layout[index - 1];
      if (previous && Math.abs(previous.x - cell.x) + Math.abs(previous.y - cell.y) !== 1) {
        throw new Error(`${label} must be a contiguous path.`);
      }
    }
    return seen;
  }

  private validateInitialDirection(
    layout: readonly Cell[],
    direction: Direction,
    label: string,
  ): void {
    const head = layout[0];
    if (!head) {
      return;
    }
    const delta = DIRECTIONS[direction];
    const next = { x: head.x + delta.x, y: head.y + delta.y };
    if (!this.isInside(next)) {
      throw new Error(`${label} points off the board.`);
    }
    const nextIndex = layout.findIndex((cell) => sameCell(cell, next));
    if (nextIndex >= 0 && nextIndex !== layout.length - 1) {
      throw new Error(`${label} points into the snake.`);
    }
  }

  private isIntegerCell(cell: Cell): boolean {
    return Number.isInteger(cell.x) && Number.isInteger(cell.y);
  }

  private isInside(cell: Cell): boolean {
    return cell.x >= 0 && cell.x < this.width && cell.y >= 0 && cell.y < this.height;
  }
}
