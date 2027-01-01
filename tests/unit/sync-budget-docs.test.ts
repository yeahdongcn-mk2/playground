import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBaseline } from '../../scripts/lib/score.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'sync-budget-docs.mjs');
const KB = 1024;
const ENTRY_FILE = 'index-abc123.js';
const ZHEN_SHA_FILE = 'zhen-sha-view-abc123.js';
const EXTRA_ZHEN_SHA_FILE = 'zhen-sha-view-extra.js';
const STALE_CHUNK_FILE = 'zhen-sha-view-STALE999.js';
const STALE_KB = '999.99';
const BASELINE_RELATIVE_PATH = 'docs/score-baseline.json';

/**
 * Explicit budget for every case in this file. The CLI cases spawn
 * `scripts/sync-budget-docs.mjs` synchronously with a 30s child-process
 * timeout; the budget stays above that timeout so a genuinely hung child
 * reports its own failure instead of an opaque Vitest timeout.
 */
const SYNC_BUDGET_DOCS_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: SYNC_BUDGET_DOCS_TEST_TIMEOUT_MS });

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sync-budget-docs-'));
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

/**
 * Deterministic pseudo-random bytes: incompressible, so the gzip size is stable
 * across runs without depending on `randomBytes`.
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

function kb(bytes: number): string {
  return (bytes / KB).toFixed(2);
}

interface Docs {
  readme: string;
  framework: string;
}

interface Measured {
  entryBytes: number;
  entryGzipBytes: number;
  allJsGzipBytes: number;
  cssGzipBytes: number;
  zhenShaGzipBytes: number;
}

interface Fixture {
  dir: string;
  measured: Measured;
}

interface FixtureOptions {
  /** Mutate the fresh documents before writing them to the fixture. */
  mutateDocs?: (docs: Docs, measured: Measured) => Docs;
  /** Mutate the fresh baseline before writing it to the fixture. */
  mutateBaseline?: (text: string, measured: Measured) => string;
  /** Remove the built `dist/` after writing the documents. */
  skipDist?: boolean;
  /** Override the zhen-sha files emitted into dist/assets. */
  zhenShaFiles?: readonly string[];
}

/**
 * Build a fixture whose fresh documents and baseline match the fixture's own
 * dist/ measurement exactly, computed independently through `gzipSync`. The
 * default documents/baseline are stale so one CLI run must rewrite all three.
 */
function makeFixture(options: FixtureOptions = {}): Fixture {
  const dir = makeTempDir();
  const entry = Buffer.from('console.log("budget docs fixture");\n'.repeat(20));
  const zhenSha = incompressibleBytes(6 * KB);
  const css = Buffer.from('.budget{display:block}\n'.repeat(50));
  const zhenShaFiles = options.zhenShaFiles ?? [ZHEN_SHA_FILE];
  const assets = join(dir, 'dist', 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(
    join(dir, 'dist', 'index.html'),
    `<!doctype html><script type="module" crossorigin src="/assets/${ENTRY_FILE}"></script>`,
  );
  writeFileSync(join(assets, ENTRY_FILE), entry);
  for (const file of zhenShaFiles) {
    writeFileSync(join(assets, file), zhenSha);
  }
  writeFileSync(join(assets, 'index-abc123.css'), css);

  const entryGzipBytes = gzipSync(entry).length;
  const cssGzipBytes = gzipSync(css).length;
  const zhenShaChunkGzipBytes = gzipSync(zhenSha).length;
  const zhenShaGzipBytes = zhenShaChunkGzipBytes * zhenShaFiles.length;
  const measured: Measured = {
    entryBytes: entry.length,
    entryGzipBytes,
    allJsGzipBytes: entryGzipBytes + zhenShaGzipBytes,
    cssGzipBytes,
    zhenShaGzipBytes,
  };

  const fresh = freshDocs(measured, zhenShaFiles[0] ?? STALE_CHUNK_FILE);
  const docs = options.mutateDocs ? options.mutateDocs(fresh, measured) : staleDocs(fresh);
  writeFileSync(join(dir, 'README.md'), docs.readme);
  mkdirSync(join(dir, 'docs'), { recursive: true });
  writeFileSync(join(dir, 'docs', 'framework.md'), docs.framework);

  const freshBaselineText = freshBaseline(measured);
  const baselineText = options.mutateBaseline
    ? options.mutateBaseline(freshBaselineText, measured)
    : staleBaseline(freshBaselineText);
  writeFileSync(join(dir, BASELINE_RELATIVE_PATH), baselineText);

  if (options.skipDist === true) {
    rmSync(join(dir, 'dist'), { recursive: true, force: true });
  }

  return { dir, measured };
}

function freshDocs(measured: Measured, chunkFile: string): Docs {
  return {
    readme: [
      '# Playground fixture',
      '',
      '## 验证',
      '',
      '```bash',
      'npm run test:unit    # 1 passed',
      'npm run check:budget # 通过，实际输出：',
      `# Entry JS: ${kb(measured.entryBytes)} KB (${kb(measured.entryGzipBytes)} KB gzip)`,
      `# All JS chunks: ${kb(measured.allJsGzipBytes)} KB gzip (2D game budget 180 KB)`,
      `# CSS: ${kb(measured.cssGzipBytes)} KB gzip`,
      `# Zhen Sha view JS: ${chunkFile} ${kb(measured.zhenShaGzipBytes)} KB gzip (per-game budget 35 KB)`,
      '# Budget check OK: shell is engine-free and within the 2D download budget.',
      '```',
      '',
      '## 其他',
      '',
      '无关内容。',
      '',
    ].join('\n'),
    framework: [
      '# Framework fixture',
      '',
      '## 14. 性能与已知限制',
      '',
      `- 入口 JS 约 ${kb(measured.entryGzipBytes)} KB gzip；全部 JS chunk 合计 ≤180 KB gzip（当前约 ${kb(measured.allJsGzipBytes)} KB gzip），并匹配 \`dist/assets/zhen-sha-view-*.js\` 要求合计 ≤35 KB gzip（当前约 ${kb(measured.zhenShaGzipBytes)} KB gzip）；当前文件名 \`${chunkFile}\`：fixture。`,
      '',
      '## 15. 其他',
      '',
      '无关内容。',
      '',
    ].join('\n'),
  };
}

function freshBaseline(measured: Measured): string {
  return `${JSON.stringify(
    {
      unitTests: 12345,
      entryGzipBytes: measured.entryGzipBytes,
      totalJsGzipBytes: measured.allJsGzipBytes,
      checks: {
        lint: 'pass',
        'check:budget': 'pass',
        'verify:doc-counts': 'pass',
        'verify:screenshots:doc-dims': 'pass',
        'verify:screenshots:sha256': 'pass',
        'verify:screenshots:webkit': 'pass',
      },
    },
    null,
    2,
  )}\n`;
}

function staleReadme(readme: string): string {
  return readme
    .replace(
      /Entry JS: [\d.]+ KB \([\d.]+ KB gzip\)/,
      `Entry JS: ${STALE_KB} KB (${STALE_KB} KB gzip)`,
    )
    .replace(/All JS chunks: [\d.]+ KB gzip/, `All JS chunks: ${STALE_KB} KB gzip`)
    .replace(/CSS: [\d.]+ KB gzip/, `CSS: ${STALE_KB} KB gzip`)
    .replace(
      /Zhen Sha view JS: \S+\.js [\d.]+ KB gzip/,
      `Zhen Sha view JS: ${STALE_CHUNK_FILE} ${STALE_KB} KB gzip`,
    );
}

function staleFramework(framework: string): string {
  return framework
    .replace(/入口 JS 约 [\d.]+ KB gzip/, `入口 JS 约 ${STALE_KB} KB gzip`)
    .replace(/（当前约 [\d.]+ KB gzip），并匹配/, `（当前约 ${STALE_KB} KB gzip），并匹配`)
    .replace(
      /要求合计 ≤35 KB gzip（当前约 [\d.]+ KB gzip）/,
      `要求合计 ≤35 KB gzip（当前约 ${STALE_KB} KB gzip）`,
    )
    .replace(/当前文件名 `[^`]+`/, `当前文件名 \`${STALE_CHUNK_FILE}\``);
}

function staleDocs(docs: Docs): Docs {
  return {
    readme: staleReadme(docs.readme),
    framework: staleFramework(docs.framework),
  };
}

function staleBaseline(text: string): string {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  parsed.entryGzipBytes = Number(parsed.entryGzipBytes) + 1;
  parsed.totalJsGzipBytes = Number(parsed.totalJsGzipBytes) + 1;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

function replaceLine(text: string, marker: string, mutate: (line: string) => string): string {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`找不到包含「${marker}」的行`);
  lines[index] = mutate(lines[index] ?? '');
  return lines.join('\n');
}

function removeLine(text: string, marker: string): string {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`找不到包含「${marker}」的行`);
  lines.splice(index, 1);
  return lines.join('\n');
}

function readFixtureDocs(dir: string): {
  readme: string;
  framework: string;
  baseline: string;
} {
  return {
    readme: readFileSync(join(dir, 'README.md'), 'utf8'),
    framework: readFileSync(join(dir, 'docs', 'framework.md'), 'utf8'),
    baseline: readFileSync(join(dir, BASELINE_RELATIVE_PATH), 'utf8'),
  };
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(cwd: string, args: readonly string[] = []): CliResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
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

describe('sync-budget-docs CLI writing', () => {
  it('writes the measured budget numbers, chunk filename and exact bytes into all three documents', () => {
    const fixture = makeFixture();

    const result = runCli(fixture.dir);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('updated README.md');
    expect(result.stdout).toContain('updated docs/framework.md');
    expect(result.stdout).toContain('updated docs/score-baseline.json');

    const docs = readFixtureDocs(fixture.dir);
    const expected = freshDocs(fixture.measured, ZHEN_SHA_FILE);
    expect(docs.readme).toBe(expected.readme);
    expect(docs.framework).toBe(expected.framework);
    expect(docs.baseline).toBe(freshBaseline(fixture.measured));

    const baseline = parseBaseline(docs.baseline);
    expect(baseline.entryGzipBytes).toBe(fixture.measured.entryGzipBytes);
    expect(baseline.totalJsGzipBytes).toBe(fixture.measured.allJsGzipBytes);
    expect(baseline.unitTests).toBe(12345);
  });

  it('is idempotent: a second run reports no changes and leaves every byte untouched', () => {
    const fixture = makeFixture();
    const first = runCli(fixture.dir);
    expect(first.status).toBe(0);
    const afterFirst = readFixtureDocs(fixture.dir);

    const second = runCli(fixture.dir);

    expect(second.status).toBe(0);
    expect(second.stderr).toBe('');
    expect(second.stdout).toContain('无需修改');
    expect(second.stdout).not.toContain('updated ');
    expect(readFixtureDocs(fixture.dir)).toEqual(afterFirst);
  });

  it('writes only the files whose contents change', () => {
    const fixture = makeFixture({
      mutateDocs: (docs) => ({ ...docs, readme: staleReadme(docs.readme) }),
      mutateBaseline: (text) => text,
    });
    const old = new Date('2000-01-01T00:00:00Z');
    const frameworkPath = join(fixture.dir, 'docs', 'framework.md');
    const baselinePath = join(fixture.dir, BASELINE_RELATIVE_PATH);
    utimesSync(frameworkPath, old, old);
    utimesSync(baselinePath, old, old);

    const result = runCli(fixture.dir);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('updated README.md');
    expect(result.stdout).not.toContain('updated docs/framework.md');
    expect(result.stdout).not.toContain('updated docs/score-baseline.json');
    expect(statSync(frameworkPath).mtime.getTime()).toBe(old.getTime());
    expect(statSync(baselinePath).mtime.getTime()).toBe(old.getTime());
    expect(readFixtureDocs(fixture.dir).readme).toBe(
      freshDocs(fixture.measured, ZHEN_SHA_FILE).readme,
    );
  });
});

describe('sync-budget-docs CLI help and usage', () => {
  it.each(['--help', '-h'])('prints usage for %s without needing dist or documents', (flag) => {
    const dir = makeTempDir();

    const result = runCli(dir, [flag]);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Usage: node scripts/sync-budget-docs.mjs');
    expect(result.stdout).toContain('README.md');
    expect(result.stdout).toContain('docs/framework.md');
    expect(result.stdout).toContain(BASELINE_RELATIVE_PATH);
    expect(result.stdout).toContain('Exit codes:');
  });

  it('rejects unknown options with exit code 2 and usage', () => {
    const dir = makeTempDir();

    const result = runCli(dir, ['--bogus']);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('unknown option: --bogus');
    expect(result.stderr).toContain('Usage: node scripts/sync-budget-docs.mjs');
  });
});

describe('sync-budget-docs CLI errors', () => {
  it('exits 2 with a build prompt when dist/ is missing and writes nothing', () => {
    const fixture = makeFixture({ skipDist: true });
    const before = readFixtureDocs(fixture.dir);

    const result = runCli(fixture.dir);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('dist/index.html is missing');
    expect(result.stderr).toContain('npm run build');
    expect(readFixtureDocs(fixture.dir)).toEqual(before);
  });

  it('exits 1 and names README.md when its budget line cannot be parsed', () => {
    const fixture = makeFixture({
      mutateDocs: (docs) => ({
        ...staleDocs(docs),
        readme: removeLine(staleReadme(docs.readme), 'CSS:'),
      }),
    });
    const before = readFixtureDocs(fixture.dir);

    const result = runCli(fixture.dir);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('README.md');
    expect(result.stderr).toContain('CSS:');
    expect(readFixtureDocs(fixture.dir)).toEqual(before);
  });

  it('exits 1 and names the baseline when docs/score-baseline.json is malformed', () => {
    const fixture = makeFixture({
      mutateBaseline: () => '{ "unitTests": 1,\n',
    });
    const before = readFixtureDocs(fixture.dir);

    const result = runCli(fixture.dir);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(BASELINE_RELATIVE_PATH);
    expect(result.stderr).toContain('不是合法的 JSON');
    expect(readFixtureDocs(fixture.dir)).toEqual(before);
  });

  it('exits 2 with a path-named error when a document is missing', () => {
    const fixture = makeFixture();
    rmSync(join(fixture.dir, 'docs', 'framework.md'));
    const readmeBefore = readFileSync(join(fixture.dir, 'README.md'), 'utf8');

    const result = runCli(fixture.dir);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('无法读取 docs/framework.md');
    expect(readFileSync(join(fixture.dir, 'README.md'), 'utf8')).toBe(readmeBefore);
  });

  it.each([
    { name: 'no zhen-sha chunk', zhenShaFiles: [], count: '0' },
    {
      name: 'two zhen-sha chunks',
      zhenShaFiles: [ZHEN_SHA_FILE, EXTRA_ZHEN_SHA_FILE],
      count: '2',
    },
  ])(
    'exits 1 and reports the anomalous count when dist/ has $name',
    ({ zhenShaFiles, count }) => {
      const fixture = makeFixture({ zhenShaFiles });
      const before = readFixtureDocs(fixture.dir);

      const result = runCli(fixture.dir);

      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('Zhen Sha view JS');
      expect(result.stderr).toContain(`实际 ${count} 个`);
      expect(readFixtureDocs(fixture.dir)).toEqual(before);
    },
  );

  it('exits 1 when a README budget line is duplicated instead of guessing', () => {
    const fixture = makeFixture({
      mutateDocs: (docs) => {
        const stale = staleDocs(docs);
        return {
          ...stale,
          readme: replaceLine(stale.readme, 'All JS chunks:', (line) => `${line}\n${line}`),
        };
      },
    });
    const before = readFixtureDocs(fixture.dir);

    const result = runCli(fixture.dir);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('README.md');
    expect(result.stderr).toContain('All JS chunks:');
    expect(readFixtureDocs(fixture.dir)).toEqual(before);
  });
});
