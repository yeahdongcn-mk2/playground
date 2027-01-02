import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Read-only guard for the Issue #2399 five-lane evidence index in
 * `docs/screenshots/README.md`.
 *
 * The five evidence directories register one section each. Each section must
 * index only its evidence directory (no copied PNGs, no new screenshot table
 * rows, no manifest edits), pin the exact Before / After product commits,
 * product-tree digests and file counts, state the scene / screenshot /
 * comparison counts, and document the fixed-archive recapture command. This
 * suite cross-checks every section against both the evidence README and
 * `capture-report.json`; it never mutates evidence files, PNGs or manifests.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENSHOTS_DOC_DIR = join(ROOT, 'docs', 'screenshots');
const SCREENSHOTS_DOC_PATH = join(SCREENSHOTS_DOC_DIR, 'README.md');
const DOC_TEXT = readFileSync(SCREENSHOTS_DOC_PATH, 'utf8');
const INDEX_GUARD = 'tests/unit/evidence-plan-2399-index.test.ts';
const CONTAINER_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface ReportScene {
  readonly id: string;
}

interface ReportScreenshot {
  readonly file: string;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterProductCommit: string;
  readonly afterProductShort: string;
  readonly provenance: {
    readonly before: Provenance;
    readonly after: Provenance;
  };
  readonly environment: {
    readonly source: string;
    readonly platform: string;
    readonly imageDigest: string;
  };
  readonly scenes: readonly ReportScene[];
  readonly screenshots: readonly ReportScreenshot[];
  readonly comparisons: readonly unknown[];
}

interface EvidenceIndexCase {
  readonly key: string;
  readonly heading: string;
  readonly evidenceDir: string;
  readonly beforeCommit: string;
  readonly beforeShort: string;
  readonly beforeDigest: string;
  readonly beforeFileCount: number;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterDigest: string;
  readonly afterFileCount: number;
  readonly sceneIds: readonly string[];
  readonly screenshotCount: number;
  readonly comparisonCount: number;
  readonly guardTest: string;
}

const CASES: readonly EvidenceIndexCase[] = [
  {
    key: 'plan-2399',
    heading:
      '## 共享游戏壳层与结算动作层 large/xlarge 大字号 Before/After 来源索引（Issue #2399 / 子任务 t1）',
    evidenceDir: 'evidence/plan-2399',
    beforeCommit: '944fe30e97a5d6d6ab53b0cc0382844b68326fa5',
    beforeShort: '944fe30e',
    beforeDigest:
      '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810',
    beforeFileCount: 205,
    afterCommit: '2358f369b19d1b58ad8c6065f1712e90d384b197',
    afterShort: '2358f369',
    afterDigest:
      '4bbcac802841bd9cf907ab54d03a1c654c78f0ca69cab4d6181fd56ed4d465cf',
    afterFileCount: 205,
    sceneIds: ['blank', 'snake', 'snake-notice', '2048-gameover', 'zhen-sha'],
    screenshotCount: 24,
    comparisonCount: 12,
    guardTest: 'tests/unit/evidence-plan-2399.test.ts',
  },
  {
    key: 'plan-2399-tetris-2048',
    heading:
      '## 俄罗斯方块与 2048 large/xlarge 大字号 Before/After 来源索引（Issue #2399 / 子任务 t2）',
    evidenceDir: 'evidence/plan-2399-tetris-2048',
    beforeCommit: 'd11de418ed4fbd340b3dc2888e278b8d7804f26d',
    beforeShort: 'd11de418',
    beforeDigest:
      '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd',
    beforeFileCount: 204,
    afterCommit: '9df26acc9f6828d408795e557506bad7f0da8d76',
    afterShort: '9df26acc',
    afterDigest:
      'b0051f3699943d72c6fd86d3ed3d07ce60ba756f713ddb52c6c56be58a9ff01a',
    afterFileCount: 206,
    sceneIds: [
      '2048-ready',
      '2048-panel',
      '2048-gameover',
      'tetris-ready',
      'tetris-panel',
      'tetris-gameover',
    ],
    screenshotCount: 20,
    comparisonCount: 10,
    guardTest: 'tests/unit/evidence-plan-2399-tetris-2048.test.ts',
  },
  {
    key: 'plan-2399-snake-breakout',
    heading:
      '## 贪食蛇与打砖块 large/xlarge 大字号 Before/After 来源（Issue #2399 / 子任务 t1）',
    evidenceDir: 'evidence/plan-2399-snake-breakout',
    beforeCommit: 'd11de418ed4fbd340b3dc2888e278b8d7804f26d',
    beforeShort: 'd11de418',
    beforeDigest:
      '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd',
    beforeFileCount: 204,
    afterCommit: '7d94bd1bce002911e14adafcc51f0ce16b380a77',
    afterShort: '7d94bd1b',
    afterDigest:
      '96d2f7a26124c3753244c2b281af2fbb87e80cef3ea6c9fa04e47246e475999a',
    afterFileCount: 208,
    sceneIds: [
      'snake-ready',
      'snake-gameover',
      'breakout-ready',
      'breakout-gameover',
    ],
    screenshotCount: 12,
    comparisonCount: 6,
    guardTest: 'tests/unit/evidence-plan-2399-snake-breakout.test.ts',
  },
  {
    key: 'plan-2399-minesweeper',
    heading:
      '## 扫雷与联机扫雷房间 large/xlarge 大字号 Before/After 来源索引（Issue #2399 / 子任务 t3）',
    evidenceDir: 'evidence/plan-2399-minesweeper',
    beforeCommit: 'd11de418ed4fbd340b3dc2888e278b8d7804f26d',
    beforeShort: 'd11de418',
    beforeDigest:
      '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd',
    beforeFileCount: 204,
    afterCommit: '378f6fb6b480194f461ea5390ecef284ce1ea2f6',
    afterShort: '378f6fb6',
    afterDigest:
      '3187d098feac35a10517e3ce640537a3d67d79ed886e764690aa22bc7ce06554',
    afterFileCount: 207,
    sceneIds: [
      'minesweeper-ready',
      'minesweeper-difficulty',
      'minesweeper-result',
      'minesweeper-touch',
      'minesweeper-resume',
      'online-landing',
      'online-waiting',
      'online-playing',
      'online-finished',
    ],
    screenshotCount: 32,
    comparisonCount: 16,
    guardTest: 'tests/unit/evidence-plan-2399-minesweeper.test.ts',
  },
  {
    key: 'plan-2399-zhen-sha',
    heading:
      '## 镇煞 large/xlarge 大字号 Before/After 来源索引（Issue #2399 / 子任务 t1）',
    evidenceDir: 'evidence/plan-2399-zhen-sha',
    beforeCommit: 'd11de418ed4fbd340b3dc2888e278b8d7804f26d',
    beforeShort: 'd11de418',
    beforeDigest:
      '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd',
    beforeFileCount: 204,
    afterCommit: '62ddcc839ffd90dd210a540f6d35352a88231ac7',
    afterShort: '62ddcc83',
    afterDigest:
      '9102526e503bb1c30c0bae4d6bbf49ea7be20ccd2415b93c38e2220545a06780',
    afterFileCount: 207,
    sceneIds: ['playing', 'tutorial', 'ghost', 'settlement', 'resume'],
    screenshotCount: 20,
    comparisonCount: 10,
    guardTest: 'tests/unit/evidence-plan-2399-zhen-sha.test.ts',
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The body of one level-2 section, up to the next level-2 heading. */
function sectionText(heading: string): string {
  const matches = [
    ...DOC_TEXT.matchAll(new RegExp(`^${escapeRegExp(heading)}$`, 'gm')),
  ];
  expect(
    matches,
    `docs/screenshots/README.md must contain "${heading}" once`,
  ).toHaveLength(1);
  const match = matches[0];
  if (match?.index === undefined) {
    throw new Error(`missing heading: ${heading}`);
  }
  const bodyStart = DOC_TEXT.indexOf('\n', match.index);
  const nextHeading = DOC_TEXT.indexOf('\n## ', bodyStart);
  return DOC_TEXT.slice(
    bodyStart + 1,
    nextHeading === -1 ? undefined : nextHeading + 1,
  );
}

function bulletLine(section: string, label: string): string {
  const prefix = `- **${label}**：`;
  const line = section
    .split('\n')
    .find((candidate) => candidate.startsWith(prefix));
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

function readReport(evidenceDir: string): CaptureReport {
  return JSON.parse(
    readFileSync(join(ROOT, evidenceDir, 'capture-report.json'), 'utf8'),
  ) as CaptureReport;
}

describe('docs/screenshots/README.md Issue #2399 evidence index', () => {
  for (const item of CASES) {
    describe(`${item.evidenceDir} index section`, () => {
      const section = sectionText(item.heading);
      const evidenceDir = join(ROOT, item.evidenceDir);
      const evidenceReadmePath = join(evidenceDir, 'README.md');
      const reportPath = join(evidenceDir, 'capture-report.json');
      const basename = item.evidenceDir.split('/').pop() ?? item.key;
      const beforeRoot = `.plan/${basename}-before`;
      const afterRoot = `.plan/${basename}-after`;
      const captureCommand = `npm run screenshots:container -- ${item.evidenceDir}/capture.mjs`;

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
        expect(section, 'section must not embed a PNG').not.toMatch(/!\[/);

        const links = localLinks(section);
        expect(links).toContain(`../../${item.evidenceDir}/README.md`);
        expect(links).toContain(
          `../../${item.evidenceDir}/capture-report.json`,
        );
        for (const link of links) {
          expect(
            existsSync(resolve(SCREENSHOTS_DOC_DIR, link)),
            `relative link does not resolve: ${link}`,
          ).toBe(true);
        }
      });

      it('pins the Before / After commits, product-tree digests and file counts', () => {
        const beforeLine = bulletLine(section, 'Before 基线');
        const afterLine = bulletLine(section, 'After 产品提交');
        for (const expected of [
          item.beforeCommit,
          item.beforeShort,
          item.beforeDigest,
          `${item.beforeFileCount} 个文件`,
        ]) {
          expect(beforeLine, `Before line missing ${expected}`).toContain(
            expected,
          );
        }
        for (const forbidden of [item.afterCommit, item.afterDigest]) {
          expect(
            beforeLine,
            `Before line must not contain ${forbidden}`,
          ).not.toContain(forbidden);
        }
        for (const expected of [
          item.afterCommit,
          item.afterShort,
          item.afterDigest,
          `${item.afterFileCount} 个文件`,
        ]) {
          expect(afterLine, `After line missing ${expected}`).toContain(
            expected,
          );
        }
        for (const forbidden of [item.beforeCommit, item.beforeDigest]) {
          expect(
            afterLine,
            `After line must not contain ${forbidden}`,
          ).not.toContain(forbidden);
        }
      });

      it('states the scene, screenshot and comparison counts and links the evidence report', () => {
        const evidenceLine = bulletLine(section, '证据');
        for (const expected of [
          `共 ${String(item.sceneIds.length)} 个场景`,
          ...item.sceneIds.map((sceneId) => `\`${sceneId}\``),
          `共 ${String(item.screenshotCount)} 张`,
          `共 ${String(item.comparisonCount)} 组`,
          CONTAINER_IMAGE_DIGEST,
          '**不是 mockup**',
          '不是当前工作树混采',
          `[\`capture-report.json\`](../../${item.evidenceDir}/capture-report.json)`,
        ]) {
          expect(evidenceLine, `证据 line missing ${expected}`).toContain(
            expected,
          );
        }
      });

      it('documents the fixed-archive expansion and container recapture command', () => {
        const recipeLine = bulletLine(section, '固定归档展开与复采');
        for (const expected of [
          `\`mkdir -p ${beforeRoot} ${afterRoot}\``,
          `\`git archive ${item.beforeShort} | tar -x -C ${beforeRoot}\``,
          `\`git archive ${item.afterShort} | tar -x -C ${afterRoot}\``,
          '`npm run deps:worktree`',
          `\`${captureCommand}\``,
          `Before \`${item.beforeShort}\``,
          `After \`${item.afterShort}\``,
        ]) {
          expect(recipeLine, `missing recapture command: ${expected}`).toContain(
            expected,
          );
        }
      });

      it('keeps the section pins and claims consistent with the evidence README and report', () => {
        const evidenceReadme = readFileSync(evidenceReadmePath, 'utf8');
        const report = readReport(item.evidenceDir);

        expect(report.issue).toBe('yeahdongcn-mk2/playground#2399');
        expect(report.captureCommand).toBe(captureCommand);
        expect(report.baselineCommit).toBe(item.beforeCommit);
        expect(report.baselineShort).toBe(item.beforeShort);
        expect(report.afterProductCommit).toBe(item.afterCommit);
        expect(report.afterProductShort).toBe(item.afterShort);
        expect(report.provenance.before).toEqual({
          commit: item.beforeCommit,
          short: item.beforeShort,
          root: beforeRoot,
          productTreeSha256: item.beforeDigest,
          fileCount: item.beforeFileCount,
        });
        expect(report.provenance.after).toEqual({
          commit: item.afterCommit,
          short: item.afterShort,
          root: afterRoot,
          productTreeSha256: item.afterDigest,
          fileCount: item.afterFileCount,
        });
        expect(report.environment.source).toBe('container');
        expect(report.environment.platform).toBe('linux/amd64');
        expect(report.environment.imageDigest).toBe(CONTAINER_IMAGE_DIGEST);
        expect(report.scenes.map((scene) => scene.id)).toEqual(item.sceneIds);
        expect(report.screenshots).toHaveLength(item.screenshotCount);
        expect(report.comparisons).toHaveLength(item.comparisonCount);

        const actualPngFiles = readdirSync(evidenceDir)
          .filter((name) => name.endsWith('.png'))
          .sort();
        expect(actualPngFiles).toHaveLength(item.screenshotCount);
        expect(
          report.screenshots.map((screenshot) => screenshot.file).sort(),
        ).toEqual(actualPngFiles);

        for (const expected of [
          item.beforeCommit,
          item.beforeShort,
          item.beforeDigest,
          `${item.beforeFileCount} 个文件`,
          item.afterCommit,
          item.afterShort,
          item.afterDigest,
          `${item.afterFileCount} 个文件`,
          captureCommand,
          `git archive ${item.beforeCommit} | tar -x -C ${beforeRoot}`,
          `git archive ${item.afterCommit} | tar -x -C ${afterRoot}`,
          CONTAINER_IMAGE_DIGEST,
          `${String(item.screenshotCount)} 张`,
          `${String(item.comparisonCount)} 组`,
          ...item.sceneIds.map((sceneId) => `\`${sceneId}\``),
        ]) {
          expect(evidenceReadme, `README missing ${expected}`).toContain(
            expected,
          );
        }

        for (const expected of [
          item.beforeCommit,
          item.beforeDigest,
          item.afterCommit,
          item.afterDigest,
          captureCommand,
          ...item.sceneIds,
        ]) {
          expect(section, `section missing ${expected}`).toContain(expected);
        }
      });

      it('links the per-evidence guard and the shared index guard', () => {
        expect(section).toContain(`\`${item.guardTest}\``);
        expect(section).toContain(`\`${INDEX_GUARD}\``);
        expect(existsSync(join(ROOT, item.guardTest))).toBe(true);
        expect(existsSync(join(ROOT, INDEX_GUARD))).toBe(true);
        expect(existsSync(evidenceReadmePath)).toBe(true);
        expect(existsSync(reportPath)).toBe(true);
      });
    });
  }
});
