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
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the page-layer shared helper non-visual Before / After
 * evidence (Issue #2211 t0, PR #2210). PR #2210 only adds the internal shared
 * helper module `src/app/page-shared.ts` and its contract test without wiring
 * it into any page or shell, so the application UI has no visible change. The
 * evidence directory must honestly record that limitation: no fabricated
 * screenshots, no capture script, only immutable links pinned to the Before
 * baseline and the After change revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2211';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2211.test.ts';

const BEFORE_COMMIT = '4d7cd84cbc6d80f1e189d6922aec7c2e83e1787d';
const AFTER_COMMIT = 'a800a05a335f3a97bad00b4e13f9a1b7c2d5852e';
const BEFORE_PATHS = [
  'src/app/hub.ts',
  'src/app/daily-page.ts',
  'src/app/records-page.ts',
  'src/app/report-page.ts',
  'src/app/ghosts-page.ts',
  'src/app/achievements-page.ts',
  'src/app/save-export.ts',
  'src/app/save-import.ts',
];
const AFTER_PATHS = ['src/app/page-shared.ts', 'src/app/page-shared.test.ts'];
const PR_CHANGED_FILES = [...AFTER_PATHS, README_RELATIVE, TEST_RELATIVE];
const REPOSITORY_BLOB_ROOT = 'https://github.com/yeahdongcn-mk2/playground/blob';
const MUTABLE_BRANCH = 'agent/plan-2198-t0';
const PINNED_PR_BODY = [
  '## Before',
  `- [基线重复实现](${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/src/app/hub.ts)`,
  '## After',
  `- [共享辅助模块](${REPOSITORY_BLOB_ROOT}/${AFTER_COMMIT}/src/app/page-shared.ts)`,
].join('\n');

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

describe('evidence/plan-2211 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual internal shared helper and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2211');
    expect(readme).toMatch(/PR\s+#2210/);
    expect(readme).toContain('src/app/page-shared.ts');
    expect(readme).toContain('src/app/page-shared.test.ts');
    expect(readme).toContain('尚未接入任何页面');
    expect(readme).toContain(MUTABLE_BRANCH);
    expect(readme).toContain('../plan-2178/README.md');
    expect(readme).toContain('不修改分类');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
  });
});

describe('evidence/plan-2211 Before / After groups', () => {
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

  it('pins every After link to the change revision and lists the new files', () => {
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
      expect(
        gitObjectExists(`${BEFORE_COMMIT}:${path}`),
        `${BEFORE_COMMIT}:${path} must not exist`,
      ).toBe(false);
    }
  }, 60_000);

  it('matches the actual PR change set, stays unwired and keeps the module dependency-free', () => {
    if (!pinnedCommitsAvailable) {
      return;
    }
    const changed = git(['diff', '--name-only', BEFORE_COMMIT, AFTER_COMMIT])
      .stdout.split(/\r?\n/)
      .filter((line) => line.length > 0)
      .sort();
    expect(changed).toEqual([...AFTER_PATHS].sort());

    for (const path of BEFORE_PATHS) {
      expect(
        git(['diff', '--name-only', BEFORE_COMMIT, AFTER_COMMIT, '--', path])
          .stdout.trim(),
        `${path} must not be modified by PR #2210`,
      ).toBe('');
    }

    const afterSource = gitShow(`${AFTER_COMMIT}:src/app/page-shared.ts`);
    const imports = afterSource
      .split(/\r?\n/)
      .filter((line) => line.startsWith('import '));
    expect(imports).toEqual(["import { escapeHtml } from '../core/dom';"]);

    const referencingFiles = git([
      'grep',
      '-l',
      'page-shared',
      AFTER_COMMIT,
      '--',
      'src',
    ])
      .stdout.split(/\r?\n/)
      .filter((line) => line.length > 0)
      .map((line) => line.slice(line.indexOf(':') + 1))
      .sort();
    expect(referencingFiles).toEqual(['src/app/page-shared.test.ts']);
  }, 60_000);
});

describe('evidence gate classification for the page-layer shared helper', () => {
  it('requires Before / After evidence for the PR files and passes once the evidence is present', () => {
    expect(classifyPrEvidenceChangedFile('src/app/page-shared.ts')).toBe('ui');
    expect(classifyPrEvidenceChangedFile('src/app/page-shared.test.ts')).toBe(
      'test',
    );
    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles(AFTER_PATHS)).toBe(true);
    expect(requiresPrEvidenceForChangedFiles(PR_CHANGED_FILES)).toBe(true);
    expect(
      validatePrEvidenceLinks('', { changedFiles: PR_CHANGED_FILES }).missing.map(
        (entry) => entry.group,
      ),
    ).toEqual(['before', 'after']);
    expect(
      validatePrEvidenceLinks(PINNED_PR_BODY, {
        changedFiles: PR_CHANGED_FILES,
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
    expect(
      validatePrEvidenceLinks(readme, { changedFiles: PR_CHANGED_FILES }),
    ).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
  });

  it('still rejects a mutable branch link in the PR description', () => {
    const mutableBody = PINNED_PR_BODY.replace(
      `${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/src/app/hub.ts`,
      `${REPOSITORY_BLOB_ROOT}/${MUTABLE_BRANCH}/src/app/hub.ts`,
    );
    const result = validatePrEvidenceLinks(mutableBody, {
      changedFiles: PR_CHANGED_FILES,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.ref)).toEqual([MUTABLE_BRANCH]);
  });

  it('keeps tests, evidence notes/scripts and visual artifacts classified correctly', () => {
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/capture.mjs`)).toBe(
      'other',
    );
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/before.png`)).toBe(
      'evidence',
    );
    expect(
      requiresPrEvidenceForChangedFiles([`${EVIDENCE_RELATIVE}/before.png`]),
    ).toBe(true);
  });
});
