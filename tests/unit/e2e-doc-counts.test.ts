import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  E2eDocCountsError,
  PLAYWRIGHT_LIST_REPORT_PATH,
  collectPlaywrightListSync,
  parseDocumentedE2eCount,
  parsePlaywrightList,
  verifyE2eDocCounts,
} from '../../scripts/lib/e2e-doc-counts.mjs';
import type {
  E2eCounts,
  E2eDocument,
  PlaywrightListCounts,
} from '../../scripts/lib/e2e-doc-counts.mjs';

/**
 * Guard the whole-project e2e count documented next to `npm run test:e2e`.
 *
 * The count means the number of tests in Playwright's `--list` manifest, not
 * retries: every spec contributes once per project that runs it. Actual pass /
 * fail status stays with the CI `End-to-end tests` step; this test only keeps
 * the documentation and the committed Playwright suite in sync.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Documents that record the whole-project `npm run test:e2e` count. */
const E2E_DOC_PATHS = [
  'README.md',
  'docs/framework.md',
  'docs/snake-design.md',
] as const;

/**
 * Locked e2e manifest counts, split by Playwright project.
 *
 * Update this together with README.md / docs/framework.md / docs/snake-design.md
 * when a spec is added or removed; the test then fails until both the docs and
 * this lock agree with the `playwright test --list` output.
 */
const EXPECTED_E2E_COUNTS = {
  total: 622,
  chromium: 274,
  mobile: 178,
  mobileWebkit: 170,
} as const;

function projectCount(measurement: PlaywrightListCounts, project: string): number {
  return measurement.byProject[project] ?? 0;
}

function docsWithE2eCounts(counts: E2eCounts): E2eDocument[] {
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

function measuredCounts(reportText: string): E2eCounts {
  const measured = parsePlaywrightList(reportText, 'fixture.json');
  return {
    total: measured.total,
    chromium: projectCount(measured, 'chromium'),
    mobile: projectCount(measured, 'mobile'),
    mobileWebkit: projectCount(measured, 'mobile-webkit'),
  };
}

describe('parseDocumentedE2eCount', () => {
  it('parses the README "npm run test:e2e # N passed (breakdown)" form', () => {
    const text = [
      '# README',
      '',
      'npm run test:e2e     # 155 passed（桌面 87 + 手机 36 + WebKit 32）',
    ].join('\n');

    expect(parseDocumentedE2eCount(text, 'README.md')).toEqual({
      line: 3,
      total: 155,
      chromium: 87,
      mobile: 36,
      mobileWebkit: 32,
    });
  });

  it('parses the docs/framework "`npm run test:e2e` N passed" form', () => {
    const text =
      '当前提交：`npm run test:unit` 1585 passed；`npm run test:e2e` 155 passed（桌面 87 + 手机 36 + WebKit 32）。';

    expect(parseDocumentedE2eCount(text, 'docs/framework.md')).toEqual({
      line: 1,
      total: 155,
      chromium: 87,
      mobile: 36,
      mobileWebkit: 32,
    });
  });

  it('skips command mentions without a count and reports the real line', () => {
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

  it('rejects a report without a suites array', () => {
    expect(() => parsePlaywrightList('{}', 'fixture.json')).toThrow(
      /fixture\.json: 顶层缺少 suites 数组/,
    );
  });

  it('rejects a test without a projectName instead of guessing its project', () => {
    const report = JSON.stringify({
      suites: [{ title: 'fixture', specs: [{ tests: [{}] }] }],
    });

    expect(() => parsePlaywrightList(report, 'fixture.json')).toThrow(
      /fixture\.json: fixture 中的 test 缺少 projectName/,
    );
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

  it('reports a documented total mismatch with the documented and measured values', () => {
    const documented = { ...EXPECTED_E2E_COUNTS, total: EXPECTED_E2E_COUNTS.total - 1 };
    const verification = verifyE2eDocCounts({
      documents: docsWithE2eCounts(documented),
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    expect(verification.problems).toHaveLength(2);
    expect(verification.problems[0]).toMatchObject({
      kind: 'documented-mismatch',
      file: 'README.md',
      field: 'total',
      documented: EXPECTED_E2E_COUNTS.total - 1,
      measured: EXPECTED_E2E_COUNTS.total,
    });
    expect(verification.problems[0]?.reason).toContain(
      `文档总数写 ${EXPECTED_E2E_COUNTS.total - 1} 条`,
    );
    expect(verification.problems[0]?.reason).toContain(
      `Playwright 清单实测 ${EXPECTED_E2E_COUNTS.total} 条`,
    );
  });

  it('reports a documented breakdown mismatch with the documented and measured values', () => {
    const documented = {
      ...EXPECTED_E2E_COUNTS,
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

    expect(verification.problems).toHaveLength(2);
    expect(verification.problems[0]?.field).toBe('chromium');
    expect(verification.problems[0]?.reason).toContain(
      `文档桌面（chromium）分项写 ${EXPECTED_E2E_COUNTS.chromium - 1} 条`,
    );
    expect(verification.problems[0]?.reason).toContain(
      `实测 ${EXPECTED_E2E_COUNTS.chromium} 条`,
    );
  });

  it('reports when the Playwright manifest drifts from the locked counts', () => {
    const drifted = {
      ...EXPECTED_E2E_COUNTS,
      total: EXPECTED_E2E_COUNTS.total + 1,
      chromium: EXPECTED_E2E_COUNTS.chromium + 1,
    };
    const verification = verifyE2eDocCounts({
      documents: docsWithE2eCounts(drifted),
      reportText: playwrightListJson({
        chromium: EXPECTED_E2E_COUNTS.chromium + 1,
        mobile: EXPECTED_E2E_COUNTS.mobile,
        'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    // Neither the docs nor the manifest may silently raise the locked count.
    expect(verification.problems).toHaveLength(2);
    expect(verification.problems[0]).toMatchObject({
      kind: 'measured-mismatch',
      field: 'total',
    });
    expect(verification.problems[0]?.reason).toContain(
      `实测 ${EXPECTED_E2E_COUNTS.total + 1} 条`,
    );
    expect(verification.problems[0]?.reason).toContain(
      `锁定的 ${EXPECTED_E2E_COUNTS.total} 条`,
    );
    expect(verification.problems[1]?.field).toBe('chromium');
  });

  it('reports an unexpected Playwright project instead of folding it into the total', () => {
    const verification = verifyE2eDocCounts({
      documents: docsWithE2eCounts(EXPECTED_E2E_COUNTS),
      reportText: playwrightListJson({
        chromium: 87,
        mobile: 36,
        'mobile-webkit': 32,
        firefox: 1,
      }),
      expected: EXPECTED_E2E_COUNTS,
    });

    expect(verification.problems[0]).toMatchObject({
      kind: 'measured-mismatch',
      field: 'total',
    });
    expect(
      verification.problems.some((problem) =>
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
});

describe('committed e2e documentation', () => {
  it('matches the actual Playwright --list manifest and the locked counts', () => {
    const collection = collectPlaywrightListSync();

    expect(collection.reportPath).toBe(PLAYWRIGHT_LIST_REPORT_PATH);
    expect(
      collection.fromCache,
      '应复用 Vitest globalSetup 缓存的 Playwright 清单',
    ).toBe(true);
    expect(collection.reportText.length).toBeGreaterThan(0);

    const documents = E2E_DOC_PATHS.map((path) => ({
      path,
      text: readFileSync(join(ROOT, path), 'utf8'),
    }));
    const verification = verifyE2eDocCounts({
      documents,
      reportText: collection.reportText,
      reportPath: collection.reportPath,
      expected: EXPECTED_E2E_COUNTS,
    });

    if (verification.problems.length > 0) {
      throw new Error(
        [
          'e2e 文档计数与 Playwright 测试清单不一致：',
          ...verification.problems.map((problem) => `- ${problem.reason}`),
        ].join('\n'),
      );
    }

    expect(verification.measured.total).toBe(EXPECTED_E2E_COUNTS.total);
    expect(verification.measured.byProject).toEqual({
      chromium: EXPECTED_E2E_COUNTS.chromium,
      mobile: EXPECTED_E2E_COUNTS.mobile,
      'mobile-webkit': EXPECTED_E2E_COUNTS.mobileWebkit,
    });
  }, 30_000);
});
