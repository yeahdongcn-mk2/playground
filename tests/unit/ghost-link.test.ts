// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GHOST_ACTIONS,
  GHOST_MAX_ELAPSED_MS,
  GHOST_MAX_INPUTS,
  GHOST_MAX_TICK,
  GHOST_VALIDATION_ERROR_CODES,
  validateGhostRun,
  type GhostAction,
  type GhostRun,
} from '../../src/share/ghost-contract';
import {
  GHOST_LINK_ENCODE_ERROR_CODES,
  GHOST_LINK_ERROR_CODES,
  GHOST_LINK_GAME_ID,
  GHOST_LINK_MAX_CODE_LENGTH,
  GHOST_LINK_VERSION,
  decodeGhostLink,
  encodeGhostLink,
  ghostHref,
  ghostReplayHref,
  ghostSettlementUrl,
  tryEncodeGhostLink,
} from '../../src/share/ghost-link';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Source of this codec, read to keep the shared-codec contract pinned. */
const GHOST_LINK_SOURCE = readFileSync(
  join(ROOT, 'src', 'share', 'ghost-link.ts'),
  'utf8',
);

afterEach(() => {
  // The too-long tests stub `TextEncoder.prototype.encode`; restore it even
  // when a test fails before its own `finally` can run.
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ACTION_INDEX: Readonly<Record<GhostAction, number>> = {
  block: 0,
  charge: 1,
  strike: 2,
};

const BASE_URL =
  'https://arcade.test/playground/index.html?debug=1#/games/zhen-sha';

const WON_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 2 },
};

const LOST_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: -42,
  firstTelegraphTicks: 240,
  inputs: [
    { action: 'charge', tick: 240 },
    { action: 'strike', tick: 245 },
  ],
  result: { status: 'lost', elapsedMs: 0, perfects: 0 },
};

const EMPTY_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: 0,
  firstTelegraphTicks: 1,
  inputs: [],
  result: { status: 'lost', elapsedMs: 600_000, perfects: 0 },
};

/** Three inputs share the opening tick; replay order is recording order. */
const SAME_TICK_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: 99,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'strike', tick: 180 },
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 180 },
  ],
  result: { status: 'won', elapsedMs: 12.5, perfects: 0 },
};

/** A typical duel: one hundred inputs over roughly fourteen seconds. */
const HUNDRED_INPUT_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: 20261211,
  firstTelegraphTicks: 180,
  inputs: Array.from({ length: 100 }, (_, index) => {
    const action: GhostAction = GHOST_ACTIONS[index % GHOST_ACTIONS.length] ?? 'block';
    return { action, tick: 180 + index * 137 };
  }),
  result: { status: 'won', elapsedMs: 13_700, perfects: 33 },
};

/**
 * The contract's maximum-size legal recording: every input/tick/seed/perfect
 * limit at its maximum and `elapsedMs` at the integral top of its range. A
 * fractional legal `elapsedMs` only adds a few encoded characters, so this
 * fixture is within a handful of characters of the true worst case.
 */
const WORST_CASE_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: Number.MIN_SAFE_INTEGER,
  firstTelegraphTicks: GHOST_MAX_TICK,
  inputs: Array.from({ length: GHOST_MAX_INPUTS }, () => ({
    action: 'block' as const,
    tick: GHOST_MAX_TICK,
  })),
  result: {
    status: 'lost',
    elapsedMs: GHOST_MAX_ELAPSED_MS,
    perfects: GHOST_MAX_INPUTS,
  },
};

function codeOfText(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function codeOfBytes(bytes: readonly number[]): string {
  return Buffer.from(Uint8Array.from(bytes)).toString('base64url');
}

/**
 * Encoded bytes whose base64url code is two characters past the ceiling.
 *
 * A legal run cannot reach the ceiling, so the too-long tests stub
 * `TextEncoder.prototype.encode` with these bytes to exercise the capacity
 * branch. base64url is four characters per three bytes, so one byte past
 * three quarters of the ceiling encodes to the smallest overflow past it.
 */
function oversizedEncodedBytes(): Uint8Array<ArrayBuffer> {
  const length = Math.floor((GHOST_LINK_MAX_CODE_LENGTH * 3) / 4) + 1;
  return new Uint8Array(new ArrayBuffer(length));
}

/** The canonical wire object; error cases start from a copy of this. */
function wireOf(run: GhostRun): Record<string, unknown> {
  return {
    version: run.version,
    seed: run.seed,
    firstTelegraphTicks: run.firstTelegraphTicks,
    inputs: run.inputs.map((input) => [ACTION_INDEX[input.action], input.tick]),
    result: {
      status: run.result.status,
      elapsedMs: run.result.elapsedMs,
      perfects: run.result.perfects,
    },
  };
}

function codeOfWire(value: unknown): string {
  return codeOfText(JSON.stringify(value));
}

function decodeWire(value: unknown) {
  return decodeGhostLink(codeOfWire(value));
}

function rejectionCode(value: unknown): string {
  const decoded = decodeWire(value);
  expect(decoded.ok).toBe(false);
  return decoded.ok ? 'accepted' : decoded.code;
}

describe('ghost link constants', () => {
  it('pins the version, game and code ceiling', () => {
    expect(GHOST_LINK_VERSION).toBe(1);
    expect(GHOST_LINK_GAME_ID).toBe('zhen-sha');
    expect(GHOST_LINK_MAX_CODE_LENGTH).toBe(32768);
    // The ceiling is a decoding defence, not a recording limit: every run the
    // contract accepts must encode below it (asserted in the worst-case test).
  });

  it('lists the transport and contract rejection codes', () => {
    // The link codec owns exactly the six transport codes and then reuses the
    // contract's codes in their declared order, so a contract addition keeps
    // both lists in step.
    expect(GHOST_LINK_ERROR_CODES).toEqual([
      ...([
        'not-a-string',
        'empty',
        'too-long',
        'invalid-base64url',
        'invalid-utf8',
        'invalid-json',
      ] as const),
      ...GHOST_VALIDATION_ERROR_CODES,
    ]);
  });

  it('builds the canonical ghost href', () => {
    expect(ghostHref('abc-_123')).toBe('#/games/zhen-sha?ghost=abc-_123');
  });
});

describe('ghost link round trip', () => {
  it.each([
    ['won', WON_RUN],
    ['lost', LOST_RUN],
    ['empty', EMPTY_RUN],
    ['same tick', SAME_TICK_RUN],
    ['one hundred inputs', HUNDRED_INPUT_RUN],
  ] as const)('round-trips a %s run exactly', (_label, run) => {
    const code = encodeGhostLink(run);
    const decoded = decodeGhostLink(code);

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(decoded.run).toEqual(run);
    // The rebuilt value is exactly what the contract accepts, field by field.
    const validated = validateGhostRun(run);
    expect(validated.ok).toBe(true);
    if (!validated.ok) {
      throw new Error(validated.message);
    }
    expect(decoded.run).toEqual(validated.run);
  });

  it('is deterministic and serialises the fixed field order', () => {
    const first = encodeGhostLink(WON_RUN);
    const second = encodeGhostLink(WON_RUN);
    expect(second).toBe(first);

    const payload = JSON.parse(
      Buffer.from(first, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(Object.keys(payload)).toEqual([
      'version',
      'seed',
      'firstTelegraphTicks',
      'inputs',
      'result',
    ]);
    expect(payload.version).toBe(GHOST_LINK_VERSION);
    expect(payload.inputs).toEqual([
      [0, 180],
      [0, 180],
      [1, 560],
      [2, 570],
    ]);

    // The codec owns the alphabet: unpadded base64url only, and never a
    // one-character tail quantum.
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(first).not.toContain('=');
    expect(first.length % 4).not.toBe(1);
  });

  it('keeps the recording order of inputs that share a tick', () => {
    const decoded = decodeGhostLink(encodeGhostLink(SAME_TICK_RUN));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(decoded.run.inputs.map((input) => input.action)).toEqual([
      'strike',
      'block',
      'charge',
    ]);
    expect(decoded.run.inputs.map((input) => input.tick)).toEqual([180, 180, 180]);
  });

  it('fits a typical one-hundred-input duel inside the code ceiling', () => {
    const code = encodeGhostLink(HUNDRED_INPUT_RUN);
    expect(code.length).toBeLessThanOrEqual(GHOST_LINK_MAX_CODE_LENGTH);
    expect(decodeGhostLink(code).ok).toBe(true);
  });

  it('encodes, round-trips and links the maximum-size legal recording under the ceiling', () => {
    expect(validateGhostRun(WORST_CASE_RUN).ok).toBe(true);

    const code = encodeGhostLink(WORST_CASE_RUN);
    // The old 8192 ceiling rejected this legal run; the raised ceiling covers
    // it with headroom while staying finite.
    expect(code.length).toBeGreaterThan(8192);
    expect(code.length).toBeLessThanOrEqual(GHOST_LINK_MAX_CODE_LENGTH);

    const decoded = decodeGhostLink(code);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(decoded.run).toEqual(WORST_CASE_RUN);

    // The same legal run must also build a settlement URL whose long code
    // concatenates and decodes back, not just pass the encoder directly.
    const settlement = ghostSettlementUrl(WORST_CASE_RUN, { baseUrl: BASE_URL });
    expect(settlement.ok).toBe(true);
    if (!settlement.ok) {
      throw new Error(settlement.message);
    }
    expect(settlement.code).toBe(code);
    const hash = new URL(settlement.url).hash;
    const carried =
      new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('ghost') ?? '';
    expect(carried).toBe(code);
    expect(decodeGhostLink(carried)).toEqual({ ok: true, run: WORST_CASE_RUN });
  });

  it('drops unknown wire fields instead of replaying them', () => {
    const wire = wireOf(WON_RUN);
    const result = wire.result as Readonly<Record<string, unknown>>;
    const decoded = decodeGhostLink(
      codeOfWire({
        ...wire,
        extra: 'dropped',
        result: { ...result, extra: 'dropped' },
      }),
    );
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(Object.keys(decoded.run)).toEqual([
      'version',
      'seed',
      'firstTelegraphTicks',
      'inputs',
      'result',
    ]);
    expect(Object.keys(decoded.run.result)).toEqual([
      'status',
      'elapsedMs',
      'perfects',
    ]);
    expect(decoded.run).not.toHaveProperty('extra');
    expect(decoded.run.result).not.toHaveProperty('extra');
  });
});

describe('ghost link decode errors', () => {
  it('rejects non-string, empty and overlong codes', () => {
    expect(decodeGhostLink(42)).toEqual({
      ok: false,
      code: 'not-a-string',
      message: '幽灵链接必须是字符串',
    });
    expect(decodeGhostLink(undefined)).toMatchObject({ code: 'not-a-string' });
    expect(decodeGhostLink('')).toMatchObject({ code: 'empty' });
    expect(
      decodeGhostLink('A'.repeat(GHOST_LINK_MAX_CODE_LENGTH + 1)),
    ).toMatchObject({ code: 'too-long' });
    // The ceiling itself is accepted, so the gate is not off by one. A full
    // run of 'A' decodes to zero bytes, which is still not JSON.
    expect(
      decodeGhostLink('A'.repeat(GHOST_LINK_MAX_CODE_LENGTH)),
    ).toMatchObject({ code: 'invalid-json' });
  });

  it('rejects non-canonical base64url spellings', () => {
    // 'AB' carries non-zero unused bits and would decode to the same byte as
    // the canonical 'AA'; 'AAB' has the same problem in a three-character
    // quantum. Padding, standard-base64 characters, whitespace and a
    // one-character tail are rejected as well.
    for (const code of ['AB', 'AAB', 'A', 'abc=', 'abc+', 'abc/', ' AA']) {
      expect(decodeGhostLink(code), code).toMatchObject({
        code: 'invalid-base64url',
      });
    }
    // Both canonical spellings decode and fail at the JSON step instead.
    expect(decodeGhostLink('AA')).toMatchObject({ code: 'invalid-json' });
    expect(decodeGhostLink('AAA')).toMatchObject({ code: 'invalid-json' });
  });

  it('rejects malformed base64url, UTF-8 and JSON', () => {
    expect(decodeGhostLink('!!!!')).toMatchObject({
      code: 'invalid-base64url',
    });
    // A single 0xff byte is not valid UTF-8.
    expect(decodeGhostLink(codeOfBytes([0xff]))).toMatchObject({
      code: 'invalid-utf8',
    });
    expect(decodeGhostLink(codeOfText('{not json'))).toMatchObject({
      code: 'invalid-json',
    });
    // A byte-order mark is kept in the text so JSON.parse rejects the second
    // byte spelling of the same payload.
    expect(
      decodeGhostLink(codeOfBytes([0xef, 0xbb, 0xbf, 0x7b, 0x7d])),
    ).toMatchObject({ code: 'invalid-json' });
  });

  it('rejects payloads that are not a ghost object', () => {
    expect(decodeGhostLink(codeOfText('[]'))).toMatchObject({
      code: 'not-object',
    });
    expect(decodeGhostLink(codeOfText('null'))).toMatchObject({
      code: 'not-object',
    });
    expect(decodeGhostLink(codeOfText('42'))).toMatchObject({
      code: 'not-object',
    });
  });

  it('rejects an unknown version through the contract code', () => {
    expect(rejectionCode({ ...wireOf(WON_RUN), version: 2 })).toBe('version');
    expect(rejectionCode({ ...wireOf(WON_RUN), version: '1' })).toBe('version');
  });

  it('rejects malformed inputs and inputs that break the contract', () => {
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: {} })).toBe('inputs');
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: [[0]] })).toBe('input');
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: [[0, 1, 2]] })).toBe(
      'input',
    );
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: [[9, 100]] })).toBe(
      'action',
    );
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: [[1.5, 100]] })).toBe(
      'action',
    );
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: [[0, -1]] })).toBe(
      'tick',
    );
    expect(rejectionCode({ ...wireOf(WON_RUN), inputs: [[0, 'x']] })).toBe(
      'tick',
    );
    expect(
      rejectionCode({
        ...wireOf(WON_RUN),
        inputs: [
          [0, 200],
          [1, 100],
        ],
      }),
    ).toBe('input-order');
  });

  it('checks the input envelope before the remaining contract fields', () => {
    // The compact input pairs have to be mapped before the contract can run,
    // so a payload malformed in both places reports the input shape. The code
    // still comes from the contract's stable set.
    expect(
      rejectionCode({ version: GHOST_LINK_VERSION, seed: 1.5, inputs: {} }),
    ).toBe('inputs');
  });

  it('reports too many inputs before inspecting their shape', () => {
    expect(
      rejectionCode({
        ...wireOf(WON_RUN),
        // Minimal one-character elements keep the code under the length cap,
        // so the count limit is what rejects the payload.
        inputs: Array.from({ length: GHOST_MAX_INPUTS + 1 }, () => 0),
      }),
    ).toBe('too-many-inputs');
  });

  it('rejects malformed results with the contract field codes', () => {
    expect(rejectionCode({ ...wireOf(WON_RUN), result: null })).toBe('result');
    expect(
      rejectionCode({
        ...wireOf(WON_RUN),
        result: { status: 'draw', elapsedMs: 1, perfects: 0 },
      }),
    ).toBe('status');
    expect(
      rejectionCode({
        ...wireOf(WON_RUN),
        result: { status: 'won', elapsedMs: -1, perfects: 0 },
      }),
    ).toBe('elapsed');
    expect(
      rejectionCode({
        ...wireOf(WON_RUN),
        result: { status: 'won', elapsedMs: 1, perfects: -1 },
      }),
    ).toBe('perfects');
  });

  it('never throws for any rejection case', () => {
    const badCodes: readonly unknown[] = [
      42,
      null,
      '',
      '!!!!',
      codeOfBytes([0xff]),
      codeOfText('{'),
      'A'.repeat(GHOST_LINK_MAX_CODE_LENGTH + 1),
      codeOfWire({ version: 9 }),
    ];
    for (const code of badCodes) {
      expect(() => decodeGhostLink(code)).not.toThrow();
      expect(decodeGhostLink(code).ok).toBe(false);
    }
  });
});

describe('tryEncodeGhostLink', () => {
  it('returns the same deterministic code as encodeGhostLink for a valid run', () => {
    const encoded = tryEncodeGhostLink(WON_RUN);
    expect(encoded).toEqual({ ok: true, code: encodeGhostLink(WON_RUN) });
    expect(tryEncodeGhostLink(WON_RUN)).toEqual(encoded);
    expect(encoded.ok ? decodeGhostLink(encoded.code).ok : false).toBe(true);
  });

  it('returns a stable invalid-run failure instead of throwing', () => {
    const invalidRuns: readonly GhostRun[] = [
      { ...WON_RUN, seed: 1.5 },
      {
        ...WON_RUN,
        inputs: [
          { action: 'block', tick: 200 },
          { action: 'block', tick: 100 },
        ],
      },
      { ...WON_RUN, version: 2 } as unknown as GhostRun,
    ];

    for (const run of invalidRuns) {
      expect(() => tryEncodeGhostLink(run)).not.toThrow();
      const encoded = tryEncodeGhostLink(run);
      expect(encoded).toMatchObject({ ok: false, code: 'invalid-run' });
      expect(encoded.ok ? '' : encoded.message).toContain('无法编码幽灵链接');
    }

    expect(tryEncodeGhostLink({ ...WON_RUN, seed: 1.5 } as GhostRun)).toEqual({
      ok: false,
      code: 'invalid-run',
      message: '无法编码幽灵链接：幽灵记录的 seed 必须是安全整数',
    });
  });

  it('lists the stable encoding rejection codes', () => {
    expect(GHOST_LINK_ENCODE_ERROR_CODES).toEqual([
      'invalid-run',
      'too-long',
    ]);
  });

  it('accepts a code that is exactly at the ceiling', () => {
    // Exactly 32768 base64url characters from 24576 zero bytes; the capacity
    // check must accept the ceiling itself, not just reject past it.
    const atCeiling = new Uint8Array(
      new ArrayBuffer((GHOST_LINK_MAX_CODE_LENGTH / 4) * 3),
    );
    const encodeSpy = vi
      .spyOn(TextEncoder.prototype, 'encode')
      .mockReturnValue(atCeiling);
    try {
      const encoded = tryEncodeGhostLink(WON_RUN);
      expect(encoded.ok).toBe(true);
      if (encoded.ok) {
        expect(encoded.code).toHaveLength(GHOST_LINK_MAX_CODE_LENGTH);
      }
    } finally {
      encodeSpy.mockRestore();
    }
  });

  it('reports a stable too-long failure for a validated run past the ceiling', () => {
    // No legal run reaches the ceiling, so force the encoded bytes past it;
    // the capacity branch is the only thing that can turn this into too-long.
    const encodeSpy = vi
      .spyOn(TextEncoder.prototype, 'encode')
      .mockReturnValue(oversizedEncodedBytes());
    try {
      const expected = {
        ok: false as const,
        code: 'too-long' as const,
        message: `无法编码幽灵链接：编码后超过 ${GHOST_LINK_MAX_CODE_LENGTH} 个字符`,
      };
      expect(tryEncodeGhostLink(WON_RUN)).toEqual(expected);
      expect(() => encodeGhostLink(WON_RUN)).toThrow(expected.message);
    } finally {
      encodeSpy.mockRestore();
    }
  });
});

describe('encodeGhostLink', () => {
  it('throws TypeError for an invalid run', () => {
    expect(() =>
      encodeGhostLink({ ...WON_RUN, seed: 1.5 } as GhostRun),
    ).toThrow(TypeError);
    expect(() =>
      encodeGhostLink({
        ...WON_RUN,
        inputs: [
          { action: 'block', tick: 200 },
          { action: 'block', tick: 100 },
        ],
      }),
    ).toThrow(TypeError);
    expect(() =>
      encodeGhostLink({ ...WON_RUN, version: 2 } as unknown as GhostRun),
    ).toThrow(TypeError);
  });
});

describe('ghostSettlementUrl', () => {
  it('keeps the /playground/ page path and drops query and hash', () => {
    const code = encodeGhostLink(WON_RUN);
    const settlement = ghostSettlementUrl(WON_RUN, { baseUrl: BASE_URL });
    expect(settlement.ok).toBe(true);
    if (!settlement.ok) {
      throw new Error(settlement.message);
    }

    expect(settlement.url).toBe(
      `https://arcade.test/playground/index.html${ghostHref(code)}`,
    );
    expect(settlement.code).toBe(code);
    expect(settlement.url).not.toContain('debug=1');
    expect(new URL(settlement.url).hash).toBe(ghostHref(code));
    expect(new URL(settlement.url).pathname).toBe('/playground/index.html');
  });

  it('derives the page path from document.baseURI', () => {
    window.history.replaceState(
      {},
      '',
      '/playground/index.html?debug=1#/games/zhen-sha',
    );
    const code = encodeGhostLink(WON_RUN);
    const settlement = ghostSettlementUrl(WON_RUN, { document });
    expect(settlement.ok).toBe(true);
    if (!settlement.ok) {
      throw new Error(settlement.message);
    }

    expect(settlement.url).toBe(
      `${window.location.origin}/playground/index.html${ghostHref(code)}`,
    );

    const injected = {
      baseURI: 'https://arcade.test/playground/minimal.html?debug=1#/old',
    } as Document;
    expect(ghostSettlementUrl(WON_RUN, { document: injected })).toEqual({
      ok: true,
      url: `https://arcade.test/playground/minimal.html${ghostHref(code)}`,
      code,
    });
  });

  it('is deterministic for the same run', () => {
    const first = ghostSettlementUrl(WON_RUN, { baseUrl: BASE_URL });
    const second = ghostSettlementUrl(WON_RUN, { baseUrl: BASE_URL });
    expect(second).toEqual(first);
  });

  it('propagates a too-long encode failure unchanged', () => {
    const encodeSpy = vi
      .spyOn(TextEncoder.prototype, 'encode')
      .mockReturnValue(oversizedEncodedBytes());
    try {
      expect(ghostSettlementUrl(WON_RUN, { baseUrl: BASE_URL })).toEqual({
        ok: false,
        code: 'too-long',
        message: `无法编码幽灵链接：编码后超过 ${GHOST_LINK_MAX_CODE_LENGTH} 个字符`,
      });
    } finally {
      encodeSpy.mockRestore();
    }
  });

  it('returns a stable invalid-run failure instead of throwing', () => {
    expect(() =>
      ghostSettlementUrl({ ...WON_RUN, seed: 1.5 } as GhostRun, {
        baseUrl: BASE_URL,
      }),
    ).not.toThrow();
    expect(
      ghostSettlementUrl({ ...WON_RUN, seed: 1.5 } as GhostRun, {
        baseUrl: BASE_URL,
      }),
    ).toEqual({
      ok: false,
      code: 'invalid-run',
      message: '无法编码幽灵链接：幽灵记录的 seed 必须是安全整数',
    });
  });
});

describe('ghostReplayHref', () => {
  /** The `ghost` query value carried by one replay href. */
  function codeFromHref(href: string): string | null {
    return new URLSearchParams(href.slice(href.indexOf('?') + 1)).get('ghost');
  }

  it('builds the canonical replay href for a valid run', () => {
    const code = encodeGhostLink(WON_RUN);
    const href = ghostReplayHref(WON_RUN);

    expect(href).toBe(`#/games/${GHOST_LINK_GAME_ID}?ghost=${code}`);
    expect(href).toBe(ghostHref(code));
    expect(href?.startsWith('#/games/zhen-sha?ghost=')).toBe(true);
  });

  it.each([
    ['won', WON_RUN],
    ['lost', LOST_RUN],
    ['empty', EMPTY_RUN],
    ['same tick', SAME_TICK_RUN],
    ['one hundred inputs', HUNDRED_INPUT_RUN],
  ] as const)('decodes the %s href back to the same run', (_label, run) => {
    const href = ghostReplayHref(run);
    expect(href).not.toBeNull();

    const decoded = decodeGhostLink(codeFromHref(href ?? ''));
    expect(decoded).toEqual({ ok: true, run });
  });

  it('links the maximum-size legal recording under the code ceiling', () => {
    const href = ghostReplayHref(WORST_CASE_RUN);
    expect(href).not.toBeNull();

    const code = codeFromHref(href ?? '');
    expect(code).toBe(encodeGhostLink(WORST_CASE_RUN));
    expect(code?.length ?? Infinity).toBeLessThanOrEqual(
      GHOST_LINK_MAX_CODE_LENGTH,
    );
    expect(decodeGhostLink(code)).toEqual({ ok: true, run: WORST_CASE_RUN });
  });

  it('returns null for invalid runs instead of throwing', () => {
    const invalidRuns: readonly unknown[] = [
      null,
      undefined,
      { ...WON_RUN, seed: 1.5 },
      { ...WON_RUN, version: 2 },
      { ...WON_RUN, firstTelegraphTicks: 0 },
      {
        ...WON_RUN,
        inputs: [
          { action: 'charge', tick: 560 },
          { action: 'block', tick: 180 },
        ],
      },
      {
        ...WON_RUN,
        result: { status: 'draw', elapsedMs: 1, perfects: 0 },
      },
    ];

    for (const run of invalidRuns) {
      const label = JSON.stringify(run) ?? String(run);
      expect(() => ghostReplayHref(run as GhostRun), label).not.toThrow();
      expect(ghostReplayHref(run as GhostRun), label).toBeNull();
    }
  });

  it('returns null for a code past the ceiling instead of throwing', () => {
    // No legal run reaches the ceiling, so force the encoded bytes past it;
    // the helper must degrade the same way the result-shaped encoder does.
    const encodeSpy = vi
      .spyOn(TextEncoder.prototype, 'encode')
      .mockReturnValue(oversizedEncodedBytes());
    try {
      expect(() => ghostReplayHref(WON_RUN)).not.toThrow();
      expect(ghostReplayHref(WON_RUN)).toBeNull();
    } finally {
      encodeSpy.mockRestore();
    }
  });

  it('is deterministic and does not mutate the run', () => {
    // A deep-frozen copy catches any write to the run or its nested inputs.
    const run = JSON.parse(JSON.stringify(WON_RUN)) as GhostRun;
    for (const value of Object.values(run)) {
      if (value !== null && typeof value === 'object') {
        for (const child of Object.values(value)) {
          if (child !== null && typeof child === 'object') {
            Object.freeze(child);
          }
        }
        Object.freeze(value);
      }
    }
    Object.freeze(run);

    const first = ghostReplayHref(run);
    const second = ghostReplayHref(run);
    expect(second).toBe(first);
    expect(run).toEqual(WON_RUN);
  });

  it('does not read the clock, the DOM or the network', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network used')));
    vi.stubGlobal('fetch', fetchSpy);
    const nowSpy = vi.spyOn(Date, 'now');
    // The settlement helper needs a document; the replay helper must not.
    // Removing it proves the href is built from the run and constants alone.
    vi.stubGlobal('document', undefined);
    try {
      expect(ghostReplayHref(WON_RUN)).toBe(ghostHref(encodeGhostLink(WON_RUN)));
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(nowSpy).not.toHaveBeenCalled();
  });

  it('leaves the existing encoder, decoder, href and settlement helpers unchanged', () => {
    const code = encodeGhostLink(WON_RUN);
    const before = {
      code,
      encoded: tryEncodeGhostLink(WON_RUN),
      decoded: decodeGhostLink(code),
      href: ghostHref(code),
      settlement: ghostSettlementUrl(WON_RUN, { baseUrl: BASE_URL }),
    };

    expect(ghostReplayHref(WON_RUN)).toBe(before.href);

    expect(encodeGhostLink(WON_RUN)).toBe(before.code);
    expect(tryEncodeGhostLink(WON_RUN)).toEqual(before.encoded);
    expect(decodeGhostLink(before.code)).toEqual(before.decoded);
    expect(ghostHref(before.code)).toBe(before.href);
    expect(ghostSettlementUrl(WON_RUN, { baseUrl: BASE_URL })).toEqual(
      before.settlement,
    );
  });
});

describe('shared link codec source contract', () => {
  /** The `./link-codec` import clause, or `null` when the module is absent. */
  function sharedImportClause(): string | null {
    const match = /import\s*\{([^}]*)\}\s*from\s*'\.\/link-codec';/.exec(
      GHOST_LINK_SOURCE,
    );
    return match?.[1] ?? null;
  }

  it("imports only the two helpers from './link-codec'", () => {
    const clause = sharedImportClause();
    expect(clause, 'ghost-link.ts must import from ./link-codec').not.toBeNull();
    const names = (clause ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name.length > 0)
      .sort();
    expect(names).toEqual(['decodeLinkPayload', 'encodeLinkPayload']);
  });

  it('no longer defines a local base64url alphabet or value lookup', () => {
    expect(GHOST_LINK_SOURCE).not.toMatch(/\bBASE64URL_ALPHABET\b/);
    expect(GHOST_LINK_SOURCE).not.toMatch(
      /\bBASE64_URL_TWO_CHAR_PAD_MASK\b/,
    );
    expect(GHOST_LINK_SOURCE).not.toMatch(
      /\bBASE64_URL_THREE_CHAR_PAD_MASK\b/,
    );
    expect(GHOST_LINK_SOURCE).not.toMatch(
      /\b(?:function|const|let|var)\s+base64UrlValue\b/,
    );
  });

  it('no longer defines the local byte helpers', () => {
    expect(GHOST_LINK_SOURCE).not.toMatch(
      /\b(?:function|const|let|var)\s+bytesToBase64Url\b/,
    );
    expect(GHOST_LINK_SOURCE).not.toMatch(
      /\b(?:function|const|let|var)\s+base64UrlToBytes\b/,
    );
  });

  it('documents that the codec reuses the shared helper module', () => {
    expect(GHOST_LINK_SOURCE).toContain('src/share/link-codec.ts');
  });
});
