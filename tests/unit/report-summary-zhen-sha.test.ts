import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPORT_SUMMARY_PLACEHOLDER,
  type ReportSummary,
} from '../../src/share/report-summary';
import {
  toReportCard,
  ZHEN_SHA_REPORT_CARD_ACCENT,
  ZHEN_SHA_REPORT_CARD_TITLE,
} from '../../src/games/zhen-sha/report-card-adapter';
import {
  toReportSummary,
  type ZhenShaReportState,
} from '../../src/games/zhen-sha/report';
import type {
  SettlementSlash,
  ZhenShaSettlement,
} from '../../src/games/zhen-sha/settlement';

const SOURCE_PATH = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'),
  'src',
  'games',
  'zhen-sha',
  'report.ts',
);

const TIME_LABEL = '2026-12-03 21:25';

/** A fixed trail; only the arc count is summary-visible, geometry is irrelevant. */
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

/** The fixed settlement every mapping test starts from. */
const SETTLEMENT: ZhenShaSettlement = {
  perfects: 7,
  elapsedMs: 12349,
  boss: { name: '赤面', phase: 2 },
  slashes: SLASHES,
};

const WON_STATE: ZhenShaReportState = {
  settlement: SETTLEMENT,
  status: 'won',
};

const LOST_STATE: ZhenShaReportState = {
  settlement: SETTLEMENT,
  status: 'lost',
};

const PLAYING_STATE: ZhenShaReportState = {
  settlement: SETTLEMENT,
  status: 'playing',
};

const EXPECTED_WON: ReportSummary = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 7,
  secondaryNumbers: [12.3, 2, 3],
  timeLabel: TIME_LABEL,
  accent: '#f6c453',
};

const EXPECTED_LOST: ReportSummary = {
  ...EXPECTED_WON,
  result: 'lost',
};

const EXPECTED_PLAYING: ReportSummary = {
  ...EXPECTED_WON,
  result: 'ended',
};

function stateWith(
  overrides: Record<string, unknown>,
): ZhenShaReportState {
  return {
    settlement: SETTLEMENT,
    status: 'won',
    ...overrides,
  } as unknown as ZhenShaReportState;
}

function settlementWith(
  overrides: Record<string, unknown>,
): ZhenShaSettlement {
  return { ...SETTLEMENT, ...overrides } as unknown as ZhenShaSettlement;
}

function expectPlaceholder(summary: ReportSummary): void {
  expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  expect(summary.gameId).toBe('unknown');
  expect(summary.result).toBe('ended');
}

describe('toReportSummary mapping', () => {
  it('maps a won duel to the complete shared summary', () => {
    expect(toReportSummary(WON_STATE, TIME_LABEL)).toEqual(EXPECTED_WON);
  });

  it('names the game, its title, gold accent and caller time label', () => {
    const summary = toReportSummary(WON_STATE, TIME_LABEL);

    expect(summary.gameId).toBe('zhen-sha');
    expect(summary.gameTitle).toBe('镇煞');
    expect(summary.accent).toBe('#f6c453');
    expect(summary.timeLabel).toBe(TIME_LABEL);
    expect(ZHEN_SHA_REPORT_CARD_TITLE).toBe('镇煞');
    expect(ZHEN_SHA_REPORT_CARD_ACCENT).toBe('#f6c453');
  });

  it('keeps the perfect-parry count as the headline number', () => {
    expect(toReportSummary(WON_STATE, TIME_LABEL).primaryNumber).toBe(7);
    expect(
      toReportSummary(
        stateWith({ settlement: settlementWith({ perfects: 0 }) }),
        TIME_LABEL,
      ).primaryNumber,
    ).toBe(0);
  });

  it('maps the supporting numbers to elapsed seconds, boss phase and slash count', () => {
    expect(toReportSummary(WON_STATE, TIME_LABEL).secondaryNumbers).toEqual([
      12.3, 2, 3,
    ]);
  });

  it('maps a lost duel to lost with the same numbers', () => {
    expect(toReportSummary(LOST_STATE, TIME_LABEL)).toEqual(EXPECTED_LOST);
  });

  it('maps a still-playing duel to ended', () => {
    expect(toReportSummary(PLAYING_STATE, TIME_LABEL)).toEqual(
      EXPECTED_PLAYING,
    );
  });

  it('rounds a zero elapsed duration to positive zero', () => {
    const summary = toReportSummary(
      stateWith({
        settlement: settlementWith({ elapsedMs: 0, perfects: 0 }),
      }),
      TIME_LABEL,
    );

    expect(summary.secondaryNumbers[0]).toBe(0);
    expect(Object.is(summary.secondaryNumbers[0], -0)).toBe(false);
  });

  it('reuses the card adapter mapping instead of projecting fields itself', () => {
    expect(toReportSummary(WON_STATE, TIME_LABEL)).toEqual(
      toReportCard(SETTLEMENT, 'won', TIME_LABEL),
    );
    expect(toReportSummary(LOST_STATE, TIME_LABEL)).toEqual(
      toReportCard(SETTLEMENT, 'lost', TIME_LABEL),
    );
    expect(toReportSummary(PLAYING_STATE, TIME_LABEL)).toEqual(
      toReportCard(SETTLEMENT, 'playing', TIME_LABEL),
    );
  });

  it('is deterministic and never reuses the summary or its number array', () => {
    const first = toReportSummary(WON_STATE, TIME_LABEL);
    const second = toReportSummary(WON_STATE, TIME_LABEL);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
  });

  it('does not mutate the final state it reads', () => {
    const before = structuredClone(WON_STATE);

    toReportSummary(WON_STATE, TIME_LABEL);

    expect(WON_STATE).toEqual(before);
  });
});

describe('toReportSummary fallbacks', () => {
  it('returns the shared placeholder for a missing or non-object final state', () => {
    for (const finalState of [
      undefined,
      null,
      0,
      'state',
      [],
      () => WON_STATE,
    ]) {
      expectPlaceholder(
        toReportSummary(
          finalState as unknown as ZhenShaReportState,
          TIME_LABEL,
        ),
      );
    }
  });

  it('returns the shared placeholder when the settlement is missing or malformed', () => {
    for (const settlement of [
      undefined,
      null,
      'settlement',
      {},
      settlementWith({ perfects: -1 }),
      settlementWith({ elapsedMs: Number.NaN }),
      settlementWith({ boss: { name: '', phase: 2 } }),
      settlementWith({ boss: { name: '赤面', phase: 0 } }),
      settlementWith({ slashes: [] }),
    ]) {
      expectPlaceholder(
        toReportSummary(stateWith({ settlement }), TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder for an unknown or missing status', () => {
    for (const status of [undefined, null, '', 'paused', 'WON', 1]) {
      expectPlaceholder(
        toReportSummary(stateWith({ status }), TIME_LABEL),
      );
    }
  });

  it('returns the shared placeholder when the time label is missing or blank', () => {
    for (const timeLabel of [undefined, null, '', '   ', 42]) {
      expectPlaceholder(
        toReportSummary(WON_STATE, timeLabel as unknown as string),
      );
    }
  });

  it('never escapes an exception from a hostile getter', () => {
    const hostile = Object.defineProperty({}, 'settlement', {
      get() {
        throw new Error('boom');
      },
    });

    expect(() =>
      toReportSummary(
        hostile as unknown as ZhenShaReportState,
        TIME_LABEL,
      ),
    ).not.toThrow();
    expectPlaceholder(
      toReportSummary(hostile as unknown as ZhenShaReportState, TIME_LABEL),
    );
  });

  it('hands back a fresh placeholder whose array is never shared', () => {
    const first = toReportSummary(
      null as unknown as ZhenShaReportState,
      TIME_LABEL,
    );
    const second = toReportSummary(
      null as unknown as ZhenShaReportState,
      TIME_LABEL,
    );

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first.secondaryNumbers).toEqual([]);
  });
});

describe('report summary adapter purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');

  it('imports only the shared summary, the card adapter and the game types', () => {
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers).toEqual([
      '../../share/report-summary',
      './report-card-adapter',
      './engine',
      './settlement',
    ]);
    expect(source).not.toMatch(/\bimport\s*\(/);
  });

  it('delegates the mapping to toReportCard instead of rebuilding a summary', () => {
    expect(source.match(/toReportCard\s*\(/g)).toHaveLength(1);
    expect(source).not.toMatch(/\bgameId\s*:/);
    expect(source).not.toMatch(/\bprimaryNumber\s*:/);
    expect(source).not.toMatch(/\bsecondaryNumbers\s*:/);
  });

  it('never reads a clock or a randomness source', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
  });

  it('never names the browser globals or storage the adapter must avoid', () => {
    for (const name of ['document', 'window', 'localStorage', 'fetch']) {
      expect(source).not.toContain(name);
    }
  });

  it('uses no explicit any', () => {
    expect(source).not.toMatch(/\bany\b/);
  });
});
