import { describe, expect, it } from 'vitest';
import {
  GHOST_MAX_INPUTS,
  validateGhostRun,
  type GhostAction,
  type GhostInput,
  type GhostRun,
} from '../../share/ghost-contract';
import { DEFAULT_BOSS_CHART, type BossChart } from './boss-chart';
import { FIXED_STEP_MS, ZhenShaEngine, type ZhenShaSnapshot } from './engine';
import {
  GhostReplay,
  GhostReplayError,
  replayGhostRun,
} from './ghost';
import { GHOST_LOCAL_SEED, createGhostSession } from './ghost-session';

/**
 * Three perfect parries open the default chart's break at tick 540, and a
 * same-tick charge→strike release wins on tick 561. The equal-tick pair also
 * proves the recorder/replay keep call order instead of sorting by action.
 */
const DEFAULT_WIN_INPUTS: readonly GhostInput[] = [
  { action: 'block', tick: 180 },
  { action: 'block', tick: 360 },
  { action: 'block', tick: 540 },
  { action: 'charge', tick: 560 },
  { action: 'strike', tick: 560 },
];

/** The same win with the first-visit tutorial's stretched 270-tick opening. */
const TUTORIAL_WIN_INPUTS: readonly GhostInput[] = [
  { action: 'block', tick: 270 },
  { action: 'block', tick: 450 },
  { action: 'block', tick: 630 },
  { action: 'charge', tick: 650 },
  { action: 'strike', tick: 650 },
];

/** One normal (not perfect) parry, so the ghost scores 100 at tick 190. */
const NORMAL_PARRY_INPUTS: readonly GhostInput[] = [
  { action: 'block', tick: 190 },
];

/**
 * A small injectable chart: the opening and every later move telegraph in 300
 * ms (36 ticks), recovery is 100 ms (12 ticks), so impacts fall on 36/84/132.
 */
const SMALL_CHART: BossChart = {
  firstTelegraphMs: 300,
  recoveryMs: 100,
  bosses: [
    {
      name: '小煞',
      phases: [
        {
          id: 'small-1',
          moves: [
            {
              id: 'small-strike',
              telegraphMs: 300,
              activeMs: 100,
              parryWindowMs: 50,
              damage: 1,
            },
          ],
        },
      ],
    },
  ],
};

const SMALL_INPUTS: readonly GhostInput[] = [
  { action: 'block', tick: 36 },
  { action: 'block', tick: 84 },
  { action: 'block', tick: 132 },
  { action: 'charge', tick: 140 },
  { action: 'strike', tick: 140 },
];

interface RecordOptions {
  readonly chart?: BossChart;
  readonly firstTelegraphTicks?: number;
}

/**
 * Record a run through the session under test, with a parallel local engine
 * applying exactly the same schedule. The result is read from the engine so
 * the recording always carries the engine's real outcome.
 */
function recordRun(
  inputs: readonly GhostInput[],
  {
    chart = DEFAULT_BOSS_CHART,
    firstTelegraphTicks = 180,
  }: RecordOptions = {},
): GhostRun {
  const session = createGhostSession({ chart, firstTelegraphTicks });
  const engine = new ZhenShaEngine(chart, { firstTelegraphTicks });
  for (const input of inputs) {
    engine.input(input.action, input.tick);
    session.recordInput(input.action, input.tick);
  }
  while (engine.currentStatus === 'playing') {
    engine.step();
  }
  const snapshot = engine.snapshot();
  if (snapshot.status === 'playing') {
    throw new Error('engine did not stop after leaving playing');
  }
  return session.finishLocal({
    status: snapshot.status,
    elapsedMs: snapshot.elapsedMs,
    perfects: snapshot.perfects,
  });
}

/** A local-engine snapshot after `ticks` steps with `inputs` pre-scheduled. */
function snapshotAfter(
  ticks: number,
  inputs: readonly GhostInput[] = [],
  firstTelegraphTicks = 180,
): ZhenShaSnapshot {
  const engine = new ZhenShaEngine(undefined, { firstTelegraphTicks });
  for (const input of inputs) {
    engine.input(input.action, input.tick);
  }
  for (let step = 0; step < ticks; step += 1) {
    engine.step();
  }
  return engine.snapshot();
}

/** The local engine's terminal snapshot for the winning default schedule. */
function finishedSnapshot(): ZhenShaSnapshot {
  const engine = new ZhenShaEngine();
  for (const input of DEFAULT_WIN_INPUTS) {
    engine.input(input.action, input.tick);
  }
  while (engine.currentStatus === 'playing') {
    engine.step();
  }
  return engine.snapshot();
}

function expectResultMismatch(action: () => void): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(GhostReplayError);
    expect((error as GhostReplayError).code).toBe('result-mismatch');
    return;
  }
  throw new Error('expected a result-mismatch GhostReplayError');
}

describe('ghost session recording', () => {
  it('round-trips ordered inputs, keeps equal-tick order and validates the run', () => {
    const session = createGhostSession({ firstTelegraphTicks: 270 });
    const engine = new ZhenShaEngine(undefined, { firstTelegraphTicks: 270 });
    for (const input of TUTORIAL_WIN_INPUTS) {
      engine.input(input.action, input.tick);
      session.recordInput(input.action, input.tick);
    }
    while (engine.currentStatus === 'playing') {
      engine.step();
    }
    const snapshot = engine.snapshot();
    expect(snapshot.status).toBe('won');

    const run = session.finishLocal({
      status: 'won',
      elapsedMs: snapshot.elapsedMs,
      perfects: snapshot.perfects,
    });

    expect(run.seed).toBe(GHOST_LOCAL_SEED);
    expect(run.firstTelegraphTicks).toBe(270);
    // CHARGE→STRIKE stayed on tick 650 in call order; sorting would break it.
    expect(run.inputs).toEqual(TUTORIAL_WIN_INPUTS);
    expect(run.result).toEqual({
      status: 'won',
      elapsedMs: snapshot.elapsedMs,
      perfects: 3,
    });
    expect(validateGhostRun(run).ok).toBe(true);

    expect(() => session.recordInput('block', 700)).toThrow(RangeError);
    expect(() =>
      session.finishLocal({ status: 'lost', elapsedMs: 0, perfects: 0 }),
    ).toThrow(RangeError);
  });

  it('propagates the recorder strict input errors instead of swallowing them', () => {
    const session = createGhostSession();
    session.recordInput('block', 10);

    expect(() => session.recordInput('block', 9)).toThrow(RangeError);
    expect(() =>
      session.recordInput('dodge' as unknown as GhostAction, 11),
    ).toThrow(RangeError);
    expect(() => session.recordInput('block', Number.NaN)).toThrow(RangeError);
    expect(() => session.recordInput('block', -1)).toThrow(RangeError);
    expect(() => session.recordInput('block', 1.5)).toThrow(RangeError);
  });

  it('stops recording at the contract input limit', () => {
    const session = createGhostSession();
    for (let index = 0; index < GHOST_MAX_INPUTS; index += 1) {
      session.recordInput('block', 0);
    }
    expect(() => session.recordInput('block', 0)).toThrow(RangeError);
  });

  it('has no ghost to advance or display while recording', () => {
    const session = createGhostSession();
    expect(session.mode).toBe('recording');
    expect(session.ghostSnapshot()).toBeNull();
    expect(session.ghostEvents()).toEqual([]);
    expect(session.displayFor(snapshotAfter(100))).toBeNull();
    expect(
      session.compareLocal({ status: 'won', elapsedMs: 1000, perfects: 1 }),
    ).toBeNull();
    expect(() => session.advanceTicks(1)).toThrow(RangeError);
  });
});

describe('ghost session replay', () => {
  it('advances in lockstep with a replayed ghost and the local engine', () => {
    const run = recordRun(DEFAULT_WIN_INPUTS);
    const session = createGhostSession({ run });
    const reference = new GhostReplay(run);
    const player = new ZhenShaEngine(undefined, {
      firstTelegraphTicks: run.firstTelegraphTicks,
    });
    for (const input of run.inputs) {
      player.input(input.action, input.tick);
    }

    let steps = 0;
    let playerEvents = 0;
    while (!reference.finished) {
      session.advanceTicks(1);
      reference.step();
      player.step();
      steps += 1;
      playerEvents += player.drainEvents().length;

      // The session ghost, the direct GhostReplay and the local engine all
      // see the same tick, score, event count and elapsed time.
      expect(session.ghostSnapshot()).toEqual(reference.snapshot());
      expect(session.ghostSnapshot()).toEqual(player.snapshot());
      expect(session.ghostEvents()).toEqual(reference.events);
      expect(session.ghostEvents().length).toBe(playerEvents);
      expect(session.ghostSnapshot()?.elapsedMs).toBeCloseTo(
        steps * FIXED_STEP_MS,
        10,
      );
    }

    const replayed = replayGhostRun(run);
    expect(session.ghostSnapshot()).toEqual(replayed.snapshot);
    expect(session.ghostEvents()).toEqual(replayed.events);
    expect(session.ghostSnapshot()?.elapsedMs).toBe(run.result.elapsedMs);
    expect(session.finishLocal(run.result)).toEqual(run);
  });

  it('jumps several ticks at once and stops after the ghost finishes', () => {
    const run = recordRun(DEFAULT_WIN_INPUTS);
    const session = createGhostSession({ run });

    session.advanceTicks(3);
    const oneByOne = createGhostSession({ run });
    oneByOne.advanceTicks(1);
    oneByOne.advanceTicks(2);
    expect(session.ghostSnapshot()).toEqual(oneByOne.ghostSnapshot());

    session.advanceTicks(0);
    session.advanceTicks(10_000);
    expect(session.ghostSnapshot()?.status).toBe('won');
    const finishedStep = session.ghostSnapshot()?.step;
    session.advanceTicks(5);
    expect(session.ghostSnapshot()?.step).toBe(finishedStep);
  });

  it('rejects invalid or wrong-mode calls', () => {
    const run = recordRun(DEFAULT_WIN_INPUTS);
    const session = createGhostSession({ run });
    expect(session.mode).toBe('replay');

    expect(() => session.advanceTicks(-1)).toThrow(RangeError);
    expect(() => session.advanceTicks(1.5)).toThrow(RangeError);
    expect(() => session.advanceTicks(Number.NaN)).toThrow(RangeError);
    expect(() => session.recordInput('block', 0)).toThrow(RangeError);
  });

  it('uses the recorded opening rhythm even when the option disagrees', () => {
    const run = recordRun(TUTORIAL_WIN_INPUTS, { firstTelegraphTicks: 270 });
    expect(run.firstTelegraphTicks).toBe(270);

    // The 180-tick option must lose to the run's 270-tick recorded opening.
    const session = createGhostSession({ run, firstTelegraphTicks: 180 });
    expect(session.finishLocal(run.result)).toEqual(run);
  });

  it('uses the injected chart and rejects a chart that cannot reproduce the run', () => {
    const run = recordRun(SMALL_INPUTS, {
      chart: SMALL_CHART,
      firstTelegraphTicks: 36,
    });
    expect(run.result.status).toBe('won');

    const session = createGhostSession({
      run,
      chart: SMALL_CHART,
      firstTelegraphTicks: 180,
    });
    expect(session.finishLocal(run.result)).toEqual(run);

    const wrongChart = createGhostSession({ run });
    expectResultMismatch(() => wrongChart.finishLocal(run.result));
  });

  it('throws result-mismatch instead of returning a plausible-looking run', () => {
    const run = recordRun(DEFAULT_WIN_INPUTS);
    const tampered: GhostRun = {
      ...run,
      result: { ...run.result, elapsedMs: run.result.elapsedMs + 1000 },
    };

    const session = createGhostSession({ run: tampered });
    expectResultMismatch(() => session.finishLocal(run.result));
  });

  it('is deterministic across two constructions of the same input', () => {
    const first = recordRun(DEFAULT_WIN_INPUTS);
    const second = recordRun(DEFAULT_WIN_INPUTS);
    expect(first).toEqual(second);

    const sessionA = createGhostSession({ run: first });
    const sessionB = createGhostSession({ run: second });
    sessionA.advanceTicks(300);
    sessionB.advanceTicks(300);
    expect(sessionA.ghostSnapshot()).toEqual(sessionB.ghostSnapshot());
    expect(sessionA.ghostEvents()).toEqual(sessionB.ghostEvents());

    sessionA.advanceTicks(10_000);
    sessionB.advanceTicks(10_000);
    expect(sessionA.ghostSnapshot()).toEqual(sessionB.ghostSnapshot());
    expect(sessionA.finishLocal(first.result)).toEqual(
      sessionB.finishLocal(second.result),
    );
  });
});

describe('ghost session race display', () => {
  it('drives all five race states from session snapshots', () => {
    const winning = createGhostSession({
      run: recordRun(DEFAULT_WIN_INPUTS),
    });

    // level: same tick, both still on zero score.
    winning.advanceTicks(100);
    expect(winning.displayFor(snapshotAfter(100))).toEqual({
      state: 'level',
      visible: true,
      opacity: 1,
    });

    // ghost-ahead: the ghost's tick-180 perfect leads the plain player.
    winning.advanceTicks(100);
    expect(winning.displayFor(snapshotAfter(200))).toEqual({
      state: 'ghost-ahead',
      visible: true,
      opacity: 1,
    });

    // ghost-overtaken: the player's perfect (300) passes the ghost's normal
    // parry (100) while both are still playing.
    const normalParry = createGhostSession({
      run: recordRun(NORMAL_PARRY_INPUTS),
    });
    normalParry.advanceTicks(200);
    expect(normalParry.ghostSnapshot()?.score).toBe(100);
    expect(
      normalParry.displayFor(
        snapshotAfter(200, [{ action: 'block', tick: 180 }]),
      ),
    ).toEqual({
      state: 'ghost-overtaken',
      visible: false,
      opacity: 0,
    });

    // ghost-finished: the ghost won while the player is still duelling.
    winning.advanceTicks(10_000);
    expect(winning.ghostSnapshot()?.status).toBe('won');
    expect(winning.displayFor(snapshotAfter(100))).toEqual({
      state: 'ghost-finished',
      visible: true,
      opacity: 1,
    });

    // player-finished: a terminal player snapshot always wins the decision.
    expect(winning.displayFor(finishedSnapshot())).toEqual({
      state: 'player-finished',
      visible: false,
      opacity: 0,
    });
  });
});

describe('ghost session comparison', () => {
  it('compares faster, slower and tied results with the stable copy', () => {
    const run = recordRun(DEFAULT_WIN_INPUTS);
    const session = createGhostSession({ run });
    const ghostElapsed = run.result.elapsedMs;
    expect(session.finishLocal(run.result)).toEqual(run);

    expect(
      session.compareLocal({
        status: 'won',
        elapsedMs: ghostElapsed - 3200,
        perfects: 3,
      }),
    ).toEqual({
      outcome: 'faster',
      differenceMs: 3200,
      label: '你比他快 3.2 秒',
    });

    expect(
      session.compareLocal({
        status: 'won',
        elapsedMs: ghostElapsed + 3200,
        perfects: 3,
      }),
    ).toEqual({
      outcome: 'slower',
      differenceMs: 3200,
      label: '慢 3.2 秒',
    });

    expect(
      session.compareLocal({
        status: 'won',
        elapsedMs: ghostElapsed,
        perfects: 3,
      }),
    ).toEqual({ outcome: 'tie', differenceMs: 0, label: '并列' });
  });

  it('reports who fell first in both directions', () => {
    const lostRun = recordRun([]);
    const lostGhost = createGhostSession({ run: lostRun });
    expect(lostRun.result.status).toBe('lost');
    expect(lostGhost.finishLocal(lostRun.result)).toEqual(lostRun);

    expect(
      lostGhost.compareLocal({
        status: 'won',
        elapsedMs: 20_000,
        perfects: 3,
      }),
    ).toEqual({
      outcome: 'ghost-down',
      differenceMs: null,
      label: '他先倒下',
    });

    expect(
      lostGhost.compareLocal({
        status: 'lost',
        elapsedMs: 1200,
        perfects: 1,
      }),
    ).toEqual({
      outcome: 'player-down',
      differenceMs: null,
      label: '你先倒下',
    });
  });

  it('returns null while recording', () => {
    const session = createGhostSession();
    expect(
      session.compareLocal({ status: 'won', elapsedMs: 10_000, perfects: 3 }),
    ).toBeNull();
  });
});
