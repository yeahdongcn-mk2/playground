import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  classifyPrEvidenceChangedFile,
  findPrEvidenceLinkIssues,
  parsePrEvidenceLinks,
  requiresPrEvidenceForChangedFiles,
  validatePrEvidenceLinks,
  validatePrEvidenceNonVisualDeclarations,
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the Issue #2318 subtask t1 non-visual Before / After
 * evidence. The change only splits the pure HTML / DOM template helpers out of
 * `game-view-shared.ts` into the lightweight `game-view-templates.ts` module,
 * re-exports them from the old module, removes the side-effect import from
 * `view-runtime.ts` and moves `blank/view.ts` to the new module. The rendered
 * DOM, copy, layout and user-visible behaviour stay the same, so the evidence
 * directory must honestly record that limitation: no fabricated screenshots,
 * no capture script, only immutable links pinned to the Before baseline and the
 * After change revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2318';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2318.test.ts';

const BEFORE_COMMIT = '7bde15271d3f497c6d28e1b6e9707bb5a180d819';
const AFTER_COMMIT = 'f6b0e9df94c50bde37765b8485146d7ba39c488b';
const UI_SOURCE_PATHS = [
  'src/games/blank/view.ts',
  'src/games/game-view-shared.ts',
  'src/games/game-view-templates.ts',
  'src/games/view-runtime.ts',
];
const TEST_PATHS = [
  'src/games/blank/view.test.ts',
  'src/games/game-view-shared.test.ts',
  'src/games/view-runtime.test.ts',
];
const DOC_PATHS = [
  'README.md',
  'docs/framework.md',
  'docs/score-baseline.json',
];
const BEFORE_EXISTING_PATHS = [
  ...UI_SOURCE_PATHS.filter((path) => path !== 'src/games/game-view-templates.ts'),
  ...TEST_PATHS,
  ...DOC_PATHS,
];
const AFTER_PATHS = [...UI_SOURCE_PATHS, ...TEST_PATHS, ...DOC_PATHS];
const PR_CHANGED_FILES = [
  ...AFTER_PATHS,
  README_RELATIVE,
  TEST_RELATIVE,
];
const REPOSITORY_BLOB_ROOT = 'https://github.com/yeahdongcn-mk2/playground/blob';
const MUTABLE_BRANCH = 'agent/plan-2318-t0';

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

function gitShow(spec: string): string {
  const result = git(['show', spec]);
  if (result.status !== 0) {
    throw new Error(`git show ${spec} failed: ${result.stderr}`);
  }
  return result.stdout;
}

function strippedCode(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

describe('evidence/plan-2318 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual template module split and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2318');
    expect(readme).toContain('PR #2390');
    expect(readme).toContain('game-view-templates.ts');
    expect(readme).toContain('game-view-shared.ts');
    expect(readme).toContain('view-runtime.ts');
    expect(readme).toContain('../plan-2211/README.md');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(MUTABLE_BRANCH);
  });
});

describe('evidence/plan-2318 Before / After groups', () => {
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
    expect(links.length).toBeGreaterThanOrEqual(BEFORE_EXISTING_PATHS.length);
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

  it('pins every Before link to the baseline commit and lists the pre-split files', () => {
    const beforeSection = markdownSection(readme, '## Before');
    const beforeLinks = parsePrEvidenceLinks(beforeSection);
    expect(beforeLinks.length).toBeGreaterThanOrEqual(
      BEFORE_EXISTING_PATHS.length,
    );
    for (const link of beforeLinks) {
      expect(['main', BEFORE_COMMIT]).toContain(link.ref);
    }
    for (const path of BEFORE_EXISTING_PATHS) {
      expect(beforeSection).toContain(
        `${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/${path}`,
      );
    }
    expect(beforeSection).toContain(BEFORE_COMMIT);
    expect(beforeSection).not.toContain(AFTER_COMMIT);
  });

  it('pins every After link to the change revision and lists the split files', () => {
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
    for (const path of UI_SOURCE_PATHS) {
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
    expect(requiresPrEvidenceForChangedFiles(UI_SOURCE_PATHS)).toBe(true);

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
    for (const path of AFTER_PATHS) {
      expect(existsSync(join(ROOT, path)), `${path} must exist`).toBe(true);
    }
    if (!pinnedCommitsAvailable) {
      return;
    }
    for (const path of BEFORE_EXISTING_PATHS) {
      expect(
        gitObjectExists(`${BEFORE_COMMIT}:${path}`),
        `${BEFORE_COMMIT}:${path} must exist`,
      ).toBe(true);
      expect(
        gitObjectExists(`${AFTER_COMMIT}:${path}`),
        `${AFTER_COMMIT}:${path} must remain present`,
      ).toBe(true);
    }
    expect(
      gitObjectExists(`${BEFORE_COMMIT}:src/games/game-view-templates.ts`),
      'game-view-templates.ts must be new after the split',
    ).toBe(false);
    expect(
      gitObjectExists(`${AFTER_COMMIT}:src/games/game-view-templates.ts`),
    ).toBe(true);

    const changed = git(['diff', '--name-only', BEFORE_COMMIT, AFTER_COMMIT]);
    expect(changed.status).toBe(0);
    expect(
      changed.stdout
        .split(/\r?\n/)
        .filter((line) => line.length > 0)
        .sort(),
    ).toEqual([...AFTER_PATHS].sort());
  }, 60_000);

  it('records the template module boundary and the blank view direct imports', () => {
    if (!pinnedCommitsAvailable) {
      return;
    }
    const templates = strippedCode(
      gitShow(`${AFTER_COMMIT}:src/games/game-view-templates.ts`),
    );
    const templateSpecifiers = [
      ...templates.matchAll(
        /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
      ),
    ].map((match) => match[1]);
    expect(templateSpecifiers).toEqual(['../share/difficulty']);
    expect(templates).not.toMatch(/\bgame-view-shared\b/);
    expect(templates).not.toMatch(/\bimport\s*\(/);

    const shared = strippedCode(
      gitShow(`${AFTER_COMMIT}:src/games/game-view-shared.ts`),
    );
    const templateImport = shared.match(
      /import\s*\{([\s\S]*?)\}\s*from\s*'\.\/game-view-templates';/,
    );
    const templateReexport = shared.match(/export\s*\{([\s\S]*?)\}\s*;/);
    expect(templateImport).not.toBeNull();
    expect(templateReexport).not.toBeNull();
    for (const helper of [
      'announcerHtml',
      'difficultyButtonsHtml',
      'gameHeadingHtml',
      'gameOverlayHtml',
      'gamePageShellHtml',
      'panelCardHtml',
      'syncDifficultySelector',
    ]) {
      const helperPattern = new RegExp(`\\b${helper}\\b`);
      expect(templateImport?.[1] ?? '', helper).toMatch(helperPattern);
      expect(templateReexport?.[1] ?? '', helper).toMatch(helperPattern);
      expect(shared, helper).not.toMatch(
        new RegExp(`\\b(?:const|let|var|function)\\s+${helper}\\b`),
      );
    }

    const runtime = strippedCode(
      gitShow(`${AFTER_COMMIT}:src/games/view-runtime.ts`),
    );
    expect(runtime).not.toMatch(/game-view-shared/);

    const blankView = strippedCode(
      gitShow(`${AFTER_COMMIT}:src/games/blank/view.ts`),
    );
    expect(blankView).toContain("from '../game-view-templates'");
    expect(blankView).not.toContain("from '../game-view-shared'");
  }, 60_000);
});

describe('evidence gate classification and negative cases', () => {
  it('requires Before / After evidence for the UI sources and rejects empty or mutable evidence', () => {
    expect(requiresPrEvidenceForChangedFiles(UI_SOURCE_PATHS)).toBe(true);
    expect(requiresPrEvidenceForChangedFiles(PR_CHANGED_FILES)).toBe(true);
    expect(requiresPrEvidenceForChangedFiles(DOC_PATHS)).toBe(false);

    expect(
      validatePrEvidenceLinks('', { changedFiles: PR_CHANGED_FILES }).missing.map(
        (entry) => entry.group,
      ),
    ).toEqual(['before', 'after']);

    const mutableBody = readme.replaceAll(
      `${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/`,
      `${REPOSITORY_BLOB_ROOT}/${MUTABLE_BRANCH}/`,
    );
    const mutableResult = validatePrEvidenceLinks(mutableBody, {
      changedFiles: PR_CHANGED_FILES,
    });
    expect(mutableResult.ok).toBe(false);
    expect(mutableResult.issues.length).toBeGreaterThan(0);
    for (const issue of mutableResult.issues) {
      expect(issue.ref).toBe(MUTABLE_BRANCH);
    }

    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');
    expect(
      classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/shot.png`),
    ).toBe('evidence');
    expect(
      classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/capture.mjs`),
    ).toBe('other');
  });
});
