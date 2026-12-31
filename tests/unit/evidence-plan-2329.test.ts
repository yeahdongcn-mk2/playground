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
 * Structural guard for the PR #2328 shared-helper consolidation Before / After
 * evidence (Issue #2329). PR #2328 (#2198/t1) only consolidates duplicated
 * page-layer and share-layer helpers into single implementations: page DOM,
 * copy, storage format and share-link format stay unchanged, so the
 * application UI has no visible change. The evidence directory must honestly
 * record that limitation: no fabricated screenshots, no capture script, only
 * immutable links pinned to the Before merge-base commit and the After change
 * revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2329';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2329.test.ts';

const BEFORE_COMMIT = 'ce8d16374d7886dbf3c1b86c83dc250b159a139f';
const AFTER_COMMIT = 'ba0c5728b4f163e99f2ebe0809fb75fbf55f8d0b';
const NEW_MODULES = [
  'src/share/link-codec.ts',
  'src/share/stored-entries.ts',
  'src/share/utf8.ts',
  'src/share/game-titles.ts',
  'src/share/report-card-wire.ts',
];
const NEW_TEST = 'tests/unit/shared-layer-contracts.test.ts';
const BEFORE_PATHS = [
  'src/app/achievements-page.ts',
  'src/app/daily-page.ts',
  'src/app/page-shared.test.ts',
  'src/app/page-shared.ts',
  'src/app/records-page.ts',
  'src/app/report-page.ts',
  'src/core/validation.ts',
  'src/share/achievements.ts',
  'src/share/base64url.ts',
  'src/share/best-score-lock.ts',
  'src/share/best-scores.test.ts',
  'src/share/best-scores.ts',
  'src/share/challenge-link.ts',
  'src/share/daily-record.ts',
  'src/share/ghost-contract.ts',
  'src/share/ghost-ledger.ts',
  'src/share/ghost-link.ts',
  'src/share/report-card.ts',
  'src/share/report-history.ts',
  'src/share/report-link.ts',
  'src/share/report-summary.ts',
  'src/share/run-save.test.ts',
  'src/share/run-save.ts',
  'src/share/save-file.ts',
  'tests/unit/achievements.test.ts',
  'tests/unit/base64url.test.ts',
  'tests/unit/challenge-link.test.ts',
  'tests/unit/daily-record.test.ts',
  'tests/unit/framework-records-best-docs.test.ts',
  'tests/unit/ghost-ledger.test.ts',
  'tests/unit/ghost-link.test.ts',
  'tests/unit/report-history.test.ts',
  'tests/unit/report-link.test.ts',
  'tests/unit/report-summary-contract.test.ts',
  'vite.config.ts',
];
const NEW_PATHS = [...NEW_MODULES, NEW_TEST];
const AFTER_PATHS = [...BEFORE_PATHS, ...NEW_PATHS];
const PR_CHANGED_FILES = [...AFTER_PATHS, README_RELATIVE, TEST_RELATIVE];
const REPOSITORY_BLOB_ROOT = 'https://github.com/yeahdongcn-mk2/playground/blob';
const MUTABLE_BRANCH = 'agent/plan-2198-t0';
const PINNED_PR_BODY = [
  '## Before',
  `- [基线重复实现](${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/src/share/challenge-link.ts)`,
  '## After',
  `- [共享链接编解码](${REPOSITORY_BLOB_ROOT}/${AFTER_COMMIT}/src/share/link-codec.ts)`,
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

describe('evidence/plan-2329 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual shared-helper consolidation and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2329');
    expect(readme).toMatch(/PR\s+#2328/);
    expect(readme).toContain('src/share/link-codec.ts');
    expect(readme).toContain('src/share/stored-entries.ts');
    expect(readme).toContain('src/share/utf8.ts');
    expect(readme).toContain('src/share/game-titles.ts');
    expect(readme).toContain('src/share/report-card-wire.ts');
    expect(readme).toContain(MUTABLE_BRANCH);
    expect(readme).toContain('../plan-2211/README.md');
    expect(readme).toContain('../plan-2178/README.md');
    expect(readme).toContain('不修改分类');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
  });
});

describe('evidence/plan-2329 Before / After groups', () => {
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

  it('pins every Before link to the merge-base baseline and lists the duplicate sources', () => {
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

  it('pins every After link to the change revision and lists the new and changed files', () => {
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
    for (const path of new Set(AFTER_PATHS)) {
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
    for (const path of NEW_PATHS) {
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

  it('matches the actual PR #2328 source and test change set', () => {
    if (!pinnedCommitsAvailable) {
      return;
    }
    const changedSrcAndTests = git([
      'diff',
      '--name-only',
      BEFORE_COMMIT,
      AFTER_COMMIT,
      '--',
      'src',
      'tests',
    ])
      .stdout.split(/\r?\n/)
      .filter((line) => line.length > 0)
      .sort();
    const claimedSrcAndTests = AFTER_PATHS.filter(
      (path) => path !== 'vite.config.ts',
    ).sort();
    expect(changedSrcAndTests).toEqual(claimedSrcAndTests);
    expect(gitObjectExists(`${AFTER_COMMIT}:vite.config.ts`)).toBe(true);
    expect(gitObjectExists(`${BEFORE_COMMIT}:vite.config.ts`)).toBe(true);

    const linkCodec = git(['show', `${AFTER_COMMIT}:src/share/link-codec.ts`])
      .stdout;
    expect(linkCodec).toContain('export function encodeUtf8');
    expect(linkCodec).toContain('validateReportCardWire');
    expect(
      git(['show', `${AFTER_COMMIT}:src/share/stored-entries.ts`]).stdout,
    ).toContain('decodeStoredEnvelope');
    expect(
      git(['show', `${AFTER_COMMIT}:src/share/game-titles.ts`]).stdout,
    ).toContain('GAME_TITLES');
  }, 60_000);
});

describe('evidence gate classification for the shared-helper consolidation', () => {
  it('requires Before / After evidence for the PR files and passes once the evidence is present', () => {
    for (const path of NEW_MODULES) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('ui');
    }
    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles(NEW_MODULES)).toBe(true);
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
      `${REPOSITORY_BLOB_ROOT}/${BEFORE_COMMIT}/src/share/challenge-link.ts`,
      `${REPOSITORY_BLOB_ROOT}/${MUTABLE_BRANCH}/src/share/challenge-link.ts`,
    );
    const result = validatePrEvidenceLinks(mutableBody, {
      changedFiles: PR_CHANGED_FILES,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.ref)).toEqual([MUTABLE_BRANCH]);
  });
});
