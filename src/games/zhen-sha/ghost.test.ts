import { describe, expect, it } from 'vitest';
import {
  GHOST_MAX_INPUTS,
  GHOST_RUN_VERSION,
  type GhostAction,
  type GhostInput,
  type GhostRun,
  type GhostRunResult,
} from '../../share/ghost-contract';
import {
  GhostRecorder,
  GhostReplay,
  GhostReplayError,
  GHOST_COMPARISON_OUTCOMES,
  GHOST_FALLEN_COPY,
  GHOST_RACE_STATES,
  GHOST_TIE_COPY,
  compareGhostResults,
  formatGhostDelta,
  ghostRaceDisplay,
  replayGhostRun,
} from './ghost';
import { FIXED_STEP_MS, TICKS_PER_SECOND, ZhenShaEngine, type ZhenShaSnapshot } from './engine';

/**
 * A perfect-perfect-perfect opening then a finisher: the default chart's
 * opening impact is tick 180 and each later impact is one telegraph plus one
 * recovery later (108 + 72 ticks). The third perfect opens a 240-tick break,
 * and the finisher is scheduled inside it.
 */
const WINNING_INPUTS: readonly GhostInput[] = [
  { action: 'block', tick: 180 },
  { action: 'block', tick: 360 },
  { action: 'block', tick: 540 },
  { action: 'charge', tick: 560 },
  { action: 'strike', tick: 570 },
];

/** Record one run the same way the view will: schedule each input, then step. */
function recordRun(
  seed: number,
  firstTelegraphTicks: number,
  inputs: readonly GhostInput[],
): GhostRun {
  const engine = new ZhenShaEngine(undefined, { firstTelegraphTicks });
  const recorder = new GhostRecorder(seed, firstTelegraphTicks);
  for (const input of inputs) {
    engine.input(input.action, input.tick);
    recorder.record(input.action, input.tick);
  }
  while (engine.currentStatus === 'playing') {
    engine.step();
  }
  const snapshot = engine.snapshot();
  if (snapshot.status === 'playing') {
    throw new Error('engine did not stop after leaving playing');
  }
  return recorder.finish({
    status: snapshot.status,
    elapsedMs: snapshot.elapsedMs,
    perfects: snapshot.perfects,
  });
}

/** Snapshot after `ticks` fixed steps with `inputs` pre-scheduled. */
function snapshotAfter(
  ticks: number,
  inputs: readonly GhostInput[] = [],
): ZhenShaSnapshot {
  const engine = new ZhenShaEngine();
  for (const input of inputs) {
    engine.input(input.action, input.tick);
  }
  for (let step = 0; step < ticks; step += 1) {
    engine.step();
  }
  return engine.snapshot();
}

/** The snapshot of a duel that reaches the default chart's victory. */
function winningSnapshot(): ZhenShaSnapshot {
  const engine = new ZhenShaEngine();
  for (const input of WINNING_INPUTS) {
    engine.input(input.action, input.tick);
  }
  while (engine.currentStatus === 'playing') {
    engine.step();
  }
  return engine.snapshot();
}

function wonResult(elapsedMs: number): GhostRunResult {
  return { status: 'won', elapsedMs, perfects: 3 };
}

function lostResult(elapsedMs: number): GhostRunResult {
  return { status: 'lost', elapsedMs, perfects: 1 };
}

describe('ghost recorder and replay', () => {
  it('replays one run twice with identical status, time, perfects, boss and events', () => {
    // The duplicate charge on tick 560 proves equal-tick inputs keep recorded
    // order through the pre-scheduled replay.
    const run = recordRun(7, 180, [
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 560 },
      { action: 'charge', tick: 560 },
      { action: 'strike', tick: 570 },
    ]);

    expect(run.result.status).toBe('won');
    expect(run.result.perfects).toBe(3);

    const first = replayGhostRun(run);
    const second = replayGhostRun(run);

    expect(first.snapshot.status).toBe('won');
    expect(first.snapshot.status).toBe(second.snapshot.status);
    expect(first.snapshot.elapsedMs).toBe(second.snapshot.elapsedMs);
    expect(first.snapshot.perfects).toBe(second.snapshot.perfects);
    expect(first.snapshot.boss).toEqual(second.snapshot.boss);
    expect(first.events).toEqual(second.events);
    expect(first.events.map((event) => event.type)).toContain('win');

    // The recorder and the replayer agree on the frozen result.
    expect(run.result).toEqual({
      status: first.snapshot.status,
      elapsedMs: first.snapshot.elapsedMs,
      perfects: first.snapshot.perfects,
    });
  });

  it('replays equal-tick inputs in recorded order, not sorted by action', () => {
    const base: GhostRun = {
      version: GHOST_RUN_VERSION,
      seed: 1,
      firstTelegraphTicks: 180,
      inputs: [
        { action: 'charge', tick: 0 },
        { action: 'strike', tick: 0 },
      ],
      result: { status: 'lost', elapsedMs: 0, perfects: 0 },
    };

    const chargeThenStrike = new GhostReplay(base);
    chargeThenStrike.step();
    expect(chargeThenStrike.events.map((event) => event.type)).toEqual([
      'strike',
    ]);

    const strikeThenCharge = new GhostReplay({
      ...base,
      inputs: [
        { action: 'strike', tick: 0 },
        { action: 'charge', tick: 0 },
      ],
    });
    strikeThenCharge.step();
    expect(strikeThenCharge.events).toEqual([]);
  });

  it('uses the recorded opening rhythm so both duels share one chart', () => {
    const tutorialFirstTelegraphTicks = 270;
    const tutorialInputs: readonly GhostInput[] = [
      { action: 'block', tick: 270 },
      { action: 'block', tick: 450 },
      { action: 'block', tick: 630 },
      { action: 'charge', tick: 650 },
      { action: 'strike', tick: 660 },
    ];
    const run = recordRun(3, tutorialFirstTelegraphTicks, tutorialInputs);

    expect(run.firstTelegraphTicks).toBe(tutorialFirstTelegraphTicks);
    const replayed = replayGhostRun(run);
    expect(replayed.snapshot.status).toBe('won');
    expect(replayed.snapshot.perfects).toBe(3);

    // Replaying the same inputs on the default 180-tick opening cannot score
    // the same result, proving the recorded rhythm is what the replay uses.
    expect(() =>
      replayGhostRun({ ...run, firstTelegraphTicks: 180 }),
    ).toThrow(GhostReplayError);
  });

  it('steps one fixed tick at a time until the recorded finish', () => {
    const run = recordRun(5, 180, WINNING_INPUTS);
    const replay = new GhostReplay(run);
    let steps = 0;
    while (!replay.finished) {
      replay.step();
      steps += 1;
    }

    expect(steps).toBe(Math.round(run.result.elapsedMs / FIXED_STEP_MS));
    expect(replay.events.some((event) => event.type === 'win')).toBe(true);
    const settled = replay.settle();
    expect(settled.snapshot.status).toBe('won');
    expect(settled.events).toEqual(replay.events);

    const finishedStep = replay.snapshot().step;
    replay.step();
    expect(replay.snapshot().step).toBe(finishedStep);
  });

  it('rejects a run whose recorded result the inputs do not reproduce', () => {
    const run = recordRun(9, 180, WINNING_INPUTS);
    const tampered: GhostRun = {
      ...run,
      result: { ...run.result, elapsedMs: run.result.elapsedMs + 1000 },
    };

    try {
      replayGhostRun(tampered);
      throw new Error('replay should have rejected a mismatched result');
    } catch (error) {
      expect(error).toBeInstanceOf(GhostReplayError);
      expect((error as GhostReplayError).code).toBe('result-mismatch');
    }
  });

  it('rejects an invalid run before creating the second engine', () => {
    const run = recordRun(11, 180, WINNING_INPUTS);
    const invalid = { ...run, version: 2 } as unknown as GhostRun;

    try {
      new GhostReplay(invalid);
      throw new Error('replay should have rejected an invalid run');
    } catch (error) {
      expect(error).toBeInstanceOf(GhostReplayError);
      expect((error as GhostReplayError).code).toBe('invalid-run');
    }
  });

  it('records inputs strictly and freezes once the result is supplied', () => {
    const recorder = new GhostRecorder(1, 180);
    recorder.record('block', 10);

    expect(() => recorder.record('block', 9)).toThrow(RangeError);
    expect(() =>
      recorder.record('dodge' as unknown as GhostAction, 11),
    ).toThrow(RangeError);
    expect(() => recorder.record('block', Number.NaN)).toThrow(RangeError);
    expect(() => recorder.record('block', -1)).toThrow(RangeError);

    const run = recorder.finish({ status: 'lost', elapsedMs: 100, perfects: 0 });
    expect(run.inputs).toEqual([{ action: 'block', tick: 10 }]);
    expect(() => recorder.record('block', 12)).toThrow(RangeError);
    expect(() =>
      recorder.finish({ status: 'lost', elapsedMs: 100, perfects: 0 }),
    ).toThrow(RangeError);
  });

  it('stops recording at the input limit', () => {
    const recorder = new GhostRecorder(1, 180);
    for (let index = 0; index < GHOST_MAX_INPUTS; index += 1) {
      recorder.record('block', 0);
    }
    expect(() => recorder.record('block', 0)).toThrow(RangeError);
  });
});

describe('ghost race display', () => {
  it('lists every live state and its visibility', () => {
    expect([...GHOST_RACE_STATES]).toEqual([
      'level',
      'ghost-ahead',
      'ghost-overtaken',
      'ghost-finished',
      'player-finished',
    ]);
  });

  it('shows the ghost while it is ahead and fades it once overtaken', () => {
    const perfectBlock: readonly GhostInput[] = [{ action: 'block', tick: 180 }];
    const plain = snapshotAfter(200);
    const scoring = snapshotAfter(200, perfectBlock);

    expect(ghostRaceDisplay(plain, scoring)).toEqual({
      state: 'ghost-ahead',
      visible: true,
      opacity: 1,
    });
    expect(ghostRaceDisplay(scoring, plain)).toEqual({
      state: 'ghost-overtaken',
      visible: false,
      opacity: 0,
    });
    expect(ghostRaceDisplay(plain, snapshotAfter(200))).toEqual({
      state: 'level',
      visible: true,
      opacity: 1,
    });
  });

  it('keeps a finished ghost on its final state and hides one the player passed', () => {
    const ghostWon = winningSnapshot();
    const playerStillPlaying = snapshotAfter(100);

    expect(ghostRaceDisplay(playerStillPlaying, ghostWon)).toEqual({
      state: 'ghost-finished',
      visible: true,
      opacity: 1,
    });
    expect(ghostRaceDisplay(ghostWon, playerStillPlaying)).toEqual({
      state: 'player-finished',
      visible: false,
      opacity: 0,
    });
  });
});

describe('ghost result comparison', () => {
  it('produces the stable faster, slower and tied copy', () => {
    expect(compareGhostResults(wonResult(20_000), wonResult(23_200))).toEqual({
      outcome: 'faster',
      differenceMs: 3200,
      label: '你比他快 3.2 秒',
    });
    expect(compareGhostResults(wonResult(23_200), wonResult(20_000))).toEqual({
      outcome: 'slower',
      differenceMs: 3200,
      label: '慢 3.2 秒',
    });
    expect(compareGhostResults(wonResult(20_000), wonResult(20_000))).toEqual(
      {
        outcome: 'tie',
        differenceMs: 0,
        label: GHOST_TIE_COPY,
      },
    );
    expect(GHOST_TIE_COPY).toBe('并列');
  });

  it('reports who fell first with the stable copy', () => {
    expect(compareGhostResults(wonResult(20_000), lostResult(12_000))).toEqual({
      outcome: 'ghost-down',
      differenceMs: null,
      label: GHOST_FALLEN_COPY['ghost-down'],
    });
    expect(GHOST_FALLEN_COPY['ghost-down']).toBe('他先倒下');

    expect(compareGhostResults(lostResult(12_000), wonResult(20_000))).toEqual(
      {
        outcome: 'slower',
        differenceMs: 8000,
        label: '慢 8.0 秒',
      },
    );
    expect(compareGhostResults(lostResult(15_000), lostResult(12_000))).toEqual(
      {
        outcome: 'ghost-down',
        differenceMs: null,
        label: '他先倒下',
      },
    );
    expect(compareGhostResults(lostResult(12_000), lostResult(15_000))).toEqual(
      {
        outcome: 'player-down',
        differenceMs: null,
        label: '你先倒下',
      },
    );
  });

  it('rounds to the one-decimal copy without NaN or negative zero', () => {
    expect([...GHOST_COMPARISON_OUTCOMES]).toEqual([
      'faster',
      'slower',
      'tie',
      'ghost-down',
      'player-down',
    ]);
    expect(formatGhostDelta(3200)).toBe('3.2');
    expect(formatGhostDelta(-0)).toBe('0.0');
    expect(formatGhostDelta(Number.NaN)).toBe('0.0');

    // A 40 ms difference is below the shown resolution, so it reads as a tie
    // instead of "快 0.0 秒".
    expect(compareGhostResults(wonResult(20_000), wonResult(20_040))).toEqual({
      outcome: 'tie',
      differenceMs: 0,
      label: '并列',
    });

    const tied = compareGhostResults(wonResult(10_000), wonResult(10_000));
    expect(Object.is(tied.differenceMs, -0)).toBe(false);
    const nonFinite = compareGhostResults(
      { status: 'won', elapsedMs: Number.NaN, perfects: 0 },
      wonResult(10_000),
    );
    expect(nonFinite.label).not.toContain('NaN');
    expect(Number.isNaN(nonFinite.differenceMs ?? 0)).toBe(false);
  });

  it('keeps the tick and time limits on the same clock', () => {
    // The recorder/replayer share the engine's 120 Hz fixed tick.
    expect(TICKS_PER_SECOND).toBe(120);
    expect(FIXED_STEP_MS).toBeCloseTo(1000 / 120, 10);
  });
});
