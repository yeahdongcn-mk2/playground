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
 * Structural guard for the unwired Tetris duel scene Before / After evidence
 * (Issue #1833 t1, PR #1832). PR #1832 only adds the not-yet-wired
 * `src/games/tetris/duel-scene.ts` and its colocated test, so the evidence
 * directory must honestly record that the application UI has no visible
 * change: no fabricated screenshots, no capture script, only immutable source
 * links pinned to the Before baseline and the After PR head revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1833';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');

const BEFORE_COMMIT = 'bf12c00dd3b238e037c9542e048adba56153dac6';
const AFTER_COMMIT = '6359522cbe8a7cae1f6e4262c0a7e4d41f1f93fd';
const BEFORE_PATHS = [
  'src/games/tetris/scene.ts',
  'src/games/tetris/duel.ts',
  'src/games/tetris/duel-view-contract.ts',
  'src/games/tetris/duel-view-copy.ts',
];
const AFTER_PATHS = [
  'src/games/tetris/duel-scene.ts',
  'src/games/tetris/duel-scene.test.ts',
];
const SCENE_PATH = 'src/games/tetris/duel-scene.ts';
const SCENE_TEST_PATH = 'src/games/tetris/duel-scene.test.ts';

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

describe('evidence/plan-1833 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the unwired limitation and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('尚未接线');
    expect(readme).toContain('应用界面没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('Issue #1716');
    expect(readme).toMatch(/PR\s+#1725/);
    expect(readme).toContain('../plan-1716/t2/README.md');
    expect(readme).toContain('mockup');
  });
});

describe('evidence/plan-1833 Before / After groups', () => {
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
    expect(links.length).toBeGreaterThanOrEqual(BEFORE_PATHS.length + AFTER_PATHS.length);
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

  it('pins every After link to the PR head revision and lists the new files', () => {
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
    for (const path of [...BEFORE_PATHS, ...AFTER_PATHS]) {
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
    // The Before baseline must not contain the new scene module yet.
    expect(
      spawnSync('git', ['cat-file', '-e', `${BEFORE_COMMIT}:${SCENE_PATH}`], {
        cwd: ROOT,
        stdio: 'ignore',
      }).status,
      `${BEFORE_COMMIT}:${SCENE_PATH} must not exist`,
    ).not.toBe(0);
  }, 60_000);
});

describe('evidence gate classification for the unwired scene', () => {
  it('still treats the duel scene as a UI path that requires evidence', () => {
    expect(classifyPrEvidenceChangedFile(SCENE_PATH)).toBe('ui');
    expect(requiresPrEvidenceForChangedFiles([SCENE_PATH])).toBe(true);
    expect(
      validatePrEvidenceLinks('', { changedFiles: [SCENE_PATH] }).missing.map(
        (entry) => entry.group,
      ),
    ).toEqual(['before', 'after']);
  });

  it('keeps the colocated test, evidence notes/scripts and visual artifacts classified correctly', () => {
    expect(classifyPrEvidenceChangedFile(SCENE_TEST_PATH)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles([SCENE_TEST_PATH])).toBe(false);
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/README.md`)).toBe(
      'other',
    );
    expect(requiresPrEvidenceForChangedFiles([`${EVIDENCE_RELATIVE}/README.md`])).toBe(
      false,
    );
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/capture.mjs`)).toBe(
      'other',
    );
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/before.png`)).toBe(
      'evidence',
    );
    expect(requiresPrEvidenceForChangedFiles([`${EVIDENCE_RELATIVE}/before.png`])).toBe(
      true,
    );
  });
});
