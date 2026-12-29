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
 * Structural guard for the Issue #2197 t1 non-visual Before / After evidence.
 * The migration only rewires two internal views to shared modules; the DOM,
 * copy, layout and user-visible behaviour stay the same. The evidence directory
 * must honestly record that limitation: no fabricated screenshots, no capture
 * script, only immutable links pinned to the Before baseline and the After
 * change revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2197';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2197.test.ts';

const BEFORE_COMMIT = 'e4fe86aa10a323ba69dd3173f1d96fb925eb6923';
const AFTER_COMMIT = '3eb4ab0e246eac59811b99819ca2be7fb75715b4';
const VIEW_SOURCE = 'src/games/zhen-sha/zhen-sha-view.ts';
const VIEW_TEST = 'src/games/zhen-sha/zhen-sha-view.test.ts';
const BOARD_SOURCE = 'src/games/minesweeper/online/client/board.ts';
const BOARD_TEST = 'tests/unit/online-room-board.test.ts';
const BEFORE_PATHS = [VIEW_SOURCE, BOARD_SOURCE, VIEW_TEST, BOARD_TEST];
const AFTER_PATHS = [VIEW_SOURCE, BOARD_SOURCE, VIEW_TEST, BOARD_TEST];
const PR_CHANGED_FILES = [
  VIEW_SOURCE,
  VIEW_TEST,
  BOARD_SOURCE,
  BOARD_TEST,
  'tests/unit/evidence-plan-1877.test.ts',
  'tests/unit/ghost-docs.test.ts',
  'docs/framework.md',
  'README.md',
  'docs/score-baseline.json',
  'docs/zhen-sha-production-size.json',
  README_RELATIVE,
  TEST_RELATIVE,
];
const REPOSITORY_BLOB_ROOT = 'https://github.com/yeahdongcn-mk2/playground/blob';
const MUTABLE_BRANCH = 'agent/plan-2197-t0';
const NON_VISUAL_DECLARATION =
  'Non-visual change: src/games/zhen-sha/zhen-sha-view.ts — 仅把结算 / 手柄 / 续玩编排改接 game-view-shared 并同步配对单测，DOM 结构与文案不变';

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

function gitObjectExists(spec: string): boolean {
  return git(['cat-file', '-e', spec]).status === 0;
}

describe('evidence/plan-2197 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual shared rewiring and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2197');
    expect(readme).toMatch(/PR\s+#2215/);
    expect(readme).toContain(VIEW_SOURCE);
    expect(readme).toContain(BOARD_SOURCE);
    expect(readme).toContain(VIEW_TEST);
    expect(readme).toContain(BOARD_TEST);
    expect(readme).toContain('game-view-shared');
    expect(readme).toContain('board-shared');
    expect(readme).toContain('createSettlementActions');
    expect(readme).toContain('createGamepadView');
    expect(readme).toContain('createResumeController');
    expect(readme).toContain('onlineCellVisual');
    expect(readme).toContain('cellLabel');
    expect(readme).toContain('createRovingFocus');
    expect(readme).toContain('createClickSuppressor');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(MUTABLE_BRANCH);
    expect(readme).toContain(NON_VISUAL_DECLARATION);
    expect(readme).toContain('配对单测');
  });
});

describe('evidence/plan-2197 Before / After groups', () => {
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

  it('pins every Before link to the baseline commit and lists the duplicate sources', () => {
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

  it('pins every After link to the change revision and lists the shared wiring', () => {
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

  it('accepts the non-visual declaration with the paired zhen-sha view test', () => {
    expect(classifyPrEvidenceChangedFile(BOARD_SOURCE)).toBe('ui');
    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');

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
    for (const path of BEFORE_PATHS) {
      expect(
        gitObjectExists(`${BEFORE_COMMIT}:${path}`),
        `${BEFORE_COMMIT}:${path} must exist`,
      ).toBe(true);
      expect(
        gitObjectExists(`${AFTER_COMMIT}:${path}`),
        `${AFTER_COMMIT}:${path} must remain present`,
      ).toBe(true);
    }
    for (const path of AFTER_PATHS) {
      expect(
        gitObjectExists(`${AFTER_COMMIT}:${path}`),
        `${AFTER_COMMIT}:${path} must exist`,
      ).toBe(true);
    }

    const changed = git([
      'diff',
      '--name-only',
      `${BEFORE_COMMIT}..${AFTER_COMMIT}`,
    ]);
    expect(changed.status).toBe(0);
    for (const path of [VIEW_SOURCE, BOARD_SOURCE, VIEW_TEST, BOARD_TEST]) {
      expect(changed.stdout.split('\n')).toContain(path);
    }
  });
});
