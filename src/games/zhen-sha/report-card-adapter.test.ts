import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPORT_CARD_MAX_SECONDARY_NUMBERS,
  REPORT_CARD_PLACEHOLDER,
  type ReportCard,
} from '../../share/report-card';
import { createSettlement } from './settlement';
import type { ZhenShaEvent } from './engine';
import type { ZhenShaSnapshot, ZhenShaStatus } from './engine';
import type { SettlementSlash, ZhenShaSettlement } from './settlement';
import {
  ZHEN_SHA_REPORT_CARD_ACCENT,
  ZHEN_SHA_REPORT_CARD_TITLE,
  toReportCard,
} from './report-card-adapter';

const SOURCE_PATH = join(
  resolve(dirname(fileURLToPath(import.meta.url))),
  'report-card-adapter.ts',
);

const TIME_LABEL = '2026-12-03 21:25';

/** A fixed trail; only the arc count is card-visible, geometry is irrelevant. */
const SLASHES: readonly SettlementSlash[] = [
  {
    step: 12,
    tone: 'gold',
    start: { x: 0.22, y: 0.5 },
    control: { x: 0.5, y: 0.4 },
    end: { x: 0.78, y: 0.56 },
  },
  {
    step: 24,
    tone: 'cinnabar',
    start: { x: 0.24, y: 0.52 },
    control: { x: 0.52, y: 0.42 },
    end: { x: 0.8, y: 0.58 },
  },
  {
    step: 36,
    tone: 'ash',
    start: { x: 0.26, y: 0.54 },
    control: { x: 0.54, y: 0.44 },
    end: { x: 0.82, y: 0.6 },
  },
];

/** The fixed settlement fixture every mapping test starts from. */
const FIXTURE: ZhenShaSettlement = {
  perfects: 7,
  elapsedMs: 12349,
  boss: { name: '赤面', phase: 2 },
  slashes: SLASHES,
};

const EXPECTED: ReportCard = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 7,
  secondaryNumbers: [12.3, 2, 3],
  timeLabel: TIME_LABEL,
  accent: '#f6c453',
};

function settlementWith(overrides: Record<string, unknown>): ZhenShaSettlement {
  return { ...FIXTURE, ...overrides } as unknown as ZhenShaSettlement;
}

function statusOf(value: unknown): ZhenShaStatus {
  return value as ZhenShaStatus;
}

function expectPlaceholder(card: ReportCard): void {
  expect(card).toEqual(REPORT_CARD_PLACEHOLDER);
  expect(card.gameId).toBe(REPORT_CARD_PLACEHOLDER.gameId);
  expect(card.result).toBe('ended');
}

describe('toReportCard mapping', () => {
  it('maps a complete won settlement to the shared card', () => {
    expect(toReportCard(FIXTURE, 'won', TIME_LABEL)).toEqual(EXPECTED);
  });

  it('names the game, its gold accent and the caller time label', () => {
    const card = toReportCard(FIXTURE, 'won', `  ${TIME_LABEL}  `);

    expect(card.gameId).toBe('zhen-sha');
    expect(card.gameTitle).toBe('镇煞');
    expect(card.accent).toBe('#f6c453');
    expect(card.timeLabel).toBe(TIME_LABEL);
    expect(ZHEN_SHA_REPORT_CARD_TITLE).toBe('镇煞');
    expect(ZHEN_SHA_REPORT_CARD_ACCENT).toBe('#f6c453');
  });

  it('maps lost to lost and a still-playing duel to ended', () => {
    expect(toReportCard(FIXTURE, 'lost', TIME_LABEL).result).toBe('lost');
    expect(toReportCard(FIXTURE, 'playing', TIME_LABEL).result).toBe('ended');
  });

  it('keeps at most three supporting numbers in card order', () => {
    const card = toReportCard(FIXTURE, 'won', TIME_LABEL);

    expect(card.secondaryNumbers).toHaveLength(REPORT_CARD_MAX_SECONDARY_NUMBERS);
    expect(card.secondaryNumbers).toEqual([12.3, 2, 3]);
    expect(card.primaryNumber).toBe(7);
  });

  it('rounds elapsed milliseconds to one decimal of a second', () => {
    expect(
      toReportCard(settlementWith({ elapsedMs: 0 }), 'won', TIME_LABEL)
        .secondaryNumbers[0],
    ).toBe(0);
    expect(
      toReportCard(settlementWith({ elapsedMs: 49 }), 'won', TIME_LABEL)
        .secondaryNumbers[0],
    ).toBe(0);
    expect(
      toReportCard(settlementWith({ elapsedMs: 999 }), 'won', TIME_LABEL)
        .secondaryNumbers[0],
    ).toBe(1);
    expect(
      toReportCard(settlementWith({ elapsedMs: 12349 }), 'won', TIME_LABEL)
        .secondaryNumbers[0],
    ).toBe(12.3);
  });

  it('accepts the zero and one boundaries of every count', () => {
    const card = toReportCard(
      settlementWith({
        perfects: 0,
        elapsedMs: 0,
        boss: { name: '黑煞', phase: 1 },
        slashes: [SLASHES[0]],
      }),
      'lost',
      TIME_LABEL,
    );

    expect(card.result).toBe('lost');
    expect(card.primaryNumber).toBe(0);
    expect(card.secondaryNumbers).toEqual([0, 1, 1]);
  });

  it('accepts the largest safe integer count and a long finite duration', () => {
    const card = toReportCard(
      settlementWith({ perfects: Number.MAX_SAFE_INTEGER, elapsedMs: 5_000_000 }),
      'won',
      TIME_LABEL,
    );

    expect(card.primaryNumber).toBe(Number.MAX_SAFE_INTEGER);
    expect(card.secondaryNumbers[0]).toBe(5000);
  });

  it('ignores movement in the slash geometry and extra settlement fields', () => {
    const settlement = settlementWith({
      extra: 'ignored',
      slashes: SLASHES.map((slash) => ({
        ...slash,
        start: { x: 0.1, y: 0.1 },
      })),
    });

    expect(toReportCard(settlement, 'won', TIME_LABEL)).toEqual(EXPECTED);
  });

  it('is deterministic and never reuses the value or the number array', () => {
    const first = toReportCard(FIXTURE, 'won', TIME_LABEL);
    const second = toReportCard(FIXTURE, 'won', TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the settlement it reads', () => {
    const before = structuredClone(FIXTURE);

    toReportCard(FIXTURE, 'won', TIME_LABEL);

    expect(FIXTURE).toEqual(before);
  });
});

describe('toReportCard fallbacks', () => {
  it('returns the shared placeholder for an empty slash trail', () => {
    expectPlaceholder(toReportCard(settlementWith({ slashes: [] }), 'won', TIME_LABEL));
  });

  it('returns the shared placeholder for a missing or non-array trail', () => {
    for (const slashes of [undefined, null, 'slash', 3, { length: 1 }]) {
      expectPlaceholder(toReportCard(settlementWith({ slashes }), 'won', TIME_LABEL));
    }
  });

  it('returns the shared placeholder for an unrecognised status', () => {
    for (const status of [undefined, null, '', 'win', 'lose', 'WON', 'draw', 0]) {
      expectPlaceholder(toReportCard(FIXTURE, statusOf(status), TIME_LABEL));
    }
  });

  it('returns the shared placeholder when the time label is missing or blank', () => {
    for (const timeLabel of [undefined, null, '', '   ', 42]) {
      expectPlaceholder(
        toReportCard(FIXTURE, 'won', timeLabel as unknown as string),
      );
    }
  });

  it('returns the shared placeholder for a missing or malformed settlement', () => {
    for (const settlement of [undefined, null, 'settlement', 42, [], () => FIXTURE]) {
      expectPlaceholder(
        toReportCard(settlement as unknown as ZhenShaSettlement, 'won', TIME_LABEL),
      );
    }

    const withoutBoss = { ...FIXTURE } as Record<string, unknown>;
    delete withoutBoss.boss;
    expectPlaceholder(
      toReportCard(withoutBoss as unknown as ZhenShaSettlement, 'won', TIME_LABEL),
    );
  });

  it('returns the shared placeholder for an unusable perfect count', () => {
    for (const perfects of [undefined, null, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectPlaceholder(
        toReportCard(settlementWith({ perfects }), 'won', TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder for an unusable elapsed duration', () => {
    for (const elapsedMs of [undefined, null, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectPlaceholder(
        toReportCard(settlementWith({ elapsedMs }), 'won', TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder for an unusable boss', () => {
    for (const boss of [
      undefined,
      null,
      'boss',
      { name: '', phase: 1 },
      { name: '  ', phase: 1 },
      { name: '赤面', phase: 0 },
      { name: '赤面', phase: 1.5 },
      { name: '赤面' },
    ]) {
      expectPlaceholder(toReportCard(settlementWith({ boss }), 'won', TIME_LABEL));
    }
  });

  it('hands back a fresh placeholder card on every fallback', () => {
    const first = toReportCard(settlementWith({ slashes: [] }), 'won', TIME_LABEL);
    const second = toReportCard(settlementWith({ slashes: [] }), 'won', TIME_LABEL);

    expect(first).toEqual(REPORT_CARD_PLACEHOLDER);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first.secondaryNumbers).toEqual([]);
  });
});

describe('toReportCard against a real settlement', () => {
  it('consumes the settlement created from an engine snapshot and events', () => {
    const snapshot: ZhenShaSnapshot = {
      step: 40,
      elapsedMs: 800,
      status: 'won',
      boss: { name: '赤面', phase: 2, guard: 'up' },
      attack: null,
      charging: false,
      momentum: 0,
      perfects: 2,
      hits: 0,
      score: 200,
      breakTicksLeft: 0,
      lastJudgement: null,
    };
    const events: readonly ZhenShaEvent[] = [
      { type: 'perfect', step: 10 },
      { type: 'win', step: 40 },
    ];
    const settlement = createSettlement(snapshot, events);

    expect(toReportCard(settlement, 'won', TIME_LABEL)).toEqual({
      ...EXPECTED,
      primaryNumber: 2,
      secondaryNumbers: [0.8, 2, 2],
    });
  });
});

describe('report-card adapter purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');

  it('never reads a clock or a randomness source', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
  });

  it('never names the browser globals or storage the adapter must avoid', () => {
    for (const name of ['document', 'window', 'fetch', 'localStorage']) {
      expect(source).not.toContain(name);
    }
  });

  it('only imports the shared contract and game types', () => {
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map(
      (match) => match[1],
    );
    expect(specifiers.every((specifier) => specifier?.startsWith('.'))).toBe(true);
  });
});
