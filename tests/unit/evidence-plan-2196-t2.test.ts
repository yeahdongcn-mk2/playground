import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  classifyPrEvidenceChangedFile,
  findPrEvidenceLinkIssues,
  parsePrEvidenceLinks,
  validatePrEvidenceLinks,
  validatePrEvidenceNonVisualDeclarations,
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the Issue #2196 t3 non-visual Before / After evidence.
 * This subtask slims the single-player minesweeper modules with preserved
 * user-visible behaviour and repairs review blockers in the same files. The
 * evidence directory must honestly record that limitation: no fabricated
 * screenshots, no capture script, only immutable links pinned to the Before
 * baseline and the After change revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2196-t2';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2196-t2.test.ts';

const BEFORE_COMMIT = '09dcecdd97fd35ea8b9e37155796369c0edc4a49';
const AFTER_COMMIT = '0d3618160c087b2585bd3b56dbce7dc400188867';
const VIEW_SOURCE = 'src/games/minesweeper/view.ts';
const VIEW_TEST = 'src/games/minesweeper/view.test.ts';
const BEFORE_PATHS = [
  'src/games/minesweeper/board-shared.test.ts',
  'src/games/minesweeper/difficulty.test.ts',
  'src/games/minesweeper/difficulty.ts',
  'src/games/minesweeper/engine.test.ts',
  'src/games/minesweeper/engine.ts',
  'src/games/minesweeper/report.ts',
  'src/games/minesweeper/scores.test.ts',
  'src/games/minesweeper/scores.ts',
  VIEW_TEST,
  VIEW_SOURCE,
];
const AFTER_PATHS = BEFORE_PATHS;
const BUDGET_DOC_PATHS = ['README.md', 'docs/framework.md', 'docs/score-baseline.json'];
const PR_CHANGED_FILES = [
  ...AFTER_PATHS,
  ...BUDGET_DOC_PATHS,
  README_RELATIVE,
  TEST_RELATIVE,
];
const REPOSITORY_BLOB_ROOT = 'https://github.com/yeahdongcn-mk2/playground/blob';
const MUTABLE_BRANCH = 'agent/plan-2196-t2';
const NON_VISUAL_DECLARATION =
  'Non-visual change: src/games/minesweeper/view.ts — 仅等价压缩 HTML 属性输出、DOM 查询与续玩/状态判断辅助，DOM 结构、样式、文案与交互不变';

const readme = readFileSync(README_PATH, 'utf8');

/**
 * The pinned commits are present in a full clone but may be absent from the
 * shallow checkout CI uses for pull requests; the commit-level provenance
 * assertions skip there instead of failing on missing git objects.
 */
const pinnedCommitsAvailable =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
        cwd: ROOT,
        stdio: 'ignore',
      }).status === 0,
  );

function markdownSection(readmeText: string, heading: string): string {
  const marker = `\n${heading}\n`;
  const start = readmeText.indexOf(marker);
  if (start < 0) {
    throw new Error(`README has no ${heading} section`);
  }
  const bodyStart = start + marker.length;
  const end = readmeText.indexOf('\n## ', bodyStart);
  return readmeText.slice(bodyStart, end === -1 ? undefined : end);
}

function git(args: string[]): {
  status: number;
  stdout: string;
  stderr: string;
} {
  const result = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function gitTreePaths(commit: string): Set<string> | null {
  const result = git(['ls-tree', '-r', '--name-only', commit]);
  if (result.status !== 0) {
    return null;
  }
  return new Set(result.stdout.split('\n').filter(Boolean));
}

describe('evidence/plan-2196-t2 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual slimming and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2196');
    expect(readme).toMatch(/PR\s+#2359/);
    expect(readme).toContain(VIEW_SOURCE);
    expect(readme).toContain(VIEW_TEST);
    expect(readme).toContain('board-shared.test.ts');
    expect(readme).toContain('isPlainObject');
    expect(readme).toContain('translateConfigError');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(MUTABLE_BRANCH);
    expect(readme).toContain(NON_VISUAL_DECLARATION);
    expect(readme).toContain(TEST_RELATIVE);
    for (const path of BUDGET_DOC_PATHS) {
      expect(readme).toContain(path);
    }
  });
});

describe('evidence/plan-2196-t2 Before / After groups', () => {
  it('passes the PR evidence-link contract with immutable links', () => {
    const result = validatePrEvidenceLinks(readme, { requiresEvidence: true });
    expect(result).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
    expect(findPrEvidenceLinkIssues(readme)).toEqual([]);

    const links = parsePrEvidenceLinks(readme);
    expect(links.length).toBeGreaterThanOrEqual(
      BEFORE_PATHS.length + AFTER_PATHS.length,
    );
    for (const link of links) {
      expect(link.immutable, `mutable evidence link ${link.url}`).toBe(true);
      expect(link.ref === 'main' || /^[0-9a-f]{7,40}$/.test(link.ref)).toBe(true);
      expect(link.owner).toBe('yeahdongcn-mk2');
      expect(link.repo).toBe('playground');
      expect(['blob', 'raw']).toContain(link.kind);
    }
    expect(readme).not.toContain('blob/agent/');
  });

  it('labels Before and After sections explicitly', () => {
    expect(readme).toMatch(/^## Before$/m);
    expect(readme).toMatch(/^## After$/m);
    expect(markdownSection(readme, '## Before')).toContain(BEFORE_COMMIT);
    expect(markdownSection(readme, '## After')).toContain(AFTER_COMMIT);
  });

  it('pins every Before link to the baseline commit and lists the slimming targets', () => {
    const beforeSection = markdownSection(readme, '## Before');
    const beforeLinks = parsePrEvidenceLinks(beforeSection);
    expect(beforeLinks.length).toBeGreaterThanOrEqual(BEFORE_PATHS.length);
    for (const link of beforeLinks) {
      expect(['main', BEFORE_COMMIT]).toContain(link.ref);
    }
    for (const path of BEFORE_PATHS) {
      expect(beforeSection).toContain(
        `${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/${path}`,
      );
    }
    expect(beforeSection).toContain(BEFORE_COMMIT);
    expect(beforeSection).not.toContain(AFTER_COMMIT);
  });

  it('pins every After link to the change revision and lists the paired tests', () => {
    const afterSection = markdownSection(readme, '## After');
    const afterLinks = parsePrEvidenceLinks(afterSection);
    expect(afterLinks.length).toBeGreaterThanOrEqual(AFTER_PATHS.length);
    for (const link of afterLinks) {
      expect(['main', AFTER_COMMIT]).toContain(link.ref);
    }
    for (const path of AFTER_PATHS) {
      expect(afterSection).toContain(
        `${REPOSITORY_BLOB_ROOT}/${AFTER_COMMIT}/${path}`,
      );
    }
    expect(afterSection).toContain(AFTER_COMMIT);
    expect(afterSection).not.toContain(BEFORE_COMMIT);
  });

  it('accepts the non-visual declaration with the paired minesweeper view test', () => {
    expect(classifyPrEvidenceChangedFile(VIEW_SOURCE)).toBe('ui');
    expect(classifyPrEvidenceChangedFile(VIEW_TEST)).toBe('test');
    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');

    const declarations = validatePrEvidenceNonVisualDeclarations(
      readme,
      PR_CHANGED_FILES,
    );
    expect(declarations.ok).toBe(true);
    expect(declarations.issues).toEqual([]);
    expect(declarations.declaredSources).toEqual([VIEW_SOURCE]);
    expect(declarations.declarations).toHaveLength(1);

    const result = validatePrEvidenceLinks(readme, {
      changedFiles: PR_CHANGED_FILES,
    });
    expect(result.ok).toBe(true);
    expect(result.missing).toEqual([]);
    expect(result.issues).toEqual([]);
  });

  it('links files that exist and resolve at the recorded commits', () => {
    for (const path of new Set([...BEFORE_PATHS, ...AFTER_PATHS])) {
      expect(existsSync(join(ROOT, path)), `${path} must exist`).toBe(true);
    }
    if (!pinnedCommitsAvailable) {
      return;
    }
    const beforeTree = gitTreePaths(BEFORE_COMMIT);
    const afterTree = gitTreePaths(AFTER_COMMIT);
    if (beforeTree === null || afterTree === null) {
      return;
    }
    for (const path of BEFORE_PATHS) {
      expect(beforeTree.has(path), `${BEFORE_COMMIT}:${path} must exist`).toBe(true);
      expect(afterTree.has(path), `${AFTER_COMMIT}:${path} must remain present`).toBe(
        true,
      );
    }
    for (const path of AFTER_PATHS) {
      expect(afterTree.has(path), `${AFTER_COMMIT}:${path} must exist`).toBe(true);
    }

    const changed = git([
      'diff',
      '--name-only',
      `${BEFORE_COMMIT}..${AFTER_COMMIT}`,
    ]);
    expect(changed.status).toBe(0);
    const changedPaths = new Set(changed.stdout.split('\n').filter(Boolean));
    for (const path of new Set([
      ...BEFORE_PATHS,
      ...AFTER_PATHS,
      ...BUDGET_DOC_PATHS,
    ])) {
      expect(changedPaths.has(path), `${path} must change`).toBe(true);
    }
  });
});
