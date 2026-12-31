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
 * Structural guard for the Issue #2326 subtask t1 non-visual Before / After
 * evidence. The change only routes five game action / settlement modules
 * through the shared `core/dom` `requireDocument` helper and tightens their
 * unit tests; the DOM, copy, layout and user-visible behaviour stay the same.
 * The evidence directory must honestly record that limitation: no fabricated
 * screenshots, no capture script, only immutable links pinned to the Before
 * baseline and the After change revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2326';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2326.test.ts';

const BEFORE_COMMIT = '7bde15271d3f497c6d28e1b6e9707bb5a180d819';
const AFTER_COMMIT = '4af4c70356125d28c0f4092013e6486898cefe6f';
const SOURCE_PATHS = [
  'src/games/ghost-link-action.ts',
  'src/games/challenge-settlement.ts',
  'src/games/report-link-action.ts',
  'src/games/report-save-action.ts',
  'src/games/achievement-settlement.ts',
];
const TEST_PATHS = [
  'tests/unit/challenge-wiring.test.ts',
  'tests/unit/ghost-link-action.test.ts',
  'tests/unit/report-link-action.test.ts',
  'tests/unit/report-save-action.test.ts',
  'src/games/achievement-settlement.test.ts',
  'tests/unit/shared-helper-reuse.test.ts',
];
const DOC_PATHS = ['README.md', 'docs/framework.md', 'docs/score-baseline.json'];
const EVIDENCE_CHANGED_PATHS = [...SOURCE_PATHS, ...TEST_PATHS];
const BEFORE_PATHS = [...SOURCE_PATHS, ...TEST_PATHS];
const AFTER_PATHS = [...SOURCE_PATHS, ...TEST_PATHS];
const PR_CHANGED_FILES = [
  ...EVIDENCE_CHANGED_PATHS,
  ...DOC_PATHS,
  README_RELATIVE,
  TEST_RELATIVE,
];
const REPOSITORY_BLOB_ROOT = 'https://github.com/yeahdongcn-mk2/playground/blob';
const MUTABLE_BRANCH = 'agent/plan-2326-t0';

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
      git(['cat-file', '-e', `${commit}^{commit}`]).status === 0,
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
    env: {
      ...process.env,
      GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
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

describe('evidence/plan-2326 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual shared helper refactor and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2326');
    expect(readme).toContain('PR #2388');
    expect(readme).toContain('requireDocument');
    for (const path of SOURCE_PATHS) {
      expect(readme).toContain(path);
    }
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(MUTABLE_BRANCH);
  });
});

describe('evidence/plan-2326 Before / After groups', () => {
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

  it('pins every Before link to the baseline commit and lists the changed files', () => {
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

  it('pins every After link to the change revision and lists the changed files', () => {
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

  it('passes the PR evidence-link contract for the changed files', () => {
    for (const path of SOURCE_PATHS) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('ui');
    }
    for (const path of TEST_PATHS) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('test');
    }
    for (const path of DOC_PATHS) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('other');
    }
    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');

    const declarations = validatePrEvidenceNonVisualDeclarations(
      readme,
      PR_CHANGED_FILES,
    );
    expect(declarations.ok).toBe(true);
    expect(declarations.declarations).toEqual([]);

    const result = validatePrEvidenceLinks(readme, {
      changedFiles: PR_CHANGED_FILES,
    });
    expect(result.ok).toBe(true);
    expect(result.missing).toEqual([]);
    expect(result.issues).toEqual([]);
  });

  it('links files that exist and resolve at the recorded commits', () => {
    for (const path of EVIDENCE_CHANGED_PATHS) {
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
    for (const path of EVIDENCE_CHANGED_PATHS) {
      expect(changed.stdout.split('\n')).toContain(path);
    }
  }, 60_000);
});
