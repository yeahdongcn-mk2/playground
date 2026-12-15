import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  E2eDocCountsError,
  PLAYWRIGHT_LIST_ARGS,
  PLAYWRIGHT_LIST_CACHE_ENV,
  PLAYWRIGHT_LIST_REPORT_PATH,
  collectPlaywrightList,
  collectPlaywrightListSync,
  parseDocumentedE2eCount,
  parsePlaywrightList,
  resetPlaywrightListCache,
  verifyE2eDocCounts,
} from '../../scripts/lib/e2e-doc-counts.mjs';
import type {
  PlaywrightListSpawnSync,
} from '../../scripts/lib/e2e-doc-counts.mjs';

/**
 * Contract tests for the shared e2e doc-count parser and single-shot
 * Playwright `--list` collector.
 *
 * `e2e-doc-counts.test.ts` and the #1208 closure guard
 * (`evidence-plan-1208-closure.test.ts`) have both migrated to this shared
 * module (`scripts/lib/e2e-doc-counts.mjs`) for parsing and
 * `collectPlaywrightListSync()`; this suite continues to lock the shared
 * module's behaviour against the same documented-count and manifest cases,
 * and proves repeated / concurrent collection spawns at most once and reuses
 * the cache.
 */

const EXPECTED_E2E_COUNTS = {
  total: 387,
  chromium: 195,
  mobile: 100,
  mobileWebkit: 92,
} as const;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-doc-counts-shared-'));
  tempDirs.push(dir);
  return dir;
}

function fakeSpawn(stdout: string): {
  spawn: PlaywrightListSpawnSync;
  calls: () => number;
} {
  let calls = 0;
  const spawn: PlaywrightListSpawnSync = () => {
    calls += 1;
    return { status: 0, stdout, stderr: '' };
  };
  return { spawn, calls: () => calls };
}

function docsWithE2eCounts(counts: {
  total: number;
  chromium: number;
  mobile: number;
  mobileWebkit: number;
}) {
  return [
    {
      path: 'README.md',
      text: `# README\n\nnpm run test:e2e     # ${counts.total} passed（桌面 ${counts.chromium} + 手机 ${counts.mobile} + WebKit ${counts.mobileWebkit}）\n`,
    },
    {
      path: 'docs/framework.md',
      text: `当前提交本地通过：\`npm run test:unit\` 1603 passed；\`npm run test:e2e\` ${counts.total} passed（桌面 ${counts.chromium} + 手机 ${counts.mobile} + WebKit ${counts.mobileWebkit}）。\n`,
    },
  ];
}

function playwrightListJson(
  counts: Record<string, number>,
  resultsPerTest = 1,
): string {
  const specs = Object.entries(counts).flatMap(([projectName, count]) =>
    Array.from({ length: count }, (_, index) => ({
      title: `${projectName} spec ${index + 1}`,
      file: 'fixture.spec.ts',
      tests: [
        {
          projectName,
          // Playwright retries show up as extra results, not extra tests.
          results: Array.from({ length: resultsPerTest }, () => ({
            status: 'passed',
          })),
        },
      ],
    })),
  );

  return JSON.stringify({
    config: { rootDir: '/tmp/tests/e2e' },
    suites: [
      {
        title: 'fixture.spec.ts',
        file: 'fixture.spec.ts',
        suites: [{ title: 'nested group', file: 'fixture.spec.ts', specs }],
      },
    ],
    errors: [],
    stats: { expected: 0, skipped: 0, unexpected: 0, flaky: 0 },
  });
}

function measuredCounts(reportText: string) {
  const measured = parsePlaywrightList(reportText, 'fixture.json');
  return {
    total: measured.total,
    chromium: measured.byProject.chromium ?? 0,
    mobile: measured.byProject.mobile ?? 0,
    mobileWebkit: measured.byProject['mobile-webkit'] ?? 0,
  };
}

beforeEach(() => {
  resetPlaywrightListCache();
});

afterEach(() => {
  resetPlaywrightListCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('parseDocumentedE2eCount', () => {
  it('parses the README and docs/framework forms with the real line number', () => {
    const readme = [
      '# README',
      '',
      'npm run test:e2e     # 155 passed（桌面 87 + 手机 36 + WebKit 32）',
    ].join('\n');
    expect(parseDocumentedE2eCount(readme, 'README.md')).toEqual({
      line: 3,
      total: 155,
      chromium: 87,
      mobile: 36,
      mobileWebkit: 32,
    });

    const framework =
      '当前提交：`npm run test:unit` 1585 passed；`npm run test:e2e` 155 passed（桌面 87 + 手机 36 + WebKit 32）。';
    expect(parseDocumentedE2eCount(framework, 'docs/framework.md')).toEqual({
      line: 1,
      total: 155,
      chromium: 87,
      mobile: 36,
      mobileWebkit: 32,
    });
  });

  it('skips command mentions without a count and reports the count line', () => {
    const text = [
      '| `npm run test:e2e` | 先构建，再跑全部 Playwright 项目 |',
      '',
      'npm run test:e2e     # 155 passed（桌面 87 + 手机 36 + WebKit 32）',
    ].join('\n');

    expect(parseDocumentedE2eCount(text, 'README.md').line).toBe(3);
  });

  it('throws when a command line has no "N passed" count', () => {
    expect(() =>
      parseDocumentedE2eCount('npm run test:e2e\n', 'README.md'),
    ).toThrow(E2eDocCountsError);
    expect(() =>
      parseDocumentedE2eCount('npm run test:e2e\n', 'README.md'),
    ).toThrow(/README\.md: npm run test:e2e 同行缺少/);
  });

  it('throws when the count line omits the project breakdown', () => {
    expect(() =>
      parseDocumentedE2eCount('npm run test:e2e # 155 passed\n', 'README.md'),
    ).toThrow(/缺少分项/);
  });

  it('throws when the document never mentions the e2e command', () => {
    expect(() =>
      parseDocumentedE2eCount('# no command here\n', 'docs/framework.md'),
    ).toThrow(/找不到 npm run test:e2e/);
  });
});

describe('parsePlaywrightList', () => {
  it('walks nested suites and counts tests per Playwright project', () => {
    const report = playwrightListJson({
      chromium: 2,
      mobile: 1,
      'mobile-webkit': 1,
    });

    expect(measuredCounts(report)).toEqual({
      total: 4,
      chromium: 2,
      mobile: 1,
      mobileWebkit: 1,
    });
  });

  it('counts a retried test once instead of once per result', () => {
    const report = playwrightListJson({ chromium: 1, mobile: 1 }, 3);

    expect(measuredCounts(report)).toEqual({
      total: 2,
      chromium: 1,
      mobile: 1,
      mobileWebkit: 0,
    });
  });

  it('rejects invalid JSON with a clear error', () => {
    expect(() => parsePlaywrightList('not json', 'fixture.json')).toThrow(
      E2eDocCountsError,
    );
    expect(() => parsePlaywrightList('not json', 'fixture.json')).toThrow(
      /fixture\.json: 不是合法的 JSON/,
    );
  });

  it('rejects malformed suite, spec and test shapes', () => {
    expect(() => parsePlaywrightList('{}', 'fixture.json')).toThrow(
      /fixture\.json: 顶层缺少 suites 数组/,
    );
    expect(() =>
      parsePlaywrightList(JSON.stringify({ suites: [null] }), 'fixture.json'),
    ).toThrow(/suites 中的条目不是对象/);
    expect(() =>
      parsePlaywrightList(
        JSON.stringify({ suites: [{ title: 'fixture', specs: 'bad' }] }),
        'fixture.json',
      ),
    ).toThrow(/fixture 的 specs 不是数组/);
    expect(() =>
      parsePlaywrightList(
        JSON.stringify({ suites: [{ title: 'fixture', specs: [{}] }] }),
        'fixture.json',
      ),
    ).toThrow(/fixture 的 spec 缺少 tests 数组/);
    expect(() =>
      parsePlaywrightList(
        JSON.stringify({ suites: [{ title: 'fixture', specs: [{ tests: [{}] }] }] }),
        'fixture.json',
      ),
    ).toThrow(/fixture 中的 test 缺少 projectName/);
    expect(() =>
      parsePlaywrightList(
        JSON.stringify({
          suites: [{ title: 'fixture', specs: [{ tests: [{ projectName: '' }] }] }],
        }),
        'fixture.json',
      ),
    ).toThrow(/fixture 中的 test 的 projectName 为空/);
    expect(() =>
      parsePlaywrightList(
        JSON.stringify({ suites: [{ title: 'fixture', suites: 'bad' }] }),
        'fixture.json',
      ),
    ).toThrow(/fixture 的 suites 不是数组/);
  });
});

describe('verifyE2eDocCounts', () => {
  it('passes when both documents and the manifest match the locked counts', () => {
    const verification = verifyE2eDocCounts({
      documents: docsWithE2eCounts(EXPECTED_E2E_COUNTS),
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    expect(verification.problems).toEqual([]);
    expect(verification.measured.total).toBe(EXPECTED_E2E_COUNTS.total);
    expect(verification.documented.map((document) => document.file)).toEqual([
      'README.md',
      'docs/framework.md',
    ]);
  });

  it('reports documented and manifest mismatches with their values', () => {
    const documented = {
      ...EXPECTED_E2E_COUNTS,
      total: EXPECTED_E2E_COUNTS.total - 1,
      chromium: EXPECTED_E2E_COUNTS.chromium - 1,
    };
    const verification = verifyE2eDocCounts({
      documents: docsWithE2eCounts(documented),
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    expect(verification.problems).toHaveLength(4);
    expect(verification.problems[0]).toMatchObject({
      kind: 'documented-mismatch',
      file: 'README.md',
      field: 'total',
      documented: EXPECTED_E2E_COUNTS.total - 1,
      measured: EXPECTED_E2E_COUNTS.total,
    });
    expect(verification.problems[0]?.reason).toContain('文档总数写');

    const drifted = {
      ...EXPECTED_E2E_COUNTS,
      total: EXPECTED_E2E_COUNTS.total + 1,
      chromium: EXPECTED_E2E_COUNTS.chromium + 1,
    };
    const manifestDrift = verifyE2eDocCounts({
      documents: docsWithE2eCounts(drifted),
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium + 1,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });
    expect(manifestDrift.problems[0]).toMatchObject({
      kind: 'measured-mismatch',
      field: 'total',
    });
    expect(manifestDrift.problems[0]?.reason).toContain('锁定的 387 条');
  });

  it('reports an unknown Playwright project instead of folding it into the total', () => {
    const verification = verifyE2eDocCounts({
      documents: docsWithE2eCounts(EXPECTED_E2E_COUNTS),
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
        firefox: 1,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    expect(
      verification.problems.some(
        (problem) =>
          problem.field === null &&
          problem.measured === 1 &&
          problem.reason.includes('未纳入计数的项目 firefox'),
      ),
    ).toBe(true);
  });

  it('reports a document whose e2e count line cannot be parsed', () => {
    const verification = verifyE2eDocCounts({
      documents: [
        ...docsWithE2eCounts(EXPECTED_E2E_COUNTS),
        { path: 'docs/snake-design.md', text: '运行 `npm run test:e2e` 即可。\n' },
      ],
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    expect(verification.problems).toHaveLength(1);
    expect(verification.problems[0]).toMatchObject({
      kind: 'missing-count',
      file: 'docs/snake-design.md',
      line: null,
      measured: EXPECTED_E2E_COUNTS.total,
    });
    expect(verification.problems[0]?.reason).toContain('同行缺少');
  });

  it('rejects a non-array documents argument', () => {
    expect(() =>
      verifyE2eDocCounts({
        // @ts-expect-error deliberately exercising the runtime guard
        documents: null,
        reportText: '{}',
        expected: EXPECTED_E2E_COUNTS,
      }),
    ).toThrow(/documents 必须是文档数组/);
  });
});

describe('shared Playwright --list collector', () => {
  it('spawns once for repeated sync calls and reuses the cached report', () => {
    const report = playwrightListJson({ chromium: 1, mobile: 1 });
    const { spawn, calls } = fakeSpawn(report);

    const first = collectPlaywrightListSync({
      cacheFile: null,
      spawnSync: spawn,
    });
    const second = collectPlaywrightListSync({
      cacheFile: null,
      spawnSync: spawn,
    });

    expect(calls()).toBe(1);
    expect(first.fromCache).toBe(false);
    expect(second.fromCache).toBe(true);
    expect(second.reportText).toBe(report);
    expect(second.reportPath).toBe(PLAYWRIGHT_LIST_REPORT_PATH);
    expect(parsePlaywrightList(second.reportText, second.reportPath)).toEqual({
      total: 2,
      byProject: { chromium: 1, mobile: 1 },
    });
  });

  it('spawns once for concurrent async calls and then reuses the cache', async () => {
    const report = playwrightListJson({ chromium: 2 });
    const { spawn, calls } = fakeSpawn(report);
    const options = { cacheFile: null, spawnSync: spawn };

    const results = await Promise.all([
      collectPlaywrightList(options),
      collectPlaywrightList(options),
      collectPlaywrightList(options),
    ]);

    expect(calls()).toBe(1);
    expect(results.map((result) => result.reportText)).toEqual([
      report,
      report,
      report,
    ]);
    expect(results.map((result) => result.fromCache)).toEqual([
      false,
      false,
      false,
    ]);

    const later = collectPlaywrightListSync(options);
    expect(calls()).toBe(1);
    expect(later.fromCache).toBe(true);
  });

  it('collects once through the Vitest global setup cache', () => {
    const cacheFile = process.env[PLAYWRIGHT_LIST_CACHE_ENV];
    expect(cacheFile, 'vitest globalSetup 应设置清单缓存文件').toBeTruthy();
    expect(existsSync(cacheFile ?? '')).toBe(true);

    const unexpectedSpawn: PlaywrightListSpawnSync = () => {
      throw new Error('global cache should be reused without spawning');
    };
    const collection = collectPlaywrightListSync({
      spawnSync: unexpectedSpawn,
    });

    expect(collection.fromCache).toBe(true);
    expect(collection.reportPath).toBe(PLAYWRIGHT_LIST_REPORT_PATH);
    const measured = parsePlaywrightList(
      collection.reportText,
      collection.reportPath,
    );
    expect(measured.total).toBeGreaterThan(0);
    expect(Object.keys(measured.byProject).sort()).toEqual([
      'chromium',
      'mobile',
      'mobile-webkit',
    ]);
  });

  it('reuses a global cache file before spawning', () => {
    const dir = makeTempDir();
    const cacheFile = join(dir, 'playwright-list.json');
    const report = playwrightListJson({ chromium: 1, 'mobile-webkit': 1 });
    writeFileSync(cacheFile, report, 'utf8');

    let calls = 0;
    const spawn: PlaywrightListSpawnSync = () => {
      calls += 1;
      return { status: 0, stdout: '{}', stderr: '' };
    };

    const collection = collectPlaywrightListSync({
      cacheFile,
      spawnSync: spawn,
    });

    expect(calls).toBe(0);
    expect(collection.fromCache).toBe(true);
    expect(collection.reportText).toBe(report);
    expect(PLAYWRIGHT_LIST_ARGS).toEqual([
      'test',
      '--list',
      '--reporter=json',
    ]);
  });

  it('throws a clear error when the spawn exits non-zero or fails to start', () => {
    const failing: PlaywrightListSpawnSync = () => ({
      status: 2,
      stdout: '',
      stderr: 'manifest exploded',
    });
    expect(() =>
      collectPlaywrightListSync({ cacheFile: null, spawnSync: failing }),
    ).toThrow(E2eDocCountsError);
    expect(() =>
      collectPlaywrightListSync({ cacheFile: null, spawnSync: failing }),
    ).toThrow(/playwright test --list 退出码 2：manifest exploded/);

    resetPlaywrightListCache();
    const broken: PlaywrightListSpawnSync = () => ({
      status: null,
      stdout: '',
      stderr: '',
      error: new Error('ENOENT playwright'),
    });
    expect(() =>
      collectPlaywrightListSync({ cacheFile: null, spawnSync: broken }),
    ).toThrow(/playwright test --list 启动失败：ENOENT playwright/);
  });
});
