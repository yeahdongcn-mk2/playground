import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Read-only guard for the Issue #2398 / #2416 large-text Before / After
 * evidence index in `docs/screenshots/README.md`.
 *
 * The five index sections only register their evidence directories under
 * `evidence/`; they must not copy PNGs into `docs/screenshots/`, add screenshot
 * table rows or touch `capture-sha256-manifest*.json` / historical PNGs. This
 * suite pins each section heading, the fixed Before / After product commits and
 * product-tree digests, the fixed Playwright container recapture recipe, the
 * 1440×1000 / 320×640 viewports, the dark theme, every page / state scene and
 * the relative + main-pinned links, and checks that each section stays
 * consistent with its evidence README and `capture-report.json`. It also
 * asserts that the lobby, records, daily and settings evidence required by the
 * #2398 acceptance criteria are registered, and that no evidence PNG basename
 * appears in `docs/screenshots/` or `capture-sha256-manifest*.json`. It never
 * launches a browser, builds a tree or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENSHOTS_DOC_DIR = join(ROOT, 'docs', 'screenshots');
const SCREENSHOTS_DOC_PATH = join(SCREENSHOTS_DOC_DIR, 'README.md');
const DOC_TEXT = readFileSync(SCREENSHOTS_DOC_PATH, 'utf8');
const REPO_URL = 'https://github.com/yeahdongcn-mk2/playground';
const FIXED_CONTAINER =
  'mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const PINNED_GITHUB_LINK =
  /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/(?:main|[0-9a-f]{40})\//;
const SELF_GUARD = 'tests/unit/text-scale-evidence-docs.test.ts';

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly root?: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface Report {
  readonly script: string;
  readonly issue: string;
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
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly imageTag: string;
    readonly imageDigest: string;
  };
  readonly scenes: readonly { readonly id: string }[];
  readonly viewports: readonly { readonly id: string }[];
  readonly screenshots: readonly unknown[];
}

interface EvidenceCase {
  readonly heading: string;
  readonly evidenceDir: string;
  readonly readmeIssue: string;
  readonly reportIssue: string;
  readonly guardPath: string;
  readonly beforeCommit: string;
  readonly beforeShort: string;
  readonly beforeDigest: string;
  readonly beforeRoot: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterDigest: string;
  readonly afterRoot: string;
  readonly fileCount: number;
  readonly screenshotCount: number;
  readonly reducedMotion: string;
  readonly scenes: readonly string[];
  readonly pages: readonly string[];
}

const CASES: readonly EvidenceCase[] = [
  {
    heading:
      '## 外壳、大厅、战报与路由态大字适配 Before/After 来源（Issue #2398 / 子任务 t1）',
    evidenceDir: 'evidence/plan-2398',
    readmeIssue: 'Issue #2398',
    reportIssue: 'yeahdongcn-mk2/playground#2398',
    guardPath: 'tests/unit/evidence-plan-2398.test.ts',
    beforeCommit: '944fe30e97a5d6d6ab53b0cc0382844b68326fa5',
    beforeShort: '944fe30e',
    beforeDigest:
      '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810',
    beforeRoot: '.plan/plan-2398-before',
    afterCommit: '42a8f4069967773d081cf033e9608bdcc17ddca7',
    afterShort: '42a8f406',
    afterDigest:
      '25e89349ac87bdf39db0a0a3ead128e4074689192620e06dad6ab232c43445f6',
    afterRoot: '.plan/plan-2398-after',
    fileCount: 205,
    screenshotCount: 28,
    reducedMotion: 'no-preference',
    scenes: ['hub', 'report', 'report-error', 'route-error', 'route-loading', 'zhen-sha'],
    pages: ['外壳', '大厅', '战报', '未知路由', '路由加载态'],
  },
  {
    heading:
      '## 关于页与设置页大字适配 Before/After 来源（Issue #2398 / 子任务 t2）',
    evidenceDir: 'evidence/plan-2398-t2',
    readmeIssue: 'Issue #2398',
    reportIssue: 'yeahdongcn-mk2/playground#2398',
    guardPath: 'tests/unit/evidence-plan-2398-t2.test.ts',
    beforeCommit: 'ecf083e16261bc93b09ae154633c3c3316e5386e',
    beforeShort: 'ecf083e1',
    beforeDigest:
      '1286a6411e80695456741ad0a14276126d010d52ca269b7dc4ee0f71a371b849',
    beforeRoot: '.plan/plan-2398-t2-before',
    afterCommit: 'a5746d6468a07558267b5e2e115e682f20e7ca37',
    afterShort: 'a5746d64',
    afterDigest:
      '473aa5f367a9670935201bdaa701c8ead12018503d6d74e0ff289a1580c45dac',
    afterRoot: '.plan/plan-2398-t2-after',
    fileCount: 205,
    screenshotCount: 56,
    reducedMotion: 'reduce',
    scenes: [
      'about-features',
      'about-steps',
      'about-next',
      'settings-sound',
      'settings-volume',
      'settings-motion',
      'settings-reset',
    ],
    pages: ['关于页', '设置页'],
  },
  {
    heading:
      '## 每日一局页大字适配 Before/After 来源（Issue #2398 / 每日一局）',
    evidenceDir: 'evidence/plan-2398-daily',
    readmeIssue: 'Issue #2398',
    reportIssue: 'yeahdongcn-mk2/playground#2398',
    guardPath: 'tests/unit/evidence-plan-2398-daily.test.ts',
    beforeCommit: 'a3427a22aa9d8a5897c562d44fed627b18b69656',
    beforeShort: 'a3427a22',
    beforeDigest:
      '06ebc438b3fda795f4b2116e265264585567bfd25dd37361daa078f4224ed579',
    beforeRoot: '.plan/plan-2398-daily-before',
    afterCommit: 'c6a40699074fb428e08c1e445eecd5fe70ee1969',
    afterShort: 'c6a40699',
    afterDigest:
      '8bb02023553b80bed553407674d1a2742e473a5023354ef48bf74d410c98ebe1',
    afterRoot: '.plan/plan-2398-daily-after',
    fileCount: 205,
    screenshotCount: 48,
    reducedMotion: 'reduce',
    scenes: [
      'unplayed-top',
      'unplayed-actions',
      'played-top',
      'played-actions',
      'invalid-top',
      'invalid-empty',
    ],
    pages: ['每日一局'],
  },
  {
    heading:
      '## 幽灵墙页大字适配 Before/After 来源（Issue #2398 / 幽灵墙）',
    evidenceDir: 'evidence/plan-2398-ghosts',
    readmeIssue: 'Issue #2398',
    reportIssue: 'yeahdongcn-mk2/playground#2398',
    guardPath: 'tests/unit/evidence-plan-2398-ghosts.test.ts',
    beforeCommit: 'e7f653e2f344b14f4597c33c95f661f14a65bac2',
    beforeShort: 'e7f653e2',
    beforeDigest:
      'eaa32fe52c77718ebfd46408714934de2694fac934dba7e084a743d56b4650b2',
    beforeRoot: '.plan/plan-2398-ghosts-before',
    afterCommit: '3fad32f01c62c642f9336230b18e4a1f1a69eb7f',
    afterShort: '3fad32f0',
    afterDigest:
      '8c8b3cfed99e99aec337dc18a35372b5cc3fc8e0ee5f042c9e4e6ed788705d42',
    afterRoot: '.plan/plan-2398-ghosts-after',
    fileCount: 205,
    screenshotCount: 24,
    reducedMotion: 'reduce',
    scenes: ['empty', 'list', 'confirm'],
    pages: ['幽灵墙'],
  },
  {
    heading:
      '## 战绩册与成就墙大字适配 Before/After 来源（Issue #2416 / 子任务 t1，#2398 验收）',
    evidenceDir: 'evidence/plan-2416',
    readmeIssue: 'Issue #2416',
    reportIssue: 'yeahdongcn-mk2/playground#2416',
    guardPath: 'tests/unit/evidence-plan-2416.test.ts',
    beforeCommit: '944fe30e97a5d6d6ab53b0cc0382844b68326fa5',
    beforeShort: '944fe30e',
    beforeDigest:
      '43a43289c0d53a745a95a52728bd7f0a9b88ce581011607ae8d8397951d0f810',
    beforeRoot: '.plan/plan-2416-before',
    afterCommit: '15640a0487c6f4837a9a8496f7a68850893234d6',
    afterShort: '15640a04',
    afterDigest:
      '1286a6411e80695456741ad0a14276126d010d52ca269b7dc4ee0f71a371b849',
    afterRoot: '.plan/plan-2416-after',
    fileCount: 205,
    screenshotCount: 32,
    reducedMotion: 'reduce',
    scenes: ['records-top', 'records-list', 'achievements-top', 'achievements-badges'],
    pages: ['战绩册', '成就墙'],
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

function markdownLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1]?.trim();
    if (target !== undefined && target !== '') {
      targets.push(target);
    }
  }
  return targets;
}

function localLinks(text: string): string[] {
  return markdownLinks(text)
    .filter((target) => !/^(?:https?:|mailto:|#)/.test(target))
    .map((target) => (target.split('#')[0] ?? '').split('?')[0] ?? '')
    .filter((target) => target !== '');
}

function absoluteLinks(text: string): string[] {
  return markdownLinks(text).filter((target) => /^https?:\/\//.test(target));
}

function captureCommand(evidenceDir: string): string {
  return `npm run screenshots:container -- ${evidenceDir}/capture.mjs`;
}

function readReport(evidenceDir: string): Report {
  return JSON.parse(
    readFileSync(join(ROOT, evidenceDir, 'capture-report.json'), 'utf8'),
  ) as Report;
}

function evidencePngs(evidenceDir: string): string[] {
  return readdirSync(join(ROOT, evidenceDir))
    .filter((name) => name.endsWith('.png'))
    .sort();
}

const SHA256_MANIFESTS = readdirSync(SCREENSHOTS_DOC_DIR)
  .filter(
    (name) =>
      name.startsWith('capture-sha256-manifest') && name.endsWith('.json'),
  )
  .sort()
  .map((name) => ({
    name,
    text: readFileSync(join(SCREENSHOTS_DOC_DIR, name), 'utf8'),
  }));

describe('text-scale evidence index in docs/screenshots/README.md', () => {
  it('registers the lobby, records, daily and settings evidence required by #2398 acceptance', () => {
    const required = [
      { label: '大厅', evidenceDir: 'evidence/plan-2398', scene: 'hub' },
      { label: '设置页', evidenceDir: 'evidence/plan-2398-t2', scene: 'settings-sound' },
      { label: '每日一局', evidenceDir: 'evidence/plan-2398-daily', scene: 'unplayed-top' },
      { label: '战绩册', evidenceDir: 'evidence/plan-2416', scene: 'records-top' },
    ] as const;
    for (const item of required) {
      const owner = CASES.find((candidate) => candidate.evidenceDir === item.evidenceDir);
      if (owner === undefined) {
        throw new Error(`missing evidence case: ${item.evidenceDir}`);
      }
      const section = sectionText(owner.heading);
      expect(section, `missing ${item.label} wording`).toContain(item.label);
      expect(section, `missing ${item.scene} scene`).toContain(`\`${item.scene}\``);
      expect(section, `missing ${item.label} evidence link`).toContain(
        `[\`${item.evidenceDir}/\`](../../${item.evidenceDir}/README.md)`,
      );
    }
  });

  for (const item of CASES) {
    describe(`${item.evidenceDir} section`, () => {
      const section = sectionText(item.heading);
      const report = readReport(item.evidenceDir);
      const evidenceReadme = readFileSync(
        join(ROOT, item.evidenceDir, 'README.md'),
        'utf8',
      );
      const command = captureCommand(item.evidenceDir);

      it('indexes only the evidence directory without adding PNG rows or branch links', () => {
        for (const expected of [
          '本节只索引',
          `[\`${item.evidenceDir}/\`](../../${item.evidenceDir}/README.md)`,
          '不复制 PNG 进本目录、不新增本目录截图表格行，也不改 `capture-sha256-manifest*.json` 或历史 PNG',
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
        expect(section, 'section must not name a PNG file').not.toMatch(/\.png\b/i);
        expect(section, 'section must not link a branch').not.toMatch(
          /\/blob\/(?!main(?:\/|$)|[0-9a-f]{40}(?:\/|$))/,
        );
      });

      it('pins each phase to its own Before / After commit and product-tree digest', () => {
        const beforeLine = bulletLine(section, 'Before 基线');
        const afterLine = bulletLine(section, 'After 产品提交');
        for (const expected of [
          item.beforeCommit,
          item.beforeShort,
          item.beforeDigest,
          `${item.fileCount} 个文件`,
        ]) {
          expect(beforeLine, `Before line missing ${expected}`).toContain(expected);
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
          `${item.fileCount} 个文件`,
        ]) {
          expect(afterLine, `After line missing ${expected}`).toContain(expected);
        }
        for (const forbidden of [item.beforeCommit, item.beforeDigest]) {
          expect(
            afterLine,
            `After line must not contain ${forbidden}`,
          ).not.toContain(forbidden);
        }
      });

      it('links the evidence README, capture report and structural guards, pinned to main or a commit SHA', () => {
        const relative = localLinks(section);
        for (const link of relative) {
          expect(
            existsSync(resolve(SCREENSHOTS_DOC_DIR, link)),
            `relative link does not resolve: ${link}`,
          ).toBe(true);
        }
        expect(relative).toContain(`../../${item.evidenceDir}/README.md`);
        expect(relative).toContain(`../../${item.evidenceDir}/capture-report.json`);
        expect(relative).toContain(`../../${item.guardPath}`);
        expect(relative).toContain(`../../${SELF_GUARD}`);
        expect(
          relative.some((link) => /\/agent\//.test(link)),
          'relative links must not point at ticket branches',
        ).toBe(false);

        const absolute = absoluteLinks(section);
        for (const link of absolute) {
          expect(
            link,
            `absolute link must be pinned to main or a commit SHA: ${link}`,
          ).toMatch(PINNED_GITHUB_LINK);
          expect(link, `branch link is not allowed: ${link}`).not.toMatch(
            /\/blob\/agent\//,
          );
        }
        expect(absolute).toContain(
          `${REPO_URL}/blob/main/${item.evidenceDir}/README.md`,
        );
        expect(absolute).toContain(
          `${REPO_URL}/blob/main/${item.evidenceDir}/capture-report.json`,
        );
        expect(section).toContain(`\`${item.guardPath}\``);
        expect(section).toContain(`\`${SELF_GUARD}\``);
      });

      it('attributes the index consistency guard only to the new guard', () => {
        const guardLine = bulletLine(section, '结构守卫');
        const clauses = guardLine.split('；');
        const selfGuardIndex = clauses.findIndex((clause) =>
          clause.includes(SELF_GUARD),
        );
        expect(
          selfGuardIndex,
          'guard bullet must attribute the index consistency guard to the new guard',
        ).toBeGreaterThan(0);
        const legacyGuardClauses = clauses.slice(0, selfGuardIndex).join('；');
        expect(legacyGuardClauses).toContain(`\`${item.guardPath}\``);
        expect(
          legacyGuardClauses,
          'old evidence guard must not claim to validate this index section',
        ).not.toContain('本节索引');
        const selfGuardClause = clauses[selfGuardIndex] ?? '';
        expect(selfGuardClause).toContain('本索引');
        expect(
          readFileSync(join(ROOT, item.guardPath), 'utf8'),
          `${item.guardPath} must not read docs/screenshots/README.md`,
        ).not.toContain('docs/screenshots/README.md');
      });

      it('documents the fixed-container recapture command, viewports and dark theme', () => {
        const recipeLine = bulletLine(section, '固定归档展开与复采');
        for (const expected of [
          `\`mkdir -p ${item.beforeRoot} ${item.afterRoot}\``,
          `\`git archive ${item.beforeShort} | tar -x -C ${item.beforeRoot}\``,
          `\`git archive ${item.afterShort} | tar -x -C ${item.afterRoot}\``,
          '`npm run deps:worktree`',
          `\`${command}\``,
          `Before \`${item.beforeShort}\``,
          `After \`${item.afterShort}\``,
        ]) {
          expect(recipeLine, `missing recapture fact: ${expected}`).toContain(
            expected,
          );
        }
        for (const expected of [
          FIXED_CONTAINER,
          '1440×1000',
          '320×640',
          '深色主题',
          'colorScheme: dark',
          `reducedMotion: ${item.reducedMotion}`,
        ]) {
          expect(section, `missing display condition: ${expected}`).toContain(
            expected,
          );
        }
        expect(report.environment.imageTag).toBe('v1.64.1-noble');
        expect(
          `mcr.microsoft.com/playwright:${report.environment.imageTag}@${report.environment.imageDigest}`,
        ).toBe(FIXED_CONTAINER);
        expect(report.environment.colorScheme).toBe('dark');
        expect(report.environment.reducedMotion).toBe(item.reducedMotion);
        expect(report.viewports.map((viewport) => viewport.id)).toEqual([
          '1440x1000',
          '320x640',
        ]);
      });

      it('lists every page / state scene', () => {
        expect(report.scenes.map((scene) => scene.id)).toEqual(item.scenes);
        for (const scene of item.scenes) {
          expect(section, `missing scene ${scene}`).toContain(`\`${scene}\``);
        }
        for (const page of item.pages) {
          expect(section, `missing page ${page}`).toContain(page);
        }
      });

      it('stays consistent with the evidence README and capture-report.json', () => {
        expect(report.issue).toBe(item.reportIssue);
        expect(report.script).toBe(`${item.evidenceDir}/capture.mjs`);
        expect(report.captureCommand).toBe(command);
        expect(report.baselineCommit).toBe(item.beforeCommit);
        expect(report.baselineShort).toBe(item.beforeShort);
        expect(report.afterProductCommit).toBe(item.afterCommit);
        expect(report.afterProductShort).toBe(item.afterShort);
        expect(report.provenance.before).toMatchObject({
          commit: item.beforeCommit,
          productTreeSha256: item.beforeDigest,
          fileCount: item.fileCount,
        });
        expect(report.provenance.after).toMatchObject({
          commit: item.afterCommit,
          productTreeSha256: item.afterDigest,
          fileCount: item.fileCount,
        });
        if (report.provenance.before.root !== undefined) {
          expect(report.provenance.before.root).toBe(item.beforeRoot);
        }
        if (report.provenance.after.root !== undefined) {
          expect(report.provenance.after.root).toBe(item.afterRoot);
        }
        expect(report.screenshots).toHaveLength(item.screenshotCount);
        expect(item.beforeCommit.startsWith(item.beforeShort)).toBe(true);
        expect(item.afterCommit.startsWith(item.afterShort)).toBe(true);

        expect(evidenceReadme.split('\n')[0]?.startsWith('# ')).toBe(true);
        expect(evidenceReadme).toContain(item.readmeIssue);
        for (const expected of [
          item.beforeCommit,
          item.afterCommit,
          item.beforeShort,
          item.afterShort,
          item.beforeDigest,
          item.afterDigest,
          `${item.fileCount} 个文件`,
          command,
          `mkdir -p ${item.beforeRoot} ${item.afterRoot}`,
          `git archive ${item.beforeCommit} | tar -x -C ${item.beforeRoot}`,
          `git archive ${item.afterCommit} | tar -x -C ${item.afterRoot}`,
          '1440×1000',
          '320×640',
          'dark',
          `${item.screenshotCount} 张`,
        ]) {
          expect(
            evidenceReadme,
            `evidence README missing consistency fact: ${expected}`,
          ).toContain(expected);
        }
        for (const scene of item.scenes) {
          expect(
            evidenceReadme,
            `evidence README missing scene ${scene}`,
          ).toContain(scene);
        }
        expect(section).toContain(`共 ${item.screenshotCount} 张`);
      });
    });
  }

  it('keeps the five evidence source PNGs out of docs/screenshots/ and its sha256 manifests', () => {
    expect(SHA256_MANIFESTS.length).toBeGreaterThan(0);
    for (const item of CASES) {
      const pngs = evidencePngs(item.evidenceDir);
      expect(
        pngs.length,
        `${item.evidenceDir} must keep its committed PNG evidence`,
      ).toBe(item.screenshotCount);
      for (const png of pngs) {
        expect(
          existsSync(join(SCREENSHOTS_DOC_DIR, png)),
          `${item.evidenceDir}/${png} must not be copied into docs/screenshots/`,
        ).toBe(false);
        for (const manifest of SHA256_MANIFESTS) {
          expect(
            manifest.text.includes(png),
            `${item.evidenceDir}/${png} must not be referenced by ${manifest.name}`,
          ).toBe(false);
        }
      }
    }
  });
});
