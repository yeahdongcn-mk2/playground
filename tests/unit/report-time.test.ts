import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REPORT_CARD_PLACEHOLDER } from '../../src/share/report-card';
import { formatReportTimeLabel } from '../../src/share/report-time';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPORT_TIME_SOURCE = join(ROOT, 'src', 'share', 'report-time.ts');

describe('formatReportTimeLabel contract', () => {
  it('formats a fixed Date as local YYYY-MM-DD HH:mm and drops seconds', () => {
    const date = new Date(2026, 11, 4, 8, 5, 59, 999);

    expect(formatReportTimeLabel(date)).toBe('2026-12-04 08:05');
    expect(formatReportTimeLabel(date)).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
  });

  it('pads single-digit months, days, hours and minutes', () => {
    expect(formatReportTimeLabel(new Date(2026, 0, 2, 3, 4))).toBe(
      '2026-01-02 03:04',
    );
  });

  it('keeps every year at four digits', () => {
    expect(formatReportTimeLabel(new Date(999, 0, 1, 0, 0))).toBe(
      '0999-01-01 00:00',
    );
  });

  it('is stable across repeated calls with the same input', () => {
    const date = new Date(2026, 5, 30, 23, 59, 30);

    expect(formatReportTimeLabel(date)).toBe('2026-06-30 23:59');
    expect(formatReportTimeLabel(date)).toBe(formatReportTimeLabel(date));
    expect(formatReportTimeLabel(new Date(date.getTime()))).toBe(
      formatReportTimeLabel(date),
    );
  });

  it('falls back to the shared report-card placeholder for an invalid Date', () => {
    expect(formatReportTimeLabel(new Date(Number.NaN))).toBe(
      REPORT_CARD_PLACEHOLDER.timeLabel,
    );
    expect(formatReportTimeLabel(new Date('not-a-date'))).toBe(
      REPORT_CARD_PLACEHOLDER.timeLabel,
    );
  });
});

describe('report time module purity', () => {
  const source = readFileSync(REPORT_TIME_SOURCE, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '');

  it('imports only the shared date-key helpers and report-card contract', () => {
    const imports = [
      ...source.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm),
    ].map((match) => match[1]);

    expect(imports).toEqual(['./date-key', './report-card']);
  });

  it('never reads a clock, storage, browser globals or the network', () => {
    for (const name of [
      'document',
      'window',
      'localStorage',
      'sessionStorage',
      'fetch',
      'XMLHttpRequest',
    ]) {
      expect(code).not.toContain(name);
    }
    expect(code).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(code).not.toMatch(/\bnew\s+Date\b/);
    expect(code).not.toMatch(/\bMath\s*\.\s*random\b/);
  });
});
