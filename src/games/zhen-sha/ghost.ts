/**
 * Ghost recorder, replayer and race display for Zhen Sha.
 *
 * The recorder owns one round's input schedule; the replayer runs a second
 * `ZhenShaEngine` with the same chart and the recorded opening wind-up, so a
 * ghost always runs the same chart as the local duel. Inputs are pre-scheduled
 * before the first tick and the replay advances one fixed tick at a time, which
 * makes two replays of one run bit-for-bit identical and lets a view render the
 * ghost in parallel with the local engine.
 *
 * Nothing here draws, reads storage or plays audio: the view owns those
 * boundaries. The display helpers only translate snapshots into stable race
 * states and settlement copy, with no clock and no randomness, and they never
 * emit `NaN` or `-0`.
 */

import {
  GHOST_MAX_INPUTS,
  GHOST_MAX_TICK,
  GHOST_RUN_VERSION,
  isGhostAction,
  validateGhostRun,
  type GhostAction,
  type GhostInput,
  type GhostRun,
  type GhostRunResult,
} from '../../share/ghost-contract';
import { DEFAULT_BOSS_CHART, type BossChart } from './boss-chart';
import {
  FIXED_STEP_MS,
  ZhenShaEngine,
  type ZhenShaEvent,
  type ZhenShaSnapshot,
} from './engine';

/** Stable reasons a ghost replay can refuse to settle. */
export const GHOST_REPLAY_ERROR_CODES = [
  'invalid-run',
  'result-mismatch',
] as const;

/** Stable rejection code of {@link GhostReplayError}. */
export type GhostReplayErrorCode = (typeof GHOST_REPLAY_ERROR_CODES)[number];

/** Raised when a ghost cannot be replayed or its result does not reproduce. */
export class GhostReplayError extends Error {
  readonly code: GhostReplayErrorCode;

  constructor(code: GhostReplayErrorCode, message: string) {
    super(message);
    this.name = 'GhostReplayError';
    this.code = code;
  }
}

/**
 * Record one finished duel's inputs in the order the engine applied them.
 *
 * Recording is deliberately strict: an illegal action, a non-finite tick, a
 * tick that moves backwards or an input past {@link GHOST_MAX_INPUTS} is a
 * programming error in the recorder, not data a later viewer could repair.
 */
export class GhostRecorder {
  private readonly seed: number;
  private readonly firstTelegraphTicks: number;
  private readonly inputs: GhostInput[] = [];
  private finished = false;

  constructor(seed: number, firstTelegraphTicks: number) {
    // Reuse the contract's own seed/opening checks by validating an empty run;
    // the result fields are irrelevant here and accepted for a shape-only run.
    const start = validateGhostRun({
      version: GHOST_RUN_VERSION,
      seed,
      firstTelegraphTicks,
      inputs: [],
      result: { status: 'lost', elapsedMs: 0, perfects: 0 },
    });
    if (!start.ok) {
      throw new RangeError(start.message);
    }
    this.seed = seed;
    this.firstTelegraphTicks = firstTelegraphTicks;
  }

  /** Append one applied input; equal ticks keep their recorded order. */
  record(action: GhostAction, tick: number): void {
    this.assertOpen();
    if (!isGhostAction(action)) {
      throw new RangeError(`未知的镇煞动作：${String(action)}`);
    }
    if (!Number.isSafeInteger(tick) || tick < 0 || tick > GHOST_MAX_TICK) {
      throw new RangeError(`幽灵输入 tick 必须是 0-${GHOST_MAX_TICK} 的整数`);
    }
    const last = this.inputs[this.inputs.length - 1];
    if (last !== undefined && tick < last.tick) {
      throw new RangeError('幽灵输入必须按 tick 非递减的顺序录制');
    }
    if (this.inputs.length >= GHOST_MAX_INPUTS) {
      throw new RangeError(`幽灵最多录制 ${GHOST_MAX_INPUTS} 个输入`);
    }
    this.inputs.push({ action, tick });
  }

  /** Freeze the recording with this duel's terminal result. */
  finish(result: GhostRunResult): GhostRun {
    this.assertOpen();
    const validation = validateGhostRun({
      version: GHOST_RUN_VERSION,
      seed: this.seed,
      firstTelegraphTicks: this.firstTelegraphTicks,
      inputs: this.inputs,
      result,
    });
    if (!validation.ok) {
      throw new RangeError(validation.message);
    }
    this.finished = true;
    return validation.run;
  }

  private assertOpen(): void {
    if (this.finished) {
      throw new RangeError('幽灵录制已经结束');
    }
  }
}

/** One replayed ghost's terminal snapshot and the events it produced. */
export interface GhostReplayResult {
  readonly run: GhostRun;
  readonly snapshot: ZhenShaSnapshot;
  readonly events: readonly ZhenShaEvent[];
}

/**
 * A second engine replaying one ghost, advanced one fixed tick at a time.
 *
 * The recorded inputs are pre-scheduled in recording order before the first
 * tick, so equal-tick inputs replay in exactly that order. A view steps this
 * next to its local engine and reads {@link GhostReplay.snapshot} to draw the
 * ghost and decide its visibility.
 */
export class GhostReplay {
  private readonly recordedRun: GhostRun;
  private readonly engine: ZhenShaEngine;
  private readonly eventLog: ZhenShaEvent[] = [];
  private steppedTicks = 0;

  constructor(run: GhostRun, chart: BossChart = DEFAULT_BOSS_CHART) {
    const validation = validateGhostRun(run);
    if (!validation.ok) {
      throw new GhostReplayError('invalid-run', validation.message);
    }
    this.recordedRun = validation.run;
    this.engine = new ZhenShaEngine(chart, {
      firstTelegraphTicks: validation.run.firstTelegraphTicks,
    });
    for (const input of validation.run.inputs) {
      this.engine.input(input.action, input.tick);
    }
  }

  /** The validated recording this replay follows. */
  get run(): GhostRun {
    return this.recordedRun;
  }

  /** True after the ghost won or lost; further {@link step} calls do nothing. */
  get finished(): boolean {
    return this.engine.currentStatus !== 'playing';
  }

  /** Every ghost event so far, in event order. */
  get events(): readonly ZhenShaEvent[] {
    return this.eventLog;
  }

  /** Current ghost snapshot, read-only like the local engine's. */
  snapshot(): ZhenShaSnapshot {
    return this.engine.snapshot();
  }

  /** Advance the ghost by exactly one fixed tick. */
  step(): void {
    if (this.finished) {
      return;
    }
    this.engine.step();
    this.steppedTicks += 1;
    this.eventLog.push(...this.engine.drainEvents());
  }

  /**
   * Step to the recorded finish and verify the replay reproduces it.
   *
   * The replay is bounded by the recorded duration: if the inputs do not reach
   * a terminal state within the ticks the recording claims, or the reproduced
   * status/elapsed/perfect count disagrees with the recorded result, this
   * throws {@link GhostReplayError} instead of returning a plausible-looking
   * but inconsistent ghost.
   */
  settle(): GhostReplayResult {
    const recordedSteps = Math.max(
      0,
      Math.round(this.recordedRun.result.elapsedMs / FIXED_STEP_MS),
    );
    while (!this.finished && this.steppedTicks <= recordedSteps) {
      this.step();
    }
    if (!this.finished) {
      throw new GhostReplayError(
        'result-mismatch',
        '幽灵回放没有在录制用时内结束',
      );
    }

    const snapshot = this.snapshot();
    if (snapshot.status !== this.recordedRun.result.status) {
      throw new GhostReplayError(
        'result-mismatch',
        `幽灵回放状态 ${snapshot.status} 与录制 ${this.recordedRun.result.status} 不一致`,
      );
    }
    if (snapshot.perfects !== this.recordedRun.result.perfects) {
      throw new GhostReplayError(
        'result-mismatch',
        `幽灵回放完美数 ${snapshot.perfects} 与录制 ${this.recordedRun.result.perfects} 不一致`,
      );
    }
    if (
      Math.abs(snapshot.elapsedMs - this.recordedRun.result.elapsedMs) > 1e-6
    ) {
      throw new GhostReplayError(
        'result-mismatch',
        '幽灵回放用时与录制不一致',
      );
    }

    return Object.freeze({
      run: this.recordedRun,
      snapshot,
      events: Object.freeze([...this.eventLog]),
    });
  }
}

/** Replay one run to its recorded finish and return the reproduced round. */
export function replayGhostRun(
  run: GhostRun,
  chart: BossChart = DEFAULT_BOSS_CHART,
): GhostReplayResult {
  return new GhostReplay(run, chart).settle();
}

/** Live ghost states the view can render. */
export const GHOST_RACE_STATES = [
  'level',
  'ghost-ahead',
  'ghost-overtaken',
  'ghost-finished',
  'player-finished',
] as const;

/** One live ghost state. */
export type GhostRaceState = (typeof GHOST_RACE_STATES)[number];

/** Visibility decision for the ghost body in one live frame. */
export interface GhostRaceDisplay {
  readonly state: GhostRaceState;
  /** True while the ghost body can be drawn. */
  readonly visible: boolean;
  /** Opacity target: 1 for a visible ghost, 0 once it has been overtaken. */
  readonly opacity: 0 | 1;
}

const GHOST_RACE_DISPLAY: Readonly<Record<GhostRaceState, GhostRaceDisplay>> =
  Object.freeze({
    level: Object.freeze({ state: 'level', visible: true, opacity: 1 }),
    'ghost-ahead': Object.freeze({
      state: 'ghost-ahead',
      visible: true,
      opacity: 1,
    }),
    'ghost-overtaken': Object.freeze({
      state: 'ghost-overtaken',
      visible: false,
      opacity: 0,
    }),
    'ghost-finished': Object.freeze({
      state: 'ghost-finished',
      visible: true,
      opacity: 1,
    }),
    'player-finished': Object.freeze({
      state: 'player-finished',
      visible: false,
      opacity: 0,
    }),
  });

/**
 * Compare the two duels' race progress at one instant.
 *
 * Both engines share one chart and are stepped on the same fixed ticks, so the
 * engine's monotone score is the comparable progress: the ghost is visible
 * while it is ahead (you are behind), and once the local score passes the ghost
 * the ghost is overtaken and fades out. A ghost that already reached a terminal
 * snapshot stays on its final state until the local duel ends.
 */
export function ghostRaceDisplay(
  player: ZhenShaSnapshot,
  ghost: ZhenShaSnapshot,
): GhostRaceDisplay {
  if (player.status !== 'playing') {
    return GHOST_RACE_DISPLAY['player-finished'];
  }
  if (ghost.status !== 'playing') {
    return GHOST_RACE_DISPLAY['ghost-finished'];
  }
  if (player.score < ghost.score) {
    return GHOST_RACE_DISPLAY['ghost-ahead'];
  }
  if (player.score > ghost.score) {
    return GHOST_RACE_DISPLAY['ghost-overtaken'];
  }
  return GHOST_RACE_DISPLAY.level;
}

/** Stable outcome of comparing the local round with a ghost. */
export const GHOST_COMPARISON_OUTCOMES = [
  'faster',
  'slower',
  'tie',
  'ghost-down',
  'player-down',
] as const;

/** One settlement comparison outcome. */
export type GhostComparisonOutcome =
  (typeof GHOST_COMPARISON_OUTCOMES)[number];

/** Settlement copy of the two outcomes where a side was knocked down first. */
export const GHOST_FALLEN_COPY = Object.freeze({
  'ghost-down': '他先倒下',
  'player-down': '你先倒下',
} as const);

/** Settlement copy for an exact (to the shown precision) tie. */
export const GHOST_TIE_COPY = '并列';

/** One settlement comparison, ready for a stable ghost line. */
export interface GhostComparison {
  readonly outcome: GhostComparisonOutcome;
  /** Rounded absolute difference in milliseconds; null when a side fell first. */
  readonly differenceMs: number | null;
  /** Stable user-visible copy; never contains `NaN` or `-0`. */
  readonly label: string;
}

/**
 * Format an already non-negative delta in seconds with one decimal.
 *
 * Non-finite input maps to `0.0` and a negative zero is normalised to `0`, so a
 * renderer can print the result without checking the number first.
 */
export function formatGhostDelta(differenceMs: number): string {
  const safe = Number.isFinite(differenceMs)
    ? Math.round(Math.abs(differenceMs) / 100) * 100
    : 0;
  return ((safe === 0 ? 0 : safe) / 1000).toFixed(1);
}

function safeElapsed(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Round a delta to the one-decimal display resolution, never returning -0. */
function roundedDeltaMs(left: number, right: number): number {
  const delta = Math.abs(safeElapsed(left) - safeElapsed(right));
  const rounded = Math.round(delta / 100) * 100;
  return rounded === 0 ? 0 : rounded;
}

function timedComparison(
  outcome: Extract<GhostComparisonOutcome, 'faster' | 'slower'>,
  differenceMs: number,
): GhostComparison {
  const seconds = formatGhostDelta(differenceMs);
  return Object.freeze({
    outcome,
    differenceMs,
    label:
      outcome === 'faster'
        ? `你比他快 ${seconds} 秒`
        : `慢 ${seconds} 秒`,
  });
}

const GHOST_COMPARISON_GHOST_DOWN: GhostComparison = Object.freeze({
  outcome: 'ghost-down',
  differenceMs: null,
  label: GHOST_FALLEN_COPY['ghost-down'],
});

const GHOST_COMPARISON_PLAYER_DOWN: GhostComparison = Object.freeze({
  outcome: 'player-down',
  differenceMs: null,
  label: GHOST_FALLEN_COPY['player-down'],
});

const GHOST_COMPARISON_TIE: GhostComparison = Object.freeze({
  outcome: 'tie',
  differenceMs: 0,
  label: GHOST_TIE_COPY,
});

/**
 * Compare a finished local round with the ghost's recorded result.
 *
 * Finishing first is measured on the duel clock. When only one side won, the
 * winner is ahead regardless of the elapsed gap; when both fell, the side that
 * lasted longer is ahead ("他先倒下" / "你先倒下"). Equal times are a tie at the
 * one-decimal display resolution, so the copy never reads "快 0.0 秒".
 */
export function compareGhostResults(
  player: GhostRunResult,
  ghost: GhostRunResult,
): GhostComparison {
  const playerElapsed = safeElapsed(player.elapsedMs);
  const ghostElapsed = safeElapsed(ghost.elapsedMs);

  if (player.status === 'won' && ghost.status === 'lost') {
    return GHOST_COMPARISON_GHOST_DOWN;
  }
  if (player.status === 'lost' && ghost.status === 'won') {
    // A lost duel never finishes the race, so the surviving ghost is ahead by
    // the shown gap even when the fallen player's clock ran longer.
    return timedComparison(
      'slower',
      Math.max(100, roundedDeltaMs(ghostElapsed, playerElapsed)),
    );
  }

  const differenceMs = roundedDeltaMs(ghostElapsed, playerElapsed);
  if (differenceMs === 0) {
    return GHOST_COMPARISON_TIE;
  }

  if (player.status === 'won') {
    return timedComparison(
      ghostElapsed > playerElapsed ? 'faster' : 'slower',
      differenceMs,
    );
  }

  // Both fell: the longer survival is the better result.
  return ghostElapsed > playerElapsed
    ? GHOST_COMPARISON_PLAYER_DOWN
    : GHOST_COMPARISON_GHOST_DOWN;
}
