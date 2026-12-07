import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  parseBudgetMetrics,
  parseUnitTests,
} from '../../scripts/lib/score.mjs';
import type { CapturedCommandResult } from '../../scripts/lib/score.mjs';

const COMMIT = 'a'.repeat(40);
const GENERATED_AT = '2026-11-18T00:00:00.000Z';

const LINT_OK = [
  'Found 0 warnings and 0 errors.',
  'Finished in 20ms on 207 files with 97 rules using 12 threads.',
  'Module boundaries OK (69 source files).',
  '',
].join('\n');

const BUDGET_ENTRY_BYTES = 8317;
const BUDGET_TOTAL_JS_BYTES = 422229;

// The printed KB figures reverse to 8315 / 422226 bytes. Keeping the exact
// contract intentionally different proves the snapshot never uses the rounded
// KB numbers.
const BUDGET_OK = [
  'Entry JS: 24.58 KB (8.12 KB gzip)',
  'All JS chunks: 412.33 KB gzip (2D game budget 480 KB)',
  'CSS: 9.10 KB gzip',
  `BUDGET_METRICS {"entryGzipBytes":${BUDGET_ENTRY_BYTES},"totalJsGzipBytes":${BUDGET_TOTAL_JS_BYTES}}`,
  'Budget check OK: shell is engine-free and within the 2D download budget.',
  '',
].join('\n');

const BUDGET_OVER_LIMIT = [
  'Entry JS: 60.00 KB (52.00 KB gzip)',
  'All JS chunks: 500.00 KB gzip (2D game budget 480 KB)',
  'BUDGET_METRICS {"entryGzipBytes":53251,"totalJsGzipBytes":512003}',
  'Budget check failed:',
  '  - entry JS is 52.00 KB gzip, over the 50 KB budget',
  '',
].join('\n');

const DOC_COUNTS_OK = [
  'Running npm run test:unit to measure numTotalTests...',
  'OK: README.md / docs/framework.md / docs/snake-design.md 的单测计数均为 1258，与 Vitest numTotalTests 一致。',
  '',
].join('\n');

const DOC_DIMS_OK = [
  'OK: 检查了 40 个文件 / 40 行 README（整页 30 行 / 视口 10 行，sha256 40 个文件），尺寸与 sha256 全部一致。',
  '',
].join('\n');

const SHA_OK = 'OK: 40 screenshot sha256 entries verified in /repo/docs/screenshots\n';
const WEBKIT_OK =
  'OK: 12 WebKit screenshot artifacts verified in /repo/docs/screenshots\n';

const BUILD_OK: CapturedCommandResult = {
  name: 'build',
  script: 'build',
  status: 0,
  signal: null,
  stdout: 'vite v8.3.5 building for production...\n',
  stderr: '',
};

function ok(name: string, stdout: string): CapturedCommandResult {
  return { name, script: name, status: 0, signal: null, stdout, stderr: '' };
}

function failing(name: string, stderr: string): CapturedCommandResult {
  return { name, script: name, status: 1, signal: null, stdout: '', stderr };
}

function passingResults(): CapturedCommandResult[] {
  return [
    ok('lint', LINT_OK),
    ok('check:budget', BUDGET_OK),
    ok('verify:doc-counts', DOC_COUNTS_OK),
    ok('verify:screenshots:doc-dims', DOC_DIMS_OK),
    ok('verify:screenshots:sha256', SHA_OK),
    ok('verify:screenshots:webkit', WEBKIT_OK),
  ];
}

function snapshotFrom(results: CapturedCommandResult[], gitCommit: string | null = COMMIT) {
  return buildSnapshot({
    results,
    build: BUILD_OK,
    gitCommit,
    generatedAt: GENERATED_AT,
  });
}

describe('buildSnapshot', () => {
  it('marks all six checks pass and extracts every metric', () => {
    const snapshot = snapshotFrom(passingResults());

    expect(snapshot.checks).toEqual({
      lint: 'pass',
      'check:budget': 'pass',
      'verify:doc-counts': 'pass',
      'verify:screenshots:doc-dims': 'pass',
      'verify:screenshots:sha256': 'pass',
      'verify:screenshots:webkit': 'pass',
    });
    expect(snapshot.unitTests).toBe(1258);
    expect(snapshot.entryGzipBytes).toBe(BUDGET_ENTRY_BYTES);
    expect(snapshot.totalJsGzipBytes).toBe(BUDGET_TOTAL_JS_BYTES);
    expect(snapshot.gitCommit).toBe(COMMIT);
    expect(snapshot.generatedAt).toBe(GENERATED_AT);
    expect(snapshot.error).toEqual({});
  });

  it('records a failing check without losing the other values', () => {
    const results = passingResults();
    results[4] = failing(
      'verify:screenshots:sha256',
      'FAIL: 1 screenshot sha256 problem(s) across 40 entries in /repo/docs/screenshots:\n',
    );

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['verify:screenshots:sha256']).toBe('fail');
    expect(snapshot.checks.lint).toBe('pass');
    expect(snapshot.unitTests).toBe(1258);
    expect(snapshot.entryGzipBytes).toBe(BUDGET_ENTRY_BYTES);
    expect(snapshot.error).toEqual({});
  });

  it('marks a documented usage/I/O error (exit 2) as null with a reason', () => {
    const results = passingResults();
    results[3] = {
      name: 'verify:screenshots:doc-dims',
      script: 'verify:screenshots:doc-dims',
      status: 2,
      signal: null,
      stdout: '',
      stderr: 'error: cannot read README /repo/docs/screenshots/README.md: ENOENT\n',
    };

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['verify:screenshots:doc-dims']).toBeNull();
    expect(snapshot.error['verify:screenshots:doc-dims']).toContain('execution error');
    expect(snapshot.error['verify:screenshots:doc-dims']).toContain('cannot read README');
  });

  it('keeps the exact gzip sizes when check:budget fails on an over-budget build', () => {
    const results = passingResults();
    results[1] = failing('check:budget', BUDGET_OVER_LIMIT);

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['check:budget']).toBe('fail');
    expect(snapshot.entryGzipBytes).toBe(53251);
    expect(snapshot.totalJsGzipBytes).toBe(512003);
    expect(snapshot.error).toEqual({});
  });

  it('uses the exact BUDGET_METRICS bytes instead of the rounded KB figures', () => {
    const snapshot = snapshotFrom(passingResults());

    expect(Math.round(8.12 * 1024)).toBe(8315);
    expect(Math.round(412.33 * 1024)).toBe(422226);
    expect(snapshot.entryGzipBytes).toBe(BUDGET_ENTRY_BYTES);
    expect(snapshot.totalJsGzipBytes).toBe(BUDGET_TOTAL_JS_BYTES);
    expect(snapshot.entryGzipBytes).not.toBe(Math.round(8.12 * 1024));
    expect(snapshot.totalJsGzipBytes).not.toBe(Math.round(412.33 * 1024));
  });

  it.each([
    [
      'missing',
      BUDGET_OK.split('\n')
        .filter((line) => !line.startsWith('BUDGET_METRICS'))
        .join('\n'),
    ],
    [
      'duplicated',
      `${BUDGET_OK}BUDGET_METRICS {"entryGzipBytes":8317,"totalJsGzipBytes":422229}\n`,
    ],
    [
      'invalid',
      BUDGET_OK.replace('"entryGzipBytes":8317', '"entryGzipBytes":8317.5'),
    ],
  ])(
    'reports null exact bytes and an error for a %s BUDGET_METRICS line',
    (_label, budgetOutput) => {
      const results = passingResults();
      results[1] = ok('check:budget', budgetOutput);

      const snapshot = snapshotFrom(results);

      expect(snapshot.entryGzipBytes).toBeNull();
      expect(snapshot.totalJsGzipBytes).toBeNull();
      expect(snapshot.error.entryGzipBytes).toContain('BUDGET_METRICS');
      expect(snapshot.error.totalJsGzipBytes).toContain('BUDGET_METRICS');
    },
  );

  it('marks a check:budget exit without a violation block as an execution error', () => {
    const results = passingResults();
    results[1] = failing(
      'check:budget',
      'dist/index.html is missing; run `npm run build` first.\n',
    );

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['check:budget']).toBeNull();
    expect(snapshot.error['check:budget']).toContain('did not report a validation failure');
    expect(snapshot.error['check:budget']).toContain('dist/index.html is missing');
    expect(snapshot.entryGzipBytes).toBeNull();
    expect(snapshot.totalJsGzipBytes).toBeNull();
  });

  it('reports null metrics and null checks with reasons for unparseable output', () => {
    const results = passingResults();
    results[1] = ok('check:budget', 'unexpected budget output\n');
    results[2] = ok('verify:doc-counts', 'unexpected doc-count output\n');

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['check:budget']).toBeNull();
    expect(snapshot.checks['verify:doc-counts']).toBeNull();
    expect(snapshot.entryGzipBytes).toBeNull();
    expect(snapshot.totalJsGzipBytes).toBeNull();
    expect(snapshot.unitTests).toBeNull();
    expect(snapshot.error['check:budget']).toContain('success marker');
    expect(snapshot.error['verify:doc-counts']).toContain('success marker');
    expect(snapshot.error.entryGzipBytes).toContain('exact entry gzip bytes');
    expect(snapshot.error.totalJsGzipBytes).toContain('exact total JS gzip bytes');
    expect(snapshot.error.unitTests).toContain('numTotalTests');
  });

  it('marks an unexecuted entry point as null with a reason', () => {
    const results = passingResults().filter((result) => result.name !== 'lint');

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks.lint).toBeNull();
    expect(snapshot.error.lint).toContain('was not executed');
    expect(snapshot.checks['check:budget']).toBe('pass');
  });

  it('marks a missing npm script as null instead of fail', () => {
    const results = passingResults();
    results[5] = failing(
      'verify:screenshots:webkit',
      'npm error Missing script: "verify:screenshots:webkit"\n',
    );

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['verify:screenshots:webkit']).toBeNull();
    expect(snapshot.error['verify:screenshots:webkit']).toContain('is missing');
  });

  it('marks an entry killed by a signal as null with the signal name', () => {
    const results = passingResults();
    results[2] = {
      name: 'verify:doc-counts',
      script: 'verify:doc-counts',
      status: null,
      signal: 'SIGTERM',
      stdout: '',
      stderr: '',
    };

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks['verify:doc-counts']).toBeNull();
    expect(snapshot.error['verify:doc-counts']).toContain('signal SIGTERM');
  });

  it('marks an entry that could not start as null with the spawn error', () => {
    const results = passingResults();
    results[0] = {
      name: 'lint',
      script: 'lint',
      status: null,
      signal: null,
      stdout: '',
      stderr: '',
      error: 'spawn npm ENOENT',
    };

    const snapshot = snapshotFrom(results);

    expect(snapshot.checks.lint).toBeNull();
    expect(snapshot.error.lint).toContain('failed to start');
    expect(snapshot.error.lint).toContain('spawn npm ENOENT');
  });

  it('records a failed build in error without dropping the rest of the snapshot', () => {
    const snapshot = buildSnapshot({
      results: passingResults(),
      build: { ...BUILD_OK, status: 1, stderr: 'error TS2322: type mismatch\n' },
      gitCommit: COMMIT,
      generatedAt: GENERATED_AT,
    });

    expect(snapshot.error.build).toBe('npm run build exited with code 1');
    expect(snapshot.checks.lint).toBe('pass');
    expect(snapshot.unitTests).toBe(1258);
  });

  it('records a missing git commit as null with a reason', () => {
    const snapshot = snapshotFrom(passingResults(), null);

    expect(snapshot.gitCommit).toBeNull();
    expect(snapshot.error.gitCommit).toContain('commit hash');
  });
});

describe('parseBudgetMetrics', () => {
  it('reads the exact bytes from the BUDGET_METRICS contract line', () => {
    expect(parseBudgetMetrics(BUDGET_OK)).toEqual({
      entryGzipBytes: BUDGET_ENTRY_BYTES,
      totalJsGzipBytes: BUDGET_TOTAL_JS_BYTES,
    });
  });

  it('never reconstructs bytes from the rounded KB figures', () => {
    expect(
      parseBudgetMetrics(
        'Entry JS: 24.58 KB (8.12 KB gzip)\nAll JS chunks: 412.33 KB gzip\n',
      ),
    ).toBeNull();
  });

  it('returns null when the contract line is missing', () => {
    expect(
      parseBudgetMetrics(
        BUDGET_OK.split('\n')
          .filter((line) => !line.startsWith('BUDGET_METRICS'))
          .join('\n'),
      ),
    ).toBeNull();
  });

  it('returns null for a duplicated contract line', () => {
    expect(
      parseBudgetMetrics(
        `${BUDGET_OK}BUDGET_METRICS {"entryGzipBytes":8317,"totalJsGzipBytes":422229}\n`,
      ),
    ).toBeNull();
  });

  it.each([
    'BUDGET_METRICS {"entryGzipBytes":8317}',
    'BUDGET_METRICS {"entryGzipBytes":8317.5,"totalJsGzipBytes":422229}',
    'BUDGET_METRICS {"entryGzipBytes":"8317","totalJsGzipBytes":422229}',
    'BUDGET_METRICS not-json',
  ])('returns null for an invalid contract payload: %s', (line) => {
    expect(parseBudgetMetrics(line)).toBeNull();
  });
});

describe('parseUnitTests', () => {
  it('reads the count from the passing doc-counts line', () => {
    expect(parseUnitTests(DOC_COUNTS_OK)).toBe(1258);
  });

  it('reads the measured count from a failing mismatch line', () => {
    expect(
      parseUnitTests('FAIL: 发现 1 处单测计数问题（实测 numTotalTests=1300）：\n'),
    ).toBe(1300);
  });

  it('returns null when no count is reported', () => {
    expect(parseUnitTests('OK: something unrelated\n')).toBeNull();
  });
});
