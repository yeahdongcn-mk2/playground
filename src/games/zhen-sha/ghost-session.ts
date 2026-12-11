/**
 * One view-facing ghost session for Zhen Sha's "ghost race" (幽灵同场).
 *
 * A session owns exactly one side of the race:
 *
 * - Without a `run` it records this duel's applied inputs with
 *   {@link GhostRecorder}; `finishLocal` freezes them into a `GhostRun` that a
 *   share link can carry.
 * - With a `run` it replays a previously recorded ghost with {@link GhostReplay};
 *   the view advances the ghost by the same fixed ticks it fed its local
 *   engine, reads snapshots/visibility decisions and settles the comparison.
 *
 * The view therefore only feeds logical inputs or fixed-tick counts. This
 * module is deliberately pure TypeScript: it touches no DOM, storage, network,
 * audio, wall clock or randomness. The local seed is a constant, every tick is
 * supplied by the caller and the replay is pre-scheduled, so two sessions
 * built from the same input are bit-for-bit identical.
 *
 * The exported interface is the whole contract t4 may use: it never reaches
 * into `GhostRecorder` / `GhostReplay` or the contract module directly.
 */

import type {
  GhostAction,
  GhostRun,
  GhostRunResult,
} from '../../share/ghost-contract';
import { DEFAULT_BOSS_CHART, type BossChart } from './boss-chart';
import {
  FIRST_TELEGRAPH_TICKS,
  type ZhenShaEvent,
  type ZhenShaSnapshot,
} from './engine';
import {
  GhostRecorder,
  GhostReplay,
  compareGhostResults,
  ghostRaceDisplay,
  type GhostComparison,
  type GhostRaceDisplay,
} from './ghost';

/**
 * Seed written into locally recorded runs.
 *
 * The rules engine has no randomness: the shared ghost contract only carries a
 * seed so one recording keeps a stable identity in links. A session therefore
 * uses this fixed value instead of reading `Math.random` or the clock.
 */
export const GHOST_LOCAL_SEED = 1;

/** Which half of the race one session drives. */
export type GhostSessionMode = 'recording' | 'replay';

/** Inputs for {@link createGhostSession}. */
export interface GhostSessionOptions {
  /**
   * A validated ghost to replay. Omit to record this local duel instead.
   * A replay always uses the run's own `firstTelegraphTicks`, never the
   * `firstTelegraphTicks` option, so both duels share one chart.
   */
  readonly run?: GhostRun;
  /**
   * The local duel's actual opening wind-up in fixed ticks, including a
   * tutorial-stretched opening. Defaults to the default chart's opening.
   * Recording only; a replay reads the value from `run`.
   */
  readonly firstTelegraphTicks?: number;
  /** Chart the ghost replay runs on. Defaults to {@link DEFAULT_BOSS_CHART}. */
  readonly chart?: BossChart;
}

/**
 * One recording or replay session, ready for the view.
 *
 * Wrong-mode calls are programming errors and throw a `RangeError` instead of
 * being silently ignored: a recording view must call {@link GhostSession.recordInput}
 * and a race view must call {@link GhostSession.advanceTicks}.
 */
export interface GhostSession {
  /** `recording` without a run, `replay` with one. */
  readonly mode: GhostSessionMode;

  /**
   * Record one input the local engine applied at `tick` (absolute fixed tick).
   *
   * Recording only. Equal ticks keep this call order. Illegal actions,
   * backwards ticks and the input limit throw the same `RangeError` as
   * {@link GhostRecorder}; this session never swallows them.
   */
  recordInput(action: GhostAction, tick: number): void;

  /**
   * Advance the replayed ghost by exactly `ticks` fixed ticks.
   *
   * Replay only. The view passes the same number of fixed ticks its local
   * `update` consumed, so both engines stay on one progress line. A finished
   * ghost stops advancing. `ticks` must be a non-negative safe integer;
   * invalid values throw a `RangeError`.
   */
  advanceTicks(ticks: number): void;

  /**
   * Current ghost snapshot, or `null` while recording (there is no ghost yet).
   */
  ghostSnapshot(): ZhenShaSnapshot | null;

  /**
   * The replayed ghost's events so far, in event order. Empty while recording.
   * This is observation only; it never feeds the local engine.
   */
  ghostEvents(): readonly ZhenShaEvent[];

  /**
   * Visibility decision for the ghost body in one live frame, or `null` while
   * recording. Delegates to {@link ghostRaceDisplay} with the current ghost
   * snapshot.
   */
  displayFor(playerSnapshot: ZhenShaSnapshot): GhostRaceDisplay | null;

  /**
   * Freeze this round's local result.
   *
   * Recording: appends `result` to the recorded inputs, validates the whole
   * recording with {@link validateGhostRun} and returns the frozen `GhostRun`.
   * The same strict errors as {@link GhostRecorder.finish} propagate; calling
   * it twice throws.
   *
   * Replay: settles the ghost replay, which verifies the reproduced
   * status/elapsedMs/perfects against the recording and throws
   * `GhostReplayError('result-mismatch')` when they disagree, then returns the
   * recorded `GhostRun`. `result` is the local round's result and is not
   * compared here; {@link GhostSession.compareLocal} owns that.
   */
  finishLocal(result: GhostRunResult): GhostRun;

  /**
   * Compare a finished local result with the ghost's recorded result, or
   * `null` while recording (there is no opponent to compare against).
   * Delegates to {@link compareGhostResults}.
   */
  compareLocal(result: GhostRunResult): GhostComparison | null;
}

const EMPTY_EVENTS: readonly ZhenShaEvent[] = Object.freeze([]);

class GhostSessionImpl implements GhostSession {
  readonly mode: GhostSessionMode;

  private readonly recorder: GhostRecorder | null;
  private readonly replay: GhostReplay | null;

  constructor(options: GhostSessionOptions) {
    const run = options.run;
    if (run !== undefined) {
      this.mode = 'replay';
      this.recorder = null;
      // GhostReplay validates the run and reads the recorded opening rhythm.
      this.replay = new GhostReplay(run, options.chart ?? DEFAULT_BOSS_CHART);
      return;
    }

    this.mode = 'recording';
    this.replay = null;
    this.recorder = new GhostRecorder(
      GHOST_LOCAL_SEED,
      options.firstTelegraphTicks ?? FIRST_TELEGRAPH_TICKS,
    );
  }

  recordInput(action: GhostAction, tick: number): void {
    const recorder = this.recorder;
    if (recorder === null) {
      throw new RangeError('幽灵会话处于回放模式，不能录制本地输入');
    }
    recorder.record(action, tick);
  }

  advanceTicks(ticks: number): void {
    const replay = this.replay;
    if (replay === null) {
      throw new RangeError('幽灵会话处于录制模式，没有可推进的回放');
    }
    if (!Number.isSafeInteger(ticks) || ticks < 0) {
      throw new RangeError('幽灵推进 tick 必须是非负整数');
    }
    for (let index = 0; index < ticks && !replay.finished; index += 1) {
      replay.step();
    }
  }

  ghostSnapshot(): ZhenShaSnapshot | null {
    return this.replay?.snapshot() ?? null;
  }

  ghostEvents(): readonly ZhenShaEvent[] {
    return this.replay?.events ?? EMPTY_EVENTS;
  }

  displayFor(playerSnapshot: ZhenShaSnapshot): GhostRaceDisplay | null {
    const ghost = this.replay?.snapshot();
    return ghost === undefined ? null : ghostRaceDisplay(playerSnapshot, ghost);
  }

  finishLocal(result: GhostRunResult): GhostRun {
    const recorder = this.recorder;
    if (recorder !== null) {
      return recorder.finish(result);
    }
    const replay = this.replay;
    if (replay === null) {
      throw new Error('幽灵会话缺少录制器或回放');
    }
    // settle() verifies status/elapsedMs/perfects against the recording and
    // throws GhostReplayError('result-mismatch') on any disagreement.
    return replay.settle().run;
  }

  compareLocal(result: GhostRunResult): GhostComparison | null {
    const ghost = this.replay?.run.result;
    return ghost === undefined ? null : compareGhostResults(result, ghost);
  }
}

/**
 * Build one recording or replay session.
 *
 * Omit `run` to record the local duel: the session starts a `GhostRecorder`
 * with {@link GHOST_LOCAL_SEED} and the supplied `firstTelegraphTicks`. Pass a
 * validated `run` to replay a ghost: the session starts a `GhostReplay` from
 * the run's own `firstTelegraphTicks` on the supplied `chart`.
 */
export function createGhostSession(
  options: GhostSessionOptions = {},
): GhostSession {
  return new GhostSessionImpl(options);
}
