import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBudgetMetrics } from '../../scripts/lib/budget-metrics.mjs';
import { gzipBytes, measureBudget } from '../../scripts/lib/budget.mjs';
import {
  ReportBundleError,
  buildBundleLedger,
  formatBundleReport,
  measureChunk,
} from '../../scripts/lib/report-bundle.mjs';
import type { BundleLedgerInput } from '../../scripts/lib/report-bundle.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPORT_BUNDLE_CLI = join(ROOT, 'scripts', 'report-bundle.mjs');
const CHECK_BUDGET_CLI = join(ROOT, 'scripts', 'check-budget.mjs');

/**
 * Explicit timeout for the CLI cases in this file.
 *
 * `runCli` spawns the real report-bundle/check-budget scripts with a 30s child
 * timeout. On a host running several container CI jobs at once, Node startup
 * can exceed Vitest's 5000ms default even though the CLI exits normally. The
 * file-level budget stays above the child-process timeout.
 */
const REPORT_BUNDLE_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: REPORT_BUNDLE_TEST_TIMEOUT_MS });

const ENTRY_FILE = 'index-abc123.js';
const SHARED_FILE = 'shared-abc.js';
const ENTRY_HTML = [
  '<!doctype html>',
  `<link rel="modulepreload" crossorigin href="/assets/${SHARED_FILE}">`,
  `<script type="module" crossorigin src="/assets/${ENTRY_FILE}"></script>`,
].join('');

interface FixtureFile {
  name: string;
  contents: Buffer;
}

/** Fixed, deterministic dist fixtures; no random bytes or timestamps. */
const FIXED_FILES: FixtureFile[] = [
  { name: ENTRY_FILE, contents: Buffer.from('console.log("shell");\n') },
  {
    name: SHARED_FILE,
    contents: Buffer.from('export const shared = "fixed";\n'.repeat(6)),
  },
  {
    name: 'lazy-game-abc.js',
    contents: Buffer.from('export const lazy = "fixed";\n'.repeat(24)),
  },
  {
    name: 'zhen-sha-view-abc.js',
    contents: Buffer.from('export const view = "fixed";\n'.repeat(12)),
  },
  { name: 'styles-abc.css', contents: Buffer.from('body { margin: 0; }\n') },
];

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'report-bundle-'));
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

function makeDist(): { root: string; distDir: string } {
  const root = makeTempDir();
  const distDir = join(root, 'dist');
  const assetsDir = join(distDir, 'assets');
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(distDir, 'index.html'), ENTRY_HTML);
  for (const file of FIXED_FILES) {
    writeFileSync(join(assetsDir, file.name), file.contents);
  }
  return { root, distDir };
}

function runCli(
  script: string,
  cwd: string,
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [script], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function snapshotDist(distDir: string): Record<string, string> {
  const snapshot: Record<string, string> = {
    'index.html': readFileSync(join(distDir, 'index.html')).toString('base64'),
  };
  const assetsDir = join(distDir, 'assets');
  for (const name of readdirSync(assetsDir).sort()) {
    snapshot[`assets/${name}`] = readFileSync(join(assetsDir, name)).toString('base64');
  }
  return snapshot;
}

interface PrintedChunk {
  file: string;
  gzipBytes: number;
}

function parseChunkLines(stdout: string): PrintedChunk[] {
  const lines = stdout.split('\n');
  const headerIndex = lines.indexOf('JS chunks (gzip bytes):');
  expect(headerIndex).toBeGreaterThanOrEqual(0);
  const chunks: PrintedChunk[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.startsWith('  ')) break;
    const match = /^ {2}(.+) (\d+)$/.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) {
      throw new Error(`unexpected chunk line: ${line}`);
    }
    chunks.push({ file: match[1], gzipBytes: Number(match[2]) });
  }
  return chunks;
}

describe('report-bundle library', () => {
  it('measures fixed chunks with the shared gzip level and sums every chunk byte exactly', () => {
    const entryContents = Buffer.from('console.log("entry");\n');
    const chunkA = Buffer.from('export const a = 1;\n'.repeat(8));
    const chunkB = Buffer.from('export const b = 2;\n'.repeat(12));
    const entry = measureChunk({ file: 'entry.js', contents: entryContents });
    const chunks = [
      measureChunk({ file: 'chunk-b.js', contents: chunkB }),
      measureChunk({ file: 'chunk-a.js', contents: chunkA }),
    ];
    const eagerGzipBytes = gzipBytes(entryContents) + gzipBytes(chunkA);

    const ledger = buildBundleLedger({ entry, chunks, eagerGzipBytes });

    expect(ledger.entry).toEqual({
      file: 'entry.js',
      bytes: entryContents.length,
      gzipBytes: gzipBytes(entryContents),
    });
    expect(ledger.chunks).toEqual([
      { file: 'chunk-a.js', bytes: chunkA.length, gzipBytes: gzipBytes(chunkA) },
      { file: 'chunk-b.js', bytes: chunkB.length, gzipBytes: gzipBytes(chunkB) },
    ]);
    const sum = ledger.chunks.reduce((total, chunk) => total + chunk.gzipBytes, 0);
    expect(ledger.totalJsGzipBytes).toBe(sum);
    expect(ledger.entryGzipBytes).toBe(gzipBytes(entryContents));
    expect(ledger.eagerGzipBytes).toBe(eagerGzipBytes);
  });

  it('renders the ledger deterministically and ends with the shared BUDGET_METRICS line', () => {
    const ledger = buildBundleLedger({
      entry: { file: '/assets/index.js', bytes: 10, gzipBytes: 30 },
      chunks: [
        { file: 'b.js', bytes: 2, gzipBytes: 22 },
        { file: 'a.js', bytes: 1, gzipBytes: 11 },
      ],
      eagerGzipBytes: 41,
    });

    const first = formatBundleReport(ledger);
    const second = formatBundleReport(ledger);

    expect(first).toBe(second);
    expect(first).toBe(
      [
        'Entry JS: /assets/index.js 30 gzip bytes',
        'Eager JS: 41 gzip bytes',
        'JS chunks (gzip bytes):',
        '  a.js 11',
        '  b.js 22',
        'Total JS chunks: 33 gzip bytes',
        'BUDGET_METRICS {"entryGzipBytes":30,"totalJsGzipBytes":33,"eagerGzipBytes":41}',
        '',
      ].join('\n'),
    );
    expect(parseBudgetMetrics(first)).toEqual({
      entryGzipBytes: 30,
      totalJsGzipBytes: 33,
      eagerGzipBytes: 41,
    });
  });

  it('rejects duplicate chunk names and invalid measured sizes', () => {
    const entry = { file: 'entry.js', bytes: 1, gzipBytes: 1 };
    expect(() =>
      buildBundleLedger({
        entry,
        chunks: [
          { file: 'a.js', bytes: 1, gzipBytes: 1 },
          { file: 'a.js', bytes: 1, gzipBytes: 1 },
        ],
        eagerGzipBytes: 1,
      }),
    ).toThrowError(ReportBundleError);
    expect(() =>
      buildBundleLedger({
        entry,
        chunks: [{ file: 'a.js', bytes: 1, gzipBytes: -1 }],
        eagerGzipBytes: 1,
      }),
    ).toThrowError(ReportBundleError);
    expect(() =>
      buildBundleLedger({
        entry,
        chunks: [{ file: 'a.js', bytes: 1, gzipBytes: 1 }],
      } as unknown as BundleLedgerInput),
    ).toThrowError(ReportBundleError);
    expect(() =>
      buildBundleLedger({
        entry,
        chunks: [{ file: 'a.js', bytes: 1, gzipBytes: 1 }],
        eagerGzipBytes: -1,
      }),
    ).toThrowError(ReportBundleError);
    expect(() =>
      measureChunk({ file: 'a.js', contents: 123 as unknown as Buffer }),
    ).toThrowError(ReportBundleError);
  });
});

function measuredEagerBytes(): number {
  const entry = FIXED_FILES.find((file) => file.name === ENTRY_FILE);
  const shared = FIXED_FILES.find((file) => file.name === SHARED_FILE);
  if (entry === undefined || shared === undefined) {
    throw new Error('fixed eager fixture files are missing');
  }
  return gzipBytes(entry.contents) + gzipBytes(shared.contents);
}

describe('report:bundle CLI', () => {
  it('prints a fixed fixture ledger whose chunk sum equals totalJsGzipBytes and matches check:budget', () => {
    const fixture = makeDist();
    const before = snapshotDist(fixture.distDir);

    const first = runCli(REPORT_BUNDLE_CLI, fixture.root);
    const second = runCli(REPORT_BUNDLE_CLI, fixture.root);

    expect(first.status).toBe(0);
    expect(first.stderr).toBe('');
    expect(second.status).toBe(0);
    expect(second.stderr).toBe('');
    expect(second.stdout).toBe(first.stdout);

    const chunks = parseChunkLines(first.stdout);
    expect(first.stdout).toContain(
      `Eager JS: ${measuredEagerBytes()} gzip bytes\n`,
    );
    const expectedChunkFiles = FIXED_FILES.filter((file) => file.name.endsWith('.js'))
      .map((file) => file.name)
      .sort();
    expect(chunks.map((chunk) => chunk.file)).toEqual(expectedChunkFiles);
    const sum = chunks.reduce((total, chunk) => total + chunk.gzipBytes, 0);
    const metrics = parseBudgetMetrics(first.stdout);
    expect(metrics).not.toBeNull();
    expect(metrics?.totalJsGzipBytes).toBe(sum);

    for (const chunk of chunks) {
      const fixtureFile = FIXED_FILES.find((file) => file.name === chunk.file);
      expect(fixtureFile).toBeDefined();
      if (fixtureFile !== undefined) {
        expect(chunk.gzipBytes).toBe(gzipBytes(fixtureFile.contents));
      }
    }

    const measured = measureBudget(fixture.distDir);
    expect(metrics).toEqual({
      entryGzipBytes: measured.entry.gzipBytes,
      totalJsGzipBytes: measured.allJs.gzipBytes,
      eagerGzipBytes: measured.eager.gzipBytes,
    });
    const entryContents = FIXED_FILES.find((file) => file.name === ENTRY_FILE)?.contents;
    const sharedContents = FIXED_FILES.find((file) => file.name === SHARED_FILE)?.contents;
    expect(metrics?.eagerGzipBytes).toBe(
      gzipBytes(entryContents ?? Buffer.alloc(0)) +
        gzipBytes(sharedContents ?? Buffer.alloc(0)),
    );

    const budget = runCli(CHECK_BUDGET_CLI, fixture.root);
    expect(budget.status).toBe(0);
    expect(parseBudgetMetrics(budget.stdout)).toEqual(metrics);

    expect(snapshotDist(fixture.distDir)).toEqual(before);
  });

  it('exits 2 and prints a reason when dist/ is missing', () => {
    const root = makeTempDir();
    const result = runCli(REPORT_BUNDLE_CLI, root);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('dist/index.html is missing');
    expect(result.stderr).toContain('npm run build');
  });

  it('exits 2 and prints a reason when dist/assets is missing', () => {
    const root = makeTempDir();
    mkdirSync(join(root, 'dist'), { recursive: true });
    writeFileSync(join(root, 'dist', 'index.html'), ENTRY_HTML);
    const result = runCli(REPORT_BUNDLE_CLI, root);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('dist/assets is missing');
  });

  it('exits 2 and prints a reason when the referenced entry script is missing', () => {
    const root = makeTempDir();
    mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(root, 'dist', 'index.html'), ENTRY_HTML);
    const result = runCli(REPORT_BUNDLE_CLI, root);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      `Entry script /assets/${ENTRY_FILE} is missing; run \`npm run build\` first.`,
    );
    expect(result.stderr).not.toContain('ENOENT');
    expect(result.stderr).not.toMatch(/^\s+at\s/m);
  });
});
