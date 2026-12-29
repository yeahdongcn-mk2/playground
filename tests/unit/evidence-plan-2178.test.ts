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
 * Structural guard for the product-tree provenance metadata Before / After
 * evidence (Issue #2178 t1, PR #2176). PR #2176 only adds the playbook build
 * roots to the product-tree provenance contract, updates its unit tests and
 * refreshes the `provenance.productTreeRoots` metadata of 16 historical
 * capture reports, so the application UI has no visible change. The evidence
 * directory must honestly record that limitation: no fabricated screenshots,
 * no capture script, only immutable links pinned to the Before baseline and the
 * After change revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2178';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README_RELATIVE = `${EVIDENCE_RELATIVE}/README.md`;
const TEST_RELATIVE = 'tests/unit/evidence-plan-2178.test.ts';

const BEFORE_COMMIT = '95ba6f3bbe3c7b883230ad4c7af0a98cf413e97c';
const AFTER_COMMIT = '653f635086da074a4156e790dbd04cba79ea341e';
const BEFORE_PATHS = [
  'scripts/lib/product-tree-provenance.mjs',
  'tests/unit/product-tree-provenance.test.ts',
  'evidence/plan-1102/capture-report.json',
  'evidence/plan-903/capture-report.json',
  'evidence/plan-632-minesweeper/capture-report.json',
  'evidence/plan-1446-t1/capture-report.json',
  'tests/unit/evidence-plan-1102.test.ts',
  'tests/unit/evidence-plan-903.test.ts',
];
const AFTER_PATHS = BEFORE_PATHS;
const REPRESENTATIVE_CAPTURE_REPORTS = [
  'evidence/plan-1102/capture-report.json',
  'evidence/plan-903/capture-report.json',
  'evidence/plan-632-minesweeper/capture-report.json',
  'evidence/plan-1446-t1/capture-report.json',
];
const PLAYBOOK_ROOTS = ['scripts/generate-playbook.ts', 'scripts/playbook'];
const PROVENANCE_SOURCE_PATH = 'scripts/lib/product-tree-provenance.mjs';

const CAPTURE_REPORT_PATHS = [
  'evidence/plan-1102/capture-report.json',
  'evidence/plan-1103/capture-report.json',
  'evidence/plan-1314/capture-report.json',
  'evidence/plan-1315/capture-report.json',
  'evidence/plan-1316-records/capture-report.json',
  'evidence/plan-1317/capture-report.json',
  'evidence/plan-1414/capture-report.json',
  'evidence/plan-1415/capture-report.json',
  'evidence/plan-1446-t1/capture-report.json',
  'evidence/plan-632-minesweeper/capture-report.json',
  'evidence/plan-716-records/capture-report.json',
  'evidence/plan-751/capture-report.json',
  'evidence/plan-814/capture-report.json',
  'evidence/plan-903/capture-report.json',
  'evidence/plan-905/capture-report.json',
  'evidence/plan-938/capture-report.json',
];
const UPDATED_GUARD_TESTS = [
  'tests/unit/evidence-plan-1102.test.ts',
  'tests/unit/evidence-plan-1103.test.ts',
  'tests/unit/evidence-plan-1314.test.ts',
  'tests/unit/evidence-plan-1315.test.ts',
  'tests/unit/evidence-plan-1316.test.ts',
  'tests/unit/evidence-plan-1317.test.ts',
  'tests/unit/evidence-plan-632.test.ts',
  'tests/unit/evidence-plan-716.test.ts',
  'tests/unit/evidence-plan-751.test.ts',
  'tests/unit/evidence-plan-903.test.ts',
  'tests/unit/evidence-plan-905.test.ts',
  'tests/unit/evidence-plan-938.test.ts',
];
const PR_CHANGED_FILES = [
  PROVENANCE_SOURCE_PATH,
  'tests/unit/product-tree-provenance.test.ts',
  ...CAPTURE_REPORT_PATHS,
  ...UPDATED_GUARD_TESTS,
  README_RELATIVE,
  TEST_RELATIVE,
];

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

function gitShow(spec: string): string {
  const result = spawnSync('git', ['show', spec], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`git show ${spec} failed: ${result.stderr}`);
  }
  return result.stdout;
}

describe('evidence/plan-2178 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual metadata sync and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('非视觉');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('Issue #2178');
    expect(readme).toMatch(/PR\s+#2176/);
    expect(readme).toContain('productTreeRoots');
    expect(readme).toContain('16 份');
    expect(readme).toContain('../plan-1833/README.md');
    expect(readme).toContain('../plan-2117/README.md');
    expect(readme).toContain('不修改分类');
  });
});

describe('evidence/plan-2178 Before / After groups', () => {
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

  it('pins every Before link to the baseline commit and lists baseline paths', () => {
    const beforeSection = markdownSection(readme, '## Before');
    const beforeLinks = parsePrEvidenceLinks(beforeSection);
    expect(beforeLinks.length).toBeGreaterThanOrEqual(BEFORE_PATHS.length);
    for (const link of beforeLinks) {
      expect(['main', BEFORE_COMMIT]).toContain(link.ref);
    }
    for (const path of BEFORE_PATHS) {
      expect(beforeSection).toContain(
        `https://github.com/yeahdongcn-mk2/playground/blob/${BEFORE_COMMIT}/${path}`,
      );
    }
    expect(beforeSection).toContain(BEFORE_COMMIT);
    expect(beforeSection).not.toContain(AFTER_COMMIT);
  });

  it('pins every After link to the change revision and lists the updated paths', () => {
    const afterSection = markdownSection(readme, '## After');
    const afterLinks = parsePrEvidenceLinks(afterSection);
    expect(afterLinks.length).toBeGreaterThanOrEqual(AFTER_PATHS.length);
    for (const link of afterLinks) {
      expect(['main', AFTER_COMMIT]).toContain(link.ref);
    }
    for (const path of AFTER_PATHS) {
      expect(afterSection).toContain(
        `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/${path}`,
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
        spawnSync('git', ['cat-file', '-e', `${BEFORE_COMMIT}:${path}`], {
          cwd: ROOT,
          stdio: 'ignore',
        }).status,
        `${BEFORE_COMMIT}:${path} must exist`,
      ).toBe(0);
    }
    for (const path of AFTER_PATHS) {
      expect(
        spawnSync('git', ['cat-file', '-e', `${AFTER_COMMIT}:${path}`], {
          cwd: ROOT,
          stdio: 'ignore',
        }).status,
        `${AFTER_COMMIT}:${path} must exist`,
      ).toBe(0);
    }
  }, 60_000);

  it('records the provisioned playbook roots only in the After revision', () => {
    if (!pinnedCommitsAvailable) {
      return;
    }
    const beforeReport = JSON.parse(
      gitShow(`${BEFORE_COMMIT}:evidence/plan-1102/capture-report.json`),
    ) as { provenance?: { productTreeRoots?: string[] } };
    const afterReport = JSON.parse(
      gitShow(`${AFTER_COMMIT}:evidence/plan-1102/capture-report.json`),
    ) as { provenance?: { productTreeRoots?: string[] } };
    const beforeRoots = beforeReport.provenance?.productTreeRoots ?? [];
    const afterRoots = afterReport.provenance?.productTreeRoots ?? [];

    for (const root of PLAYBOOK_ROOTS) {
      expect(beforeRoots, `Before report must not list ${root}`).not.toContain(
        root,
      );
      expect(afterRoots, `After report must list ${root}`).toContain(root);
    }

    const beforeSource = gitShow(`${BEFORE_COMMIT}:${PROVENANCE_SOURCE_PATH}`);
    const afterSource = gitShow(`${AFTER_COMMIT}:${PROVENANCE_SOURCE_PATH}`);
    for (const root of PLAYBOOK_ROOTS) {
      expect(beforeSource).not.toContain(`'${root}'`);
      expect(afterSource).toContain(`'${root}'`);
    }
  }, 60_000);
});

describe('evidence gate classification for the provenance metadata sync', () => {
  it('still requires Before / After evidence when capture-report.json changes', () => {
    for (const path of REPRESENTATIVE_CAPTURE_REPORTS) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('evidence');
    }
    expect(
      requiresPrEvidenceForChangedFiles(CAPTURE_REPORT_PATHS.slice(0, 1)),
    ).toBe(true);
    expect(
      validatePrEvidenceLinks('', { changedFiles: PR_CHANGED_FILES }).missing.map(
        (entry) => entry.group,
      ),
    ).toEqual(['before', 'after']);
    expect(
      validatePrEvidenceLinks(readme, { changedFiles: PR_CHANGED_FILES }),
    ).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
  });

  it('keeps the metadata source/tests, evidence note and visual artifacts classified correctly', () => {
    expect(classifyPrEvidenceChangedFile(PROVENANCE_SOURCE_PATH)).toBe('other');
    expect(classifyPrEvidenceChangedFile(TEST_RELATIVE)).toBe('test');
    expect(classifyPrEvidenceChangedFile(README_RELATIVE)).toBe('other');
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/before.png`)).toBe(
      'evidence',
    );
    expect(
      requiresPrEvidenceForChangedFiles([
        PROVENANCE_SOURCE_PATH,
        'tests/unit/product-tree-provenance.test.ts',
        ...UPDATED_GUARD_TESTS,
        README_RELATIVE,
        TEST_RELATIVE,
      ]),
    ).toBe(false);
    expect(
      requiresPrEvidenceForChangedFiles([`${EVIDENCE_RELATIVE}/before.png`]),
    ).toBe(true);
  });
});
