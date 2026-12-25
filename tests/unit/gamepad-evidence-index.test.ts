import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkEvidenceReproPin } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only guard for the gamepad Before / After evidence source indexes in
 * `docs/screenshots/README.md` (Issue #1879 t2).
 *
 * The index registers `evidence/plan-1876/{snake,tetris,2048,breakout}`,
 * `evidence/plan-1877/t1` and `evidence/plan-1879` without copying their PNGs
 * into `docs/screenshots/`. This suite re-reads the committed index, the
 * evidence READMEs / reports and the PNG directory listings and fails when a
 * section is missing, a source link is a mutable branch URL, the relative
 * evidence entry drifts, the PNG count, viewports or phases disagree with the
 * directory, or a section claims a guard test that does not exist. It never
 * starts a browser or container.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INDEX_RELATIVE = 'docs/screenshots/README.md';
const INDEX_PATH = join(ROOT, INDEX_RELATIVE);
const REPO_URL_PREFIX = 'https://github.com/yeahdongcn-mk2/playground';
const CAPTURE_PREFIX = 'npm run screenshots:container -- ';
const IMMUTABLE_REF = /^[0-9a-f]{7,40}$/u;
const PIN_CASE_TIMEOUT_MS = 60_000;

interface EvidenceSource {
  readonly dir: string;
  readonly heading: string;
  readonly guardTest: string;
  /** Fixed commits the index section records for Before / After provenance. */
  readonly commits: readonly string[];
}

const SOURCES: readonly EvidenceSource[] = [
  {
    dir: 'evidence/plan-1876/snake',
    heading: '## 贪食蛇手柄连接提示 Before/After 来源（Issue #1876 / 子任务 t1）',
    guardTest: 'tests/unit/evidence-plan-1876-snake.test.ts',
    commits: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
  },
  {
    dir: 'evidence/plan-1876/tetris',
    heading: '## 俄罗斯方块手柄连接提示 Before/After 来源（Issue #1876 / 子任务 t2）',
    guardTest: 'tests/unit/evidence-plan-1876-tetris.test.ts',
    commits: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '789053b3e11ef51fe2b3719616ce6b2990d1c08a',
    ],
  },
  {
    dir: 'evidence/plan-1876/2048',
    heading: '## 2048 手柄输入与连接提示 Before/After 来源（Issue #1876 / 子任务 t3）',
    guardTest: 'tests/unit/evidence-plan-1876-2048.test.ts',
    commits: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
  },
  {
    dir: 'evidence/plan-1876/breakout',
    heading: '## 打砖块手柄输入与连接提示 Before/After 来源（Issue #1876 / 子任务 t4）',
    guardTest: 'tests/unit/evidence-plan-1876-breakout.test.ts',
    commits: [
      '66247d67693a92673e99701f32f1ce1f3ed90a95',
      '8b03f8b052cdb38e944f19c94abe497be98a453b',
    ],
  },
  {
    dir: 'evidence/plan-1877/t1',
    heading: '## 扫雷手柄连接提示 Before/After 来源（Issue #1877 / 子任务 t1）',
    guardTest: 'tests/unit/evidence-plan-1877-t1.test.ts',
    commits: [
      'be7968ed38d26f5715206852d44a01e0a231d50a',
      '4de690f6cd49b7cbaa542968aefea1399dab3417',
    ],
  },
  {
    dir: 'evidence/plan-1879',
    heading: '## 六款游戏卡手柄提示 Before/After 来源（Issue #1879 / 子任务 t1）',
    guardTest: 'tests/unit/evidence-plan-1879.test.ts',
    commits: ['dac430ba0d6582d9d1f5a31579eb0f542fdca607'],
  },
];

const PRE_EXISTING_HEADINGS = [
  '## 镇煞手柄连接提示 Before/After 来源（Issue #1877 / 子任务 t2）',
  '## 六款游戏手柄连接提示 Before/After 来源（Issue #1878 / 子任务 t2）',
];

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

function sectionBody(markdown: string, heading: string): string | null {
  const lines = markdown.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    return null;
  }
  const level = headingLevel(heading);
  if (level === null) {
    return null;
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

function removeSection(markdown: string, heading: string): string {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) {
    return markdown;
  }
  const level = headingLevel(heading) ?? 2;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  lines.splice(start, end - start);
  return lines.join('\n');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function pngNames(evidenceDir: string): string[] {
  return readdirSync(evidenceDir)
    .filter((name) => name.endsWith('.png'))
    .sort();
}

function viewportTokensFromPngs(names: readonly string[]): string[] {
  const tokens = new Set<string>();
  for (const name of names) {
    const match = /-(\d{2,5})x(\d{2,5})\.png$/u.exec(name);
    if (match !== null) {
      tokens.add(`${match[1] ?? ''}×${match[2] ?? ''}`);
    }
  }
  return [...tokens].sort();
}

function githubUrlsInText(text: string): string[] {
  return [
    ...text.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw|tree)\/[^\s)]+/gu,
    ),
  ].map((match) => match[0] ?? '');
}

function guardPathsInText(text: string): string[] {
  const paths = new Set<string>();
  for (const match of text.matchAll(/tests\/unit\/[A-Za-z0-9._-]+\.test\.ts/gu)) {
    paths.add(match[0] ?? '');
  }
  return [...paths].sort();
}

interface CaptureReport {
  readonly captureCommand?: unknown;
  readonly baselineCommit?: unknown;
  readonly afterCommit?: unknown;
  readonly meta?: {
    readonly captureCommand?: unknown;
    readonly baselineCommit?: unknown;
    readonly afterCommit?: unknown;
  };
}

function recordedCaptureCommand(report: CaptureReport): string | null {
  const command =
    typeof report.captureCommand === 'string'
      ? report.captureCommand
      : report.meta?.captureCommand;
  return typeof command === 'string' ? command : null;
}

function recordedCommits(report: CaptureReport): string[] {
  const commits = [
    report.baselineCommit,
    report.afterCommit,
    report.meta?.baselineCommit,
    report.meta?.afterCommit,
  ].filter((commit): commit is string => typeof commit === 'string' && commit.length > 0);
  return [...new Set(commits)];
}

interface ValidateIndexOptions {
  /** Override the evidence directory root for one or more index sources. */
  readonly evidenceDirs?: Readonly<Record<string, string>>;
}

function validateIndex(
  markdown: string,
  options: ValidateIndexOptions = {},
): string[] {
  const issues: string[] = [];
  const lines = markdown.split(/\r?\n/u);
  for (const source of SOURCES) {
    const headingCount = lines.filter(
      (line) => line.trim() === source.heading,
    ).length;
    if (headingCount !== 1) {
      issues.push(
        `${source.dir}: expected exactly one index heading, found ${headingCount}`,
      );
      continue;
    }
    const section = sectionBody(markdown, source.heading);
    if (section === null) {
      issues.push(`${source.dir}: could not parse the index section`);
      continue;
    }

    for (const marker of ['目的', '证据入口', '复采命令', '证据守卫']) {
      if (!section.includes(marker)) {
        issues.push(
          `${source.dir}: index section is missing the "${marker}" entry`,
        );
      }
    }

    const evidenceDir =
      options.evidenceDirs?.[source.dir] ?? join(ROOT, source.dir);
    if (!existsSync(evidenceDir)) {
      issues.push(`${source.dir}: evidence directory is missing`);
      continue;
    }
    for (const file of ['README.md', 'capture.mjs', 'capture-report.json']) {
      if (!existsSync(join(evidenceDir, file))) {
        issues.push(`${source.dir}: evidence directory is missing ${file}`);
      }
    }
    const evidenceReadmePath = join(evidenceDir, 'README.md');
    if (!existsSync(evidenceReadmePath)) {
      continue;
    }
    const evidenceReadme = readFileSync(evidenceReadmePath, 'utf8');

    const relativeEntry = `../../${source.dir}/README.md`;
    if (!section.includes(`](${relativeEntry})`)) {
      issues.push(
        `${source.dir}: index section is missing the relative evidence entry ${relativeEntry}`,
      );
    }
    if (!existsSync(resolve(ROOT, 'docs', 'screenshots', relativeEntry))) {
      issues.push(
        `${source.dir}: relative evidence entry does not resolve to the directory README`,
      );
    }

    if (section.includes('blob/agent/') || section.includes('/tree/agent/')) {
      issues.push(`${source.dir}: mutable agent branch link is forbidden`);
    }
    const urls = githubUrlsInText(section);
    if (urls.length === 0) {
      issues.push(`${source.dir}: index section has no fixed GitHub source link`);
    }
    for (const url of urls) {
      const match =
        /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw|tree)\/([^/]+)\/(.+)$/u.exec(
          url,
        );
      if (match === null) {
        issues.push(`${source.dir}: malformed repository link ${url}`);
        continue;
      }
      const ref = match[1] ?? '';
      const path = match[2] ?? '';
      if (ref !== 'main' && !IMMUTABLE_REF.test(ref)) {
        issues.push(
          `${source.dir}: mutable branch blob link ref ${ref} in ${url}`,
        );
        continue;
      }
      if (path.length === 0 || !existsSync(join(ROOT, path))) {
        issues.push(
          `${source.dir}: fixed source link path does not exist in the current tree: ${path} (${url})`,
        );
      }
    }

    const fixedReadmeLink = new RegExp(
      `${escapeRegExp(REPO_URL_PREFIX)}/(?:blob|raw)/(?:main|[0-9a-f]{7,40})/${escapeRegExp(source.dir)}/README\\.md`,
      'u',
    );
    if (!fixedReadmeLink.test(section)) {
      issues.push(
        `${source.dir}: index section is missing a fixed GitHub link to ${source.dir}/README.md`,
      );
    }

    const pngs = pngNames(evidenceDir);
    if (pngs.length === 0) {
      issues.push(`${source.dir}: evidence directory has no PNG files`);
    }
    if (!section.includes(`**${pngs.length} 张 PNG**`)) {
      issues.push(
        `${source.dir}: index section must state **${pngs.length} 张 PNG** from the directory listing`,
      );
    }
    for (const png of pngs) {
      if (!evidenceReadme.includes(png)) {
        issues.push(`${source.dir}: evidence README does not document ${png}`);
      }
    }

    const phases = new Set(
      pngs.map((name) =>
        name.startsWith('before-')
          ? 'before'
          : name.startsWith('after-')
            ? 'after'
            : 'unknown',
      ),
    );
    if (phases.has('unknown')) {
      issues.push(
        `${source.dir}: PNG name is neither a before- nor after- phase capture`,
      );
    }
    for (const phase of ['before', 'after'] as const) {
      if (!phases.has(phase)) {
        issues.push(`${source.dir}: evidence directory has no ${phase} PNG`);
      }
      const label = phase === 'before' ? 'Before' : 'After';
      if (!section.includes(label)) {
        issues.push(`${source.dir}: index section does not document ${label}`);
      }
    }

    for (const token of viewportTokensFromPngs(pngs)) {
      if (!section.includes(token)) {
        issues.push(
          `${source.dir}: index section is missing the PNG viewport token ${token}`,
        );
      }
    }

    for (const file of ['README.md', 'capture.mjs', 'capture-report.json']) {
      if (!section.includes(file)) {
        issues.push(`${source.dir}: index section does not mention ${file}`);
      }
    }
    const hasPatch = existsSync(join(evidenceDir, 'after-product.patch'));
    if (hasPatch !== section.includes('after-product.patch')) {
      issues.push(
        `${source.dir}: after-product.patch mention does not match the evidence directory`,
      );
    }

    const baseCaptureCommand = `${CAPTURE_PREFIX}${source.dir}/capture.mjs`;
    if (!section.includes(`\`${baseCaptureCommand}`)) {
      issues.push(
        `${source.dir}: index section is missing the recapture command ${baseCaptureCommand}`,
      );
    }
    if (!evidenceReadme.includes(baseCaptureCommand)) {
      issues.push(
        `${source.dir}: evidence README is missing the recapture command ${baseCaptureCommand}`,
      );
    }
    const reportPath = join(evidenceDir, 'capture-report.json');
    if (existsSync(reportPath)) {
      const report = JSON.parse(
        readFileSync(reportPath, 'utf8'),
      ) as CaptureReport;
      const reportCommand = recordedCaptureCommand(report);
      if (reportCommand === null) {
        issues.push(
          `${source.dir}: capture-report.json does not record a recapture command`,
        );
      } else {
        if (!reportCommand.startsWith(baseCaptureCommand)) {
          issues.push(
            `${source.dir}: capture-report.json command (${reportCommand}) does not start with ${baseCaptureCommand}`,
          );
        }
        if (!section.includes(`\`${reportCommand}\``)) {
          issues.push(
            `${source.dir}: index section is missing the recorded recapture command ${reportCommand}`,
          );
        }
        if (!evidenceReadme.includes(reportCommand)) {
          issues.push(
            `${source.dir}: evidence README is missing the recorded recapture command ${reportCommand}`,
          );
        }
      }
      for (const commit of recordedCommits(report)) {
        if (!section.includes(commit)) {
          issues.push(
            `${source.dir}: index section is missing capture-report commit ${commit}`,
          );
        }
      }
    }

    for (const commit of source.commits) {
      if (!section.includes(commit)) {
        issues.push(
          `${source.dir}: index section is missing fixed commit ${commit}`,
        );
      }
    }

    if (!existsSync(join(ROOT, source.guardTest))) {
      issues.push(
        `${source.dir}: expected evidence guard ${source.guardTest} does not exist`,
      );
    }
    if (!section.includes(source.guardTest)) {
      issues.push(
        `${source.dir}: index section is missing the evidence guard ${source.guardTest}`,
      );
    }
    for (const guard of guardPathsInText(section)) {
      if (!existsSync(join(ROOT, guard))) {
        issues.push(
          `${source.dir}: index section references a guard file that does not exist: ${guard}`,
        );
      }
    }
  }
  return issues;
}

function sectionsWithPngCopiedIntoDocs(): string[] {
  const docsPngs = new Set(
    readdirSync(join(ROOT, 'docs', 'screenshots')).filter((name) =>
      name.endsWith('.png'),
    ),
  );
  const manifestTexts = readdirSync(join(ROOT, 'docs', 'screenshots'))
    .filter(
      (name) =>
        name.startsWith('capture-sha256-manifest') && name.endsWith('.json'),
    )
    .map((name) =>
      readFileSync(join(ROOT, 'docs', 'screenshots', name), 'utf8'),
    );
  const copied: string[] = [];
  for (const source of SOURCES) {
    for (const png of pngNames(join(ROOT, source.dir))) {
      if (docsPngs.has(png)) {
        copied.push(`${source.dir}/${png} is copied into docs/screenshots`);
      }
      if (manifestTexts.some((text) => text.includes(png))) {
        copied.push(`${source.dir}/${png} is referenced by a manifest`);
      }
    }
  }
  return copied;
}

describe('gamepad evidence source index in docs/screenshots/README.md', () => {
  const markdown = readFileSync(INDEX_PATH, 'utf8');

  it('covers all six gamepad evidence directories with fixed links, relative entries, counts, viewports, phases, recapture commands and guards', () => {
    expect(validateIndex(markdown)).toEqual([]);
  });

  it('keeps the already-registered Issue #1877/t2 and Issue #1878 sections', () => {
    for (const heading of PRE_EXISTING_HEADINGS) {
      expect(
        markdown.split('\n').filter((line) => line.trim() === heading),
        `${heading} must stay registered exactly once`,
      ).toHaveLength(1);
      expect(sectionBody(markdown, heading)).not.toBeNull();
    }
  });

  it('fails when any one of the six index sections is deleted', () => {
    expect(validateIndex(markdown)).toEqual([]);
    for (const source of SOURCES) {
      const removed = removeSection(markdown, source.heading);
      expect(
        removed,
        `removing ${source.dir} from ${INDEX_RELATIVE} must change the document`,
      ).not.toBe(markdown);
      const issues = validateIndex(removed);
      expect(
        issues.some((issue) => issue.includes(source.dir)),
        `deleting the ${source.dir} index section must make the guard fail`,
      ).toBe(true);
    }
  });

  it('rejects mutable branch blob links in an index section', () => {
    for (const source of SOURCES) {
      const original = `blob/main/${source.dir}/README.md`;
      expect(markdown, `${source.dir} README link must use main`).toContain(
        original,
      );
      const mutated = markdown.replace(
        original,
        `blob/agent/plan-1876-implement-0-3a7c40d7a073/${source.dir}/README.md`,
      );
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some(
          (issue) =>
            issue.includes(source.dir) &&
            issue.includes('mutable agent branch link'),
        ),
        `mutable branch link for ${source.dir} must make the guard fail`,
      ).toBe(true);
    }
  });

  it('rejects an index section whose stated PNG count drifts', () => {
    for (const source of SOURCES) {
      const pngs = pngNames(join(ROOT, source.dir));
      const section = sectionBody(markdown, source.heading);
      expect(section).not.toBeNull();
      if (section === null) {
        continue;
      }
      const mutatedSection = section.replace(
        `**${pngs.length} 张 PNG**`,
        `**${pngs.length + 1} 张 PNG**`,
      );
      expect(mutatedSection).not.toBe(section);
      const mutated = markdown.replace(section, mutatedSection);
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) =>
          issue.includes(`must state **${pngs.length} 张 PNG**`),
        ),
        `drifting the ${source.dir} PNG count must make the guard fail`,
      ).toBe(true);
    }
  });

  it('rejects an index section whose PNG listing drifts from the evidence directory', () => {
    for (const source of SOURCES) {
      const sourceDir = join(ROOT, source.dir);
      const pngs = pngNames(sourceDir);
      const tempDir = mkdtempSync(
        join(tmpdir(), 'gamepad-evidence-index-'),
      );
      try {
        for (const file of [
          'README.md',
          'capture.mjs',
          'capture-report.json',
          'after-product.patch',
        ]) {
          const sourceFile = join(sourceDir, file);
          if (existsSync(sourceFile)) {
            writeFileSync(
              join(tempDir, file),
              readFileSync(sourceFile),
            );
          }
        }
        for (const name of [...pngs, 'after-extra-drift-1440x1000.png']) {
          writeFileSync(join(tempDir, name), '');
        }
        const issues = validateIndex(markdown, {
          evidenceDirs: { [source.dir]: tempDir },
        });
        expect(
          issues.some(
            (issue) =>
              issue.includes(source.dir) &&
              issue.includes(
                `must state **${pngs.length + 1} 张 PNG**`,
              ),
          ),
          `adding a PNG to ${source.dir} must make the guard fail`,
        ).toBe(true);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }
  });

  it('rejects drifting relative evidence entries, recapture commands and guards', () => {
    for (let index = 0; index < SOURCES.length; index += 1) {
      const source = SOURCES[index];
      const other = SOURCES[(index + 1) % SOURCES.length];
      expect(source).toBeDefined();
      expect(other).toBeDefined();
      if (source === undefined || other === undefined) {
        continue;
      }
      const section = sectionBody(markdown, source.heading);
      expect(section).not.toBeNull();
      if (section === null) {
        continue;
      }
      const originalRelative = `](../../${source.dir}/README.md)`;
      const driftedRelativeTarget = `](../../${other.dir}/README.md)`;
      expect(markdown).toContain(originalRelative);
      expect(driftedRelativeTarget).not.toBe(originalRelative);
      const driftedRelativeSection = section.replace(
        originalRelative,
        driftedRelativeTarget,
      );
      expect(driftedRelativeSection).not.toBe(section);
      const driftedRelative = markdown.replace(
        section,
        driftedRelativeSection,
      );
      expect(driftedRelative).not.toBe(markdown);
      expect(
        validateIndex(driftedRelative).some(
          (issue) =>
            issue.includes(source.dir) &&
            issue.includes('missing the relative evidence entry'),
        ),
        `drifting the ${source.dir} relative entry must make the guard fail`,
      ).toBe(true);

      const command = `${CAPTURE_PREFIX}${source.dir}/capture.mjs`;
      expect(section).toContain(command);
      const driftedSection = section.replaceAll(
        command,
        `${CAPTURE_PREFIX}${other.dir}/capture.mjs`,
      );
      expect(driftedSection).not.toBe(section);
      const driftedCommand = markdown.replace(section, driftedSection);
      expect(
        validateIndex(driftedCommand).some(
          (issue) =>
            issue.includes(source.dir) &&
            (issue.includes('recapture command') ||
              issue.includes('recorded recapture command')),
        ),
        `drifting the ${source.dir} recapture command must make the guard fail`,
      ).toBe(true);

      const fakeGuard = 'tests/unit/evidence-plan-1876-nonexistent.test.ts';
      const mutatedSection = section.replace(
        source.guardTest,
        fakeGuard,
      );
      expect(mutatedSection).not.toBe(section);
      const mutated = markdown.replace(section, mutatedSection);
      expect(
        validateIndex(mutated).some(
          (issue) =>
            issue.includes(source.dir) &&
            (issue.includes('missing the evidence guard') ||
              issue.includes(fakeGuard)),
        ),
        `replacing the ${source.dir} guard must make the guard fail`,
      ).toBe(true);
    }
  });

  it('pins every GitHub commit link to a main-reachable commit', () => {
    const reachability = new Map<string, string>();
    for (const source of SOURCES) {
      const section = sectionBody(markdown, source.heading);
      expect(section).not.toBeNull();
      if (section === null) {
        continue;
      }
      for (const url of githubUrlsInText(section)) {
        const match =
          /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw|tree)\/([^/]+)\//u.exec(
            url,
          );
        const ref = match?.[1];
        expect(ref, `link must carry a ref: ${url}`).toBeDefined();
        if (ref === undefined || ref === 'main') {
          continue;
        }
        let status = reachability.get(ref);
        if (status === undefined) {
          status = checkEvidenceReproPin(ref, { root: ROOT }).status;
          reachability.set(ref, status);
        }
        expect(
          status,
          `${source.dir}: source link commit ${ref} must be reachable from origin/main`,
        ).not.toBe('unreachable');
      }
    }
  }, PIN_CASE_TIMEOUT_MS);

  it('does not copy gamepad evidence PNGs into docs/screenshots or its manifests', () => {
    expect(sectionsWithPngCopiedIntoDocs()).toEqual([]);
  });
});
