import { describe, expect, it } from 'vitest';
import {
  BUDGET_METRICS_PREFIX,
  formatBudgetMetricsLine,
  parseBudgetMetrics,
} from '../../scripts/lib/budget-metrics.mjs';

const METRICS = { entryGzipBytes: 12558, totalJsGzipBytes: 442374, eagerGzipBytes: 30123 };

describe('budget metrics contract', () => {
  it('formats one exact line with the pinned prefix and key order', () => {
    expect(BUDGET_METRICS_PREFIX).toBe('BUDGET_METRICS');
    expect(formatBudgetMetricsLine(METRICS)).toBe(
      'BUDGET_METRICS {"entryGzipBytes":12558,"totalJsGzipBytes":442374,"eagerGzipBytes":30123}',
    );
  });

  it('round-trips every formatted value through the parser', () => {
    for (const metrics of [
      { entryGzipBytes: 0, totalJsGzipBytes: 0, eagerGzipBytes: 0 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2, eagerGzipBytes: 1 },
      METRICS,
      {
        entryGzipBytes: 50 * 1024,
        totalJsGzipBytes: 180 * 1024,
        eagerGzipBytes: 50 * 1024,
      },
    ]) {
      expect(parseBudgetMetrics(`${formatBudgetMetricsLine(metrics)}\n`)).toEqual(metrics);
    }
  });

  it('accepts a legacy two-field line without eagerGzipBytes', () => {
    const legacyLine = 'BUDGET_METRICS {"entryGzipBytes":12558,"totalJsGzipBytes":442374}';
    const parsed = parseBudgetMetrics(legacyLine);

    expect(parsed).toEqual({ entryGzipBytes: 12558, totalJsGzipBytes: 442374 });
    expect(parsed).not.toHaveProperty('eagerGzipBytes');
  });

  it('finds the contract line among the existing KB output', () => {
    const output = [
      'Entry JS: 38.15 KB (12.26 KB gzip)',
      'All JS chunks: 432.01 KB gzip (2D game budget 180 KB)',
      'CSS: 14.00 KB gzip',
      'Zhen Sha view JS: zhen-sha-view-a.js 5.22 KB gzip (per-game budget 35 KB)',
      formatBudgetMetricsLine(METRICS),
      'Budget check OK: shell is engine-free and within the 2D download budget.',
    ].join('\n');

    expect(parseBudgetMetrics(output)).toEqual(METRICS);
  });

  it('accepts surrounding whitespace and CRLF line endings', () => {
    const output = `some log\r\n  ${formatBudgetMetricsLine(METRICS)}  \r\nnext line\r\n`;

    expect(parseBudgetMetrics(output)).toEqual(METRICS);
  });

  it('returns null when the prefix line is missing', () => {
    expect(parseBudgetMetrics('')).toBeNull();
    expect(parseBudgetMetrics('Entry JS: 38.15 KB (12.26 KB gzip)\n')).toBeNull();
    expect(parseBudgetMetrics('BUDGET_METRICS_OTHER {"entryGzipBytes":1}')).toBeNull();
    expect(parseBudgetMetrics('BUDGET_METRICS\n')).toBeNull();
  });

  it('returns null instead of NaN for invalid payloads and fields', () => {
    const invalidLines = [
      'BUDGET_METRICS {',
      'BUDGET_METRICS not-json',
      'BUDGET_METRICS {"entryGzipBytes":1}',
      'BUDGET_METRICS {"totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":null,"totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":null}',
      'BUDGET_METRICS {"entryGzipBytes":"1","totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":"2"}',
      'BUDGET_METRICS {"entryGzipBytes":1.5,"totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":2.5}',
      'BUDGET_METRICS {"entryGzipBytes":-1,"totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":-2}',
      'BUDGET_METRICS {"entryGzipBytes":NaN,"totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":Infinity}',
      'BUDGET_METRICS {"entryGzipBytes":9007199254740993,"totalJsGzipBytes":2}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":2,"eagerGzipBytes":null}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":2,"eagerGzipBytes":-1}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":2,"eagerGzipBytes":1.5}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":2,"eagerGzipBytes":"3"}',
      'BUDGET_METRICS {"entryGzipBytes":1,"totalJsGzipBytes":2,"eagerGzipBytes":9007199254740993}',
      'BUDGET_METRICS []',
      'BUDGET_METRICS null',
      'BUDGET_METRICS true',
    ];

    for (const line of invalidLines) {
      const parsed = parseBudgetMetrics(line);
      expect(parsed, line).toBeNull();
      expect(parsed, line).not.toBeNaN();
    }
  });

  it('rejects duplicate contract lines as ambiguous', () => {
    const line = formatBudgetMetricsLine(METRICS);
    expect(parseBudgetMetrics(`${line}\n${line}\n`)).toBeNull();
  });

  it('returns null for non-string output', () => {
    for (const value of [undefined, null, 42, {}, []]) {
      expect(parseBudgetMetrics(value as unknown as string)).toBeNull();
    }
  });

  it('refuses to format invalid byte counts', () => {
    const invalidMetrics = [
      { entryGzipBytes: -1, totalJsGzipBytes: 2, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: -2, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2, eagerGzipBytes: -3 },
      { entryGzipBytes: 1.5, totalJsGzipBytes: 2, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2, eagerGzipBytes: 3.5 },
      { entryGzipBytes: 1, totalJsGzipBytes: Number.NaN, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2, eagerGzipBytes: Number.NaN },
      { entryGzipBytes: '1', totalJsGzipBytes: 2, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2, eagerGzipBytes: '3' },
      { entryGzipBytes: 1, totalJsGzipBytes: Number.POSITIVE_INFINITY, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2, eagerGzipBytes: Number.POSITIVE_INFINITY },
      { entryGzipBytes: 2 ** 53, totalJsGzipBytes: 2, eagerGzipBytes: 3 },
      { entryGzipBytes: 1, totalJsGzipBytes: 2 },
    ];

    for (const metrics of invalidMetrics) {
      expect(() =>
        formatBudgetMetricsLine(metrics as unknown as {
          entryGzipBytes: number;
          totalJsGzipBytes: number;
          eagerGzipBytes: number;
        }),
      ).toThrow(TypeError);
    }
  });
});
