import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  Plan1446T2EvidenceError,
  AFTER_PATCH,
  AFTER_PATCH_SHA256,
  archivePinForPhase,
  assertPinnedArchiveTree,
  preparePinnedArchiveTree,
  resolveAfterCommitFlag,
  type Plan1446T2ArchivePhase,
} from '../../scripts/lib/plan-1446-t2-evidence.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the 2048 terminal settlement overlay Before / After
 * evidence (Issue #1446 t2). The evidence must be reproducible on any current
 * main working tree: capture validates only the two pinned git-archive trees
 * (Before c4b081cd, After ef01db10) and never hashes or compares the current
 * working tree product files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1446-t2';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CONTRACT_PATH = join(ROOT, 'scripts', 'lib', 'plan-1446-t2-evidence.mjs');

const BEFORE_COMMIT = 'c4b081cd85b10b1905ab2ecf950f925f6f528328';
const BEFORE_SHORT = 'c4b081cd';
const AFTER_COMMIT = 'c4b081cd85b10b1905ab2ecf950f925f6f528328';
const AFTER_SHORT = 'c4b081cd';
const HISTORICAL_AFTER_COMMIT = 'ef01db10c42287115844dfe3753440baaac58c34';
const HISTORICAL_AFTER_SHORT = 'ef01db10';
const BEFORE_PRODUCT_TREE_SHA256 =
  '3e3397c521221c969f2cbc05cdb806c2260b7d9ae730b97d9492f0794d274455';
const AFTER_PRODUCT_TREE_SHA256 =
  '04f1fbabb20dd0039661ad95fb3555a371463624ac29f218ad0e35598acdb0f2';
const BEFORE_PRODUCT_FILE_COUNT = 161;
const AFTER_PRODUCT_FILE_COUNT = 161;
const CAPTURE_COMMAND =
  `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${AFTER_COMMIT}`;
const FIXED_CLOCK = '2026-12-18T12:00:00Z';

/**
 * Explicit budget for the capture-command spawn cases: each child starts Node
 * and imports the capture script from disk, which can exceed the Vitest
 * default on a loaded host. Each case budget covers the child process timeouts
 * below: one spawn, or two serial spawns.
 */
const CAPTURE_SPAWN_TIMEOUT_MS = 60_000;
const CAPTURE_CASE_TIMEOUT_MS = CAPTURE_SPAWN_TIMEOUT_MS + 30_000;
const TWO_CAPTURE_CASE_TIMEOUT_MS = CAPTURE_SPAWN_TIMEOUT_MS * 2 + 30_000;

/**
 * Explicit budget for the README reproduction-pin guard: the shared
 * reachability helper runs several synchronous git commands per pin against
 * the complete history, which can exceed the Vitest default on a loaded host.
 * The helper's own child git timeouts are unchanged; this only relaxes how
 * long the case waits.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

interface PinnedProvenance {
  readonly commit: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly afterPatchSha256: string;
  readonly provenance: {
    readonly before: PinnedProvenance;
    readonly after: PinnedProvenance;
  };
}

const PINNED_PROVENANCE = {
  before: {
    commit: BEFORE_COMMIT,
    root: '.plan/plan-1446-t2-before',
    productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
    fileCount: BEFORE_PRODUCT_FILE_COUNT,
  },
  after: {
    commit: AFTER_COMMIT,
    root: '.plan/plan-1446-t2-after',
    productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
    fileCount: AFTER_PRODUCT_FILE_COUNT,
  },
} as const;

const PINNED_PHASES = [
  { phase: 'before' as const, ...PINNED_PROVENANCE.before },
  { phase: 'after' as const, ...PINNED_PROVENANCE.after },
];

const reportText = readFileSync(REPORT_PATH, 'utf8');
const report = JSON.parse(reportText) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const contractSource = readFileSync(CONTRACT_PATH, 'utf8');

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
function archiveIsLocal(commit: string): boolean {
  if (process.platform === 'win32') return false;
  if (checkEvidenceReproPin(commit, { root: ROOT }).status !== 'reachable') {
    return false;
  }
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0 &&
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/** The body of a named function declaration or block arrow, by brace matching. */
function functionBody(source: string, name: string): string {
  const match = new RegExp(
    `(?:async\\s+)?function\\s+${name}\\s*\\([^)]*\\)\\s*\\{|` +
      `(?:const|let|var)\\s+${name}\\s*=\\s*(?:async\\s*)?\\([^)]*\\)\\s*=>\\s*\\{`,
  ).exec(source);
  if (!match) {
    throw new Error(`missing function: ${name}`);
  }
  const open = match.index + match[0].length - 1;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open, index + 1);
      }
    }
  }
  throw new Error(`unterminated function: ${name}`);
}

/** The brace-matched body of the object literal assigned to `name:`. */
function propertyObjectBody(source: string, name: string): string {
  const match = new RegExp(`\\b${name}\\s*:\\s*\\{`).exec(source);
  if (!match) {
    throw new Error(`missing object property: ${name}`);
  }
  const open = match.index + match[0].length - 1;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open, index + 1);
      }
    }
  }
  throw new Error(`unterminated object property: ${name}`);
}

function productDigest(
  sha256: string,
  fileCount: number,
): { sha256: string; files: Record<string, string> } {
  return {
    sha256,
    files: Object.fromEntries(
      Array.from({ length: fileCount }, (_, index) => [
        `file-${String(index)}.ts`,
        '0'.repeat(64),
      ]),
    ),
  };
}

function thrownMessage(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(Plan1446T2EvidenceError);
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the call to throw');
}

describe('plan-1446-t2 pinned archive contract', () => {
  it('validates both pinned archive phases and rejects sha256 / file count mismatches', () => {
    for (const { phase, ...provenance } of PINNED_PHASES) {
      const { commit, productTreeSha256, fileCount } = provenance;
      const recovery =
        phase === 'after'
          ? `Re-extract git archive ${commit.slice(0, 8)} and apply ${AFTER_PATCH}.`
          : `Re-extract git archive ${commit.slice(0, 8)}.`;
      expect(archivePinForPhase(phase)).toEqual(provenance);
      expect(
        assertPinnedArchiveTree(phase, productDigest(productTreeSha256, fileCount)),
      ).toEqual(provenance);

      // Matching file count but a different aggregate sha256 must fail.
      const shaMismatch = thrownMessage(() =>
        assertPinnedArchiveTree(phase, productDigest('0'.repeat(64), fileCount)),
      );
      expect(shaMismatch).toContain(
        `expected the pinned ${commit.slice(0, 8)} tree ${productTreeSha256} (${fileCount} files)`,
      );
      expect(shaMismatch).toContain(recovery);

      // Matching sha256 but a different file count must fail too.
      const countMismatch = thrownMessage(() =>
        assertPinnedArchiveTree(phase, productDigest(productTreeSha256, fileCount + 1)),
      );
      expect(countMismatch).toContain(
        `(${String(fileCount + 1)} files), expected the pinned ${commit.slice(0, 8)}`,
      );
      expect(countMismatch).toContain(recovery);

      // Both dimensions wrong must fail and still name the fixed archive.
      const bothMismatch = thrownMessage(() =>
        assertPinnedArchiveTree(phase, productDigest('f'.repeat(64), fileCount - 1)),
      );
      expect(bothMismatch).toContain(recovery);
    }
  });

  it('rejects unknown phases and malformed archive digests', () => {
    expect(
      thrownMessage(() => archivePinForPhase('during' as Plan1446T2ArchivePhase)),
    ).toContain('Unknown archive phase "during"; expected "before" or "after".');

    for (const { phase, commit, productTreeSha256 } of PINNED_PHASES) {
      const recovery =
        phase === 'after'
          ? `Re-extract git archive ${commit.slice(0, 8)} and apply ${AFTER_PATCH}.`
          : `Re-extract git archive ${commit.slice(0, 8)}.`;
      for (const malformed of [
        null,
        undefined,
        {},
        { sha256: productTreeSha256 },
        { files: {} },
        { sha256: productTreeSha256, files: null },
        { sha256: productTreeSha256, files: 'not-a-map' },
      ]) {
        const message = thrownMessage(() =>
          assertPinnedArchiveTree(phase, malformed),
        );
        expect(message).toContain(
          `expected the pinned ${commit.slice(0, 8)} tree ${productTreeSha256}`,
        );
        expect(message).toContain(recovery);
      }
    }
  });

  it('prepares and validates both pinned archive trees and names their fixed commit in hints', () => {
    for (const expected of PINNED_PHASES) {
      const { phase, commit, root, productTreeSha256, fileCount } = expected;
      const hostRoot = `/repo/${root}`;
      const displayRoot = (path: string) => path.replace('/repo/', '');
      const basePrepareCommand =
        `mkdir -p ${root} && git archive ${commit.slice(0, 8)} | ` +
        `tar -x -C ${root}`;
      const prepareCommand =
        phase === 'after'
          ? `${basePrepareCommand} && git apply --unidiff-zero --directory=${root} ${AFTER_PATCH}`
          : basePrepareCommand;
      const digestCalls: { root: string; prepareCommand: string }[] = [];
      const provenance = preparePinnedArchiveTree({
        phase,
        root: hostRoot,
        displayRoot,
        exists: (path) => {
          expect(path).toBe(`${hostRoot}/package.json`);
          return true;
        },
        computeDigest: (digestRoot, options) => {
          digestCalls.push({
            root: digestRoot,
            prepareCommand: options.prepareCommand,
          });
          return productDigest(productTreeSha256, fileCount);
        },
      });
      expect(provenance).toEqual({ commit, root, productTreeSha256, fileCount });
      expect(digestCalls).toEqual([
        {
          root: hostRoot,
          prepareCommand,
        },
      ]);

      // A tree whose measured digest drifts from the pin fails in the same
      // production flow for either phase.
      expect(() =>
        preparePinnedArchiveTree({
          phase,
          root: hostRoot,
          displayRoot,
          exists: () => true,
          computeDigest: () => productDigest(productTreeSha256, fileCount + 1),
        }),
      ).toThrow(
        `expected the pinned ${commit.slice(0, 8)} tree ${productTreeSha256} (${fileCount} files)`,
      );

      expect(() =>
        preparePinnedArchiveTree({
          phase,
          root: hostRoot,
          displayRoot,
          exists: () => true,
          computeDigest: () => productDigest('0'.repeat(64), fileCount),
        }),
      ).toThrow(
        `expected the pinned ${commit.slice(0, 8)} tree ${productTreeSha256} (${fileCount} files)`,
      );

      // A missing tree's preparation hint names the phase's fixed commit.
      const missing = thrownMessage(() =>
        preparePinnedArchiveTree({
          phase,
          root: hostRoot,
          displayRoot,
          exists: () => false,
          computeDigest: () => {
            throw new Error('must not hash a missing tree');
          },
        }),
      );
      expect(missing).toContain(`Missing ${phase} product tree at ${root}.`);
      expect(missing).toContain(`git archive ${commit.slice(0, 8)}`);
      if (phase === 'after') {
        expect(missing).toContain(
          `git apply --unidiff-zero --directory=${root} ${AFTER_PATCH}`,
        );
      } else {
        expect(missing).not.toContain('git apply');
      }
    }
  });

  it('accepts only the pinned After archive commit through --after-commit', () => {
    expect(resolveAfterCommitFlag(['--after-commit', AFTER_COMMIT])).toBe(AFTER_COMMIT);
    expect(resolveAfterCommitFlag([`--after-commit=${AFTER_COMMIT}`])).toBe(
      AFTER_COMMIT,
    );

    expect(thrownMessage(() => resolveAfterCommitFlag([]))).toContain(
      `Pass --after-commit ${AFTER_COMMIT} naming the pinned After archive commit`,
    );

    const otherCommit = '1'.repeat(40);
    for (const args of [
      ['--after-commit', otherCommit],
      [`--after-commit=${otherCommit}`],
    ]) {
      const mismatch = thrownMessage(() => resolveAfterCommitFlag(args));
      expect(mismatch).toContain(
        `--after-commit ${otherCommit} does not match the pinned After archive commit ${AFTER_COMMIT}`,
      );
      expect(mismatch).toContain(`git archive ${AFTER_SHORT}`);
      expect(mismatch).toContain(AFTER_PATCH);
      expect(mismatch).not.toContain(`git archive ${otherCommit.slice(0, 8)}`);
      expect(mismatch).not.toContain(`expected the pinned ${otherCommit.slice(0, 8)}`);
    }

    for (const args of [
      ['--after-commit', AFTER_SHORT],
      [`--after-commit=${AFTER_SHORT}`],
    ]) {
      expect(thrownMessage(() => resolveAfterCommitFlag(args))).toContain(
        `--after-commit must be a 40-character lowercase sha, got "${AFTER_SHORT}".`,
      );
    }
  });
});

describe('plan-1446-t2 fixed archive provenance', () => {
  it('records only the two pinned archive trees in the capture report', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1446);
    expect(report.subtask).toBe('t2');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
    expect(report.provenance).toEqual(PINNED_PROVENANCE);
    expect(Object.keys(report.provenance).sort()).toEqual(['after', 'before']);
    expect(reportText).not.toContain('workingTree');
  });

  it('pins both archive digests, file counts and fixed commits in the contract module', () => {
    const code = stripComments(contractSource);
    for (const expected of [
      BEFORE_COMMIT,
      AFTER_COMMIT,
      AFTER_PATCH,
      AFTER_PATCH_SHA256,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      `BEFORE_PRODUCT_FILE_COUNT = ${String(BEFORE_PRODUCT_FILE_COUNT)}`,
      `AFTER_PRODUCT_FILE_COUNT = ${String(AFTER_PRODUCT_FILE_COUNT)}`,
      "root: '.plan/plan-1446-t2-before'",
      "root: '.plan/plan-1446-t2-after'",
    ]) {
      expect(code, expected).toContain(expected);
    }
    // The runtime contract tests above check the module against the literal
    // pins recorded here.
    for (const { phase, ...provenance } of PINNED_PHASES) {
      expect(archivePinForPhase(phase)).toEqual(provenance);
    }
    const captureCode = stripComments(captureSource);
    expect(captureCode).not.toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(captureCode).not.toContain(AFTER_PRODUCT_TREE_SHA256);
  });

  it('delegates both prepareRoot phases to the pinned archive contract', () => {
    expect(captureSource).toContain(
      "from '../../scripts/lib/plan-1446-t2-evidence.mjs'",
    );
    expect(captureSource).toContain('resolveAfterCommitFlag(process.argv.slice(2))');
    expect(captureSource).toMatch(
      /const BEFORE_ROOT = archivePinForPhase\('before'\)\.root;/,
    );
    expect(captureSource).toMatch(
      /const AFTER_ROOT = archivePinForPhase\('after'\)\.root;/,
    );
    expect(captureSource).toMatch(
      /const beforeRoot = resolve\(CAPTURE_REPO_ROOT, BEFORE_ROOT\);/,
    );
    expect(captureSource).toMatch(
      /const afterRoot = resolve\(CAPTURE_REPO_ROOT, AFTER_ROOT\);/,
    );
    expect(captureSource).toMatch(/prepareRoot\(\s*beforeRoot,\s*'before'\s*\)/);
    expect(captureSource).toMatch(/prepareRoot\(\s*afterRoot,\s*'after'\s*\)/);

    // The validation lives in the tested contract module: capture's
    // prepareRoot must delegate without an inline check, so deleting or
    // weakening the guard in either file fails these tests.
    const strippedSource = stripComments(captureSource);
    const prepareRootBody = functionBody(strippedSource, 'prepareRoot')
      .replace(/\s+/g, ' ')
      .trim();
    expect(prepareRootBody).toMatch(
      /^\{ return preparePinnedArchiveTree\(\{ phase, root, displayRoot, exists: existsSync, computeDigest: computeProductTreeDigest,? \}\); \}$/,
    );
    expect(prepareRootBody).not.toMatch(/['"](?:before|after)['"]/);
    expect(prepareRootBody).not.toMatch(/\bif\s*\(/);
    const beforePrepare = strippedSource.indexOf("prepareRoot(beforeRoot, 'before')");
    const afterPrepare = strippedSource.indexOf("prepareRoot(afterRoot, 'after')");
    const beforeBuild = strippedSource.indexOf('buildTree(beforeRoot');
    const afterBuild = strippedSource.indexOf('buildTree(afterRoot');
    expect(beforePrepare).toBeGreaterThanOrEqual(0);
    expect(afterPrepare).toBeGreaterThanOrEqual(0);
    expect(beforePrepare).toBeLessThan(beforeBuild);
    expect(afterPrepare).toBeLessThan(afterBuild);
  });

  it('never hashes or compares the current working tree product digest', () => {
    const code = stripComments(captureSource);
    expect(code).not.toContain('workingTree');
    expect(code).not.toContain('computeProductTreeDigest(');
    expect(code).toMatch(/computeDigest:\s*computeProductTreeDigest/);
    expect(stripComments(contractSource)).not.toContain('computeProductTreeDigest');
    expect(code).not.toMatch(
      /computeProductTreeDigest\(\s*(?:CAPTURE_REPO_ROOT|REPO_ROOT|process\.cwd\(\))/,
    );
    expect(code).not.toMatch(/afterTree\.productTreeSha256\s*===/);
    expect(code).not.toMatch(/digest\.sha256\s*===/);
  });

  it('documents the pinned archive provenance and arbitrary-worktree recapture in the README', () => {
    const flatReadme = readme.replace(/\s+/g, ' ');
    for (const expected of [
      BEFORE_COMMIT,
      AFTER_COMMIT,
      AFTER_PATCH,
      AFTER_PATCH_SHA256,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      '.plan/plan-1446-t2-before',
      '.plan/plan-1446-t2-after',
      `git archive ${BEFORE_SHORT} | tar -x -C .plan/plan-1446-t2-before`,
      `git archive ${AFTER_SHORT} | tar -x -C .plan/plan-1446-t2-after`,
      `git apply --unidiff-zero --directory=.plan/plan-1446-t2-after ${AFTER_PATCH}`,
      AFTER_PATCH_SHA256,
      HISTORICAL_AFTER_SHORT,
      CAPTURE_COMMAND,
    ]) {
      expect(flatReadme, expected).toContain(expected);
    }
    expect(flatReadme).toContain('两棵固定归档树');
    expect(flatReadme).toContain('不是当前工作树');
    expect(flatReadme).toContain('不计算也不比较当前工作树');
    expect(flatReadme).toContain('任意当前 `main` 工作树');
    expect(flatReadme).toContain('产品树可与历史 `ef01db10` 不同');

    // Stale claims that recapture requires the current worktree to equal After.
    expect(flatReadme).not.toContain('与当前工作树产品树一致');
    expect(flatReadme).not.toMatch(/当前工作树[^。]{0,60}?(?:一致|相同|等于)/);
    expect(flatReadme).not.toMatch(/After[^。]{0,40}?与当前工作树/);
  });
});

describe('plan-1446-t2 reproducible After patch and README pins', () => {
  it('commits the reproducible After patch with its recorded sha256', () => {
    const patchPath = join(ROOT, AFTER_PATCH);
    const bytes = readFileSync(patchPath);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      AFTER_PATCH_SHA256,
    );
    expect(AFTER_PATCH).toBe('evidence/plan-1446-t2/after-product.patch');
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
  });

  it(
    'keeps every README reproduction pin reachable from origin/main',
    { timeout: README_PIN_CASE_TIMEOUT_MS },
    () => {
      const pins = extractEvidenceReproPins(readme);
      expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_SHORT]);
      expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
      expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
      expect(stripComments(captureSource)).not.toContain(
        `AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`,
      );
      const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
      expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
      for (const verdict of summary.skipped) {
        expect(verdict.status).toBe('unknown');
      }
    },
  );

  it.skipIf(!archiveIsLocal(BEFORE_COMMIT))(
    'rebuilds the pinned Before tree and applies the After patch to match both digests',
    () => {
      const patchPath = join(ROOT, AFTER_PATCH);
      for (const lane of [
        {
          name: 'before',
          patch: false,
          expected: BEFORE_PRODUCT_TREE_SHA256,
          expectedFiles: BEFORE_PRODUCT_FILE_COUNT,
        },
        {
          name: 'after',
          patch: true,
          expected: AFTER_PRODUCT_TREE_SHA256,
          expectedFiles: AFTER_PRODUCT_FILE_COUNT,
        },
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1446-t2-${lane.name}-`));
        try {
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${BEFORE_COMMIT} | tar -x -C ${JSON.stringify(root)}`,
            ],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          if (lane.patch) {
            const applied = spawnSync(
              'git',
              ['apply', '--unidiff-zero', patchPath],
              { cwd: root, encoding: 'utf8', timeout: 60_000, env: GIT_ENV },
            );
            expect(applied.status, applied.stderr).toBe(0);
          }
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, lane.name).toBe(lane.expected);
          expect(Object.keys(tree.files), `${lane.name} file count`).toHaveLength(
            lane.expectedFiles,
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );
});

describe('plan-1446-t2 fixed browser clock', () => {
  it('pins one shared FIXED_CLOCK before the first navigation and records it in the scenario', () => {
    const code = stripComments(captureSource);
    expect(code).toContain(`const FIXED_CLOCK = '${FIXED_CLOCK}';`);
    expect(code).toContain(
      'await page.clock.install({ time: new Date(FIXED_CLOCK) });',
    );
    expect(code).toContain(
      'await page.clock.setFixedTime(new Date(FIXED_CLOCK));',
    );

    const installIndex = code.indexOf(
      'await page.clock.install({ time: new Date(FIXED_CLOCK) });',
    );
    const setFixedIndex = code.indexOf(
      'await page.clock.setFixedTime(new Date(FIXED_CLOCK));',
    );
    const firstGotoIndex = code.indexOf('page.goto(');
    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(setFixedIndex).toBeGreaterThanOrEqual(0);
    expect(firstGotoIndex).toBeGreaterThanOrEqual(0);
    expect(installIndex).toBeLessThan(firstGotoIndex);
    expect(setFixedIndex).toBeLessThan(firstGotoIndex);

    // The clock is installed inside the capture flow that performs the
    // navigation, so no other navigation can start before it is pinned.
    const playBody = functionBody(code, 'playToSettlement');
    expect(playBody.indexOf('page.clock.install({ time: new Date(FIXED_CLOCK) })')).toBeGreaterThanOrEqual(0);
    expect(playBody.indexOf('page.clock.setFixedTime(new Date(FIXED_CLOCK))')).toBeGreaterThanOrEqual(0);
    expect(playBody.indexOf('page.goto(')).toBeGreaterThan(
      playBody.indexOf('page.clock.install({ time: new Date(FIXED_CLOCK) })'),
    );
    expect(playBody.indexOf('page.goto(')).toBeGreaterThan(
      playBody.indexOf('page.clock.setFixedTime(new Date(FIXED_CLOCK))'),
    );

    // Both archive phases share the one fixed clock, and the report scenario
    // records that exact constant rather than a copied literal or current time.
    // Brace matching bounds the assertion to the scenario object itself, so a
    // fixedClock moved into a later object (such as environment) cannot pass.
    const scenarioBody = propertyObjectBody(code, 'scenario');
    expect(scenarioBody).toMatch(/\bfixedClock:\s*FIXED_CLOCK\s*,/);
    expect(scenarioBody.match(/\bfixedClock:/g)).toHaveLength(1);
    expect(code.match(/\bfixedClock:\s*FIXED_CLOCK\b/g)).toHaveLength(1);
    expect(code).not.toContain('Date.now()');
  });

  it('documents the fixed clock value and date-independent recapture in the README', () => {
    const flatReadme = readme.replace(/\s+/g, ' ');
    expect(flatReadme).toContain(FIXED_CLOCK);
    expect(flatReadme).toContain('FIXED_CLOCK');
    expect(flatReadme).toContain(
      'page.clock.install({ time: new Date(FIXED_CLOCK) })',
    );
    expect(flatReadme).toContain(
      'page.clock.setFixedTime(new Date(FIXED_CLOCK))',
    );
    expect(flatReadme).toContain('Before/After 共用同一固定时钟');
    expect(flatReadme).toContain('同一固定归档树在任意日期复采应字节可复现');
  });
});

describe('plan-1446-t2 capture command contract', () => {
  it(
    'declares only the fixed desktop target and preview port',
    () => {
      const result = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--print-capture-targets'],
        { encoding: 'utf8', timeout: CAPTURE_SPAWN_TIMEOUT_MS },
      );
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toEqual({
        script: SCRIPT_NAME,
        targets: ['desktop'],
        previewPort: 4646,
      });
    },
    CAPTURE_CASE_TIMEOUT_MS,
  );

  it(
    'keeps --after-commit required and rejects commits other than the pinned After archive',
    () => {
      const missing = spawnSync(process.execPath, [SCRIPT_PATH], {
        encoding: 'utf8',
        timeout: CAPTURE_SPAWN_TIMEOUT_MS,
      });
      expect(missing.status).not.toBe(0);
      expect(missing.stderr).toContain(
        `Pass --after-commit ${AFTER_COMMIT} naming the pinned After archive commit (${AFTER_SHORT})`,
      );

      const otherCommit = '1'.repeat(40);
      const other = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--after-commit', otherCommit],
        { encoding: 'utf8', timeout: CAPTURE_SPAWN_TIMEOUT_MS },
      );
      expect(other.status).not.toBe(0);
      expect(other.stderr).toContain(
        `--after-commit ${otherCommit} does not match the pinned After archive commit ${AFTER_COMMIT}`,
      );
      expect(other.stderr).toContain(`git archive ${AFTER_SHORT}`);
    },
    TWO_CAPTURE_CASE_TIMEOUT_MS,
  );
});
