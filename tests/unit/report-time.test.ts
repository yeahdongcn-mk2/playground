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

/**
 * Module specifiers the report-time label may import. The report-card contract
 * is required; the shared date-key helpers are allowed so date-key reuse does
 * not have to edit this guard, while any other module stays rejected.
 */
const REPORT_TIME_REQUIRED_IMPORTS = ['./report-card'];
const REPORT_TIME_ALLOWED_IMPORTS = new Set([
  ...REPORT_TIME_REQUIRED_IMPORTS,
  './date-key',
]);

/** Source with comments removed, so prose cannot satisfy or trip a check. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** Every static `import` / `export ... from` form, including side-effect ones. */
const STATIC_IMPORT =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;

/** Every static import, export-from and side-effect import violation. */
function importViolations(source: string): string[] {
  const code = stripComments(source);
  const specifiers = [...code.matchAll(STATIC_IMPORT)].map(
    (match) => match[1] ?? '',
  );
  const violations: string[] = [];
  for (const required of REPORT_TIME_REQUIRED_IMPORTS) {
    if (!specifiers.includes(required)) {
      violations.push(`missing required import ${required}`);
    }
  }
  for (const specifier of specifiers) {
    if (!REPORT_TIME_ALLOWED_IMPORTS.has(specifier)) {
      violations.push(`import outside allowlist: ${specifier}`);
    }
  }
  if (/\bimport\s*\(/.test(code)) {
    violations.push('dynamic import');
  }
  return violations;
}

/** Every clock, storage, browser-global or network API the module must avoid. */
function forbiddenApiViolations(source: string): string[] {
  const code = stripComments(source);
  const violations: string[] = [];
  for (const name of [
    'document',
    'window',
    'localStorage',
    'sessionStorage',
    'fetch',
    'XMLHttpRequest',
  ]) {
    if (code.includes(name)) {
      violations.push(`forbidden global or network API: ${name}`);
    }
  }
  if (/\bDate\s*\.\s*now\b/.test(code)) {
    violations.push('reads the wall clock');
  }
  if (/\bnew\s+Date\b/.test(code)) {
    violations.push('constructs a Date');
  }
  if (/\bMath\s*\.\s*random\b/.test(code)) {
    violations.push('uses Math.random');
  }
  return violations;
}

describe('report time module purity', () => {
  const source = readFileSync(REPORT_TIME_SOURCE, 'utf8');

  it('imports only the shared report-card and date-key contracts', () => {
    expect(importViolations(source)).toEqual([]);
  });

  it('never reads a clock, storage, browser globals or the network', () => {
    expect(forbiddenApiViolations(source)).toEqual([]);
    expect(
      forbiddenApiViolations(
        "document.title = String(Date.now()); setTimeout(fetch, 0);",
      ),
    ).toEqual([
      'forbidden global or network API: document',
      'forbidden global or network API: fetch',
      'reads the wall clock',
    ]);
  });
});

describe('report time module purity regression cases', () => {
  const reportCardImport =
    "import { REPORT_CARD_PLACEHOLDER } from './report-card';";
  const body = 'export const label = (value: string) => value;';

  it('accepts a source that adds the shared date-key helper', () => {
    const synthetic = [
      reportCardImport,
      "import { parseDateKey } from './date-key';",
      body,
    ].join('\n');

    expect(importViolations(synthetic)).toEqual([]);
    expect(forbiddenApiViolations(synthetic)).toEqual([]);
  });

  it('rejects a source that imports a module outside the allowlist', () => {
    const synthetic = [
      reportCardImport,
      "import { helper } from './outside-helper';",
      body,
    ].join('\n');

    expect(importViolations(synthetic)).toEqual([
      'import outside allowlist: ./outside-helper',
    ]);
    expect(
      importViolations(
        `${reportCardImport} export const value = 1; import './outside-helper';`,
      ),
    ).toEqual(['import outside allowlist: ./outside-helper']);
  });

  it('still requires the report-card contract', () => {
    const synthetic = [
      "import { parseDateKey } from './date-key';",
      body,
    ].join('\n');

    expect(importViolations(synthetic)).toEqual([
      'missing required import ./report-card',
    ]);
  });

  it('rejects dynamic imports of an allowlisted module', () => {
    const synthetic = [
      reportCardImport,
      "export const load = () => import('./date-key');",
    ].join('\n');

    expect(importViolations(synthetic)).toEqual(['dynamic import']);
  });
});
