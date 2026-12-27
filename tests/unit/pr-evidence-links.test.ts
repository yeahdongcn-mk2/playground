import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  PrEvidenceChangedFileCategory,
  PrEvidenceValidationContext,
} from '../../scripts/lib/pr-evidence-links.mjs';
import {
  DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS,
  NON_IMMUTABLE_REF_REASON,
  PLUMBING_SRC_TEST_PAIRS,
  classifyPrEvidenceChangedFile,
  findMissingPrEvidencePlumbingTests,
  findPrEvidenceLinkIssues,
  isImmutablePrEvidenceRef,
  parsePrEvidenceLinks,
  probePrEvidenceUrl,
  probePrEvidenceUrls,
  requiresPrEvidenceForChangedFiles,
  validatePrEvidenceLinks,
} from '../../scripts/lib/pr-evidence-links.mjs';

const OWNER = 'yeahdongcn-mk2';
const REPO = 'playground';
const COMMIT_40 = '8564ef9c6e722518d00775c288ff0dbbf81f40ea';
const COMMIT_7 = '8564ef9';
const AGENT_REF = 'agent/plan-1480-t0';
const EVIDENCE_PATH = 'evidence/plan-1480/README.md';

const PURE_RULE_PATHS = [
  'src/app/router.ts',
  'src/core/game.ts',
  'src/core/gamepad.ts',
  'src/core/input.ts',
  'src/core/settings.ts',
  'src/core/storage.ts',
  'src/games/2048/debug.ts',
  'src/games/2048/difficulty.ts',
  'src/games/2048/engine.ts',
  'src/games/breakout/difficulty.ts',
  'src/games/breakout/engine.ts',
  'src/games/breakout/fixed-steps.ts',
  'src/games/challenge-start.ts',
  'src/games/daily-start.ts',
  'src/games/duel-view-css-helpers.ts',
  'src/games/ghost-start.ts',
  'src/games/minesweeper/debug.ts',
  'src/games/minesweeper/engine.ts',
  'src/games/minesweeper/online/adapter.ts',
  'src/games/minesweeper/online/index.ts',
  'src/games/minesweeper/online/protocol.ts',
  'src/games/minesweeper/online/types.ts',
  'src/games/report-record.ts',
  'src/games/report-summary.ts',
  'src/games/snake/debug.ts',
  'src/games/snake/difficulty.ts',
  'src/games/snake/duel-view-contract.ts',
  'src/games/snake/duel.ts',
  'src/games/snake/engine.ts',
  'src/games/snake/fixed-ticks.ts',
  'src/games/snake/run-state.ts',
  'src/games/tetris/difficulty.ts',
  'src/games/tetris/duel-view-contract.ts',
  'src/games/tetris/duel.ts',
  'src/games/tetris/engine.ts',
  'src/games/tetris/run-state.ts',
  'src/games/zhen-sha/bosses.ts',
  'src/games/zhen-sha/debug.ts',
  'src/games/zhen-sha/engine.ts',
  'src/games/zhen-sha/ghost-session.ts',
  'src/games/zhen-sha/modal-focus.ts',
  'src/share/achievement-feedback.ts',
  'src/share/base64url.ts',
  'src/share/best-score-lock.ts',
  'src/share/best-scores.ts',
  'src/share/challenge-compare.ts',
  'src/share/challenge-link.ts',
  'src/share/daily-record.ts',
  'src/share/date-key.ts',
  'src/share/gamepad-controls.ts',
  'src/share/ghost-contract.ts',
  'src/share/ghost-ledger.ts',
  'src/share/ghost-link.ts',
  'src/share/keyboard-controls.ts',
  'src/share/report-history.ts',
  'src/share/report-link.ts',
  'src/share/report-summary.ts',
  'src/share/run-save.ts',
  'src/share/save-file.ts',
  'src/share/settings.ts',
] as const;

const PLUMBING_PAIRS = [
  {
    source: 'src/app/app.ts',
    test: 'src/app/app.test.ts',
    importPath: './app',
  },
  {
    source: 'src/core/audio.ts',
    test: 'src/core/audio.test.ts',
    importPath: './audio',
  },
] as const;

function blobUrl(ref: string, path: string): string {
  return `https://github.com/${OWNER}/${REPO}/blob/${ref}/${path}`;
}

function rawUrl(ref: string, path: string): string {
  return `https://github.com/${OWNER}/${REPO}/raw/${ref}/${path}`;
}

function rawContentUrl(ref: string, path: string): string {
  return `https://raw.githubusercontent.com/${OWNER}/${REPO}/${ref}/${path}`;
}

describe('isImmutablePrEvidenceRef', () => {
  it('accepts main and 7–40 character commit SHAs', () => {
    expect(isImmutablePrEvidenceRef('main')).toBe(true);
    expect(isImmutablePrEvidenceRef(COMMIT_7)).toBe(true);
    expect(isImmutablePrEvidenceRef(COMMIT_40)).toBe(true);
    expect(isImmutablePrEvidenceRef('a1b2c3d4e5')).toBe(true);
  });

  it('rejects ticket branches, other refs and malformed SHAs', () => {
    expect(isImmutablePrEvidenceRef(AGENT_REF)).toBe(false);
    expect(isImmutablePrEvidenceRef('feature/evidence')).toBe(false);
    expect(isImmutablePrEvidenceRef('release-1')).toBe(false);
    expect(isImmutablePrEvidenceRef('HEAD')).toBe(false);
    expect(isImmutablePrEvidenceRef('refs/heads/main')).toBe(false);
    expect(isImmutablePrEvidenceRef('8564ef')).toBe(false);
    expect(isImmutablePrEvidenceRef('a'.repeat(41))).toBe(false);
    expect(isImmutablePrEvidenceRef('')).toBe(false);
  });
});

describe('parsePrEvidenceLinks', () => {
  it('parses GitHub blob, GitHub raw and raw.githubusercontent links', () => {
    const body = [
      `See [README](${blobUrl(COMMIT_40, EVIDENCE_PATH)})`,
      `![After](${rawContentUrl(COMMIT_7, 'evidence/plan-1480/after.png')})`,
      `raw: ${rawUrl('main', 'evidence/plan-1480/after.png')}`,
    ].join('\n');

    expect(parsePrEvidenceLinks(body)).toEqual([
      {
        url: blobUrl(COMMIT_40, EVIDENCE_PATH),
        owner: OWNER,
        repo: REPO,
        kind: 'blob',
        ref: COMMIT_40,
        path: EVIDENCE_PATH,
        immutable: true,
      },
      {
        url: rawContentUrl(COMMIT_7, 'evidence/plan-1480/after.png'),
        owner: OWNER,
        repo: REPO,
        kind: 'raw',
        ref: COMMIT_7,
        path: 'evidence/plan-1480/after.png',
        immutable: true,
      },
      {
        url: rawUrl('main', 'evidence/plan-1480/after.png'),
        owner: OWNER,
        repo: REPO,
        kind: 'raw',
        ref: 'main',
        path: 'evidence/plan-1480/after.png',
        immutable: true,
      },
    ]);
  });

  it('keeps the complete agent branch name as the ref', () => {
    const [link] = parsePrEvidenceLinks(
      `[README](${blobUrl(AGENT_REF, EVIDENCE_PATH)})`,
    );

    expect(link).toEqual({
      url: blobUrl(AGENT_REF, EVIDENCE_PATH),
      owner: OWNER,
      repo: REPO,
      kind: 'blob',
      ref: AGENT_REF,
      path: EVIDENCE_PATH,
      immutable: false,
    });
  });

  it('drops Markdown wrappers and trailing punctuation from the URL', () => {
    const url = blobUrl(AGENT_REF, EVIDENCE_PATH);
    const body = `[evidence](${url}).\n另见 \`${url}\`，以及 <${url}>。`;

    expect(parsePrEvidenceLinks(body).map((link) => link.url)).toEqual([
      url,
      url,
      url,
    ]);
  });

  it('stops a Markdown inline link URL before a following full-width parenthetical note', () => {
    const afterAbout = blobUrl(
      COMMIT_40,
      'evidence/plan-2029/after-about-1440x1000.png',
    );
    const afterMinesweeper = blobUrl(
      COMMIT_40,
      'evidence/plan-2029/after-minesweeper-1440x1000.png',
    );
    const afterZhenSha = blobUrl(
      COMMIT_40,
      'evidence/plan-2029/after-zhen-sha-1440x1000.png',
    );
    const body = [
      `- [After 关于页实际应用截图（1440×1000）](${afterAbout})（与 Before 逐字节一致：静态视觉不变）`,
      `- [After 扫雷实际应用截图（1440×1000）](${afterMinesweeper})（与 Before 逐字节一致：静态视觉不变）`,
      `- [After 镇煞实际应用截图（1440×1000）](${afterZhenSha})（两侧把装饰动画暂停在同一相位；「始终减弱」下墨雾 / 扫描线 / 抖动层按约定停止）`,
    ].join('\n');

    const links = parsePrEvidenceLinks(body);

    expect(links.map((link) => link.url)).toEqual([
      afterAbout,
      afterMinesweeper,
      afterZhenSha,
    ]);
    expect(links.map((link) => link.path)).toEqual([
      'evidence/plan-2029/after-about-1440x1000.png',
      'evidence/plan-2029/after-minesweeper-1440x1000.png',
      'evidence/plan-2029/after-zhen-sha-1440x1000.png',
    ]);
    expect(findPrEvidenceLinkIssues(body)).toEqual([]);
  });

  it('stops URLs before non-URL text and keeps balanced parentheses', () => {
    const url = blobUrl('main', 'evidence/plan-1480/after.png');
    const parenthesized = blobUrl('main', 'evidence/plan-1480/after(1).png');
    const body = [
      `[zh](${url})中文说明`,
      `${url}，后续中文`,
      `${url}）`,
      `[paren](${parenthesized})`,
      `[tail](${url})tail`,
    ].join('\n');

    expect(parsePrEvidenceLinks(body).map((link) => link.url)).toEqual([
      url,
      url,
      url,
      parenthesized,
      url,
    ]);
  });

  it('keeps query strings and fragments on the URL while parsing ref and path', () => {
    const url = `${blobUrl('main', 'docs/framework.md')}?plain=1#L10`;
    const [link] = parsePrEvidenceLinks(`See ${url}`);

    expect(link).toEqual({
      url,
      owner: OWNER,
      repo: REPO,
      kind: 'blob',
      ref: 'main',
      path: 'docs/framework.md',
      immutable: true,
    });
  });

  it('ignores text without GitHub blob or raw file links', () => {
    const body = [
      'No links here.',
      '',
      `https://github.com/${OWNER}/${REPO}/issues/1527`,
      `https://github.com/${OWNER}/${REPO}/pull/1521`,
      `https://github.com/${OWNER}/${REPO}/commit/${COMMIT_40}`,
      `https://example.com/${OWNER}/${REPO}/blob/main/${EVIDENCE_PATH}`,
      `https://github.com/${OWNER}/${REPO}/blob/main`,
      `https://github.com/${OWNER}/${REPO}/blob/main/`,
    ].join('\n');

    expect(parsePrEvidenceLinks(body)).toEqual([]);
    expect(parsePrEvidenceLinks('')).toEqual([]);
  });
});

describe('findPrEvidenceLinkIssues', () => {
  it('returns no issues for text without links', () => {
    expect(findPrEvidenceLinkIssues('Just prose, no evidence links.')).toEqual(
      [],
    );
  });

  it('accepts main and commit SHA links across blob/raw URL shapes', () => {
    const body = [
      `[README](${blobUrl('main', EVIDENCE_PATH)})`,
      `[short](${blobUrl(COMMIT_7, EVIDENCE_PATH)})`,
      `[full](${blobUrl(COMMIT_40, EVIDENCE_PATH)})`,
      `![after](${rawContentUrl(COMMIT_40, 'evidence/plan-1480/after.png')})`,
      `[raw](${rawUrl(COMMIT_7, EVIDENCE_PATH)})`,
    ].join('\n');

    expect(findPrEvidenceLinkIssues(body)).toEqual([]);
  });

  it('reports a blob link pinned to an agent branch with URL, ref and reason', () => {
    const url = blobUrl(AGENT_REF, EVIDENCE_PATH);
    const issues = findPrEvidenceLinkIssues(`[README](${url})`);

    expect(issues).toEqual([
      { url, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON },
    ]);
    expect(NON_IMMUTABLE_REF_REASON).toContain('branches can be deleted');
    expect(NON_IMMUTABLE_REF_REASON).toContain('main');
    expect(NON_IMMUTABLE_REF_REASON).toContain('commit SHA');
  });

  it('reports agent-branch links on both raw URL shapes', () => {
    const githubRaw = rawUrl(AGENT_REF, 'evidence/plan-1480/after.png');
    const rawContent = rawContentUrl(
      AGENT_REF,
      'evidence/plan-1480/after.png',
    );
    const body = `${githubRaw}\n${rawContent}`;

    expect(findPrEvidenceLinkIssues(body).map(({ url, ref }) => ({ url, ref }))).toEqual([
      { url: githubRaw, ref: AGENT_REF },
      { url: rawContent, ref: AGENT_REF },
    ]);
  });

  it('reports other mutable branches and out-of-range hex refs', () => {
    const shortHex = '8564ef';
    const longHex = 'a'.repeat(41);
    const body = [
      blobUrl('release-1', EVIDENCE_PATH),
      blobUrl(shortHex, EVIDENCE_PATH),
      blobUrl(longHex, EVIDENCE_PATH),
    ].join('\n');

    expect(findPrEvidenceLinkIssues(body).map(({ ref }) => ref)).toEqual([
      'release-1',
      shortHex,
      longHex,
    ]);
  });

  it('reports every invalid link in document order and skips valid links', () => {
    const firstInvalid = blobUrl(AGENT_REF, EVIDENCE_PATH);
    const valid = blobUrl(COMMIT_40, EVIDENCE_PATH);
    const secondInvalid = rawContentUrl(AGENT_REF, 'evidence/plan-1480/after.png');
    const thirdInvalid = blobUrl('release-1', 'docs/framework.md');
    const body = [
      `Before: [README](${firstInvalid}).`,
      `After: [README](${valid})`,
      `Raw: ${secondInvalid}`,
      `Other: ${thirdInvalid}`,
    ].join('\n');

    expect(findPrEvidenceLinkIssues(body)).toEqual([
      { url: firstInvalid, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON },
      {
        url: secondInvalid,
        ref: AGENT_REF,
        reason: NON_IMMUTABLE_REF_REASON,
      },
      {
        url: thirdInvalid,
        ref: 'release-1',
        reason: NON_IMMUTABLE_REF_REASON,
      },
    ]);
  });
});

const BEFORE_PATH = 'evidence/plan-1622/before.png';
const AFTER_PATH = 'evidence/plan-1622/after.png';

describe('classifyPrEvidenceChangedFile', () => {
  it('classifies explicitly allow-listed pure-rule/contract src modules and colocated tests as skipping evidence', () => {
    for (const file of PURE_RULE_PATHS) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('pure-rule');
    }

    const testPaths = [
      'src/games/snake/duel.test.ts',
      'src/games/snake/run-state.test.ts',
      'src/games/snake/__tests__/duel.ts',
      'src/games/snake/snake-view.spec.ts',
    ];
    for (const file of testPaths) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('test');
    }
  });

  it('classifies src/games/tetris/duel.ts as pure-rule and requires no evidence', () => {
    const duel = 'src/games/tetris/duel.ts';

    expect(classifyPrEvidenceChangedFile(duel)).toBe('pure-rule');
    expect(requiresPrEvidenceForChangedFiles([duel])).toBe(false);
  });

  it('classifies test files anywhere in the tree as test and never requires evidence', () => {
    const testPaths = [
      'tests/unit/pr-evidence-links.test.ts',
      'tests/unit/helpers.spec.ts',
      'scripts/__tests__/check-pr-evidence-links.ts',
    ];
    for (const file of testPaths) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('test');
    }
    expect(requiresPrEvidenceForChangedFiles(testPaths)).toBe(false);
  });

  it('no longer carries the expired achievement-feedback exception comment and keeps its classification contract', () => {
    const moduleUrl = new URL(
      '../../scripts/lib/pr-evidence-links.mjs',
      import.meta.url,
    );
    const source = readFileSync(moduleUrl, 'utf8');

    expect(source).not.toContain('Recorded exception');
    expect(source).not.toContain(
      'moving those labels out of the module is tracked in #1709',
    );
    expect(PURE_RULE_PATHS).toContain('src/share/achievement-feedback.ts');
    expect(
      classifyPrEvidenceChangedFile('src/share/achievement-feedback.ts'),
    ).toBe('pure-rule');
    expect(
      requiresPrEvidenceForChangedFiles(['src/share/achievement-feedback.ts']),
    ).toBe(false);
  });

  it('documents injectable clock/random defaults and keeps the allow-list comment in sync with entry sources', () => {
    const moduleUrl = new URL(
      '../../scripts/lib/pr-evidence-links.mjs',
      import.meta.url,
    );
    const source = readFileSync(moduleUrl, 'utf8');
    const beforeAllowList = source.slice(
      0,
      source.indexOf('const PURE_RULE_SRC_FILES'),
    );
    const allowListComment = beforeAllowList
      .slice(beforeAllowList.lastIndexOf('/**'))
      .replace(/^\/\*\*|\*\/$/g, '')
      .replace(/^\s*\*\s?/gm, '')
      .replace(/\s+/g, ' ');

    expect(allowListComment).not.toMatch(/use no clock or random source/i);
    expect(allowListComment).toContain('injectable clock or random sources');
    expect(allowListComment).toContain('Math.random');
    expect(allowListComment).toContain('Date.now');

    const hostSourceUsers: string[] = [];
    for (const file of PURE_RULE_PATHS) {
      const fileSource = readFileSync(
        new URL(`../../${file}`, import.meta.url),
        'utf8',
      )
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
      const patterns = ['Math.random', 'Date.now'].filter((pattern) =>
        fileSource.includes(pattern),
      );
      if (patterns.length > 0) {
        hostSourceUsers.push(`${file}: ${patterns.join(', ')}`);
      }
    }

    expect(hostSourceUsers).toEqual([
      'src/games/2048/engine.ts: Math.random',
      'src/games/breakout/engine.ts: Math.random',
      'src/games/minesweeper/engine.ts: Math.random',
      'src/games/report-record.ts: Date.now',
      'src/games/snake/engine.ts: Math.random',
      'src/games/tetris/engine.ts: Math.random',
    ]);
  });

  it('keeps the test inventory synchronized with the implementation allow-list and only lists existing files', () => {
    const moduleUrl = new URL(
      '../../scripts/lib/pr-evidence-links.mjs',
      import.meta.url,
    );
    const source = readFileSync(moduleUrl, 'utf8');
    const match = source.match(
      /const PURE_RULE_SRC_FILES = Object\.freeze\(\[([\s\S]*?)\]\);/,
    );
    expect(match).not.toBeNull();
    const implementationPaths = [
      ...(match?.[1] ?? '').matchAll(/'([^']+)'/g),
    ].map((entry) => entry[1]);

    expect([...implementationPaths].sort()).toEqual([...PURE_RULE_PATHS].sort());
    for (const file of implementationPaths) {
      expect(
        existsSync(new URL(`../../${file}`, import.meta.url)),
        `${file} must exist in the repository tree`,
      ).toBe(true);
    }
  });

  it('classifies the duel view contract as pure-rule while its copy module and real UI still require evidence', () => {
    const contract = 'src/games/snake/duel-view-contract.ts';
    const contractTest = 'src/games/snake/duel-view-contract.test.ts';
    const copy = 'src/games/snake/duel-view-copy.ts';

    expect(classifyPrEvidenceChangedFile(contract)).toBe('pure-rule');
    expect(classifyPrEvidenceChangedFile(contractTest)).toBe('test');
    expect(classifyPrEvidenceChangedFile(copy)).toBe('ui');
    for (const uiPath of [
      'src/games/snake/snake-view.ts',
      'src/games/snake/scene.ts',
      'src/games/snake/snake.css',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
    }

    expect(
      requiresPrEvidenceForChangedFiles([contract, contractTest]),
    ).toBe(false);
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [contract, contractTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const changedFiles of [
      [copy],
      ['src/games/snake/snake-view.ts'],
      ['src/games/snake/scene.ts'],
      ['src/games/snake/snake.css'],
      [contract, copy],
      [contract, 'src/games/snake/snake-view.ts'],
      [contract, 'src/games/snake/scene.ts'],
      [contract, 'src/games/snake/snake.css'],
    ]) {
      const label = changedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(changedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', { changedFiles });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies the shared duel view CSS helpers as pure-rule while real game views and CSS still require evidence', () => {
    const helpers = 'src/games/duel-view-css-helpers.ts';
    const helpersTest = 'src/games/duel-view-css-helpers.test.ts';

    expect(PURE_RULE_PATHS).toContain(helpers);
    expect(classifyPrEvidenceChangedFile(helpers)).toBe('pure-rule');
    expect(classifyPrEvidenceChangedFile(helpersTest)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles([helpers])).toBe(false);
    expect(requiresPrEvidenceForChangedFiles([helpers, helpersTest])).toBe(
      false,
    );
    for (const changedFiles of [[helpers], [helpers, helpersTest]]) {
      expect(
        validatePrEvidenceLinks('No links.', { changedFiles }),
        changedFiles.join(', '),
      ).toEqual({
        ok: true,
        requiresEvidence: false,
        missing: [],
        issues: [],
      });
    }

    for (const uiPath of [
      'src/games/snake/snake-view.ts',
      'src/games/snake/snake.css',
      'src/games/tetris/tetris-view.ts',
      'src/games/tetris/tetris.css',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
      const mixedFiles = [helpers, uiPath];
      const label = mixedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(mixedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: mixedFiles,
      });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies the tetris duel view contract as pure-rule while its copy module and real UI still require evidence', () => {
    const contract = 'src/games/tetris/duel-view-contract.ts';
    const contractTest = 'src/games/tetris/duel-view-contract.test.ts';
    const copy = 'src/games/tetris/duel-view-copy.ts';

    expect(classifyPrEvidenceChangedFile(contract)).toBe('pure-rule');
    expect(classifyPrEvidenceChangedFile(contractTest)).toBe('test');
    expect(classifyPrEvidenceChangedFile(copy)).toBe('ui');
    for (const uiPath of [
      'src/games/tetris/tetris-view.ts',
      'src/games/tetris/scene.ts',
      'src/games/tetris/tetris.css',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
    }

    expect(
      requiresPrEvidenceForChangedFiles([contract, contractTest]),
    ).toBe(false);
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [contract, contractTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const changedFiles of [
      [copy],
      ['src/games/tetris/tetris-view.ts'],
      ['src/games/tetris/scene.ts'],
      ['src/games/tetris/tetris.css'],
      [contract, copy],
      [contract, 'src/games/tetris/tetris-view.ts'],
      [contract, 'src/games/tetris/scene.ts'],
      [contract, 'src/games/tetris/tetris.css'],
    ]) {
      const label = changedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(changedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', { changedFiles });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies the shared keyboard contract as pure-rule while real game views and CSS still require evidence', () => {
    const contract = 'src/share/keyboard-controls.ts';
    const contractTest = 'src/share/keyboard-controls.test.ts';

    expect(classifyPrEvidenceChangedFile(contract)).toBe('pure-rule');
    expect(classifyPrEvidenceChangedFile(contractTest)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles([contract, contractTest])).toBe(
      false,
    );
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [contract, contractTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const uiPath of [
      'src/games/snake/snake-view.ts',
      'src/games/2048/view.ts',
      'src/games/snake/snake.css',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
      const mixedFiles = [contract, uiPath];
      const label = mixedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(mixedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: mixedFiles,
      });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies the shared gamepad contract and runtime as pure-rule while real game views and CSS still require evidence', () => {
    const contract = 'src/share/gamepad-controls.ts';
    const runtime = 'src/core/gamepad.ts';
    const contractTest = 'src/share/gamepad-controls.test.ts';
    const runtimeTest = 'src/core/gamepad.test.ts';

    for (const file of [contract, runtime]) {
      expect(PURE_RULE_PATHS).toContain(file);
      expect(classifyPrEvidenceChangedFile(file), file).toBe('pure-rule');
    }
    for (const file of [contractTest, runtimeTest]) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('test');
    }
    expect(
      requiresPrEvidenceForChangedFiles([
        contract,
        runtime,
        contractTest,
        runtimeTest,
      ]),
    ).toBe(false);
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [contract, runtime, contractTest, runtimeTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const uiPath of [
      'src/games/snake/snake-view.ts',
      'src/games/2048/view.ts',
      'src/games/snake/snake.css',
      'src/app/app.ts',
      'src/games/minesweeper/view.ts',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
      const mixedFiles = [contract, runtime, uiPath];
      const label = mixedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(mixedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: mixedFiles,
      });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies src/core/input.ts as pure-rule while same-directory tests skip evidence and real UI still requires it', () => {
    const inputRules = 'src/core/input.ts';
    const inputTest = 'src/core/input.test.ts';

    expect(classifyPrEvidenceChangedFile(inputRules)).toBe('pure-rule');
    expect(classifyPrEvidenceChangedFile(inputTest)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles([inputRules, inputTest])).toBe(
      false,
    );
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [inputRules, inputTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const uiPath of [
      'src/games/snake/snake-view.ts',
      'src/games/2048/view.ts',
      'src/games/2048/palette.ts',
      'src/games/breakout/palette.ts',
      'src/games/tetris/palette.ts',
      'src/games/snake/snake.css',
      'src/styles/app.css',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
      const mixedFiles = [inputRules, uiPath];
      const label = mixedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(mixedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: mixedFiles,
      });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies the settings pure modules as pure-rule while real UI still requires evidence', () => {
    const contract = 'src/share/settings.ts';
    const storageService = 'src/core/settings.ts';
    const contractTest = 'src/share/settings.test.ts';
    const serviceTest = 'src/core/settings.test.ts';

    for (const file of [contract, storageService]) {
      expect(PURE_RULE_PATHS).toContain(file);
      expect(classifyPrEvidenceChangedFile(file), file).toBe('pure-rule');
      expect(requiresPrEvidenceForChangedFiles([file]), file).toBe(false);
    }
    for (const file of [contractTest, serviceTest]) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('test');
    }
    expect(
      requiresPrEvidenceForChangedFiles([
        contract,
        storageService,
        contractTest,
        serviceTest,
      ]),
    ).toBe(false);
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [contract, storageService, contractTest, serviceTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const uiPath of [
      'src/app/app.ts',
      'src/games/snake/snake-view.ts',
      'src/share/challenge-compare-view.ts',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
      const mixedFiles = [contract, storageService, uiPath];
      const label = mixedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(mixedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: mixedFiles,
      });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies the zhen-sha modal focus controller as pure-rule while zhen-sha views and CSS still require evidence', () => {
    const focusRules = 'src/games/zhen-sha/modal-focus.ts';
    const focusTest = 'src/games/zhen-sha/modal-focus.test.ts';

    expect(classifyPrEvidenceChangedFile(focusRules)).toBe('pure-rule');
    expect(classifyPrEvidenceChangedFile(focusTest)).toBe('test');
    expect(requiresPrEvidenceForChangedFiles([focusRules, focusTest])).toBe(
      false,
    );
    expect(
      validatePrEvidenceLinks('No links.', {
        changedFiles: [focusRules, focusTest],
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    for (const uiPath of [
      'src/games/zhen-sha/settlement.ts',
      'src/games/zhen-sha/zhen-sha-view.ts',
      'src/games/zhen-sha/zhen-sha.css',
      'src/games/zhen-sha/tutorial.ts',
      'src/games/zhen-sha/boss-chart.ts',
    ]) {
      expect(classifyPrEvidenceChangedFile(uiPath), uiPath).toBe('ui');
      const mixedFiles = [focusRules, uiPath];
      const label = mixedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(mixedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: mixedFiles,
      });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('classifies src views, scenes, entries and DOM/Canvas/CSS runtime as UI', () => {
    const uiPaths = [
      'src/games/snake/snake-view.ts',
      'src/games/snake/duel-view-copy.ts',
      'src/games/2048/view.ts',
      'src/games/blank/scene.ts',
      'src/games/snake/scene.ts',
      'src/main.ts',
      'src/app/about-page.ts',
      'src/app/app.ts',
      'src/app/online-route.ts',
      'src/app/save-export.ts',
      'src/app/save-import.ts',
      'src/games/snake/index.ts',
      'src/games/registry.ts',
      'src/core/dom.ts',
      'src/engine/canvas2d.ts',
      'src/games/view-runtime.ts',
      'src/styles/app.css',
      'src/games/snake/snake.css',
      'src/share/download-blob.ts',
      'src/share/report-card-renderer.ts',
      'src/share/challenge-compare-view.ts',
      'src/games/report-save-action.ts',
      'src/games/challenge-settlement.ts',
      'src/games/zhen-sha/settlement.ts',
      'src/games/minesweeper/online/client/board.ts',
      'src/games/minesweeper/online/client/online-room.ts',
      'src/games/minesweeper/online/client/room-view.ts',
      'src/games/2048/palette.ts',
      'src/games/breakout/palette.ts',
      'src/games/tetris/palette.ts',
      'src/games/breakout/geometry.ts',
      'src/games/zhen-sha/tutorial.ts',
      'src/games/zhen-sha/boss-chart.ts',
      'src/games/zhen-sha/boss-chart-adapter.ts',
      'src/games/minesweeper/online/client/contracts.ts',
      'src/games/minesweeper/online/client/series.ts',
      'src/games/minesweeper/online/client/store.ts',
      'src/app/play-history.ts',
      'src/app/save-export-messages.ts',
    ];
    for (const file of uiPaths) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('ui');
    }
  });

  it('defaults unlisted src modules to UI so new interface files cannot skip evidence', () => {
    const unlisted = [
      'src/games/future-game/palette.ts',
      'src/games/future-game/engine.ts',
      'src/share/unlisted-contract.ts',
      'src/new-surface.ts',
    ];
    for (const file of unlisted) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('ui');
    }
  });

  it('keeps shell plumbing sources conservatively classified as ui at the single-file level', () => {
    for (const { source, test } of PLUMBING_PAIRS) {
      expect(classifyPrEvidenceChangedFile(source), source).toBe('ui');
      expect(classifyPrEvidenceChangedFile(test), test).toBe('test');
    }
  });

  it('keeps the plumbing allow-list backed by existing source/test pairs whose tests import the source', () => {
    expect(PLUMBING_SRC_TEST_PAIRS).toEqual(
      PLUMBING_PAIRS.map(({ source: sourcePath, test: testPath }) => ({
        source: sourcePath,
        test: testPath,
      })),
    );
    for (const { source: sourcePath, test, importPath } of PLUMBING_PAIRS) {
      expect(
        existsSync(new URL(`../../${sourcePath}`, import.meta.url)),
        `${sourcePath} must exist in the repository tree`,
      ).toBe(true);
      expect(
        existsSync(new URL(`../../${test}`, import.meta.url)),
        `${test} must exist in the repository tree`,
      ).toBe(true);
      const testSource = readFileSync(
        new URL(`../../${test}`, import.meta.url),
        'utf8',
      );
      expect(testSource, `${test} must import ${sourcePath}`).toContain(
        `from '${importPath}'`,
      );
    }
  });

  it('classifies evidence artifacts, screenshots, public assets and index.html as requiring evidence', () => {
    for (const file of [
      'evidence/plan-1704/before.png',
      'evidence/plan-1704/manifest.json',
      'evidence/plan-1704/capture-report.json',
      'evidence/plan-1704/before-product-tree.json',
      'evidence/plan-1704/harness.html',
      'evidence/plan-1704/capture-environment.txt',
      'evidence/plan-1704/e2e.log',
    ]) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('evidence');
    }
    expect(classifyPrEvidenceChangedFile('docs/screenshots/snake.png')).toBe(
      'evidence',
    );
    expect(classifyPrEvidenceChangedFile('public/icons/icon.png')).toBe(
      'evidence',
    );
    expect(
      classifyPrEvidenceChangedFile('evidence/plan-1704/capture.test.ts'),
    ).toBe('evidence');
    expect(
      classifyPrEvidenceChangedFile('public/__tests__/icon.test.ts'),
    ).toBe('evidence');
    expect(classifyPrEvidenceChangedFile('index.html')).toBe('ui');
  });

  it('classifies evidence scripts, source/declarations and Markdown notes as other', () => {
    const exemptFiles = [
      'evidence/plan-1882/capture.mjs',
      'evidence/plan-1882/helper.js',
      'evidence/plan-1882/helper.cjs',
      'evidence/plan-1882/harness.ts',
      'evidence/plan-1882/helper.mts',
      'evidence/plan-1882/helper.cts',
      'evidence/plan-1882/helper.jsx',
      'evidence/plan-1882/helper.tsx',
      'evidence/plan-1882/provenance.d.mts',
      'evidence/plan-1882/README.md',
      'evidence/plan-1882/t2/README.md',
    ];
    for (const file of exemptFiles) {
      expect(classifyPrEvidenceChangedFile(file), file).toBe('other');
    }
    expect(requiresPrEvidenceForChangedFiles(exemptFiles)).toBe(false);
  });

  it('normalizes leading ./ and Windows separators and keeps unrelated paths other', () => {
    expect(classifyPrEvidenceChangedFile('./src/games/snake/duel.ts')).toBe(
      'pure-rule',
    );
    expect(
      classifyPrEvidenceChangedFile('src\\games\\snake\\snake-view.ts'),
    ).toBe('ui');
    expect(classifyPrEvidenceChangedFile('scripts/check-pr-evidence-links.mjs')).toBe(
      'other',
    );
    expect(classifyPrEvidenceChangedFile('tests/unit/helpers.ts')).toBe('other');
    expect(classifyPrEvidenceChangedFile('docs/framework.md')).toBe('other');
    expect(classifyPrEvidenceChangedFile('README.md')).toBe('other');
  });

  it('never classifies real or newly added UI/evidence paths as pure-rule', () => {
    const categories: readonly PrEvidenceChangedFileCategory[] = [
      'ui',
      'evidence',
    ];
    const requiredPaths = [
      'src/games/snake/snake-view.ts',
      'src/games/snake/scene.ts',
      'src/games/snake/duel-view-copy.ts',
      'src/games/snake/index.ts',
      'src/core/dom.ts',
      'src/engine/canvas2d.ts',
      'src/styles/app.css',
      'src/games/snake/snake.css',
      'src/games/breakout/geometry.ts',
      'src/games/2048/palette.ts',
      'src/games/breakout/palette.ts',
      'src/games/tetris/palette.ts',
      'src/games/zhen-sha/tutorial.ts',
      'src/games/zhen-sha/boss-chart.ts',
      'src/games/zhen-sha/boss-chart-adapter.ts',
      'src/games/minesweeper/online/client/contracts.ts',
      'src/app/play-history.ts',
      'src/app/save-export-messages.ts',
      'src/games/minesweeper/online/client/series.ts',
      'src/games/minesweeper/online/client/store.ts',
      'src/games/future-game/palette.ts',
      'src/share/unlisted-contract.ts',
      'evidence/plan-1704/capture-report.json',
      'docs/screenshots/snake.png',
      'public/icon.png',
      'index.html',
    ];
    for (const file of requiredPaths) {
      expect(categories, file).toContain(
        classifyPrEvidenceChangedFile(file),
      );
    }
  });

  it('rejects non-string paths', () => {
    expect(() =>
      classifyPrEvidenceChangedFile(42 as unknown as string),
    ).toThrow(TypeError);
  });
});

describe('requiresPrEvidenceForChangedFiles', () => {
  it('skips allow-listed pure-rule modules, colocated tests and unrelated paths', () => {
    expect(requiresPrEvidenceForChangedFiles([])).toBe(false);
    expect(
      requiresPrEvidenceForChangedFiles([
        'src/core/input.ts',
        'src/core/input.test.ts',
        'src/core/storage.ts',
        'src/core/storage.test.ts',
        'src/games/challenge-start.ts',
        'src/games/duel-view-css-helpers.ts',
        'src/games/duel-view-css-helpers.test.ts',
        'src/games/snake/duel-view-contract.ts',
        'src/games/snake/duel-view-contract.test.ts',
        'src/games/snake/duel.ts',
        'src/games/snake/duel.test.ts',
        'src/games/snake/fixed-ticks.ts',
        'src/games/snake/run-state.ts',
        'src/games/snake/run-state.test.ts',
        'src/games/minesweeper/online/types.ts',
        'src/share/achievement-feedback.ts',
        'src/share/keyboard-controls.ts',
        'src/share/keyboard-controls.test.ts',
        'src/games/snake/engine.ts',
        'src/games/minesweeper/online/protocol.ts',
        'src/share/save-file.ts',
        'src/games/zhen-sha/debug.ts',
        'src/share/report-summary.ts',
      ]),
    ).toBe(false);
    expect(
      requiresPrEvidenceForChangedFiles([
        'scripts/check-pr-evidence-links.mjs',
        'docs/framework.md',
      ]),
    ).toBe(false);
    expect(
      requiresPrEvidenceForChangedFiles([
        'evidence/plan-1882/capture.mjs',
        'evidence/plan-1882/helper.ts',
        'evidence/plan-1882/provenance.d.mts',
        'evidence/plan-1882/README.md',
      ]),
    ).toBe(false);
  });

  it('requires evidence for UI, evidence and mixed changes', () => {
    const requiredPaths = [
      'src/games/snake/snake-view.ts',
      'src/games/snake/scene.ts',
      'src/games/snake/duel-view-copy.ts',
      'src/games/snake/index.ts',
      'src/core/dom.ts',
      'src/engine/canvas2d.ts',
      'src/styles/app.css',
      'src/games/snake/snake.css',
      'src/app/save-import.ts',
      'src/games/minesweeper/online/client/board.ts',
      'src/games/breakout/geometry.ts',
      'src/games/2048/palette.ts',
      'src/games/breakout/palette.ts',
      'src/games/tetris/palette.ts',
      'src/games/zhen-sha/tutorial.ts',
      'src/games/zhen-sha/boss-chart.ts',
      'src/games/zhen-sha/boss-chart-adapter.ts',
      'src/games/minesweeper/online/client/contracts.ts',
      'src/app/play-history.ts',
      'src/app/save-export-messages.ts',
      'src/games/minesweeper/online/client/series.ts',
      'src/games/minesweeper/online/client/store.ts',
      'src/games/future-game/unknown.ts',
      'evidence/plan-1704/after.png',
      'evidence/plan-1704/capture-report.json',
      'evidence/plan-1704/manifest.json',
      'evidence/plan-1704/harness.html',
      'evidence/plan-1704/capture-environment.txt',
      'evidence/plan-1704/e2e.log',
      'docs/screenshots/after.png',
      'public/logo.png',
      'index.html',
    ];
    for (const file of requiredPaths) {
      expect(requiresPrEvidenceForChangedFiles([file]), file).toBe(true);
    }
    expect(
      requiresPrEvidenceForChangedFiles([
        'src/games/snake/duel.ts',
        'src/games/snake/snake-view.ts',
      ]),
    ).toBe(true);
    expect(
      requiresPrEvidenceForChangedFiles([
        'evidence/plan-1882/capture.mjs',
        'evidence/plan-1882/README.md',
        'evidence/plan-1882/capture-report.json',
      ]),
    ).toBe(true);
    expect(
      requiresPrEvidenceForChangedFiles([
        'evidence/plan-1882/capture.mjs',
        'evidence/plan-1882/README.md',
        'src/games/snake/snake-view.ts',
      ]),
    ).toBe(true);
  });

  it('depends on the paired test only for listed shell plumbing sources', () => {
    for (const { source, test } of PLUMBING_PAIRS) {
      const label = source;
      expect(requiresPrEvidenceForChangedFiles([source]), label).toBe(true);
      expect(
        requiresPrEvidenceForChangedFiles([source, test]),
        label,
      ).toBe(false);
      expect(
        requiresPrEvidenceForChangedFiles([test, source]),
        label,
      ).toBe(false);
      expect(
        findMissingPrEvidencePlumbingTests([source]),
        label,
      ).toEqual([test]);
      expect(
        findMissingPrEvidencePlumbingTests([source, test]),
        label,
      ).toEqual([]);

      const missingTestPr = validatePrEvidenceLinks('No links.', {
        changedFiles: [source],
      });
      expect(missingTestPr.requiresEvidence, label).toBe(true);
      expect(missingTestPr.ok, label).toBe(false);
      expect(missingTestPr.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);

      const pairedPr = validatePrEvidenceLinks('No links.', {
        changedFiles: [source, test],
      });
      expect(pairedPr, label).toEqual({
        ok: true,
        requiresEvidence: false,
        missing: [],
        issues: [],
      });
    }

    const allPaired = PLUMBING_PAIRS.flatMap(({ source, test }) => [
      source,
      test,
    ]);
    expect(requiresPrEvidenceForChangedFiles(allPaired)).toBe(false);
    expect(
      validatePrEvidenceLinks('No links.', { changedFiles: allPaired }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });
  });

  it('still requires Before/After when a plumbing pair is mixed with any visual src path', () => {
    const visualPaths = [
      'src/games/snake/snake-view.ts',
      'src/games/snake/scene.ts',
      'src/games/snake/snake.css',
      'src/styles/app.css',
      'src/games/2048/palette.ts',
      'src/games/snake/duel-view-copy.ts',
      'src/games/registry.ts',
      'src/app/unlisted-shell.ts',
    ];
    for (const { source, test } of PLUMBING_PAIRS) {
      for (const visualPath of visualPaths) {
        const changedFiles = [source, test, visualPath];
        const label = changedFiles.join(', ');
        expect(requiresPrEvidenceForChangedFiles(changedFiles), label).toBe(
          true,
        );
        const result = validatePrEvidenceLinks('No links.', { changedFiles });
        expect(result.requiresEvidence, label).toBe(true);
        expect(result.ok, label).toBe(false);
        expect(result.missing.map(({ group }) => group), label).toEqual([
          'before',
          'after',
        ]);
      }
    }

    for (const { source } of PLUMBING_PAIRS) {
      const mixed = [source, visualPaths[0] as string];
      expect(requiresPrEvidenceForChangedFiles(mixed), mixed.join(', ')).toBe(
        true,
      );
      expect(findMissingPrEvidencePlumbingTests(mixed)).toEqual([
        PLUMBING_PAIRS.find((pair) => pair.source === source)?.test,
      ]);
    }
  });

  it('requires Before/After for unlisted src paths even when their tests changed', () => {
    const unlistedVisualSources = [
      'src/app/hub.ts',
      'src/app/about-page.ts',
      'src/app/save-import.ts',
      'src/app/online-route.ts',
      'src/games/registry.ts',
      'src/games/snake/snake-view.ts',
      'src/games/snake/scene.ts',
      'src/games/2048/palette.ts',
      'src/games/snake/duel-view-copy.ts',
      'src/styles/app.css',
      'src/app/new-shell.ts',
    ];
    for (const source of unlistedVisualSources) {
      const testPath = source.replace(/\.[^./]+$/, '.test.ts');
      expect(classifyPrEvidenceChangedFile(source), source).toBe('ui');
      expect(
        requiresPrEvidenceForChangedFiles([source, testPath]),
        `${source} + ${testPath}`,
      ).toBe(true);
      const result = validatePrEvidenceLinks('No links.', {
        changedFiles: [source, testPath],
      });
      expect(result.requiresEvidence, source).toBe(true);
      expect(result.ok, source).toBe(false);
      expect(result.missing.map(({ group }) => group), source).toEqual([
        'before',
        'after',
      ]);
      expect(findMissingPrEvidencePlumbingTests([source])).toEqual([]);
    }
  });

  it('requires Before/After links even for non-visual source changes such as audio-only view mappings', () => {
    const nonVisualSources = [
      'src/games/zhen-sha/zhen-sha-view.ts',
      'src/games/2048/view.ts',
      'src/games/breakout/view.ts',
      'src/games/breakout/scene.ts',
    ];
    for (const source of nonVisualSources) {
      const testPath = source.replace(/\.[^./]+$/, '.test.ts');
      const changedFiles = [
        source,
        testPath,
        'README.md',
        'docs/framework.md',
        'docs/score-baseline.json',
      ];
      const label = changedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(changedFiles), label).toBe(true);

      const missing = validatePrEvidenceLinks(
        'Only prose, no evidence links.',
        { changedFiles },
      );
      expect(missing.requiresEvidence, label).toBe(true);
      expect(missing.ok, label).toBe(false);
      expect(missing.issues, label).toEqual([]);
      expect(missing.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);

      const sourceEvidenceBody = [
        '### Before / After（非视觉源码对照）',
        '',
        `- Before: [${source}](${blobUrl(COMMIT_40, source)})`,
        `- After: [${source}](${blobUrl(COMMIT_7, source)})`,
      ].join('\n');
      expect(
        validatePrEvidenceLinks(sourceEvidenceBody, { changedFiles }),
        label,
      ).toEqual({
        ok: true,
        requiresEvidence: true,
        missing: [],
        issues: [],
      });
    }
  });

  it('validates changedFiles input', () => {
    expect(() =>
      requiresPrEvidenceForChangedFiles('src/a.ts' as unknown as string[]),
    ).toThrow(TypeError);
    expect(() =>
      requiresPrEvidenceForChangedFiles([1] as unknown as string[]),
    ).toThrow(TypeError);
  });
});

describe('findMissingPrEvidencePlumbingTests', () => {
  it('returns only unpaired listed plumbing tests in first-seen order', () => {
    expect(findMissingPrEvidencePlumbingTests([])).toEqual([]);
    expect(
      findMissingPrEvidencePlumbingTests([
        'src/app/app.ts',
        'src/app/app.test.ts',
        'src/core/audio.ts',
      ]),
    ).toEqual(['src/core/audio.test.ts']);
    expect(
      findMissingPrEvidencePlumbingTests([
        'src/core/audio.test.ts',
        'src/core/audio.ts',
        'src/app/app.ts',
      ]),
    ).toEqual(['src/app/app.test.ts']);
    expect(
      findMissingPrEvidencePlumbingTests([
        'src/app/app.ts',
        'src/app/app.test.ts',
        'src/core/audio.ts',
        'src/core/audio.test.ts',
      ]),
    ).toEqual([]);
    expect(
      findMissingPrEvidencePlumbingTests([
        'src/games/snake/snake-view.ts',
        'src/app/app.test.ts',
      ]),
    ).toEqual([]);
  });

  it('normalizes paths and de-duplicates repeated changed paths', () => {
    expect(
      findMissingPrEvidencePlumbingTests([
        './src/app/app.ts',
        'src\\core\\audio.ts',
      ]),
    ).toEqual(['src/app/app.test.ts', 'src/core/audio.test.ts']);
    expect(
      findMissingPrEvidencePlumbingTests([
        'src/app/app.ts',
        './src/app/app.ts',
      ]),
    ).toEqual(['src/app/app.test.ts']);
    expect(
      findMissingPrEvidencePlumbingTests([
        './src/app/app.ts',
        'src\\app\\app.test.ts',
      ]),
    ).toEqual([]);
  });

  it('validates changedFiles input', () => {
    expect(() =>
      findMissingPrEvidencePlumbingTests('src/app/app.ts' as unknown as string[]),
    ).toThrow(TypeError);
    expect(() =>
      findMissingPrEvidencePlumbingTests([1] as unknown as string[]),
    ).toThrow(TypeError);
  });
});

describe('validatePrEvidenceLinks', () => {
  it('accepts a UI PR with Before and After links pinned to main or a commit SHA', () => {
    const body = [
      '## Before / After 证据',
      '',
      `- Before: [before](${blobUrl(COMMIT_40, BEFORE_PATH)})`,
      `- After: ![after](${rawContentUrl('main', AFTER_PATH)})`,
      `- After raw: ${rawUrl('main', AFTER_PATH)}`,
    ].join('\n');

    expect(validatePrEvidenceLinks(body, { requiresEvidence: true })).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
  });

  it('recognises headings that name one group and links in the section below', () => {
    const body = [
      '### Before',
      '',
      blobUrl(COMMIT_40, BEFORE_PATH),
      '',
      '### After',
      '',
      rawContentUrl(COMMIT_7, AFTER_PATH),
    ].join('\n');

    expect(validatePrEvidenceLinks(body, { requiresEvidence: true })).toEqual({
      ok: true,
      requiresEvidence: true,
      missing: [],
      issues: [],
    });
  });

  it('recognises Before and After in Markdown link text', () => {
    const body = [
      `- [Before 桌面 1440×1000](${blobUrl(COMMIT_40, BEFORE_PATH)})`,
      `- [After 桌面 1440×1000](${blobUrl(COMMIT_7, AFTER_PATH)})`,
    ].join('\n');

    expect(validatePrEvidenceLinks(body, { requiresEvidence: true }).ok).toBe(
      true,
    );
  });

  it('recognises Before and After table columns', () => {
    const body = [
      '| 视口 | Before（基线） | After（改动） |',
      '| --- | --- | --- |',
      `| 1440×1000 | [Before PNG](${blobUrl(COMMIT_40, BEFORE_PATH)}) | ${rawContentUrl('main', AFTER_PATH)} |`,
    ].join('\n');

    expect(validatePrEvidenceLinks(body, { requiresEvidence: true }).ok).toBe(
      true,
    );
  });

  it('reports a missing Before group', () => {
    const body = [
      '## After',
      '',
      `![after](${blobUrl(COMMIT_40, AFTER_PATH)})`,
    ].join('\n');
    const result = validatePrEvidenceLinks(body, { requiresEvidence: true });

    expect(result.ok).toBe(false);
    expect(result.requiresEvidence).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.missing).toHaveLength(1);
    expect(result.missing[0]?.group).toBe('before');
    expect(result.missing[0]?.reason).toContain('Before evidence');
  });

  it('reports a missing After group', () => {
    const body = [
      '## Before',
      '',
      `![before](${blobUrl('main', BEFORE_PATH)})`,
    ].join('\n');
    const result = validatePrEvidenceLinks(body, { requiresEvidence: true });

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([]);
    expect(result.missing.map(({ group }) => group)).toEqual(['after']);
    expect(result.missing[0]?.reason).toContain('After evidence');
  });

  it('reports both groups when a UI PR has no evidence links', () => {
    const result = validatePrEvidenceLinks('Just prose, no evidence links.', {
      requiresEvidence: true,
    });

    expect(result.ok).toBe(false);
    expect(result.requiresEvidence).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.missing).toEqual([
      { group: 'before', reason: expect.stringContaining('Before evidence') },
      { group: 'after', reason: expect.stringContaining('After evidence') },
    ]);
  });

  it('does not count unlabelled links as Before or After evidence', () => {
    const body = `[README](${blobUrl(COMMIT_40, 'evidence/plan-1622/README.md')})`;
    const result = validatePrEvidenceLinks(body, { requiresEvidence: true });

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([]);
    expect(result.missing.map(({ group }) => group)).toEqual([
      'before',
      'after',
    ]);
  });

  it('reports blob/agent and raw.githubusercontent branch links with URL, ref and reason', () => {
    const beforeUrl = blobUrl(AGENT_REF, BEFORE_PATH);
    const afterUrl = rawContentUrl(AGENT_REF, AFTER_PATH);
    const body = [
      `- Before: [before](${beforeUrl})`,
      `- After: [after](${afterUrl})`,
    ].join('\n');
    const result = validatePrEvidenceLinks(body, { requiresEvidence: true });

    expect(result.ok).toBe(false);
    expect(result.missing).toEqual([]);
    expect(result.issues).toEqual([
      { url: beforeUrl, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON },
      { url: afterUrl, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON },
    ]);
  });

  it('reports other mutable branches and malformed SHAs in any PR', () => {
    const releaseUrl = blobUrl('release-1', BEFORE_PATH);
    const shortShaUrl = rawUrl('8564ef', AFTER_PATH);
    const longShaUrl = rawContentUrl('a'.repeat(41), AFTER_PATH);
    const body = [
      `- Before: [before](${releaseUrl})`,
      `- After: [short](${shortShaUrl})`,
      `- After: [long](${longShaUrl})`,
    ].join('\n');
    const result = validatePrEvidenceLinks(body, { requiresEvidence: false });

    expect(result.ok).toBe(false);
    expect(result.requiresEvidence).toBe(false);
    expect(result.missing).toEqual([]);
    expect(result.issues).toEqual([
      { url: releaseUrl, ref: 'release-1', reason: NON_IMMUTABLE_REF_REASON },
      { url: shortShaUrl, ref: '8564ef', reason: NON_IMMUTABLE_REF_REASON },
      {
        url: longShaUrl,
        ref: 'a'.repeat(41),
        reason: NON_IMMUTABLE_REF_REASON,
      },
    ]);
  });

  it('accepts missing evidence on non-UI/evidence PRs', () => {
    expect(
      validatePrEvidenceLinks('No evidence links.', {
        requiresEvidence: false,
      }),
    ).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });
  });

  it('still rejects mutable branch links on non-UI/evidence PRs', () => {
    const url = blobUrl(AGENT_REF, BEFORE_PATH);
    const result = validatePrEvidenceLinks(`See [evidence](${url})`, {
      requiresEvidence: false,
    });

    expect(result).toEqual({
      ok: false,
      requiresEvidence: false,
      missing: [],
      issues: [{ url, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON }],
    });
  });

  it('derives applicability from changed files when requiresEvidence is omitted', () => {
    const uiPr = validatePrEvidenceLinks('No links.', {
      changedFiles: ['src/games/snake/snake-view.ts'],
    });
    expect(uiPr.requiresEvidence).toBe(true);
    expect(uiPr.missing.map(({ group }) => group)).toEqual([
      'before',
      'after',
    ]);

    const evidencePr = validatePrEvidenceLinks('No links.', {
      changedFiles: ['evidence/plan-1622/capture-report.json'],
    });
    expect(evidencePr.requiresEvidence).toBe(true);

    const evidenceScriptPr = validatePrEvidenceLinks('No links.', {
      changedFiles: [
        'evidence/plan-1622/capture.mjs',
        'evidence/plan-1622/provenance.d.mts',
        'evidence/plan-1622/README.md',
      ],
    });
    expect(evidenceScriptPr).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    const nonUiPr = validatePrEvidenceLinks('No links.', {
      changedFiles: [
        'scripts/lib/pr-evidence-links.mjs',
        'tests/unit/pr-evidence-links.test.ts',
      ],
    });
    expect(nonUiPr).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });

    const testOnlyPr = validatePrEvidenceLinks('No links.', {
      changedFiles: ['src/games/snake/snake-view.test.ts'],
    });
    expect(testOnlyPr.requiresEvidence).toBe(false);
  });

  it('skips Before/After evidence for allow-listed pure-rule src modules and colocated tests', () => {
    const result = validatePrEvidenceLinks('No evidence links.', {
      changedFiles: [
        'src/core/input.ts',
        'src/core/input.test.ts',
        'src/core/storage.ts',
        'src/core/storage.test.ts',
        'src/games/challenge-start.ts',
        'src/games/duel-view-css-helpers.ts',
        'src/games/duel-view-css-helpers.test.ts',
        'src/games/snake/duel-view-contract.ts',
        'src/games/snake/duel-view-contract.test.ts',
        'src/games/snake/duel.ts',
        'src/games/snake/duel.test.ts',
        'src/games/snake/fixed-ticks.ts',
        'src/games/snake/run-state.ts',
        'src/games/snake/run-state.test.ts',
        'src/games/minesweeper/online/types.ts',
        'src/share/achievement-feedback.ts',
        'src/share/keyboard-controls.ts',
        'src/share/keyboard-controls.test.ts',
        'src/games/snake/engine.ts',
        'src/games/minesweeper/online/protocol.ts',
        'src/share/save-file.ts',
        'src/games/zhen-sha/debug.ts',
        'src/share/report-summary.ts',
      ],
    });
    expect(result).toEqual({
      ok: true,
      requiresEvidence: false,
      missing: [],
      issues: [],
    });
  });

  it('requires Before/After evidence for palette, tutorial and user-facing copy modules', () => {
    const uiCopyChanges = [
      ['src/games/2048/palette.ts'],
      ['src/games/snake/duel-view-copy.ts'],
      ['src/games/breakout/palette.ts'],
      ['src/games/breakout/geometry.ts'],
      ['src/games/tetris/palette.ts'],
      ['src/games/zhen-sha/tutorial.ts'],
      ['src/games/zhen-sha/boss-chart.ts'],
      ['src/games/zhen-sha/boss-chart-adapter.ts'],
      ['src/games/minesweeper/online/client/contracts.ts'],
      ['src/app/play-history.ts'],
      ['src/app/save-export-messages.ts'],
      ['src/games/minesweeper/online/client/series.ts'],
      ['src/games/minesweeper/online/client/store.ts'],
      ['src/games/future-game/unknown.ts'],
    ];
    for (const changedFiles of uiCopyChanges) {
      const label = changedFiles.join(', ');
      expect(requiresPrEvidenceForChangedFiles(changedFiles), label).toBe(true);
      const result = validatePrEvidenceLinks('No links.', { changedFiles });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }

    const geometryOnly = validatePrEvidenceLinks('No links.', {
      changedFiles: ['src/games/breakout/geometry.ts'],
    });
    expect(geometryOnly.requiresEvidence).toBe(true);
    expect(geometryOnly.ok).toBe(false);
    expect(geometryOnly.missing.map(({ group }) => group)).toEqual([
      'before',
      'after',
    ]);
  });

  it('still requires Before/After evidence for src views, scenes and DOM/Canvas/CSS runtime', () => {
    const uiChanges = [
      ['src/games/snake/snake-view.ts'],
      ['src/games/2048/view.ts'],
      ['src/games/snake/scene.ts'],
      ['src/main.ts'],
      ['src/app/app.ts'],
      ['src/games/snake/index.ts'],
      ['src/core/dom.ts'],
      ['src/engine/canvas2d.ts'],
      ['src/games/snake/snake.css'],
      ['src/styles/app.css'],
      ['src/app/save-import.ts'],
      ['src/games/minesweeper/online/client/board.ts'],
      ['src/games/snake/duel.ts', 'src/games/snake/snake-view.ts'],
      [
        'src/games/snake/duel-view-contract.ts',
        'src/games/snake/duel-view-copy.ts',
      ],
      [
        'src/games/snake/duel-view-contract.ts',
        'src/games/snake/snake-view.ts',
      ],
      ['src/games/snake/duel-view-contract.ts', 'src/games/snake/scene.ts'],
      ['src/games/snake/duel-view-contract.ts', 'src/games/snake/snake.css'],
    ];
    for (const changedFiles of uiChanges) {
      const label = changedFiles.join(', ');
      const result = validatePrEvidenceLinks('No links.', { changedFiles });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('still requires Before/After evidence for evidence, docs/screenshots, public and index.html changes', () => {
    const evidenceChanges = [
      ['evidence/plan-1704/before.png'],
      ['evidence/plan-1704/capture-report.json'],
      ['evidence/plan-1704/harness.html'],
      ['evidence/plan-1704/capture.test.ts'],
      ['evidence/plan-1704/README.md', 'evidence/plan-1704/before.png'],
      ['docs/screenshots/snake.png'],
      ['public/icons/icon.png'],
      ['public/__tests__/icon.test.ts'],
      ['index.html'],
    ];
    for (const changedFiles of evidenceChanges) {
      const label = changedFiles.join(', ');
      const result = validatePrEvidenceLinks('No links.', { changedFiles });
      expect(result.requiresEvidence, label).toBe(true);
      expect(result.ok, label).toBe(false);
      expect(result.missing.map(({ group }) => group), label).toEqual([
        'before',
        'after',
      ]);
    }
  });

  it('still reports mutable links on pure-rule-only PRs while skipping evidence groups', () => {
    const url = blobUrl(AGENT_REF, BEFORE_PATH);
    const result = validatePrEvidenceLinks(`See [evidence](${url})`, {
      changedFiles: [
        'src/games/snake/duel.ts',
        'src/games/snake/duel.test.ts',
      ],
    });

    expect(result).toEqual({
      ok: false,
      requiresEvidence: false,
      missing: [],
      issues: [{ url, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON }],
    });
  });

  it('lets an explicit requiresEvidence flag override changedFiles', () => {
    const forcedOff = validatePrEvidenceLinks('No links.', {
      requiresEvidence: false,
      changedFiles: ['src/games/snake/snake-view.ts'],
    });
    expect(forcedOff.ok).toBe(true);
    expect(forcedOff.requiresEvidence).toBe(false);

    const forcedOn = validatePrEvidenceLinks('No links.', {
      requiresEvidence: true,
      changedFiles: ['docs/framework.md'],
    });
    expect(forcedOn.ok).toBe(false);
    expect(forcedOn.missing.map(({ group }) => group)).toEqual([
      'before',
      'after',
    ]);

    const forcedOnPureRule = validatePrEvidenceLinks('No links.', {
      requiresEvidence: true,
      changedFiles: ['src/games/snake/duel.ts'],
    });
    expect(forcedOnPureRule.ok).toBe(false);
    expect(forcedOnPureRule.requiresEvidence).toBe(true);
    expect(forcedOnPureRule.missing.map(({ group }) => group)).toEqual([
      'before',
      'after',
    ]);
  });

  it('rejects missing or malformed applicability context', () => {
    expect(() =>
      validatePrEvidenceLinks(
        'No links.',
        {} as PrEvidenceValidationContext,
      ),
    ).toThrow(TypeError);
    expect(() =>
      validatePrEvidenceLinks(
        'No links.',
        null as unknown as PrEvidenceValidationContext,
      ),
    ).toThrow(TypeError);
    expect(() =>
      validatePrEvidenceLinks('No links.', {
        requiresEvidence: 'yes',
      } as unknown as PrEvidenceValidationContext),
    ).toThrow(TypeError);
    expect(() =>
      validatePrEvidenceLinks('No links.', {
        changedFiles: 'src/games/snake/snake-view.ts',
      } as unknown as PrEvidenceValidationContext),
    ).toThrow(TypeError);
    expect(() =>
      validatePrEvidenceLinks('No links.', {
        changedFiles: [1],
      } as unknown as PrEvidenceValidationContext),
    ).toThrow(TypeError);
    expect(() =>
      validatePrEvidenceLinks(42 as unknown as string, {
        requiresEvidence: false,
      }),
    ).toThrow(TypeError);
  });
});

describe('probePrEvidenceUrl', () => {
  it('accepts a HEAD request that returns HTTP 200', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const url = blobUrl(COMMIT_40, EVIDENCE_PATH);

    await expect(
      probePrEvidenceUrl(url, { fetchImpl }),
    ).resolves.toEqual({
      url,
      ok: true,
      status: 200,
      reason: null,
    });
    expect(DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init?.method).toBe('HEAD');
    expect(calls[0]?.init?.redirect).toBe('follow');
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports non-200 statuses as failures', async () => {
    const fetchImpl = (async () =>
      new Response(null, { status: 404 })) as unknown as typeof fetch;
    const url = blobUrl(COMMIT_40, EVIDENCE_PATH);

    await expect(probePrEvidenceUrl(url, { fetchImpl })).resolves.toEqual({
      url,
      ok: false,
      status: 404,
      reason: 'HTTP 404',
    });
  });

  it('reports network errors as failures', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const url = blobUrl(COMMIT_40, EVIDENCE_PATH);

    await expect(probePrEvidenceUrl(url, { fetchImpl })).resolves.toEqual({
      url,
      ok: false,
      status: null,
      reason: 'network down',
    });
  });

  it('times out stalled requests with the configured timeout', async () => {
    const fetchImpl = (() =>
      new Promise<Response>(() => {})) as unknown as typeof fetch;
    const url = blobUrl(COMMIT_40, EVIDENCE_PATH);

    const result = await probePrEvidenceUrl(url, {
      fetchImpl,
      timeoutMs: 15,
    });

    expect(result).toEqual({
      url,
      ok: false,
      status: null,
      reason: 'timed out after 15ms',
    });
  });

  it('validates inputs and options', async () => {
    await expect(
      probePrEvidenceUrl('', { fetchImpl: globalThis.fetch }),
    ).rejects.toThrow(TypeError);
    await expect(
      probePrEvidenceUrl(42 as unknown as string, {}),
    ).rejects.toThrow(TypeError);
    await expect(
      probePrEvidenceUrl('https://example.com', { timeoutMs: 0 }),
    ).rejects.toThrow(TypeError);
    await expect(
      probePrEvidenceUrl('https://example.com', {
        fetchImpl: 'not-a-function' as unknown as typeof fetch,
      }),
    ).rejects.toThrow(TypeError);
    await expect(
      probePrEvidenceUrls([1] as unknown as string[]),
    ).rejects.toThrow(TypeError);
  });
});

describe('probePrEvidenceUrls', () => {
  it('keeps input order and reports each URL independently', async () => {
    const first = blobUrl(COMMIT_40, EVIDENCE_PATH);
    const second = rawContentUrl('main', 'evidence/plan-1622/after.png');
    const fetchImpl = (async (input: RequestInfo | URL) =>
      new Response(null, {
        status: String(input) === second ? 500 : 200,
      })) as unknown as typeof fetch;

    await expect(
      probePrEvidenceUrls([first, second], { fetchImpl }),
    ).resolves.toEqual([
      { url: first, ok: true, status: 200, reason: null },
      { url: second, ok: false, status: 500, reason: 'HTTP 500' },
    ]);
  });
});
