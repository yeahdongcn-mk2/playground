import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatBudgetMetricsLine, parseBudgetMetrics } from '../../scripts/lib/budget-metrics.mjs';
import {
  BudgetError,
  ENTRY_LIMIT,
  PER_GAME_LIMIT,
  TOTAL_JS_LIMIT,
  evaluateZhenShaViewChunks,
  findZhenShaViewChunks,
  formatGzipKb,
  gzipBytes,
  measureBudget,
} from '../../scripts/lib/budget.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-budget.mjs');
const ENTRY_FILE = 'index-abc123.js';
const ENTRY_HTML = `<script type="module" crossorigin src="/assets/${ENTRY_FILE}"></script>`;
const KB = 1024;

/**
 * Explicit budget for every case in this file.
 *
 * The CLI cases spawn `scripts/check-budget.mjs` synchronously with a 30s
 * child-process timeout, and one case dynamically imports the budget module.
 * On a host running several container CI jobs at once, Node startup and module
 * loading can exceed Vitest's 5000ms default even though they complete
 * normally. The file-level budget stays above the subprocess timeout;
 * assertions, case counts and the spawnSync timeout are unchanged.
 */
const CHECK_BUDGET_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: CHECK_BUDGET_TEST_TIMEOUT_MS });

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-budget-'));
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

interface FixtureFile {
  name: string;
  contents: Buffer | string;
}

interface FixtureOptions {
  entry?: Buffer | string;
  chunks?: FixtureFile[];
  css?: FixtureFile[];
  links?: string[];
}

/**
 * Deterministic pseudo-random bytes: incompressible, so the gzip size stays
 * just above the raw size without depending on `randomBytes`.
 */
function incompressibleBytes(rawBytes: number): Buffer {
  const buffer = Buffer.alloc(rawBytes);
  let state = 0x12345678;
  for (let index = 0; index < rawBytes; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    buffer[index] = (state >>> 0) & 0xff;
  }
  return buffer;
}

/**
 * Deterministic repetitive bytes serialized from JSON records: compresses far
 * below its raw size, and zlib levels 6 and 9 produce different lengths for it,
 * so tests can tell which level the measurement used. The slice may cut the
 * JSON short; that is harmless because only the gzip measurement is tested.
 */
function compressibleRecords(rawBytes: number): Buffer {
  const records: Array<{ i: number; v: number }> = [];
  // A serialized record is at least 12 bytes, so this yields enough records.
  while (records.length * 12 < rawBytes) {
    const i = records.length;
    records.push({ i, v: (i * 7) % 13 });
  }
  return Buffer.from(JSON.stringify(records).slice(0, rawBytes));
}

/**
 * Deterministic incompressible bytes whose default-level gzip length is exactly
 * `targetGzipBytes`. Incompressible streams have a constant gzip overhead, so
 * adjusting the raw length by the observed difference lands on the target.
 */
function bytesWithGzipLength(targetGzipBytes: number): Buffer {
  let rawBytes = targetGzipBytes;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const bytes = incompressibleBytes(rawBytes);
    const difference = gzipSync(bytes).length - targetGzipBytes;
    if (difference === 0) return bytes;
    rawBytes -= difference;
  }
  throw new Error(`could not build fixture with exactly ${targetGzipBytes} gzip bytes`);
}

/** Create a minimal `dist/` fixture that the real CLI can measure from its cwd. */
function makeDist({
  entry = 'console.log("shell");',
  chunks = [],
  css = [],
  links = [],
}: FixtureOptions) {
  const dir = makeTempDir();
  const assets = join(dir, 'dist', 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(
    join(dir, 'dist', 'index.html'),
    `<!doctype html>${links.join('')}${ENTRY_HTML}`,
  );
  writeFileSync(join(assets, ENTRY_FILE), entry);
  for (const chunk of [...css, ...chunks]) {
    writeFileSync(join(assets, chunk.name), chunk.contents);
  }
  return dir;
}

/** A deterministic incompressible zhen-sha view chunk. */
function zhenShaChunk(rawBytes: number, suffix = String(rawBytes)): FixtureFile {
  return {
    name: `zhen-sha-view-${suffix}.js`,
    contents: incompressibleBytes(rawBytes),
  };
}

function runCli(distDir: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI], {
    cwd: distDir,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

describe('gzip measurement', () => {
  it('compresses the measured bytes with gzipSync at the default level instead of using raw length', () => {
    const fixture = compressibleRecords(36 * KB);

    expect(fixture.length).toBe(36 * KB);
    // The production measurement must agree with an explicit default-level
    // gzip, and the fixture makes level 6 and level 9 disagree.
    expect(gzipBytes(fixture)).toBe(gzipSync(fixture, { level: 6 }).length);
    // Fixture-discrimination guard: if this fails, the fixture no longer tells
    // zlib levels apart; pick another fixture instead of relaxing the gate.
    expect(gzipSync(fixture, { level: 9 }).length).not.toBe(gzipBytes(fixture));
    // Highly compressible input: raw is over 35 KB, gzip is far below it.
    expect(gzipBytes(fixture)).toBeLessThan(35 * KB);
  });

  it('formats byte counts with two decimals and the KB unit', () => {
    expect(formatGzipKb(0)).toBe('0.00 KB');
    expect(formatGzipKb(512)).toBe('0.50 KB');
    expect(formatGzipKb(35 * KB)).toBe('35.00 KB');
    expect(formatGzipKb(36 * KB)).toBe('36.00 KB');
  });
});

describe('zhen-sha view gzip budget', () => {
  it('pins the per-game limit to 35 KB and judges the exact boundary', () => {
    expect(PER_GAME_LIMIT).toBe(35 * KB);

    const atLimit = evaluateZhenShaViewChunks([
      { file: 'zhen-sha-view-limit.js', gzipBytes: 35 * KB },
    ]);
    expect(atLimit.failures).toEqual([]);
    expect(atLimit.totalGzipBytes).toBe(35 * KB);

    const oneByteOver = evaluateZhenShaViewChunks([
      { file: 'zhen-sha-view-limit.js', gzipBytes: 35 * KB + 1 },
    ]);
    expect(oneByteOver.failures).toHaveLength(1);
    expect(oneByteOver.failures[0]).toContain('zhen-sha-view-limit.js');
    expect(oneByteOver.failures[0]).toContain('over the 35 KB per-game budget');
  });

  it('fails when the chunk gzip is over 35 KB and hard-codes the size and limit in the message', () => {
    const result = evaluateZhenShaViewChunks([
      { file: 'zhen-sha-view-over.js', gzipBytes: 36 * KB },
    ]);

    expect(result.totalGzipBytes).toBe(36 * KB);
    expect(result.failures).toEqual([
      'zhen-sha-view-over.js is 36.00 KB gzip, over the 35 KB per-game budget',
    ]);
  });

  it('lists every chunk and hard-codes the combined message for several chunks', () => {
    const result = evaluateZhenShaViewChunks([
      { file: 'zhen-sha-view-a.js', gzipBytes: 10 * KB },
      { file: 'zhen-sha-view-b.js', gzipBytes: 26 * KB },
    ]);

    expect(result.totalGzipBytes).toBe(36 * KB);
    expect(result.failures).toEqual([
      'zhen-sha-view chunks total 36.00 KB gzip (zhen-sha-view-a.js 10.00 KB + zhen-sha-view-b.js 26.00 KB), over the 35 KB per-game budget',
    ]);
  });

  it('passes a raw fixture over 35 KB whose gzip stays under 35 KB', () => {
    const chunk: FixtureFile = {
      name: 'zhen-sha-view-compressible.js',
      contents: compressibleRecords(36 * KB),
    };
    const dir = makeDist({ chunks: [chunk] });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.zhenSha.chunks).toHaveLength(1);
    expect(report.zhenSha.chunks[0]?.bytes).toBe(36 * KB);
    expect(report.zhenSha.chunks[0]?.gzipBytes).toBe(gzipSync(chunk.contents, { level: 6 }).length);
    expect(report.zhenSha.gzipBytes).toBeLessThan(35 * KB);
    expect(report.failures).toEqual([]);

    const result = runCli(dir);
    expect(result.status).toBe(0);
    const expectedChunkKb = `${(gzipSync(chunk.contents).length / KB).toFixed(2)} KB`;
    expect(result.stdout).toContain(
      `Zhen Sha view JS: ${chunk.name} ${expectedChunkKb} gzip (per-game budget 35 KB)`,
    );
  });

  it('measures an over-budget fixture chunk and fails with the chunk name and limit', () => {
    const chunk = zhenShaChunk(36 * KB);
    const dir = makeDist({ chunks: [chunk] });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.zhenSha.chunks).toHaveLength(1);
    expect(report.zhenSha.chunks[0]?.gzipBytes).toBe(gzipSync(chunk.contents).length);
    expect(report.zhenSha.chunks[0]?.gzipBytes).toBeGreaterThan(35 * KB);
    expect(report.zhenSha.gzipBytes).toBeGreaterThan(35 * KB);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain(chunk.name);
    expect(report.failures[0]).toContain('over the 35 KB per-game budget');
  });

  it('fails loudly when no zhen-sha view chunk is present', () => {
    const dir = makeDist({});
    const report = measureBudget(join(dir, 'dist'));

    expect(report.zhenSha.chunks).toEqual([]);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain('zhen-sha-view-*.js');
    expect(report.failures[0]).toContain('npm run build');

    const result = runCli(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Budget check failed:');
    expect(result.stderr).toContain('zhen-sha-view-*.js');
    expect(result.stderr).toContain('npm run build');
  });

  it('lists every matching chunk and judges their combined gzip, not only the first', () => {
    const first = zhenShaChunk(20 * KB, 'a');
    const second = zhenShaChunk(20 * KB, 'b');
    const dir = makeDist({ chunks: [first, second] });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.zhenSha.chunks.map((chunk) => chunk.file)).toEqual([first.name, second.name]);
    expect(report.zhenSha.gzipBytes).toBeGreaterThan(35 * KB);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain(first.name);
    expect(report.failures[0]).toContain(second.name);
    expect(report.failures[0]).toContain('over the 35 KB per-game budget');
  });

  it('passes multiple chunks whose combined gzip stays under 35 KB', () => {
    const chunks: FixtureFile[] = ['a', 'b', 'c'].map((suffix) => ({
      name: `zhen-sha-view-${suffix}.js`,
      contents: compressibleRecords(16 * KB),
    }));
    const dir = makeDist({ chunks });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.zhenSha.chunks).toHaveLength(3);
    expect(report.zhenSha.gzipBytes).toBeLessThanOrEqual(35 * KB);
    expect(report.failures).toEqual([]);

    const result = runCli(dir);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Zhen Sha view JS:');
    const perChunkGzipBytes = chunks.map((chunk) => gzipSync(chunk.contents).length);
    chunks.forEach((chunk, index) => {
      const expectedKb = `${((perChunkGzipBytes[index] ?? 0) / KB).toFixed(2)} KB`;
      expect(result.stdout).toContain(`  ${chunk.name}: ${expectedKb} gzip`);
    });
    const totalGzipBytes = perChunkGzipBytes.reduce((total, bytes) => total + bytes, 0);
    expect(result.stdout).toContain(
      `  total: ${(totalGzipBytes / KB).toFixed(2)} KB gzip (per-game budget 35 KB)`,
    );
  });

  it('rejects a non-array chunk list with BudgetError', () => {
    // Include a truthy non-array, so a weakened `if (!chunks)` guard cannot pass.
    const invalidValues: unknown[] = [null, {}, 'zhen-sha-view-a.js'];

    for (const invalid of invalidValues) {
      const chunks = invalid as ReadonlyArray<{ file: string; gzipBytes: number }>;
      expect(() => evaluateZhenShaViewChunks(chunks)).toThrowError(BudgetError);
      expect(() => evaluateZhenShaViewChunks(chunks)).toThrow(/must be an array/);
    }
  });
});

describe('eager JS budget', () => {
  it('counts every modulepreload JS chunk in eager and keeps entry/allJs semantics unchanged', () => {
    const entryContents = compressibleRecords(8 * KB);
    const first: FixtureFile = {
      name: 'shared-first.js',
      contents: incompressibleBytes(3 * KB),
    };
    const second: FixtureFile = {
      name: 'shared-second.js',
      contents: incompressibleBytes(2 * KB),
    };
    const lazy: FixtureFile = {
      name: 'lazy-game.js',
      contents: incompressibleBytes(4 * KB),
    };
    const zhenSha = zhenShaChunk(KB, 'eager');
    const links = [
      `<link href="/assets/${first.name}" rel="modulepreload">`,
      `<link rel="modulepreload" crossorigin href="/assets/${first.name}">`,
      `<link rel="modulepreload" href="/assets/${ENTRY_FILE}">`,
      `<link rel="stylesheet" href="/assets/styles.css">`,
      `<link rel="modulepreload" href="/assets/styles.css">`,
      `<link rel="modulepreload" href='/assets/${second.name}'>`,
    ];
    const dir = makeDist({
      entry: entryContents,
      chunks: [first, second, lazy, zhenSha],
      css: [{ name: 'styles.css', contents: 'body { margin: 0; }' }],
      links,
    });
    const report = measureBudget(join(dir, 'dist'));

    const firstGzip = gzipSync(first.contents).length;
    const secondGzip = gzipSync(second.contents).length;
    const entryGzip = gzipSync(entryContents).length;
    expect(report.entry).toEqual({
      file: `/assets/${ENTRY_FILE}`,
      bytes: entryContents.length,
      gzipBytes: entryGzip,
    });
    expect(report.eager.files).toEqual([
      `/assets/${ENTRY_FILE}`,
      `/assets/${first.name}`,
      `/assets/${second.name}`,
    ]);
    expect(report.eager.gzipBytes).toBe(entryGzip + firstGzip + secondGzip);
    expect(report.allJs.gzipBytes).toBe(
      entryGzip +
        firstGzip +
        secondGzip +
        gzipSync(lazy.contents).length +
        gzipSync(zhenSha.contents).length,
    );
    expect(report.failures).toEqual([]);

    const result = runCli(dir);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `Eager JS: ${formatGzipKb(report.eager.gzipBytes)} gzip (entry + modulepreload, 50 KB budget)`,
    );
    expect(parseBudgetMetrics(result.stdout)).toEqual({
      entryGzipBytes: report.entry.gzipBytes,
      totalJsGzipBytes: report.allJs.gzipBytes,
      eagerGzipBytes: report.eager.gzipBytes,
    });
  });

  it('adds a single modulepreload chunk to the entry gzip bytes exactly once', () => {
    const entry = 'console.log("shell");';
    const preload: FixtureFile = {
      name: 'storage-abc.js',
      contents: compressibleRecords(4 * KB),
    };
    const dir = makeDist({
      entry,
      chunks: [preload, zhenShaChunk(KB, 'single')],
      links: [`<link rel="modulepreload" href="/assets/${preload.name}">`],
    });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.eager.files).toEqual([
      `/assets/${ENTRY_FILE}`,
      `/assets/${preload.name}`,
    ]);
    expect(report.eager.gzipBytes).toBe(
      gzipBytes(entry) + gzipSync(preload.contents).length,
    );
    expect(report.eager.gzipBytes).toBeGreaterThan(report.entry.gzipBytes);
  });

  it('judges the 50 KB gate by eager bytes, including the exact boundary', () => {
    const entryGzipTarget = 10 * KB;
    const entry = bytesWithGzipLength(entryGzipTarget);
    const preloadGzipTarget = ENTRY_LIMIT - entryGzipTarget;

    const atLimitPreload: FixtureFile = {
      name: 'shared-at-limit.js',
      contents: bytesWithGzipLength(preloadGzipTarget),
    };
    const atLimit = makeDist({
      entry,
      chunks: [atLimitPreload, zhenShaChunk(KB, 'eager-limit')],
      links: [`<link rel="modulepreload" href="/assets/${atLimitPreload.name}">`],
    });
    const atLimitReport = measureBudget(join(atLimit, 'dist'));
    expect(atLimitReport.entry.gzipBytes).toBe(entryGzipTarget);
    expect(atLimitReport.eager.gzipBytes).toBe(ENTRY_LIMIT);
    expect(atLimitReport.failures).toEqual([]);

    const overPreload: FixtureFile = {
      name: 'shared-over.js',
      contents: bytesWithGzipLength(preloadGzipTarget + 1),
    };
    const over = makeDist({
      entry,
      chunks: [overPreload, zhenShaChunk(KB, 'eager-over')],
      links: [`<link rel="modulepreload" href="/assets/${overPreload.name}">`],
    });
    const overReport = measureBudget(join(over, 'dist'));
    expect(overReport.entry.gzipBytes).toBeLessThan(ENTRY_LIMIT);
    expect(overReport.eager.gzipBytes).toBe(ENTRY_LIMIT + 1);
    expect(overReport.failures).toEqual([
      `eager JS is ${formatGzipKb(ENTRY_LIMIT + 1)} gzip, over the 50 KB budget`,
    ]);

    const cliResult = runCli(over);
    expect(cliResult.status).toBe(1);
    expect(cliResult.stderr).toContain('over the 50 KB budget');
  });

  it('fails with a BudgetError when a modulepreload JS chunk is missing', () => {
    const dir = makeDist({
      chunks: [zhenShaChunk(KB, 'missing-preload')],
      links: ['<link rel="modulepreload" href="/assets/missing-shared.js">'],
    });

    expect(() => measureBudget(join(dir, 'dist'))).toThrowError(BudgetError);
    expect(() => measureBudget(join(dir, 'dist'))).toThrow(
      /Modulepreload chunk \/assets\/missing-shared\.js is missing/,
    );
  });
});

describe('Phaser report removal', () => {
  it('removes the Phaser report field and chunk helper exports', async () => {
    const budgetModule = await import('../../scripts/lib/budget.mjs');
    const dir = makeDist({ chunks: [zhenShaChunk(KB)] });
    const report = measureBudget(join(dir, 'dist'));

    expect('phaser' in report).toBe(false);
    expect(Object.keys(report)).not.toContain('phaser');
    expect(Object.keys(budgetModule)).not.toContain('PHASER_ARCADE_PHYSICS_CHUNK');
    expect(Object.keys(budgetModule)).not.toContain('findPhaserArcadePhysicsChunks');
    expect(report.failures).toEqual([]);
  });

  it('omits the Phaser chunk report line from the CLI even when a Phaser-named asset exists', () => {
    const contents = compressibleRecords(36 * KB);
    const name = 'phaser-arcade-physics-qnkleHqN.js';
    const dir = makeDist({ chunks: [zhenShaChunk(KB), { name, contents }] });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.allJs.files).toContain(name);
    expect(report.failures).toEqual([]);

    const result = runCli(dir);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).not.toMatch(/Phaser/i);
    expect(result.stdout).not.toContain('phaser-arcade-physics');
  });

  it('counts every Phaser-named JS asset toward the total JS budget', () => {
    const zhenSha = zhenShaChunk(KB);
    const chunks: FixtureFile[] = [
      { name: 'phaser-arcade-physics-b.js', contents: incompressibleBytes(48 * KB) },
      { name: 'phaser-arcade-physics-a.js', contents: incompressibleBytes(32 * KB) },
      { name: 'phaser.esm-deadbeef.js', contents: incompressibleBytes(16 * KB) },
    ];
    const dir = makeDist({ chunks: [zhenSha, ...chunks] });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.allJs.files).toEqual([
      'index-abc123.js',
      'phaser-arcade-physics-a.js',
      'phaser-arcade-physics-b.js',
      'phaser.esm-deadbeef.js',
      'zhen-sha-view-1024.js',
    ]);
    const expectedTotal =
      report.entry.gzipBytes +
      gzipSync(zhenSha.contents).length +
      chunks.reduce((total, chunk) => total + gzipSync(chunk.contents).length, 0);
    expect(report.allJs.gzipBytes).toBe(expectedTotal);
    expect(report.allJs.gzipBytes).toBeGreaterThan(96 * KB);
    expect(report.failures).toEqual([]);

    const result = runCli(dir);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toMatch(/Phaser/i);
  });
});

describe('existing budget gates', () => {
  it('prints the actual CSS gzip size', () => {
    const cssContents = compressibleRecords(8 * KB);
    const dir = makeDist({
      css: [{ name: 'index-abc.css', contents: cssContents }],
      chunks: [zhenShaChunk(KB)],
    });

    const result = runCli(dir);
    expect(result.status).toBe(0);
    const expectedCssKb = `${(gzipSync(cssContents).length / KB).toFixed(2)} KB`;
    expect(result.stdout).toContain(`CSS: ${expectedCssKb} gzip`);
  });

  it('fails when dist/index.html has no entry script', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><div id="app"></div>');

    expect(() => measureBudget(join(dir, 'dist'))).toThrowError(BudgetError);
    expect(() => measureBudget(join(dir, 'dist'))).toThrow(/Could not find the entry script/);

    const result = runCli(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Could not find the entry script');
  });

  it('fails when dist/assets is missing', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), `<!doctype html>${ENTRY_HTML}`);

    expect(() => measureBudget(join(dir, 'dist'))).toThrowError(BudgetError);
    expect(() => measureBudget(join(dir, 'dist'))).toThrow(/dist\/assets is missing/);

    const result = runCli(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('dist/assets is missing');
  });

  it('fails with a BudgetError when dist/index.html references a missing entry script', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), `<!doctype html>${ENTRY_HTML}`);

    expect(() => measureBudget(join(dir, 'dist'))).toThrowError(BudgetError);
    expect(() => measureBudget(join(dir, 'dist'))).toThrow(
      /Entry script \/assets\/index-abc123\.js is missing; run `npm run build` first\./,
    );
    expect(() => measureBudget(join(dir, 'dist'))).not.toThrow(/ENOENT/);

    const result = runCli(dir);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      `Entry script /assets/${ENTRY_FILE} is missing; run \`npm run build\` first.`,
    );
    expect(result.stderr).not.toContain('ENOENT');
    expect(result.stderr).not.toMatch(/^\s+at\s/m);
  });

  it('keeps the entry under 50 KB and free of engine markers', () => {
    const dir = makeDist({ entry: 'Phaser.Game;', chunks: [zhenShaChunk(KB)] });
    const report = measureBudget(join(dir, 'dist'));

    expect(report.entry.gzipBytes).toBeLessThanOrEqual(ENTRY_LIMIT);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain('engine marker');

    const overEntry = makeDist({
      entry: incompressibleBytes(ENTRY_LIMIT + KB),
      chunks: [zhenShaChunk(KB)],
    });
    const overReport = measureBudget(join(overEntry, 'dist'));
    expect(overReport.entry.gzipBytes).toBeGreaterThan(ENTRY_LIMIT);
    expect(overReport.failures.some((failure) => failure.includes('50 KB budget'))).toBe(true);
  });

  it('keeps the 180 KB total JS budget and judges the exact boundary', () => {
    expect(TOTAL_JS_LIMIT).toBe(180 * KB);

    const entry = 'console.log("shell");';
    const zhenSha = zhenShaChunk(KB, 'budget-boundary');
    const chunkGzipBudget =
      TOTAL_JS_LIMIT - gzipSync(entry).length - gzipSync(zhenSha.contents).length;

    const atLimit = makeDist({
      entry,
      chunks: [
        zhenSha,
        { name: 'budget-at-limit.js', contents: bytesWithGzipLength(chunkGzipBudget) },
      ],
    });
    const atLimitReport = measureBudget(join(atLimit, 'dist'));
    expect(atLimitReport.allJs.gzipBytes).toBe(180 * KB);
    expect(atLimitReport.failures).toEqual([]);

    const over = makeDist({
      entry,
      chunks: [
        zhenSha,
        { name: 'budget-over.js', contents: bytesWithGzipLength(chunkGzipBudget + 1) },
      ],
    });
    const overReport = measureBudget(join(over, 'dist'));
    expect(overReport.allJs.gzipBytes).toBe(180 * KB + 1);
    expect(overReport.failures).toHaveLength(1);
    expect(overReport.failures[0]).toBe(
      `all JS chunks are ${formatGzipKb(180 * KB + 1)} gzip, over the 180 KB 2D budget`,
    );

    const cliResult = runCli(over);
    expect(cliResult.status).toBe(1);
    expect(cliResult.stdout).not.toMatch(/Phaser/i);
  });

  it('fails when dist/index.html is missing', () => {
    const dir = makeTempDir();

    expect(() => measureBudget(join(dir, 'dist'))).toThrowError(BudgetError);
    expect(() => measureBudget(join(dir, 'dist'))).toThrow(/npm run build/);
  });

  it('finds only hashed zhen-sha view chunk names', () => {
    expect(
      findZhenShaViewChunks([
        'zhen-sha-view-b.js',
        'zhen-sha-view-a.js',
        'zhen-sha-view.css',
        'zhen-sha-view.test.js',
        'index.js',
      ]),
    ).toEqual(['zhen-sha-view-a.js', 'zhen-sha-view-b.js']);
  });
});

describe('machine-readable budget metrics', () => {
  /** The exact byte contract the CLI must report for one measured report. */
  function expectedMetrics(report: ReturnType<typeof measureBudget>) {
    return {
      entryGzipBytes: report.entry.gzipBytes,
      totalJsGzipBytes: report.allJs.gzipBytes,
      eagerGzipBytes: report.eager.gzipBytes,
    };
  }

  it('prints the exact byte contract on a passing build and keeps every KB line in order', () => {
    const chunk = zhenShaChunk(KB, 'pass');
    const dir = makeDist({ chunks: [chunk] });
    const report = measureBudget(join(dir, 'dist'));
    const result = runCli(dir);

    expect(result.status).toBe(0);
    const expected = expectedMetrics(report);
    expect(parseBudgetMetrics(result.stdout)).toEqual(expected);

    const lines = result.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(7);
    expect(lines.slice(0, 5)).toEqual([
      `Entry JS: ${formatGzipKb(report.entry.bytes)} (${formatGzipKb(report.entry.gzipBytes)} gzip)`,
      `Eager JS: ${formatGzipKb(report.eager.gzipBytes)} gzip (entry + modulepreload, 50 KB budget)`,
      `All JS chunks: ${formatGzipKb(report.allJs.gzipBytes)} gzip (2D game budget 180 KB)`,
      `CSS: ${formatGzipKb(report.cssGzipBytes)} gzip`,
      `Zhen Sha view JS: ${chunk.name} ${formatGzipKb(report.zhenSha.gzipBytes)} gzip (per-game budget 35 KB)`,
    ]);
    expect(lines[5]).toBe(formatBudgetMetricsLine(expected));
    expect(lines[6]).toBe(
      'Budget check OK: shell is engine-free and within the 2D download budget.',
    );
  });

  it('prints the same exact contract and exits 1 when the budget is over', () => {
    const chunk = zhenShaChunk(36 * KB, 'over');
    const dir = makeDist({ chunks: [chunk] });
    const report = measureBudget(join(dir, 'dist'));
    const result = runCli(dir);

    expect(result.status).toBe(1);
    expect(report.failures).not.toEqual([]);
    const expected = expectedMetrics(report);
    expect(parseBudgetMetrics(result.stdout)).toEqual(expected);

    const lines = result.stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(6);
    expect(lines.slice(0, 5)).toEqual([
      `Entry JS: ${formatGzipKb(report.entry.bytes)} (${formatGzipKb(report.entry.gzipBytes)} gzip)`,
      `Eager JS: ${formatGzipKb(report.eager.gzipBytes)} gzip (entry + modulepreload, 50 KB budget)`,
      `All JS chunks: ${formatGzipKb(report.allJs.gzipBytes)} gzip (2D game budget 180 KB)`,
      `CSS: ${formatGzipKb(report.cssGzipBytes)} gzip`,
      `Zhen Sha view JS: ${chunk.name} ${formatGzipKb(report.zhenSha.gzipBytes)} gzip (per-game budget 35 KB)`,
    ]);
    expect(lines[5]).toBe(formatBudgetMetricsLine(expected));
    expect(result.stderr).toContain('Budget check failed:');
    expect(result.stdout).not.toContain('Budget check OK');
  });

  it('omits the contract line when the build cannot be measured', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><div id="app"></div>');

    const result = runCli(dir);
    expect(result.status).toBe(1);
    expect(parseBudgetMetrics(result.stdout)).toBeNull();
  });
});
