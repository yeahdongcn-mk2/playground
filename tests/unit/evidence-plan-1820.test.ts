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
 * Structural guard for the Tetris duel responsive-style Before / After evidence
 * (Issue #1820 t2, PR #1834). PR #1834 adds the not-yet-wired duel CSS rules
 * plus a falsifiable CSS contract test, so the evidence directory must honestly
 * record that the application UI has no visible change: no fabricated
 * screenshots, no capture script, only immutable source links pinned to the
 * Before baseline and the After fix revision.
 *
 * The suite only reads committed text and the PR evidence-link contract: no
 * browser, network, build or container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1820/t2';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');

const BEFORE_COMMIT = '5fc4318aa953f78dccab09727f989c009952d2a5';
const AFTER_COMMIT = 'c31733296968d6ee866ca2fd4c650a3f9d1800af';
const BEFORE_PATHS = [
  'src/games/tetris/tetris.css',
  'src/games/tetris/tetris-view.ts',
  'src/games/tetris/duel-view-contract.ts',
];
const AFTER_PATHS = [
  'src/games/tetris/tetris.css',
  'src/games/tetris/duel-view-css.test.ts',
  'README.md',
  'docs/framework.md',
  'docs/score-baseline.json',
];
const DUEL_CSS_PATH = 'src/games/tetris/tetris.css';
const DUEL_TEST_PATH = 'src/games/tetris/duel-view-css.test.ts';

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

function gitFile(commit: string, path: string): string | null {
  const result = spawnSync('git', ['show', `${commit}:${path}`], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout : null;
}

describe('evidence/plan-1820/t2 inventory', () => {
  it('commits only the text evidence and never fabricates screenshots', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(['README.md']);
    expect(readme).not.toMatch(/!\[[^\]]*\]\(/);
    expect(readme).not.toMatch(/`[^`\n]+\.(?:png|jpe?g|webp|gif)`/i);
    expect(existsSync(join(EVIDENCE_DIR, 'capture.mjs'))).toBe(false);
  });

  it('explains the unwired limitation and the no-fabricated-screenshot rule', () => {
    expect(readme).toContain('尚未接线');
    expect(readme).toContain('应用界面');
    expect(readme).toContain('没有可见变化');
    expect(readme).toContain('不伪造截图');
    expect(readme).toContain('Issue #1716');
    expect(readme).toMatch(/PR\s+#1725/);
    expect(readme).toContain('../plan-1716/t2/README.md');
    expect(readme).toContain('../plan-1833/README.md');
    expect(readme).toContain('mockup');
    expect(readme).toContain('证据提交与守卫单测');
    expect(readme).toContain('用户可见变化：无');
  });
});

describe('evidence/plan-1820/t2 Before / After groups', () => {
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

  it('pins every After link to the fix revision and lists the new files', () => {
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
    const beforeCss = gitFile(BEFORE_COMMIT, DUEL_CSS_PATH) ?? '';
    const afterCss = gitFile(AFTER_COMMIT, DUEL_CSS_PATH) ?? '';
    expect(beforeCss).not.toContain('.tetris-duel-hud');
    expect(afterCss).toContain('.tetris-duel-hud');
    expect(afterCss).toContain('display: grid;');
    expect(afterCss).toContain('display: flex;');

    const beforeTest = gitFile(BEFORE_COMMIT, DUEL_TEST_PATH);
    expect(beforeTest, `${BEFORE_COMMIT}:${DUEL_TEST_PATH} must not exist`).toBeNull();
    const afterTest = gitFile(AFTER_COMMIT, DUEL_TEST_PATH) ?? '';
    expect(afterTest).toContain(
      'keeps the duel HUD as a grid and both player columns as flex',
    );
    expect(afterTest).toContain('DUEL_TEST_IDS.hud');
    expect(afterTest).toContain('DUEL_TEST_IDS.player1');
    expect(afterTest).toContain('effectiveDisplay');

    const afterBaseline = gitFile(AFTER_COMMIT, 'docs/score-baseline.json') ?? '';
    expect(afterBaseline).toContain('"entryGzipBytes": 22029');
    expect(afterBaseline).toContain('"totalJsGzipBytes": 165485');
  });
});

describe('evidence gate classification for the duel CSS', () => {
  it('still treats the duel stylesheet as a UI path that requires evidence', () => {
    expect(classifyPrEvidenceChangedFile(DUEL_CSS_PATH)).toBe('ui');
    expect(requiresPrEvidenceForChangedFiles([DUEL_CSS_PATH])).toBe(true);
    expect(
      validatePrEvidenceLinks('', { changedFiles: [DUEL_CSS_PATH] }).missing.map(
        (entry) => entry.group,
      ),
    ).toEqual(['before', 'after']);
  });

  it('keeps the CSS contract test and this evidence directory classified correctly', () => {
    expect(classifyPrEvidenceChangedFile(DUEL_TEST_PATH)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles([DUEL_TEST_PATH])).toBe(false);
    expect(classifyPrEvidenceChangedFile(`${EVIDENCE_RELATIVE}/README.md`)).toBe(
      'evidence',
    );
    expect(
      requiresPrEvidenceForChangedFiles([`${EVIDENCE_RELATIVE}/README.md`]),
    ).toBe(true);
  });
});
