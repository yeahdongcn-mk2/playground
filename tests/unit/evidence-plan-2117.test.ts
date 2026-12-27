import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PLUMBING_SRC_TEST_PAIRS,
  classifyPrEvidenceChangedFile,
  findPrEvidenceLinkIssues,
  parsePrEvidenceLinks,
  requiresPrEvidenceForChangedFiles,
  validatePrEvidenceLinks,
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the shell PWA update controller non-visual Before /
 * After evidence (Issue #2117 t1, PR #2115). PR #2115 only adds the injectable
 * update controller and wires it into the existing service-worker registration,
 * so the application UI has no visible change. The evidence directory must
 * honestly record that limitation: no fabricated screenshots, no capture
 * script, only immutable source links pinned to the Before baseline and the
 * After product revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-2117';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');

const BEFORE_COMMIT = '51be759804f0c47be668b45ed33c67174f18facd';
const AFTER_COMMIT = 'e6fca8167659339eca9059b31234e9cdf9636902';
const BEFORE_PATHS = [
  'src/app/pwa.ts',
  'tests/unit/pwa-entry.test.ts',
];
const AFTER_PATHS = [
  'src/app/pwa.ts',
  'src/app/pwa-update.ts',
  'tests/unit/pwa-entry.test.ts',
  'tests/unit/pwa-update.test.ts',
];
const PWA_SOURCE_PATHS = ['src/app/pwa.ts', 'src/app/pwa-update.ts'];
const PWA_TEST_PATHS = [
  'tests/unit/pwa-entry.test.ts',
  'tests/unit/pwa-update.test.ts',
];
const PWA_PLUMBING_PAIRS = [
  { source: 'src/app/pwa.ts', test: 'tests/unit/pwa-entry.test.ts' },
  { source: 'src/app/pwa-update.ts', test: 'tests/unit/pwa-update.test.ts' },
];
const PWA_UPDATE_MODULE = 'src/app/pwa-update.ts';
const PR_CHANGED_FILES = [
  'README.md',
  'docs/framework.md',
  'docs/score-baseline.json',
  ...AFTER_PATHS,
  `${EVIDENCE_RELATIVE}/README.md`,
  'tests/unit/evidence-plan-2117.test.ts',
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

describe('evidence/plan-2117 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the non-visual limitation and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('mockup');
    expect(readme).toContain('../plan-1833/README.md');
    expect(readme).toMatch(/PR\s+#2115/);
    expect(readme).toContain('Issue #2117');
    expect(readme).toContain('不改变渲染、布局、配色或文案');
  });
});

describe('evidence/plan-2117 Before / After groups', () => {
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

  it('pins every Before link to the baseline commit and lists baseline sources', () => {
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

  it('pins every After link to the product head revision and lists the new files', () => {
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
    // The Before baseline must not contain the new update controller yet.
    expect(
      spawnSync('git', ['cat-file', '-e', `${BEFORE_COMMIT}:${PWA_UPDATE_MODULE}`], {
        cwd: ROOT,
        stdio: 'ignore',
      }).status,
      `${BEFORE_COMMIT}:${PWA_UPDATE_MODULE} must not exist`,
    ).not.toBe(0);
  }, 60_000);
});

describe('evidence/plan-2117 verification note', () => {
  it('records the #2116 PWA plumbing pairing exemption as history, not a current requirement', () => {
    const verification = markdownSection(readme, '## 验证');

    // The historical framing: at PR #2115 time the gate did require evidence.
    expect(verification).toMatch(/PR\s+#2115\s*提交时/);
    expect(verification).toContain('确实把');

    // Points at #2116 and the exact pair allow-list in the contract module.
    expect(verification).toContain('#2116');
    expect(verification).toContain('scripts/lib/pr-evidence-links.mjs');
    expect(verification).toContain('PLUMBING_SRC_TEST_PAIRS');
    expect(verification).toContain('配对豁免');
    for (const { source, test } of PWA_PLUMBING_PAIRS) {
      expect(
        PLUMBING_SRC_TEST_PAIRS.some(
          (pair) => pair.source === source && pair.test === test,
        ),
        `${source} must be paired with ${test} in PLUMBING_SRC_TEST_PAIRS`,
      ).toBe(true);
      expect(verification).toContain(source);
      expect(verification).toContain(test);
    }

    // No stale claim that the gate currently requires evidence for them.
    expect(verification).not.toMatch(/门禁当前/);
    expect(verification).not.toContain('后续豁免调整由');
    expect(verification).not.toMatch(
      /当前[^。\n]*?(?:判为需要|仍(?:然)?要求)\s*Before\s*\/\s*After/,
    );

    // The documented exemption matches the live classification contract.
    const pairedChangedFiles = PWA_PLUMBING_PAIRS.flatMap(({ source, test }) => [
      source,
      test,
    ]);
    expect(requiresPrEvidenceForChangedFiles(pairedChangedFiles)).toBe(false);
    expect(requiresPrEvidenceForChangedFiles(PWA_SOURCE_PATHS)).toBe(true);

    // Historical Before / After groups and pinned immutable links stay intact.
    expect(verification).toContain('Before / After');
    expect(verification).not.toContain('blob/agent/');
  });
});

describe('evidence gate classification for the shell PWA update controller', () => {
  it('keeps PWA sources ui while paired tests/unit tests exempt PR #2115 from evidence', () => {
    for (const path of PWA_SOURCE_PATHS) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('ui');
    }
    expect(requiresPrEvidenceForChangedFiles(PWA_SOURCE_PATHS)).toBe(true);
    expect(requiresPrEvidenceForChangedFiles(PR_CHANGED_FILES)).toBe(false);
    expect(
      validatePrEvidenceLinks('', { changedFiles: PR_CHANGED_FILES }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    const missingPairedTest = PR_CHANGED_FILES.filter(
      (path) => path !== 'tests/unit/pwa-update.test.ts',
    );
    expect(requiresPrEvidenceForChangedFiles(missingPairedTest)).toBe(true);
    expect(
      validatePrEvidenceLinks('', { changedFiles: missingPairedTest }).missing.map(
        (entry) => entry.group,
      ),
    ).toEqual(['before', 'after']);

    expect(
      validatePrEvidenceLinks(readme, { changedFiles: PR_CHANGED_FILES }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });
    expect(validatePrEvidenceLinks(readme, { requiresEvidence: true })).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
  });

  it('keeps tests, evidence notes/scripts and visual artifacts classified correctly', () => {
    for (const path of PWA_TEST_PATHS) {
      expect(classifyPrEvidenceChangedFile(path)).toBe('test');
    }
    expect(requiresPrEvidenceForChangedFiles(PWA_TEST_PATHS)).toBe(false);
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/README.md`)).toBe(
      'other',
    );
    expect(
      requiresPrEvidenceForChangedFiles([`${EVIDENCE_RELATIVE}/README.md`]),
    ).toBe(false);
    expect(classifyPrEvidenceChangedFile('tests/unit/evidence-plan-2117.test.ts')).toBe(
      'test',
    );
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
