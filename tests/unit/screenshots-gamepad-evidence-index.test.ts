import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkEvidenceReproPin } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only guard for the eight gamepad Before / After evidence source indexes
 * in `docs/screenshots/README.md` (Issue #1879 / t3).
 *
 * The index registers `evidence/plan-1876/{snake,tetris,2048,breakout}`,
 * `evidence/plan-1877/{t1,t2}`, `evidence/plan-1878` and `evidence/plan-1879`
 * without copying their PNGs. This suite re-reads the committed index, the
 * evidence READMEs / reports and the PNG directory listings and fails when a
 * section is missing, a source link is a mutable branch URL, the relative
 * evidence entry drifts, the PNG count / viewports / phases or recapture
 * command disagree with the directory, or a section claims a guard test that
 * does not exist. `evidence/plan-1876/tetris` has no independent evidence
 * guard today, so its section must say so instead of inventing one.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INDEX_RELATIVE = 'docs/screenshots/README.md';
const INDEX_PATH = join(ROOT, INDEX_RELATIVE);
const INDEX_GUARD = 'tests/unit/screenshots-gamepad-evidence-index.test.ts';
const INDEX_GUARD_NAME = basename(INDEX_GUARD);
const REPO_URL_PREFIX = 'https://github.com/yeahdongcn-mk2/playground/';
const CAPTURE_PREFIX = 'npm run screenshots:container -- ';
const IMMUTABLE_REF = /^[0-9a-f]{7,40}$/u;
const PIN_CASE_TIMEOUT_MS = 60_000;

interface EvidenceSource {
  readonly dir: string;
  readonly heading: string;
  readonly guardTest: string | null;
  /** Fixed Before / After commits the evidence directory README records. */
  readonly commitsInEvidenceReadme: readonly string[];
  /** Fixed Before / After commits the index section records. */
  readonly commitsInIndex: readonly string[];
}

const SOURCES: readonly EvidenceSource[] = [
  {
    dir: 'evidence/plan-1876/snake',
    heading: '## 贪食蛇手柄连接提示 Before/After 来源（Issue #1876 / 子任务 t1）',
    guardTest: 'tests/unit/evidence-plan-1876-snake.test.ts',
    commitsInEvidenceReadme: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      'b980c13a3826e794bdb686bae399647a0f2c2ef2',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
    commitsInIndex: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      'b980c13a3826e794bdb686bae399647a0f2c2ef2',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
  },
  {
    dir: 'evidence/plan-1876/tetris',
    heading: '## 俄罗斯方块手柄连接提示 Before/After 来源（Issue #1876 / 子任务 t2）',
    guardTest: null,
    commitsInEvidenceReadme: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '470107ccd585d3e61f4fc782d64a68e8b9786d9a',
    ],
    commitsInIndex: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '470107ccd585d3e61f4fc782d64a68e8b9786d9a',
      '789053b3e11ef51fe2b3719616ce6b2990d1c08a',
    ],
  },
  {
    dir: 'evidence/plan-1876/2048',
    heading: '## 2048 手柄输入与连接提示 Before/After 来源（Issue #1876 / 子任务 t3）',
    guardTest: 'tests/unit/evidence-plan-1876-2048.test.ts',
    commitsInEvidenceReadme: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '4fcaa682060e5c471da2db7e06a26e9e4e52baef',
    ],
    commitsInIndex: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '4fcaa682060e5c471da2db7e06a26e9e4e52baef',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
  },
  {
    dir: 'evidence/plan-1876/breakout',
    heading: '## 打砖块手柄输入与连接提示 Before/After 来源（Issue #1876 / 子任务 t4）',
    guardTest: 'tests/unit/evidence-plan-1876-breakout.test.ts',
    commitsInEvidenceReadme: [
      '66247d67693a92673e99701f32f1ce1f3ed90a95',
      '8b03f8b052cdb38e944f19c94abe497be98a453b',
      'ea5d8849feecca8ffc0e424c99074cec3229eb0a',
    ],
    commitsInIndex: [
      '66247d67693a92673e99701f32f1ce1f3ed90a95',
      '8b03f8b052cdb38e944f19c94abe497be98a453b',
      'ea5d8849feecca8ffc0e424c99074cec3229eb0a',
    ],
  },
  {
    dir: 'evidence/plan-1877/t1',
    heading: '## 扫雷手柄连接提示 Before/After 来源（Issue #1877 / 子任务 t1）',
    guardTest: 'tests/unit/evidence-plan-1877-t1.test.ts',
    commitsInEvidenceReadme: [
      'be7968ed38d26f5715206852d44a01e0a231d50a',
      '4de690f6cd49b7cbaa542968aefea1399dab3417',
      '77ca00c19eac4729aa2582b15c8d72ec42c360c9',
    ],
    commitsInIndex: [
      'be7968ed38d26f5715206852d44a01e0a231d50a',
      '4de690f6cd49b7cbaa542968aefea1399dab3417',
      '77ca00c19eac4729aa2582b15c8d72ec42c360c9',
    ],
  },
  {
    dir: 'evidence/plan-1877/t2',
    heading: '## 镇煞手柄连接提示 Before/After 来源（Issue #1877 / 子任务 t2）',
    guardTest: 'tests/unit/evidence-plan-1877.test.ts',
    commitsInEvidenceReadme: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '6bd508a4de75949fc09079f75a15d047dfd16879',
      'a4a8f0375cb132a3bb274bce6be428c124049faa',
    ],
    commitsInIndex: [
      '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503',
      '6bd508a4de75949fc09079f75a15d047dfd16879',
      'a4a8f0375cb132a3bb274bce6be428c124049faa',
    ],
  },
  {
    dir: 'evidence/plan-1878',
    heading: '## 六款游戏手柄连接提示 Before/After 来源（Issue #1878 / 子任务 t2）',
    guardTest: 'tests/unit/evidence-plan-1878.test.ts',
    commitsInEvidenceReadme: [
      '3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
    commitsInIndex: [
      '3c2316d88d5e52a96321caf3a7e72e2c47ac7d1a',
      '15546480dc67b4ac93cc57ed9211a50b7f0e6027',
    ],
  },
  {
    dir: 'evidence/plan-1879',
    heading: '## 六款游戏卡手柄提示 Before/After 来源（Issue #1879 / 子任务 t1）',
    guardTest: 'tests/unit/evidence-plan-1879.test.ts',
    commitsInEvidenceReadme: [
      'dac430ba0d6582d9d1f5a31579eb0f542fdca607',
      'b21ce77827baa6f12bf594f139aa4c7e561336fd',
    ],
    commitsInIndex: [
      'dac430ba0d6582d9d1f5a31579eb0f542fdca607',
      'b21ce77827baa6f12bf594f139aa4c7e561336fd',
    ],
  },
];

const reachabilityCache = new Map<string, string>();

function pinStatus(commit: string): string {
  const cached = reachabilityCache.get(commit);
  if (cached !== undefined) {
    return cached;
  }
  const status = checkEvidenceReproPin(commit, { root: ROOT }).status;
  reachabilityCache.set(commit, status);
  return status;
}

/**
 * Independent evidence guards for each directory, excluding this index guard.
 *
 * Only `evidence-*.test.ts` files are evidence directory guards. Other suites
 * may mention an evidence directory for an unrelated contract (for example
 * `framework-gamepad-docs.test.ts` lists every evidence directory because
 * `docs/framework.md` cross-references them), so a bare string match across
 * all tests would falsely report an independent guard for
 * `evidence/plan-1876/tetris`.
 */
function computeActualGuards(): Map<string, string[]> {
  const unitDir = join(ROOT, 'tests', 'unit');
  const names = readdirSync(unitDir)
    .filter(
      (name) =>
        name.startsWith('evidence-') &&
        name.endsWith('.test.ts') &&
        name !== INDEX_GUARD_NAME,
    )
    .sort();
  const contents = new Map(
    names.map((name) => [
      name,
      readFileSync(join(unitDir, name), 'utf8'),
    ]),
  );
  return new Map(
    SOURCES.map((source) => [
      source.dir,
      names
        .filter((name) => contents.get(name)?.includes(source.dir) === true)
        .map((name) => `tests/unit/${name}`),
    ]),
  );
}

const ACTUAL_GUARDS = computeActualGuards();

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

function viewportTokensInText(text: string): string[] {
  const tokens = new Set<string>();
  for (const match of text.matchAll(/(\d{2,5})×(\d{2,5})/gu)) {
    tokens.add(`${match[1] ?? ''}×${match[2] ?? ''}`);
  }
  return [...tokens].sort();
}

function guardPathsInText(text: string): string[] {
  const paths = new Set<string>();
  for (const match of text.matchAll(/tests\/unit\/[A-Za-z0-9._-]+\.test\.ts/gu)) {
    paths.add(match[0] ?? '');
  }
  return [...paths].sort();
}

function validateGithubLinks(
  dir: string,
  section: string,
  issues: string[],
): void {
  if (section.includes('blob/agent/') || section.includes('/tree/agent/')) {
    issues.push(`${dir}: mutable agent branch link is forbidden`);
  }
  const urls = [
    ...section.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw|tree)\/[^\s)]+/gu,
    ),
  ].map((match) => match[0] ?? '');
  if (urls.length === 0) {
    issues.push(`${dir}: index section has no fixed GitHub source link`);
  }
  for (const url of urls) {
    const match =
      /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw|tree)\/([^/]+)\/(.+)$/u.exec(
        url,
      );
    if (match === null) {
      issues.push(`${dir}: malformed repository link ${url}`);
      continue;
    }
    const ref = match[1] ?? '';
    const path = match[2] ?? '';
    if (ref !== 'main') {
      if (!IMMUTABLE_REF.test(ref)) {
        issues.push(`${dir}: mutable branch blob link ref ${ref} in ${url}`);
        continue;
      }
      if (pinStatus(ref) === 'unreachable') {
        issues.push(
          `${dir}: source link commit ${ref} is not reachable from origin/main (${url})`,
        );
      }
    }
    if (path.length === 0 || !existsSync(join(ROOT, path))) {
      issues.push(
        `${dir}: fixed source link path does not exist in the current tree: ${path} (${url})`,
      );
    }
  }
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

    const evidenceDir = options.evidenceDirs?.[source.dir] ?? join(ROOT, source.dir);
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

    validateGithubLinks(source.dir, section, issues);
    const fixedReadmeLink = new RegExp(
      `${escapeRegExp(REPO_URL_PREFIX)}(?:blob|raw)/(?:main|[0-9a-f]{7,40})/${escapeRegExp(source.dir)}/README\\.md`,
      'u',
    );
    if (!fixedReadmeLink.test(section)) {
      issues.push(
        `${source.dir}: index section is missing a fixed GitHub link to ${source.dir}/README.md`,
      );
    }

    const pngs = readdirSync(evidenceDir)
      .filter((name) => name.endsWith('.png'))
      .sort();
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
        issues.push(
          `${source.dir}: evidence README does not document ${png}`,
        );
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

    const expectedViewports = viewportTokensFromPngs(pngs);
    const actualViewports = viewportTokensInText(section);
    if (expectedViewports.join('|') !== actualViewports.join('|')) {
      issues.push(
        `${source.dir}: viewport tokens in the index (${actualViewports.join(', ')}) do not match the PNG names (${expectedViewports.join(', ')})`,
      );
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

    const captureCommand = `${CAPTURE_PREFIX}${source.dir}/capture.mjs`;
    if (!section.includes(`\`${captureCommand}\``)) {
      issues.push(
        `${source.dir}: index section is missing the recapture command ${captureCommand}`,
      );
    }
    if (!evidenceReadme.includes(captureCommand)) {
      issues.push(
        `${source.dir}: evidence README is missing the recapture command ${captureCommand}`,
      );
    }
    const reportPath = join(evidenceDir, 'capture-report.json');
    if (existsSync(reportPath)) {
      const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
        captureCommand?: unknown;
        baselineCommit?: unknown;
        afterCommit?: unknown;
        meta?: {
          captureCommand?: unknown;
          baselineCommit?: unknown;
          afterCommit?: unknown;
        };
      };
      const reportCommand =
        typeof report.captureCommand === 'string'
          ? report.captureCommand
          : typeof report.meta?.captureCommand === 'string'
            ? report.meta.captureCommand
            : null;
      if (reportCommand !== captureCommand) {
        issues.push(
          `${source.dir}: capture-report.json command (${String(reportCommand)}) does not match ${captureCommand}`,
        );
      }
      const reportCommits = [
        report.baselineCommit,
        report.afterCommit,
        report.meta?.baselineCommit,
        report.meta?.afterCommit,
      ].filter(
        (commit): commit is string =>
          typeof commit === 'string' && commit.length > 0,
      );
      for (const commit of new Set(reportCommits)) {
        if (!section.includes(commit)) {
          issues.push(
            `${source.dir}: index section is missing capture-report commit ${commit}`,
          );
        }
      }
    }

    for (const commit of source.commitsInEvidenceReadme) {
      if (!evidenceReadme.includes(commit)) {
        issues.push(
          `${source.dir}: evidence README is missing fixed commit ${commit}`,
        );
      }
    }
    for (const commit of source.commitsInIndex) {
      if (!section.includes(commit)) {
        issues.push(
          `${source.dir}: index section is missing fixed commit ${commit}`,
        );
      }
    }

    const actualGuards = ACTUAL_GUARDS.get(source.dir) ?? [];
    const mentionedGuards = guardPathsInText(section);
    if (!mentionedGuards.includes(INDEX_GUARD)) {
      issues.push(
        `${source.dir}: index section is missing this index guard ${INDEX_GUARD}`,
      );
    }
    for (const guard of mentionedGuards) {
      if (guard === INDEX_GUARD) {
        continue;
      }
      if (!actualGuards.includes(guard)) {
        issues.push(
          `${source.dir}: index section claims guard ${guard}, which is not an independent guard for this evidence directory`,
        );
      }
      if (!existsSync(join(ROOT, guard))) {
        issues.push(
          `${source.dir}: index section references a guard file that does not exist: ${guard}`,
        );
      }
    }
    if (source.guardTest === null) {
      if (actualGuards.length > 0) {
        issues.push(
          `${source.dir}: no independent guard was expected, but found ${actualGuards.join(', ')}`,
        );
      }
      if (!section.includes('暂无独立证据守卫')) {
        issues.push(
          `${source.dir}: index section must state that this directory has no independent evidence guard`,
        );
      }
    } else {
      if (!actualGuards.includes(source.guardTest)) {
        issues.push(
          `${source.dir}: expected independent guard ${source.guardTest} is not present`,
        );
      }
      if (!mentionedGuards.includes(source.guardTest)) {
        issues.push(
          `${source.dir}: index section is missing the existing guard ${source.guardTest}`,
        );
      }
      if (section.includes('暂无独立证据守卫')) {
        issues.push(
          `${source.dir}: index section says there is no independent guard, but ${source.guardTest} exists`,
        );
      }
    }
  }
  return issues;
}

describe('gamepad evidence source index in docs/screenshots/README.md', () => {
  const markdown = readFileSync(INDEX_PATH, 'utf8');

  it(
    'covers all eight directories with fixed links, relative entries, counts, viewports, phases, recapture commands and guards',
    () => {
      expect(validateIndex(markdown)).toEqual([]);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'fails when any one of the eight index sections is deleted',
    () => {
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
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects mutable branch blob links in an index section',
    () => {
      const original = 'blob/main/evidence/plan-1876/snake/README.md';
      expect(markdown).toContain(original);
      const mutated = markdown.replace(
        original,
        'blob/agent/plan-1876-implement-0-3a7c40d7a073/evidence/plan-1876/snake/README.md',
      );
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) => issue.includes('mutable branch blob link')),
      ).toBe(true);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects an index section claiming a guard that does not exist',
    () => {
      const heading =
        '## 俄罗斯方块手柄连接提示 Before/After 来源（Issue #1876 / 子任务 t2）';
      const section = sectionBody(markdown, heading);
      expect(section).not.toBeNull();
      if (section === null) {
        return;
      }
      const mutated = markdown.replace(
        section,
        `${section}\n- 证据守卫：\`tests/unit/evidence-plan-1876-tetris.test.ts\`。`,
      );
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) =>
          issue.includes('tests/unit/evidence-plan-1876-tetris.test.ts'),
        ),
      ).toBe(true);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects a drifted relative evidence entry in an index section',
    () => {
      const original = '](../../evidence/plan-1876/snake/README.md)';
      expect(markdown).toContain(original);
      const mutated = markdown.replace(
        original,
        '](../../evidence/plan-1876/tetris/README.md)',
      );
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) =>
          issue.includes('missing the relative evidence entry'),
        ),
      ).toBe(true);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects an index section whose stated PNG count or viewport drifts',
    () => {
      const source = SOURCES[2];
      expect(source).toBeDefined();
      if (source === undefined) {
        return;
      }
      const section = sectionBody(markdown, source.heading);
      expect(section).not.toBeNull();
      if (section === null) {
        return;
      }
      const mutatedSection = section
        .replace('**8 张 PNG**', '**7 张 PNG**')
        .replace('320×640', '320×641');
      expect(mutatedSection).not.toBe(section);
      const mutated = markdown.replace(section, mutatedSection);
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) => issue.includes('must state **8 张 PNG**')),
      ).toBe(true);
      expect(
        issues.some((issue) => issue.includes('viewport tokens')),
      ).toBe(true);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects an index section whose fixed Before / After commit is rewritten',
    () => {
      const source = SOURCES[0];
      expect(source).toBeDefined();
      if (source === undefined) {
        return;
      }
      const fixedCommit = source.commitsInIndex[0];
      expect(fixedCommit).toBeDefined();
      if (fixedCommit === undefined) {
        return;
      }
      const section = sectionBody(markdown, source.heading);
      expect(section).not.toBeNull();
      if (section === null) {
        return;
      }
      const mutatedSection = section.replaceAll(
        fixedCommit,
        '0'.repeat(fixedCommit.length),
      );
      expect(mutatedSection).not.toBe(section);
      const mutated = markdown.replace(section, mutatedSection);
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) =>
          issue.includes(`index section is missing fixed commit ${fixedCommit}`),
        ),
      ).toBe(true);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects an index section whose recapture command drifts',
    () => {
      const source = SOURCES[5];
      expect(source).toBeDefined();
      if (source === undefined) {
        return;
      }
      const expectedCommand = `${CAPTURE_PREFIX}${source.dir}/capture.mjs`;
      const driftedCommand = `${CAPTURE_PREFIX}evidence/plan-1876/tetris/capture.mjs`;
      expect(driftedCommand).not.toBe(expectedCommand);
      const section = sectionBody(markdown, source.heading);
      expect(section).not.toBeNull();
      if (section === null) {
        return;
      }
      const mutatedSection = section.replaceAll(expectedCommand, driftedCommand);
      expect(mutatedSection).not.toBe(section);
      const mutated = markdown.replace(section, mutatedSection);
      expect(mutated).not.toBe(markdown);
      const issues = validateIndex(mutated);
      expect(
        issues.some((issue) =>
          issue.includes(`missing the recapture command ${expectedCommand}`),
        ),
      ).toBe(true);
    },
    PIN_CASE_TIMEOUT_MS,
  );

  it(
    'rejects an evidence directory whose PNG listing drifts from the index',
    () => {
      const source = SOURCES[0];
      expect(source).toBeDefined();
      if (source === undefined) {
        return;
      }
      const sourceDir = join(ROOT, source.dir);
      const pngs = readdirSync(sourceDir)
        .filter((name) => name.endsWith('.png'))
        .sort();
      expect(pngs.length).toBeGreaterThan(1);
      const tempDir = mkdtempSync(join(tmpdir(), 'screenshots-gamepad-evidence-index-'));
      try {
        for (const file of [
          'README.md',
          'capture.mjs',
          'capture-report.json',
          'after-product.patch',
        ]) {
          const sourceFile = join(sourceDir, file);
          if (existsSync(sourceFile)) {
            copyFileSync(sourceFile, join(tempDir, file));
          }
        }
        const driftedPngs = pngs.slice(1);
        for (const png of driftedPngs) {
          writeFileSync(join(tempDir, png), '');
        }
        const issues = validateIndex(markdown, {
          evidenceDirs: { [source.dir]: tempDir },
        });
        expect(
          issues.some(
            (issue) =>
              issue.includes(source.dir) &&
              issue.includes(`must state **${driftedPngs.length} 张 PNG**`),
          ),
        ).toBe(true);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
    PIN_CASE_TIMEOUT_MS,
  );
});
