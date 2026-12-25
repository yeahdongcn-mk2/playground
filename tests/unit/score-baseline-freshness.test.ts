import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureBudget } from '../../scripts/lib/budget.mjs';
import {
  BASELINE_RELATIVE_PATH,
  BYTE_FIELDS,
  ScoreBaselineFreshnessError,
  bytesFromBudgetReport,
  compareBaselineBytes,
  formatBaselineFreshness,
} from '../../scripts/lib/score-baseline-freshness.mjs';
import { CHECK_DEFINITIONS } from '../../scripts/lib/score.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-score-baseline.mjs');
const ENTRY_FILE = 'index-abc123.js';
const ENTRY_HTML = `<script type="module" crossorigin src="/assets/${ENTRY_FILE}"></script>`;

/**
 * Explicit timeout for every case that runs the score-baseline CLI.
 *
 * runCli spawns the real check-score-baseline CLI with its own 30s timeout.
 * On a host running several container CI jobs at once, Node startup can exceed
 * Vitest's 5000ms default even though the CLI exits normally. The case budget
 * stays above the child-process timeout so a genuinely hung child reports its
 * own failure; the file-level default covers every case in the file.
 * Assertions, case counts and the child-process timeout are unchanged.
 */
const SCORE_BASELINE_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: SCORE_BASELINE_TEST_TIMEOUT_MS });

interface StoredBytes {
  entryGzipBytes: number | null;
  totalJsGzipBytes: number | null;
}

interface DistFixture {
  root: string;
  measured: { entryGzipBytes: number; totalJsGzipBytes: number };
}

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'score-baseline-freshness-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

/** Create a minimal dist/ fixture and record the exact bytes the CLI will measure. */
function makeDistFixture(): DistFixture {
  const root = makeTempDir();
  const assets = join(root, 'dist', 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(root, 'dist', 'index.html'), `<!doctype html>${ENTRY_HTML}`);
  writeFileSync(join(assets, ENTRY_FILE), 'console.log("shell");\n');
  writeFileSync(join(assets, 'lazy-game-abc.js'), 'console.log("lazy game");\n');

  const report = measureBudget(join(root, 'dist'));
  return { root, measured: bytesFromBudgetReport(report) };
}

/** Write a valid baseline whose checks satisfy parseBaseline. */
function writeBaseline(root: string, bytes: StoredBytes): void {
  const checks = Object.fromEntries(
    CHECK_DEFINITIONS.map((definition) => [definition.name, 'pass']),
  );
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(
    join(root, BASELINE_RELATIVE_PATH),
    `${JSON.stringify(
      {
        unitTests: 1,
        entryGzipBytes: bytes.entryGzipBytes,
        totalJsGzipBytes: bytes.totalJsGzipBytes,
        checks,
      },
      null,
      2,
    )}\n`,
  );
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(root: string, args: string[] = []): CliResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('compareBaselineBytes', () => {
  const measured = { entryGzipBytes: 12_012, totalJsGzipBytes: 424_940 };

  it('passes when both fields equal the measured bytes exactly', () => {
    const comparison = compareBaselineBytes(measured, { ...measured });

    expect(comparison.fresh).toBe(true);
    expect(comparison.mismatches).toEqual([]);
    expect(comparison.comparisons.map((row) => row.delta)).toEqual([0, 0]);
    expect(formatBaselineFreshness(comparison)).toContain('一致');
  });

  it('marks a one-byte difference in either direction as stale and prints the field, values, delta and --update', () => {
    for (const field of BYTE_FIELDS) {
      for (const offset of [1, -1]) {
        const baseline = { ...measured, [field]: measured[field] + offset };
        const comparison = compareBaselineBytes(measured, baseline);

        expect(comparison.fresh).toBe(false);
        expect(comparison.mismatches).toHaveLength(1);
        expect(comparison.mismatches[0]).toMatchObject({
          field,
          measured: measured[field],
          baseline: measured[field] + offset,
          delta: -offset,
        });

        const message = formatBaselineFreshness(comparison);
        expect(message).toContain(field);
        expect(message).toContain(String(measured[field]));
        expect(message).toContain(String(measured[field] + offset));
        expect(message).toContain(offset > 0 ? '-1' : '+1');
        expect(message).toContain('npm run score -- --update');
      }
    }
  });

  it('reports every stale field, not only the first mismatch', () => {
    const baseline = {
      entryGzipBytes: measured.entryGzipBytes + 1,
      totalJsGzipBytes: measured.totalJsGzipBytes - 1,
    };
    const comparison = compareBaselineBytes(measured, baseline);

    expect(comparison.fresh).toBe(false);
    expect(comparison.mismatches.map((row) => row.field)).toEqual([...BYTE_FIELDS]);
    const message = formatBaselineFreshness(comparison);
    expect(message).toContain('entryGzipBytes');
    expect(message).toContain('totalJsGzipBytes');
    expect(message).toContain('-1');
    expect(message).toContain('+1');
  });

  it('rejects a null baseline byte field with the field name and the --update hint', () => {
    for (const field of BYTE_FIELDS) {
      const baseline = { ...measured, [field]: null };

      expect(() => compareBaselineBytes(measured, baseline)).toThrowError(
        ScoreBaselineFreshnessError,
      );
      expect(() => compareBaselineBytes(measured, baseline)).toThrowError(
        new RegExp(`${field}.*--update`),
      );
    }
  });

  it('projects the exact gzip bytes out of the real budget report', () => {
    const { root, measured: fixtureBytes } = makeDistFixture();
    const report = measureBudget(join(root, 'dist'));

    expect(fixtureBytes).toEqual({
      entryGzipBytes: report.entry.gzipBytes,
      totalJsGzipBytes: report.allJs.gzipBytes,
    });
  });
});

describe('check-score-baseline CLI', () => {
  it('exits 0 when the baseline matches the fixture dist exactly', () => {
    const { root, measured } = makeDistFixture();
    writeBaseline(root, measured);

    const result = runCli(root);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('entryGzipBytes');
    expect(result.stdout).toContain(String(measured.entryGzipBytes));
    expect(result.stderr).toBe('');
  });

  it('exits 1 when the baseline is one byte larger than the measured entry gzip', () => {
    const { root, measured } = makeDistFixture();
    writeBaseline(root, { ...measured, entryGzipBytes: measured.entryGzipBytes + 1 });

    const result = runCli(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('entryGzipBytes');
    expect(result.stderr).toContain(String(measured.entryGzipBytes));
    expect(result.stderr).toContain(String(measured.entryGzipBytes + 1));
    expect(result.stderr).toContain('-1');
    expect(result.stderr).toContain('npm run score -- --update');
    expect(result.stdout).toBe('');
  });

  it('exits 1 when the baseline is one byte smaller than the measured total JS gzip', () => {
    const { root, measured } = makeDistFixture();
    writeBaseline(root, {
      ...measured,
      totalJsGzipBytes: measured.totalJsGzipBytes - 1,
    });

    const result = runCli(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('totalJsGzipBytes');
    expect(result.stderr).toContain(String(measured.totalJsGzipBytes));
    expect(result.stderr).toContain('+1');
    expect(result.stderr).toContain('npm run score -- --update');
  });

  it('exits 2 with the build hint when dist is missing', () => {
    const root = makeTempDir();

    const result = runCli(root);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('npm run build');
  });

  it('exits 2 with the baseline path and --update hint when the baseline is missing', () => {
    const { root } = makeDistFixture();

    const result = runCli(root);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain(BASELINE_RELATIVE_PATH);
    expect(result.stderr).toContain('npm run score -- --update');
  });

  it('exits 2 when the baseline is not valid JSON', () => {
    const { root } = makeDistFixture();
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, BASELINE_RELATIVE_PATH), '{ "entryGzipBytes": ');

    const result = runCli(root);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('JSON');
  });

  it('exits 2 when a baseline byte field is null', () => {
    const { root, measured } = makeDistFixture();
    writeBaseline(root, { ...measured, entryGzipBytes: null });

    const result = runCli(root);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('entryGzipBytes');
    expect(result.stderr).toContain('null');
    expect(result.stderr).toContain('npm run score -- --update');
  });

  it('prints usage and exits 0 for --help', () => {
    const result = runCli(makeTempDir(), ['--help']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: node scripts/check-score-baseline.mjs');
  });
});
