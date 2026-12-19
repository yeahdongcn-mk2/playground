/**
 * Framework-agnostic Snake rules.
 *
 * The engine never touches the DOM, the Canvas 2D runtime, timers or storage,
 * which keeps the game rules fast to unit test and lets a future renderer (or
 * replay/leaderboard feature) reuse them unchanged.
 */

export type Direction = 'up' | 'right' | 'down' | 'left';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

export const DIRECTIONS: Readonly<Record<Direction, Cell>> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

const OPPOSITE: Readonly<Record<Direction, Direction>> = {
  up: 'down',
  right: 'left',
  down: 'up',
  left: 'right',
};

/** The direction that would reverse `direction`. */
export function oppositeDirection(direction: Direction): Direction {
  return OPPOSITE[direction];
}

export type SnakeStatus = 'ready' | 'running' | 'paused' | 'gameover' | 'won';

/** Result of one simulation tick, useful for sound and visual feedback. */
export type StepResult = 'idle' | 'moved' | 'ate' | 'died' | 'won';

export interface SnakeConfig {
  width: number;
  height: number;
  initialLength: number;
  initialStepMs: number;
  minStepMs: number;
  speedUpMs: number;
  scorePerFood: number;
}

export const DEFAULT_SNAKE_CONFIG: Readonly<SnakeConfig> = {
  width: 20,
  height: 20,
  initialLength: 3,
  initialStepMs: 150,
  minStepMs: 70,
  speedUpMs: 6,
  scorePerFood: 10,
};

export interface SnakeEngineOptions extends Partial<SnakeConfig> {
  /** Source of randomness in the range [0, 1). Injectable for deterministic tests. */
  rng?: () => number;
  /** Custom starting layout, head first (used by tests and, later, puzzle modes). */
  initialSnake?: readonly Cell[];
  initialDirection?: Direction;
  initialFood?: Cell;
}

export interface SnakeSnapshot {
  readonly width: number;
  readonly height: number;
  readonly snake: readonly Cell[];
  readonly food: Cell | null;
  readonly direction: Direction;
  readonly status: SnakeStatus;
  readonly score: number;
  readonly stepMs: number;
  /** Unaccelerated step duration, for speed multipliers in the UI. */
  readonly baseStepMs: number;
}

/**
 * Callable RNG that also exposes the uint32 state of its deterministic stream,
 * so a round can be saved and continued in a fresh engine.
 */
export interface SnakeRng {
  (): number;
  /** Current internal uint32 state; reading it does not advance the stream. */
  getState(): number;
  /** Restore a state previously read with `getState()`. */
  setState(state: number): void;
}

/**
 * Complete, JSON-serializable state of one Snake round.
 *
 * Unlike `state`, this also captures the pending turn queue, the difficulty
 * configuration, the initial layout and the seeded RNG progress, which is what
 * a fresh engine needs to continue the exact same round.
 */
export interface SnakeEngineSnapshot {
  readonly config: SnakeConfig;
  readonly initialSnake: readonly Cell[] | null;
  readonly initialDirection: Direction;
  readonly initialFood: Cell | null;
  readonly snake: readonly Cell[];
  readonly food: Cell | null;
  readonly direction: Direction;
  readonly turnQueue: readonly Direction[];
  readonly status: SnakeStatus;
  readonly score: number;
  readonly stepMs: number;
  /** Current uint32 state of the seeded RNG. */
  readonly rngState: number;
}

/** Infer a head direction from a custom layout (head first). */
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

/** Small, fast, deterministic PRNG (mulberry32). */
export function createSeededRng(seed: number): SnakeRng {
  let state = seed >>> 0;
  const rng = (() => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }) as SnakeRng;
  rng.getState = () => state;
  rng.setState = (next: number) => {
    state = normalizeRngState(next);
  };
  return rng;
}

function isStatefulRng(rng: () => number): rng is SnakeRng {
  const candidate = rng as unknown as { getState?: unknown; setState?: unknown };
  return typeof candidate.getState === 'function' && typeof candidate.setState === 'function';
}

function normalizeRngState(value: unknown, label = 'Snake RNG state'): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 0xffffffff
  ) {
    throw new Error(`${label} must be a uint32.`);
  }
  return value;
}

export class SnakeEngine {
  readonly width: number;
  readonly height: number;

  private config: SnakeConfig;
  private rng: () => number;
  private readonly initialLayout: readonly Cell[] | null;
  private readonly initialDirection: Direction;
  private readonly initialFood: Cell | null;

  private snake: Cell[] = [];
  private food: Cell | null = null;
  private direction: Direction = 'right';
  private status: SnakeStatus = 'ready';
  private score = 0;
  private stepMs = DEFAULT_SNAKE_CONFIG.initialStepMs;
  private turnQueue: Direction[] = [];

  constructor(options: SnakeEngineOptions = {}) {
    this.config = { ...DEFAULT_SNAKE_CONFIG, ...options };
    this.width = this.config.width;
    this.height = this.config.height;
    this.validateConfig();

    this.rng = options.rng ?? Math.random;
    this.initialLayout = options.initialSnake ? options.initialSnake.map(cloneCell) : null;
    this.initialDirection =
      options.initialDirection ??
      (this.initialLayout ? directionFromLayout(this.initialLayout) : 'right');
    this.initialFood = options.initialFood ? cloneCell(options.initialFood) : null;

    this.validateInitialLayout();
    this.reset();
  }

  get state(): SnakeSnapshot {
    return {
      width: this.width,
      height: this.height,
      snake: this.snake.map(cloneCell),
      food: this.food ? cloneCell(this.food) : null,
      direction: this.direction,
      status: this.status,
      score: this.score,
      stepMs: this.stepMs,
      baseStepMs: this.config.initialStepMs,
    };
  }

  get currentStatus(): SnakeStatus {
    return this.status;
  }

  /**
   * Capture every field needed to continue this round in a fresh engine.
   *
   * The result is plain JSON data; `SnakeEngine.fromSnapshot` restores it.
   * Engines built with an opaque `() => number` RNG cannot expose deterministic
   * progress, so their snapshot is rejected instead of silently diverging.
   */
  snapshot(): SnakeEngineSnapshot {
    if (!isStatefulRng(this.rng)) {
      throw new Error('Snake snapshots require a seeded RNG (use createSeededRng).');
    }
    return {
      config: cloneConfig(this.config),
      initialSnake: this.initialLayout ? this.initialLayout.map(cloneCell) : null,
      initialDirection: this.initialDirection,
      initialFood: this.initialFood ? cloneCell(this.initialFood) : null,
      snake: this.snake.map(cloneCell),
      food: this.food ? cloneCell(this.food) : null,
      direction: this.direction,
      turnQueue: [...this.turnQueue],
      status: this.status,
      score: this.score,
      stepMs: this.stepMs,
      rngState: normalizeRngState(this.rng.getState()),
    };
  }

  /** Restore a snapshot into a brand-new engine; malformed input throws. */
  static fromSnapshot(snapshot: unknown): SnakeEngine {
    const parsed = readSnapshotParts(snapshot);
    const engine = new SnakeEngine({
      ...parsed.config,
      rng: createSeededRng(0),
      ...(parsed.initialSnake === null ? {} : { initialSnake: parsed.initialSnake }),
      initialDirection: parsed.initialDirection,
      ...(parsed.initialFood === null ? {} : { initialFood: parsed.initialFood }),
    });
    validateSnapshotState(engine.config, parsed);
    const rng = createSeededRng(0);
    rng.setState(parsed.rngState);
    engine.rng = rng;
    engine.snake = parsed.snake;
    engine.food = parsed.food;
    engine.direction = parsed.direction;
    engine.turnQueue = parsed.turnQueue;
    engine.status = parsed.status;
    engine.score = parsed.score;
    engine.stepMs = parsed.stepMs;
    return engine;
  }

  /** Begin a round. Only valid from the idle "ready" state. */
  start(): void {
    if (this.status === 'ready') {
      this.status = 'running';
    }
  }

  pause(): void {
    if (this.status === 'running') {
      this.status = 'paused';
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

  /**
   * Reset score, speed, layout and food; leaves the engine in "ready".
   *
   * With a `seed`, the RNG is rebuilt from that seed first, so the reopened
   * round is identical to a fresh engine created with
   * `createSeededRng(seed)` and the same injected options. A pinned
   * `initialFood` is restored as-is and skips the opening roll; seed coercion
   * follows `createSeededRng`. Without a seed, the current RNG keeps
   * advancing, preserving the old restart behaviour.
   */
  restart(seed?: number): void {
    if (seed !== undefined) {
      this.rng = createSeededRng(seed);
    }
    this.reset();
  }

  /**
   * Replace the engine configuration and reset to a fresh ready round.
   *
   * Used when the player switches difficulty tier: only the tuning fields
   * change, so the existing board and settle state are replaced with the new
   * tier's initial state. A different board size is rejected before any state
   * is touched because width and height are fixed at construction.
   */
  setConfig(config: Readonly<SnakeConfig>, seed?: number): void {
    if (config.width !== this.width || config.height !== this.height) {
      throw new Error('Snake board size cannot change after creation.');
    }
    const previous = this.config;
    this.config = { ...config };
    try {
      this.validateConfig();
      this.validateInitialLayout();
    } catch (error) {
      this.config = previous;
      throw error;
    }
    if (seed !== undefined) {
      this.rng = createSeededRng(seed);
    }
    this.reset();
  }

  /**
   * Queue a turn. Turns are applied one per tick so quick key presses can
   * describe a corner without skipping a cell. A 180° reversal is rejected.
   */
  turn(direction: Direction): boolean {
    if (this.status !== 'running') {
      return false;
    }
    const last = this.turnQueue.at(-1) ?? this.direction;
    if (direction === last || direction === OPPOSITE[last]) {
      return false;
    }
    if (this.turnQueue.length >= 2) {
      return false;
    }
    this.turnQueue.push(direction);
    return true;
  }

  /** Advance the simulation by exactly one grid cell. */
  step(): StepResult {
    if (this.status !== 'running') {
      return 'idle';
    }

    const queued = this.turnQueue.shift();
    if (queued) {
      this.direction = queued;
    }

    const head = this.snake[0];
    if (!head) {
      return 'idle';
    }
    const delta = DIRECTIONS[this.direction];
    const next: Cell = { x: head.x + delta.x, y: head.y + delta.y };

    if (!this.isInside(next)) {
      this.status = 'gameover';
      return 'died';
    }

    const eating = this.food !== null && next.x === this.food.x && next.y === this.food.y;
    // The tail vacates its cell this tick unless the snake is growing, so
    // following the tail is legal.
    const bodyToCheck = eating ? this.snake : this.snake.slice(0, -1);
    if (bodyToCheck.some((cell) => cell.x === next.x && cell.y === next.y)) {
      this.status = 'gameover';
      return 'died';
    }

    this.snake.unshift(next);

    if (!eating) {
      this.snake.pop();
      return 'moved';
    }

    this.score += this.config.scorePerFood;
    this.stepMs = Math.max(this.config.minStepMs, this.stepMs - this.config.speedUpMs);
    this.food = null;
    this.spawnFood();

    if (this.food === null) {
      this.status = 'won';
      return 'won';
    }
    return 'ate';
  }

  private reset(): void {
    this.snake = (this.initialLayout ?? this.buildDefaultLayout()).map(cloneCell);
    this.direction = this.initialDirection;
    this.turnQueue = [];
    this.score = 0;
    this.stepMs = this.config.initialStepMs;
    this.status = 'ready';
    this.food = this.initialFood ? cloneCell(this.initialFood) : null;
    if (this.food === null) {
      this.spawnFood();
    }
  }

  private buildDefaultLayout(): Cell[] {
    const { initialLength } = this.config;
    const halfX = Math.floor(this.width / 2);
    const halfY = Math.floor(this.height / 2);
    let head: Cell;
    switch (this.initialDirection) {
      case 'right':
        head = { x: Math.max(initialLength - 1, halfX), y: halfY };
        break;
      case 'left':
        head = { x: Math.min(halfX, this.width - initialLength), y: halfY };
        break;
      case 'down':
        head = { x: halfX, y: Math.max(initialLength - 1, halfY) };
        break;
      case 'up':
        head = { x: halfX, y: Math.min(halfY, this.height - initialLength) };
        break;
    }
    const back = DIRECTIONS[oppositeDirection(this.initialDirection)];
    return Array.from({ length: initialLength }, (_, index) => ({
      x: head.x + back.x * index,
      y: head.y + back.y * index,
    }));
  }

  private spawnFood(): void {
    const free: Cell[] = [];
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        if (!this.occupies(x, y)) {
          free.push({ x, y });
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

  private occupies(x: number, y: number): boolean {
    return this.snake.some((cell) => cell.x === x && cell.y === y);
  }

  private isInside(cell: Cell): boolean {
    return cell.x >= 0 && cell.x < this.width && cell.y >= 0 && cell.y < this.height;
  }

  private validateConfig(): void {
    const { width, height, initialLength, initialStepMs, minStepMs, speedUpMs, scorePerFood } =
      this.config;
    if (!Number.isInteger(width) || width < 4 || !Number.isInteger(height) || height < 4) {
      throw new Error('Snake board must be at least 4x4 cells.');
    }
    if (!Number.isInteger(initialLength) || initialLength < 2) {
      throw new Error('Snake must start with at least 2 segments.');
    }
    if (initialLength >= width * height) {
      throw new Error('Snake must leave at least one free cell for food.');
    }
    if (initialStepMs <= 0 || minStepMs <= 0 || minStepMs > initialStepMs) {
      throw new Error('Snake step timing is invalid.');
    }
    if (speedUpMs < 0 || scorePerFood < 1) {
      throw new Error('Snake scoring config is invalid.');
    }
  }

  private validateInitialLayout(): void {
    const layout = this.initialLayout ?? this.buildDefaultLayout();
    if (layout.length < 2) {
      throw new Error('Initial snake must contain at least two cells.');
    }
    if (layout.length >= this.width * this.height) {
      throw new Error('Initial snake must leave at least one free cell for food.');
    }
    const seen = new Set<string>();
    for (const [index, cell] of layout.entries()) {
      if (!this.isInside(cell)) {
        throw new Error('Initial snake layout is out of bounds.');
      }
      const key = `${cell.x},${cell.y}`;
      if (seen.has(key)) {
        throw new Error('Initial snake layout contains duplicate cells.');
      }
      seen.add(key);
      const previous = layout[index - 1];
      if (previous && Math.abs(previous.x - cell.x) + Math.abs(previous.y - cell.y) !== 1) {
        throw new Error('Initial snake layout must be a contiguous path.');
      }
    }
    const head = layout[0];
    if (head) {
      const delta = DIRECTIONS[this.initialDirection];
      const next = { x: head.x + delta.x, y: head.y + delta.y };
      if (!this.isInside(next)) {
        throw new Error('Initial direction points off the board.');
      }
      const nextIndex = layout.findIndex((cell) => cell.x === next.x && cell.y === next.y);
      if (nextIndex >= 0 && nextIndex !== layout.length - 1) {
        throw new Error('Initial direction points into the snake.');
      }
    }
    if (this.initialFood) {
      if (!this.isInside(this.initialFood)) {
        throw new Error('Initial food is out of bounds.');
      }
      if (seen.has(`${this.initialFood.x},${this.initialFood.y}`)) {
        throw new Error('Initial food cannot overlap the snake.');
      }
    }
  }
}

function cloneCell(cell: Cell): Cell {
  return { x: cell.x, y: cell.y };
}

function cloneConfig(config: SnakeConfig): SnakeConfig {
  return {
    width: config.width,
    height: config.height,
    initialLength: config.initialLength,
    initialStepMs: config.initialStepMs,
    minStepMs: config.minStepMs,
    speedUpMs: config.speedUpMs,
    scorePerFood: config.scorePerFood,
  };
}

interface ParsedSnakeSnapshot {
  readonly config: SnakeConfig;
  readonly initialSnake: Cell[] | null;
  readonly initialDirection: Direction;
  readonly initialFood: Cell | null;
  readonly snake: Cell[];
  readonly food: Cell | null;
  readonly direction: Direction;
  readonly turnQueue: Direction[];
  readonly status: SnakeStatus;
  readonly score: number;
  readonly stepMs: number;
  readonly rngState: number;
}

const DIRECTION_NAMES = new Set<string>(Object.keys(DIRECTIONS));
const STATUS_NAMES = new Set<string>(['ready', 'running', 'paused', 'gameover', 'won']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number.`);
  }
  return value;
}

function readDirection(value: unknown, label: string): Direction {
  if (typeof value !== 'string' || !DIRECTION_NAMES.has(value)) {
    throw new Error(`${label} must be a valid direction.`);
  }
  return value as Direction;
}

function readStatus(value: unknown): SnakeStatus {
  if (typeof value !== 'string' || !STATUS_NAMES.has(value)) {
    throw new Error('Snapshot status must be a valid Snake status.');
  }
  return value as SnakeStatus;
}

function readCell(value: unknown, label: string): Cell {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object with integer coordinates.`);
  }
  const { x, y } = value;
  if (typeof x !== 'number' || !Number.isInteger(x)) {
    throw new Error(`${label} must contain integer coordinates.`);
  }
  if (typeof y !== 'number' || !Number.isInteger(y)) {
    throw new Error(`${label} must contain integer coordinates.`);
  }
  return { x, y };
}

function readCells(value: unknown, label: string): Cell[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`);
  }
  return value.map((cell, index) => readCell(cell, `${label}[${index}]`));
}

function readConfig(value: unknown): SnakeConfig {
  if (!isRecord(value)) {
    throw new Error('Snapshot config must be an object.');
  }
  return {
    width: requireFiniteNumber(value.width, 'Snapshot config.width'),
    height: requireFiniteNumber(value.height, 'Snapshot config.height'),
    initialLength: requireFiniteNumber(value.initialLength, 'Snapshot config.initialLength'),
    initialStepMs: requireFiniteNumber(value.initialStepMs, 'Snapshot config.initialStepMs'),
    minStepMs: requireFiniteNumber(value.minStepMs, 'Snapshot config.minStepMs'),
    speedUpMs: requireFiniteNumber(value.speedUpMs, 'Snapshot config.speedUpMs'),
    scorePerFood: requireFiniteNumber(value.scorePerFood, 'Snapshot config.scorePerFood'),
  };
}

function readSnapshotParts(snapshot: unknown): ParsedSnakeSnapshot {
  if (!isRecord(snapshot)) {
    throw new Error('Snake snapshot must be an object.');
  }
  if (snapshot.initialSnake === undefined) {
    throw new Error('Snapshot initialSnake must be an array or null.');
  }
  if (snapshot.initialFood === undefined) {
    throw new Error('Snapshot initialFood must be a cell or null.');
  }
  if (snapshot.food === undefined) {
    throw new Error('Snapshot food must be a cell or null.');
  }
  const initialSnake =
    snapshot.initialSnake === null
      ? null
      : readCells(snapshot.initialSnake, 'Snapshot initialSnake');
  const initialFood =
    snapshot.initialFood === null
      ? null
      : readCell(snapshot.initialFood, 'Snapshot initialFood');
  const food = snapshot.food === null ? null : readCell(snapshot.food, 'Snapshot food');
  if (!Array.isArray(snapshot.turnQueue)) {
    throw new Error('Snapshot turnQueue must be an array.');
  }
  const turnQueue = snapshot.turnQueue.map((direction, index) =>
    readDirection(direction, `Snapshot turnQueue[${index}]`),
  );
  return {
    config: readConfig(snapshot.config),
    initialSnake,
    initialDirection: readDirection(snapshot.initialDirection, 'Snapshot initialDirection'),
    initialFood,
    snake: readCells(snapshot.snake, 'Snapshot snake'),
    food,
    direction: readDirection(snapshot.direction, 'Snapshot direction'),
    turnQueue,
    status: readStatus(snapshot.status),
    score: requireFiniteNumber(snapshot.score, 'Snapshot score'),
    stepMs: requireFiniteNumber(snapshot.stepMs, 'Snapshot stepMs'),
    rngState: normalizeRngState(snapshot.rngState, 'Snapshot rngState'),
  };
}

function validateSnapshotState(config: SnakeConfig, parsed: ParsedSnakeSnapshot): void {
  const { snake, food, direction, turnQueue, status, score, stepMs } = parsed;
  if (snake.length < 2 || snake.length > config.width * config.height) {
    throw new Error('Snapshot snake has an invalid length.');
  }
  const seen = new Set<string>();
  for (const [index, cell] of snake.entries()) {
    if (cell.x < 0 || cell.x >= config.width || cell.y < 0 || cell.y >= config.height) {
      throw new Error('Snapshot snake is out of bounds.');
    }
    const key = `${cell.x},${cell.y}`;
    if (seen.has(key)) {
      throw new Error('Snapshot snake contains duplicate cells.');
    }
    seen.add(key);
    const previous = snake[index - 1];
    if (previous && Math.abs(previous.x - cell.x) + Math.abs(previous.y - cell.y) !== 1) {
      throw new Error('Snapshot snake must be a contiguous path.');
    }
  }
  if (food !== null) {
    if (food.x < 0 || food.x >= config.width || food.y < 0 || food.y >= config.height) {
      throw new Error('Snapshot food is out of bounds.');
    }
    if (seen.has(`${food.x},${food.y}`)) {
      throw new Error('Snapshot food cannot overlap the snake.');
    }
  }
  if ((food === null) !== (status === 'won')) {
    throw new Error('Snapshot food must be missing exactly when the round is won.');
  }
  if (turnQueue.length > 2) {
    throw new Error('Snapshot turn queue is too long.');
  }
  let lastDirection = direction;
  for (const turn of turnQueue) {
    if (turn === lastDirection || turn === OPPOSITE[lastDirection]) {
      throw new Error('Snapshot turn queue contains an invalid turn.');
    }
    lastDirection = turn;
  }
  if (score < 0) {
    throw new Error('Snapshot score must be non-negative.');
  }
  if (stepMs <= 0 || stepMs < config.minStepMs || stepMs > config.initialStepMs) {
    throw new Error('Snapshot step time is out of range.');
  }
  if (status === 'ready') {
    if (score !== 0) {
      throw new Error('Snapshot ready state must have a zero score.');
    }
    if (stepMs !== config.initialStepMs) {
      throw new Error('Snapshot ready state must use the initial step time.');
    }
    if (turnQueue.length > 0) {
      throw new Error('Snapshot ready state must not carry a turn queue.');
    }
  }
}
