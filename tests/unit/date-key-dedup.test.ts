import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Cross-module guard for the shared strict date-key contract (#1573).
 *
 * `daily.ts`, `daily-record.ts` and `run-save.ts` must all reuse the single
 * implementation in `date-key.ts`. The guard reads the production sources,
 * strips comments so prose cannot satisfy or trip a check, and verifies both
 * the imports and the absence of a second date pattern / low-year offset /
 * local validator anywhere under `src/`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC_DIR = join(ROOT, 'src');
const DATE_KEY_PATH = join(SRC_DIR, 'share', 'date-key.ts');

const CALLERS = [
  { path: 'src/share/daily.ts', symbol: 'parseDateKey' },
  { path: 'src/share/daily-record.ts', symbol: 'parseDateKey' },
  { path: 'src/share/run-save.ts', symbol: 'isCalendarDateKey' },
] as const;

/** Source with comments removed, so prose cannot satisfy a check either. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
}

/** Every non-test production TypeScript file under `src/`. */
function productionSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...productionSources(full));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.test.ts')
    ) {
      files.push(full);
    }
  }
  return files;
}

describe('date-key cross-module deduplication guard', () => {
  it('keeps the only date-key implementation in src/share/date-key.ts', () => {
    const code = stripComments(readFileSync(DATE_KEY_PATH, 'utf8'));
    expect(code).toMatch(/export\s+function\s+parseDateKey\s*\(/);
    expect(code).toMatch(/export\s+function\s+isCalendarDateKey\s*\(/);
    expect(code).toContain('GREGORIAN_400_YEAR_DAYS');
    expect(code).toContain('DATE_KEY_PATTERN');
  });

  it.each(CALLERS)(
    '$path imports $symbol from ./date-key and calls it',
    ({ path, symbol }) => {
      const source = readFileSync(join(ROOT, path), 'utf8');
      expect(source).toMatch(
        new RegExp(
          `import\\s*\\{[\\s\\S]*?\\b${symbol}\\b[\\s\\S]*?\\}\\s*from\\s*['"]\\.\\/date-key['"];`,
        ),
      );
      expect(stripComments(source)).toContain(`${symbol}(`);
    },
  );

  it('leaves no duplicate date-key pattern, year offset or local validator in src', () => {
    const files = productionSources(SRC_DIR).filter(
      (file) => file !== DATE_KEY_PATH,
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      const label = relative(ROOT, file);
      for (const token of [
        'DATE_KEY_PATTERN',
        'GREGORIAN_400_YEAR_DAYS',
        'parseDayNumber',
        '146_097',
        '146097',
        'Date.UTC',
        '\\d{4}',
      ]) {
        expect(code, `${label} must not duplicate ${token}`).not.toContain(token);
      }
      expect(code, `${label} must not define a local isCalendarDateKey`).not.toMatch(
        /\bfunction\s+isCalendarDateKey\b/,
      );
      expect(code, `${label} must not define a local parseDateKey`).not.toMatch(
        /\bfunction\s+parseDateKey\b/,
      );
      expect(code, `${label} must not repeat the low-year shift`).not.toMatch(
        /year\s*<\s*100/,
      );
      expect(code, `${label} must not repeat the low-year shift`).not.toMatch(
        /year\s*\+\s*400/,
      );
    }
  });
});
