import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only guard for the settings-related Before / After evidence index in
 * `docs/screenshots/README.md` (Issue #2032).
 *
 * The #2029 (reduced-motion CSS root-attribute mirror) and #2051 (app-shell
 * effective motion value) sections index already-committed evidence under
 * `evidence/` without copying PNGs, touching the screenshot tables or editing
 * `capture-sha256-manifest*.json`. This suite pins each section's heading,
 * phase-bound Before / After commits and digests, PR number, relative links,
 * screenshot / matrix / comparison claims, fixed-container recapture recipe and
 * consistency with the evidence README / report, and checks that the existing
 * #2030 / #2031 settings sections keep their recapture recipes.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENSHOTS_DOC_DIR = join(ROOT, 'docs', 'screenshots');
const SCREENSHOTS_DOC_PATH = join(SCREENSHOTS_DOC_DIR, 'README.md');
const DOC_TEXT = readFileSync(SCREENSHOTS_DOC_PATH, 'utf8');

interface Provenance {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface ComparisonScenario {
  readonly scenario: string;
  readonly bytesIdentical: boolean;
  readonly visibleVisualDifference: boolean;
}

interface Comparison {
  readonly scenarios?: readonly ComparisonScenario[];
  readonly bytesIdentical?: boolean;
  readonly visibleVisualDifference?: boolean;
}

interface CaptureReport {
  readonly issue: string;
  readonly pullRequest: number;
  readonly script: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterProductCommit: string;
  readonly afterProductShort: string;
  readonly provenance: {
    readonly before: Provenance;
    readonly after: Provenance;
  };
  readonly screenshots: readonly unknown[];
  readonly matrix: readonly unknown[];
  readonly comparison: Comparison;
}

interface ExpectedComparison {
  readonly scenarios?: Readonly<Record<string, boolean>>;
  readonly bytesIdentical?: boolean;
  readonly visibleVisualDifference?: boolean;
}

interface EvidenceCase {
  readonly issue: string;
  readonly issueNumber: string;
  readonly heading: string;
  readonly evidenceDir: string;
  readonly pullRequest: number;
  readonly beforeCommit: string;
  readonly beforeShort: string;
  readonly beforeDigest: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterDigest: string;
  readonly historicalAfterCommit: string;
  readonly historicalAfterShort: string;
  readonly fileCount: number;
  readonly screenshotCount: number;
  readonly matrixRows: number;
  readonly matrixClaim: string;
  readonly comparisonClaims: readonly string[];
  readonly expectedComparison: ExpectedComparison;
}

const CASES: readonly EvidenceCase[] = [
  {
    issue: '#2029',
    issueNumber: '2029',
    heading:
      '## reduced-motion CSS 根属性镜像 Before/After 来源（Issue #2029 / 子任务 t1）',
    evidenceDir: 'evidence/plan-2029',
    pullRequest: 2060,
    beforeCommit: '6d626366e00b60a62e4c5dc9b9733e88d6c75aff',
    beforeShort: '6d626366',
    beforeDigest:
      '688ac36da818808e58d824e52f9655c1139db2c699e268cb99554d992227f712',
    afterCommit: '215d04e536776af67feeba41542d35a1c0f41196',
    afterShort: '215d04e5',
    afterDigest:
      '9eaf3c6999bb89c751ffba07e76e83fdac211f97dc11c128d666681ca6de3c82',
    historicalAfterCommit: '909e3285d6e6d3cf28b1430f29988bb1270011a7',
    historicalAfterShort: '909e3285',
    fileCount: 180,
    screenshotCount: 6,
    matrixRows: 30,
    matrixClaim: '30 行计算样式矩阵',
    comparisonClaims: [
      '关于页与扫雷截图逐字节一致',
      '镇煞仅停止装饰动画层',
    ],
    expectedComparison: {
      scenarios: {
        about: true,
        minesweeper: true,
        'zhen-sha': false,
      },
    },
  },
  {
    issue: '#2051',
    issueNumber: '2051',
    heading: '## 应用外壳动画生效值 Before/After 来源（Issue #2051 / 子任务 t1）',
    evidenceDir: 'evidence/plan-2051',
    pullRequest: 2050,
    beforeCommit: '0e006f4002e3e7e6ec5835c93c51b0a6a646a45f',
    beforeShort: '0e006f40',
    beforeDigest:
      'c2c0b93dd6a17b3533fe95856b95cbf54b8e29d645917ec2cbe3be957a3908a2',
    afterCommit: 'aee4b9e655d8bb531f1052573a5d05ef568d98dc',
    afterShort: 'aee4b9e6',
    afterDigest:
      '9dc19d442a80f618f61ce5ffedde89566ae9d46c62592254e325fc31e0d992f1',
    historicalAfterCommit: 'f346b3dfaa48941e2d448fc3ee8616fa365a2dfe',
    historicalAfterShort: 'f346b3df',
    fileCount: 180,
    screenshotCount: 4,
    matrixRows: 8,
    matrixClaim: '2×2 动画生效值矩阵',
    comparisonClaims: ['两对同场景截图逐字节一致', '**没有可见的视觉差异**'],
    expectedComparison: {
      bytesIdentical: true,
      visibleVisualDifference: false,
    },
  },
];

/** The body of one level-2 section, up to the next level-2 heading. */
function sectionText(heading: string): string {
  const matches = [...DOC_TEXT.matchAll(new RegExp(`^${escapeRegExp(heading)}$`, 'gm'))];
  expect(
    matches,
    `docs/screenshots/README.md must contain "${heading}" once`,
  ).toHaveLength(1);
  const headingStart = matches[0]?.index ?? -1;
  if (headingStart < 0) {
    throw new Error(`missing heading: ${heading}`);
  }
  const bodyStart = DOC_TEXT.indexOf('\n', headingStart);
  const nextHeading = DOC_TEXT.indexOf('\n## ', bodyStart);
  return DOC_TEXT.slice(
    bodyStart + 1,
    nextHeading === -1 ? undefined : nextHeading + 1,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function bulletLine(section: string, label: string): string {
  const prefix = `- **${label}**：`;
  const line = section.split('\n').find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing ${label} bullet`);
  }
  return line;
}

function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

function captureCommand(evidenceDir: string): string {
  return `npm run screenshots:container -- ${evidenceDir}/capture.mjs`;
}

describe('settings evidence index in docs/screenshots/README.md', () => {
  for (const item of CASES) {
    describe(`${item.issue} Before / After evidence section`, () => {
      const section = sectionText(item.heading);
      const beforeRoot = `.plan/plan-${item.issueNumber}-before`;
      const afterRoot = `.plan/plan-${item.issueNumber}-after`;
      const evidenceReadmePath = join(ROOT, item.evidenceDir, 'README.md');
      const reportPath = join(ROOT, item.evidenceDir, 'capture-report.json');
      const guardPath = `tests/unit/evidence-plan-${item.issueNumber}.test.ts`;

      it('indexes only the evidence directory without adding PNG rows or touching manifests', () => {
        for (const expected of [
          '本节只索引',
          `[\`${item.evidenceDir}/\`](../../${item.evidenceDir}/README.md)`,
          '不复制 PNG 进本目录、不新增本目录截图表格行，也不改 `capture-sha256-manifest*.json` 或历史 PNG',
        ]) {
          expect(section, `missing required wording: ${expected}`).toContain(
            expected,
          );
        }
        expect(section, 'section must not add a Markdown table row').not.toMatch(
          /^\|/m,
        );
        expect(section, 'section must not name a PNG file').not.toMatch(
          /`[^`\n]+\.png`/,
        );
      });

      it('pins each phase to its own Before / After commit, digest and PR number', () => {
        const beforeLine = bulletLine(section, 'Before 基线');
        const afterLine = bulletLine(section, 'After 产品提交');
        for (const expected of [
          item.beforeCommit,
          item.beforeShort,
          item.beforeDigest,
          `${item.fileCount} 个文件`,
          '`origin/main` 可达',
        ]) {
          expect(beforeLine, `Before line missing ${expected}`).toContain(
            expected,
          );
        }
        for (const forbidden of [
          item.afterCommit,
          item.afterDigest,
          item.historicalAfterCommit,
          `PR #${item.pullRequest}`,
        ]) {
          expect(beforeLine, `Before line must not contain ${forbidden}`).not.toContain(
            forbidden,
          );
        }
        for (const expected of [
          item.afterCommit,
          item.afterShort,
          item.afterDigest,
          `${item.fileCount} 个文件`,
          '`origin/main` 可达',
          `PR #${item.pullRequest}`,
          item.historicalAfterCommit,
          item.historicalAfterShort,
          '历史 head 仅作 provenance 说明，不再作为复现 pin',
        ]) {
          expect(afterLine, `After line missing ${expected}`).toContain(expected);
        }
        for (const forbidden of [item.beforeCommit, item.beforeDigest]) {
          expect(afterLine, `After line must not contain ${forbidden}`).not.toContain(
            forbidden,
          );
        }
      });

      it('states the screenshot count, matrix claim and visual comparison facts', () => {
        const evidenceLine = bulletLine(section, '证据');
        const expected = [
          `共 ${item.screenshotCount} 张`,
          item.matrixClaim,
          ...item.comparisonClaims,
          '**不是 mockup**',
          '不是当前工作树混采',
        ];
        for (const marker of expected) {
          expect(evidenceLine, `证据 line missing ${marker}`).toContain(marker);
        }
      });

      it('links the evidence README, capture report and existing structural guard', () => {
        const links = localLinks(section);
        expect(links).toContain(`../../${item.evidenceDir}/README.md`);
        expect(links).toContain(`../../${item.evidenceDir}/capture-report.json`);
        expect(section).toContain(`\`${guardPath}\``);
        for (const link of links) {
          expect(
            existsSync(resolve(SCREENSHOTS_DOC_DIR, link)),
            `relative link does not resolve: ${link}`,
          ).toBe(true);
        }
        expect(section).toContain(`\`tests/unit/settings-evidence-docs.test.ts\``);
      });

      it('documents the fixed-archive expansion and container recapture command', () => {
        const recipeLine = bulletLine(section, '固定归档展开与复采');
        for (const expected of [
          `\`mkdir -p ${beforeRoot} ${afterRoot}\``,
          `\`git archive ${item.beforeShort} | tar -x -C ${beforeRoot}\``,
          `\`git archive ${item.afterShort} | tar -x -C ${afterRoot}\``,
          '`npm run deps:worktree`',
          `\`${captureCommand(item.evidenceDir)}\``,
          `Before \`${item.beforeShort}\``,
          `After \`${item.afterShort}\``,
          item.historicalAfterShort,
          '只作 provenance，不在复现命令中',
        ]) {
          expect(recipeLine, `missing recapture command: ${expected}`).toContain(
            expected,
          );
        }
        expect(recipeLine, 'historical commit must not be a recapture pin').not.toContain(
          `git archive ${item.historicalAfterCommit}`,
        );
        expect(recipeLine, 'historical commit must not be a recapture pin').not.toContain(
          `git archive ${item.historicalAfterShort}`,
        );
      });

      it('keeps the section pins and claims consistent with the evidence README and report', () => {
        const evidenceReadme = readFileSync(evidenceReadmePath, 'utf8');
        const report = JSON.parse(readFileSync(reportPath, 'utf8')) as CaptureReport;
        const command = captureCommand(item.evidenceDir);

        expect(report.issue).toBe(`yeahdongcn-mk2/playground#${item.issueNumber}`);
        expect(report.pullRequest).toBe(item.pullRequest);
        expect(report.script).toBe(`${item.evidenceDir}/capture.mjs`);
        expect(report.captureCommand).toBe(command);
        expect(report.baselineCommit).toBe(item.beforeCommit);
        expect(report.baselineShort).toBe(item.beforeShort);
        expect(report.afterProductCommit).toBe(item.afterCommit);
        expect(report.afterProductShort).toBe(item.afterShort);
        expect(report.provenance).toMatchObject({
          before: {
            commit: item.beforeCommit,
            productTreeSha256: item.beforeDigest,
            fileCount: item.fileCount,
          },
          after: {
            commit: item.afterCommit,
            productTreeSha256: item.afterDigest,
            fileCount: item.fileCount,
          },
        });
        expect(report.screenshots).toHaveLength(item.screenshotCount);
        expect(report.matrix).toHaveLength(item.matrixRows);
        if (item.expectedComparison.scenarios !== undefined) {
          const scenarios = report.comparison.scenarios ?? [];
          expect(
            Object.fromEntries(
              scenarios.map((scenario) => [scenario.scenario, scenario.bytesIdentical]),
            ),
          ).toEqual(item.expectedComparison.scenarios);
          for (const scenario of scenarios) {
            expect(scenario.visibleVisualDifference).toBe(
              !scenario.bytesIdentical,
            );
          }
        } else {
          expect(report.comparison.bytesIdentical).toBe(
            item.expectedComparison.bytesIdentical,
          );
          expect(report.comparison.visibleVisualDifference).toBe(
            item.expectedComparison.visibleVisualDifference,
          );
        }
        expect(item.beforeCommit.startsWith(item.beforeShort)).toBe(true);
        expect(item.afterCommit.startsWith(item.afterShort)).toBe(true);

        for (const expected of [
          item.beforeCommit,
          item.afterCommit,
          item.historicalAfterCommit,
          item.beforeDigest,
          item.afterDigest,
          `PR #${item.pullRequest}`,
          command,
          `git archive ${item.beforeCommit} | tar -x -C ${beforeRoot}`,
          `git archive ${item.afterCommit} | tar -x -C ${afterRoot}`,
          `mkdir -p ${beforeRoot} ${afterRoot}`,
        ]) {
          expect(
            evidenceReadme,
            `evidence README missing consistency fact: ${expected}`,
          ).toContain(expected);
        }

        const pins = extractEvidenceReproPins(section);
        expect(pins.map((pin) => pin.commit)).toEqual([
          item.beforeShort,
          item.afterShort,
        ]);
        const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
        expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
        for (const verdict of summary.skipped) {
          expect(verdict.status).toBe('unknown');
        }
      });
    });
  }

  it('keeps the #2397 正文大小 Before / After section indexed and consistent with its evidence report', () => {
    const heading =
      '## 设置页「正文大小」Before/After 来源（Issue #2397 / 子任务 t0）';
    const section = sectionText(heading);
    const evidenceReadme = readFileSync(
      join(ROOT, 'evidence/plan-2397/README.md'),
      'utf8',
    );
    interface TextScaleReport {
      readonly issue: string;
      readonly script: string;
      readonly captureCommand: string;
      readonly baselineCommit: string;
      readonly baselineShort: string;
      readonly afterProductCommit: string;
      readonly afterProductShort: string;
      readonly provenance: {
        readonly before: Provenance;
        readonly after: Provenance;
      };
      readonly screenshots: readonly unknown[];
      readonly comparisons: readonly {
        readonly bytesIdentical: boolean;
        readonly visibleVisualDifference: boolean;
      }[];
    }
    const report = JSON.parse(
      readFileSync(join(ROOT, 'evidence/plan-2397/capture-report.json'), 'utf8'),
    ) as TextScaleReport;
    const beforeCommit = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
    const beforeShort = 'd11de418';
    const afterCommit = '448c2574c320cbfda67098056f9e624856a32b43';
    const afterShort = '448c2574';
    const beforeDigest =
      '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
    const afterDigest =
      '43c261f3db477e1ded02b0cebb5f1794601014210adeb097bde86bd5d0ffbb2a';
    const beforeRoot = '.plan/plan-2397-before';
    const afterRoot = '.plan/plan-2397-after';
    const command = captureCommand('evidence/plan-2397');

    for (const expected of [
      '本节只索引',
      '[`evidence/plan-2397/`](../../evidence/plan-2397/README.md)',
      '不复制 PNG 进本目录、不新增本目录截图表格行，也不改 `capture-sha256-manifest*.json` 或历史 PNG',
      '`tests/unit/evidence-plan-2397.test.ts`',
      '`tests/unit/settings-evidence-docs.test.ts`',
      '**不是 mockup**',
      '不是当前工作树混采',
    ]) {
      expect(section, `missing required wording: ${expected}`).toContain(
        expected,
      );
    }
    expect(section, 'section must not add a Markdown table row').not.toMatch(
      /^\|/m,
    );
    expect(section, 'section must not name a PNG file').not.toMatch(
      /`[^`\n]+\.png`/,
    );
    const links = localLinks(section);
    for (const link of links) {
      expect(
        existsSync(resolve(SCREENSHOTS_DOC_DIR, link)),
        `relative link does not resolve: ${link}`,
      ).toBe(true);
    }
    expect(links).toContain('../../evidence/plan-2397/README.md');
    expect(links).toContain('../../evidence/plan-2397/capture-report.json');

    for (const expected of [
      beforeCommit,
      beforeShort,
      beforeDigest,
      '204 个文件',
      afterCommit,
      afterShort,
      afterDigest,
      '205 个文件',
      command,
      `\`mkdir -p ${beforeRoot} ${afterRoot}\``,
      `\`git archive ${beforeShort} | tar -x -C ${beforeRoot}\``,
      `\`git archive ${afterShort} | tar -x -C ${afterRoot}\``,
      '`npm run deps:worktree`',
      `Before \`${beforeShort}\``,
      `After \`${afterShort}\``,
    ]) {
      expect(section, `missing #2397 fact: ${expected}`).toContain(expected);
    }

    expect(report.issue).toBe('yeahdongcn-mk2/playground#2397');
    expect(report.script).toBe('evidence/plan-2397/capture.mjs');
    expect(report.captureCommand).toBe(command);
    expect(report.baselineCommit).toBe(beforeCommit);
    expect(report.baselineShort).toBe(beforeShort);
    expect(report.afterProductCommit).toBe(afterCommit);
    expect(report.afterProductShort).toBe(afterShort);
    expect(report.provenance).toMatchObject({
      before: {
        commit: beforeCommit,
        productTreeSha256: beforeDigest,
        fileCount: 204,
      },
      after: {
        commit: afterCommit,
        productTreeSha256: afterDigest,
        fileCount: 205,
      },
    });
    expect(report.screenshots).toHaveLength(6);
    expect(report.comparisons).toHaveLength(4);
    for (const comparison of report.comparisons) {
      expect(comparison.bytesIdentical).toBe(false);
      expect(comparison.visibleVisualDifference).toBe(true);
    }
    for (const expected of [
      beforeCommit,
      afterCommit,
      beforeDigest,
      afterDigest,
      command,
      `git archive ${beforeCommit} | tar -x -C ${beforeRoot}`,
      `git archive ${afterCommit} | tar -x -C ${afterRoot}`,
      `mkdir -p ${beforeRoot} ${afterRoot}`,
    ]) {
      expect(
        evidenceReadme,
        `evidence README missing consistency fact: ${expected}`,
      ).toContain(expected);
    }
    const pins = extractEvidenceReproPins(section);
    expect(pins.map((pin) => pin.commit)).toEqual([beforeShort, afterShort]);
    // Before must stay origin/main-reachable; After is the current task's
    // product commit (pre-merge branch head), so only the baseline pin can be
    // proven against origin/main before merge, matching the #2135 guard.
    const beforePins = pins.filter((pin) => pin.commit === beforeShort);
    expect(beforePins).toHaveLength(1);
    const summary = assertEvidenceReproPinsReachable(beforePins, {
      root: ROOT,
    });
    expect(summary.checked.length + summary.skipped.length).toBe(
      beforePins.length,
    );
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  });

  it('keeps the existing #2030 and #2031 settings sections and recapture recipes intact', () => {
    const existing = [
      {
        heading:
          '## 设置页与顶栏设置入口 Before/After 来源（Issue #2030 / 子任务 t0）',
        id: '2030',
        before: '108eebe8',
        after: '3c535791',
      },
      {
        heading:
          '## 设置页默认态与调整后状态 Before/After 来源（Issue #2031 / 子任务 t2）',
        id: '2031',
        before: '108eebe8',
        after: '934bba3e',
      },
      {
        heading:
          '## 设置页「清空本机数据」Before/After 来源（Issue #2135 / 子任务 t0）',
        id: '2135',
        before: '7f78af7e',
        after: 'eb262c4d',
      },
    ] as const;
    for (const item of existing) {
      const section = sectionText(item.heading);
      expect(section).toContain(
        `[\`evidence/plan-${item.id}/\`](../../evidence/plan-${item.id}/README.md)`,
      );
      expect(section).toContain(
        `\`mkdir -p .plan/plan-${item.id}-before .plan/plan-${item.id}-after\``,
      );
      expect(section).toContain(
        `\`git archive ${item.before} | tar -x -C .plan/plan-${item.id}-before\``,
      );
      expect(section).toContain(
        `\`git archive ${item.after} | tar -x -C .plan/plan-${item.id}-after\``,
      );
      expect(section).toContain('`npm run deps:worktree`');
      expect(section).toContain(
        `\`npm run screenshots:container -- evidence/plan-${item.id}/capture.mjs\``,
      );
    }
    const section = sectionText(
      '## 设置页「清空本机数据」Before/After 来源（Issue #2135 / 子任务 t0）',
    );
    expect(section).toContain('../../evidence/plan-2135/capture-report.json');
    expect(section).toContain('`tests/unit/evidence-plan-2135.test.ts`');
  });
});
