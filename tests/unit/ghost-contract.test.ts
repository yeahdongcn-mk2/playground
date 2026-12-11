import { describe, expect, it } from 'vitest';
import { FIRST_TELEGRAPH_TICKS } from '../../src/games/zhen-sha/engine';
import { TUTORIAL_FIRST_TELEGRAPH_TICKS } from '../../src/games/zhen-sha/tutorial';
import {
  GHOST_ACTIONS,
  GHOST_MAX_ELAPSED_MS,
  GHOST_MAX_INPUTS,
  GHOST_MAX_TICK,
  GHOST_RUN_STATUSES,
  GHOST_RUN_VERSION,
  GHOST_STANDARD_FIRST_TELEGRAPH_TICKS,
  GHOST_VALIDATION_ERROR_CODES,
  isGhostAction,
  isGhostRun,
  isGhostRunStatus,
  isStandardGhostOpening,
  validateGhostRun,
} from '../../src/share/ghost-contract';

/** A fresh, mutable valid recording every rejection case starts from. */
function validRun(): Record<string, unknown> {
  return {
    version: GHOST_RUN_VERSION,
    seed: 7,
    firstTelegraphTicks: 180,
    inputs: [
      { action: 'block', tick: 180 },
      { action: 'block', tick: 180 },
      { action: 'charge', tick: 560 },
      { action: 'strike', tick: 570 },
    ],
    result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
  };
}

/** Validate one mutation of {@link validRun} and return its rejection code. */
function rejectionCode(mutate: (copy: Record<string, unknown>) => void): string {
  const copy = validRun();
  mutate(copy);
  const validation = validateGhostRun(copy);
  expect(validation.ok).toBe(false);
  return validation.ok ? 'accepted' : validation.code;
}

describe('ghost contract constants', () => {
  it('locks the version, action set and terminal statuses', () => {
    expect(GHOST_RUN_VERSION).toBe(1);
    expect([...GHOST_ACTIONS]).toEqual(['block', 'charge', 'strike']);
    expect([...GHOST_RUN_STATUSES]).toEqual(['won', 'lost']);
    expect([...GHOST_VALIDATION_ERROR_CODES]).toContain('too-many-inputs');
  });

  it('keeps the tick and time limits on the same ten-minute clock', () => {
    expect(GHOST_MAX_TICK).toBe(72_000);
    expect(GHOST_MAX_ELAPSED_MS).toBe(600_000);
    // 120 ticks per second for ten minutes must fit inside the elapsed cap.
    expect((GHOST_MAX_TICK / 120) * 1000).toBe(GHOST_MAX_ELAPSED_MS);
  });

  it('pins the standard opening set to the engine and tutorial constants', () => {
    expect([...GHOST_STANDARD_FIRST_TELEGRAPH_TICKS]).toEqual([
      FIRST_TELEGRAPH_TICKS,
      TUTORIAL_FIRST_TELEGRAPH_TICKS,
    ]);
    expect([...GHOST_STANDARD_FIRST_TELEGRAPH_TICKS]).toEqual([180, 270]);

    for (const opening of GHOST_STANDARD_FIRST_TELEGRAPH_TICKS) {
      expect(isStandardGhostOpening(opening)).toBe(true);
    }
    expect(isStandardGhostOpening(180)).toBe(true);
    expect(isStandardGhostOpening(270)).toBe(true);
  });

  it('rejects openings a standard duel never records', () => {
    for (const value of [1, GHOST_MAX_TICK, 0, -180, 180.5, 269.5, Number.NaN]) {
      expect(isStandardGhostOpening(value)).toBe(false);
    }
    expect(isStandardGhostOpening('180')).toBe(false);
    expect(isStandardGhostOpening(null)).toBe(false);
  });

  it('guards the public action and status predicates', () => {
    for (const action of GHOST_ACTIONS) {
      expect(isGhostAction(action)).toBe(true);
    }
    expect(isGhostAction('dodge')).toBe(false);
    expect(isGhostAction(1)).toBe(false);
    for (const status of GHOST_RUN_STATUSES) {
      expect(isGhostRunStatus(status)).toBe(true);
    }
    expect(isGhostRunStatus('playing')).toBe(false);
    expect(isGhostRunStatus(null)).toBe(false);
  });
});

describe('validateGhostRun acceptance', () => {
  it('accepts and freezes a complete run, preserving same-tick order', () => {
    const validation = validateGhostRun(validRun());

    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.run).toEqual(validRun());
    expect(validation.run.inputs.map((input) => input.action)).toEqual([
      'block',
      'block',
      'charge',
      'strike',
    ]);
    expect(Object.isFrozen(validation.run)).toBe(true);
    expect(Object.isFrozen(validation.run.inputs)).toBe(true);
    expect(Object.isFrozen(validation.run.result)).toBe(true);
    expect(isGhostRun(validation.run)).toBe(true);
  });

  it('drops unknown properties instead of leaking them into the replay run', () => {
    const copy = validRun();
    copy.extra = 'ignored';
    const validation = validateGhostRun(copy);

    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.run).not.toHaveProperty('extra');
  });

  it('accepts exactly the maximum input count', () => {
    const copy = validRun();
    copy.inputs = Array.from({ length: GHOST_MAX_INPUTS }, () => ({
      action: 'block',
      tick: 0,
    }));
    copy.result = { status: 'lost', elapsedMs: 0, perfects: 0 };

    expect(validateGhostRun(copy).ok).toBe(true);
  });

  it('keeps a custom 36-tick chart inside the wire format', () => {
    const custom = validRun();
    custom.firstTelegraphTicks = 36;
    custom.inputs = [
      { action: 'block', tick: 36 },
      { action: 'charge', tick: 120 },
    ];
    custom.result = { status: 'won', elapsedMs: 1_000, perfects: 1 };

    const validation = validateGhostRun(custom);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.run.firstTelegraphTicks).toBe(36);
    // The product rule rejects it; the wire format must keep accepting it.
    expect(isStandardGhostOpening(validation.run.firstTelegraphTicks)).toBe(
      false,
    );
  });
});

describe('validateGhostRun rejection', () => {
  it('rejects non-objects and unknown versions', () => {
    expect(validateGhostRun(null).ok).toBe(false);
    expect(validateGhostRun('ghost').ok).toBe(false);
    expect(rejectionCode((copy) => (copy.version = 2))).toBe('version');
  });

  it('rejects malformed seeds and opening rhythms', () => {
    expect(rejectionCode((copy) => (copy.seed = -1.5))).toBe('seed');
    expect(rejectionCode((copy) => (copy.seed = Number.POSITIVE_INFINITY))).toBe(
      'seed',
    );
    expect(rejectionCode((copy) => (copy.firstTelegraphTicks = 0))).toBe(
      'first-telegraph',
    );
    expect(rejectionCode((copy) => (copy.firstTelegraphTicks = 180.5))).toBe(
      'first-telegraph',
    );
    expect(
      rejectionCode((copy) => (copy.firstTelegraphTicks = GHOST_MAX_TICK + 1)),
    ).toBe('first-telegraph');
  });

  it('rejects a truncated input list that still claims its old result', () => {
    expect(
      rejectionCode((copy) => {
        copy.inputs = (copy.inputs as unknown[]).slice(0, 2);
        copy.result = { status: 'won', elapsedMs: 4758.33, perfects: 4 };
      }),
    ).toBe('perfects-exceed-inputs');
    expect(rejectionCode((copy) => delete copy.result)).toBe('result');
  });

  it('rejects over-limit input lists', () => {
    expect(
      rejectionCode((copy) => {
        copy.inputs = Array.from({ length: GHOST_MAX_INPUTS + 1 }, () => ({
          action: 'block',
          tick: 0,
        }));
      }),
    ).toBe('too-many-inputs');
  });

  it('rejects illegal actions and non-finite or out-of-range ticks', () => {
    expect(
      rejectionCode((copy) => {
        (copy.inputs as Record<string, unknown>[])[0]!.action = 'dodge';
      }),
    ).toBe('action');
    expect(
      rejectionCode((copy) => {
        (copy.inputs as Record<string, unknown>[])[0]!.tick = Number.NaN;
      }),
    ).toBe('tick');
    expect(
      rejectionCode((copy) => {
        (copy.inputs as Record<string, unknown>[])[0]!.tick =
          Number.POSITIVE_INFINITY;
      }),
    ).toBe('tick');
    expect(
      rejectionCode((copy) => {
        (copy.inputs as Record<string, unknown>[])[0]!.tick = -1;
      }),
    ).toBe('tick');
    expect(
      rejectionCode((copy) => {
        (copy.inputs as Record<string, unknown>[])[0]!.tick = 0.5;
      }),
    ).toBe('tick');
    expect(
      rejectionCode((copy) => {
        (copy.inputs as Record<string, unknown>[])[0]!.tick = GHOST_MAX_TICK + 1;
      }),
    ).toBe('tick');
  });

  it('rejects inputs recorded out of tick order but allows equal ticks', () => {
    expect(
      rejectionCode((copy) => {
        copy.inputs = [
          { action: 'block', tick: 200 },
          { action: 'block', tick: 199 },
        ];
      }),
    ).toBe('input-order');

    const sameTick = validRun();
    sameTick.inputs = [
      { action: 'charge', tick: 40 },
      { action: 'strike', tick: 40 },
    ];
    sameTick.result = { status: 'lost', elapsedMs: 500, perfects: 0 };
    expect(validateGhostRun(sameTick).ok).toBe(true);
  });

  it('rejects sparse input arrays as truncated recordings', () => {
    expect(
      rejectionCode((copy) => {
        // A hole at index 0 cannot be an input; JSON cannot even express it.
        const sparse: unknown[] = [];
        sparse[1] = { action: 'block', tick: 0 };
        copy.inputs = sparse;
      }),
    ).toBe('inputs');
  });

  it('rejects non-finite, negative and over-limit result fields', () => {
    expect(rejectionCode((copy) => (copy.result = { status: 'playing' }))).toBe(
      'status',
    );
    for (const elapsedMs of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -1,
      GHOST_MAX_ELAPSED_MS + 1,
    ]) {
      expect(
        rejectionCode((copy) => {
          copy.result = { status: 'won', elapsedMs, perfects: 0 };
        }),
      ).toBe('elapsed');
    }
    for (const perfects of [Number.NaN, 0.5, -1]) {
      expect(
        rejectionCode((copy) => {
          copy.result = { status: 'won', elapsedMs: 1000, perfects };
        }),
      ).toBe('perfects');
    }
  });

  it('returns the same code and message for the same bad payload', () => {
    const first = validateGhostRun({ version: 1 });
    const second = validateGhostRun({ version: 1 });

    expect(first).toEqual(second);
    expect(first.ok).toBe(false);
    if (first.ok || second.ok) return;
    expect(first.code).toBe('seed');
    expect(first.message.length).toBeGreaterThan(0);
  });
});
