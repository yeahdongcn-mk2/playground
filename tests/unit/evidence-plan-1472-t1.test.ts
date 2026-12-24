import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import {
  Plan1472EvidenceError,
  archivePinForPhase,
  assertPinnedArchiveTree,
  preparePinnedArchiveTree,
  resolveAfterCommitFlag,
  type Plan1472ArchivePhase,
} from '../../scripts/lib/plan-1472-evidence.mjs';

/**
 * Structural guard for the 2048 terminal overlay Before / After evidence line
 * (Issue #1472 t1, PR #1471). It pins the PNG inventory, PNG geometry, byte
 * counts and sha256s, the Before / After product-tree provenance, the README
 * links and recapture command, and the report assertions that make the fix
 * falsifiable: Before 861x800 / 1024x768 / 1440x1000 clips without scrolling;
 * After keeps those overlays in-stage and scrollable, keeps the desktop
 * sidebar restart button hit-testable, and keeps the fixed viewport layer on
 * narrow / short viewports.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1472-t1');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const DOCS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BASELINE_COMMIT = 'df15daf31bccac31b871c3d913b68b01f1eba09e';
const BASELINE_SHORT = 'df15daf3';
const AFTER_COMMIT = 'e725bb76efd10dadc15c75a110097160832a0229';
const AFTER_SHORT = 'e725bb76';
const HISTORICAL_AFTER_COMMIT = '955d01c70a7ad571dc8bcbd1e6a35bc2cd5743c6';
const HISTORICAL_AFTER_SHORT = '955d01c7';
const BEFORE_PRODUCT_TREE_SHA256 =
  'f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e';
const BEFORE_PRODUCT_FILE_COUNT = 161;
const AFTER_PRODUCT_TREE_SHA256 =
  '3bcc212d9f06c08c36e17e7d139239ffa067b971817314aea41e5fea8794d411';
const AFTER_PRODUCT_FILE_COUNT = 161;
const FIXED_ARCHIVE_PROVENANCE =
  `证据来自两棵固定归档树（Before \`${BASELINE_SHORT}\`、After \`${AFTER_SHORT}\`），` +
  '不是当前工作树：当前 `main` 可能已有后续产品改动，复采与 provenance 校验一律以按固定 commit 展开的归档树为准。';
const PINNED_PHASES = [
  {
    phase: 'before' as const,
    commit: BASELINE_COMMIT,
    root: '.plan/plan-1472-t1-before',
    productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
    fileCount: BEFORE_PRODUCT_FILE_COUNT,
  },
  {
    phase: 'after' as const,
    commit: AFTER_COMMIT,
    root: '.plan/plan-1472-t1-after',
    productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
    fileCount: AFTER_PRODUCT_FILE_COUNT,
  },
];

interface AssertionRecord {
  readonly name: string;
  readonly pass: boolean;
}

interface ReportSummary {
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly fixedExpected: boolean;
  readonly assertions: readonly AssertionRecord[];
}

interface ReportRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly state: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface PinnedProvenance {
  readonly commit: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly issue: number;
  readonly subtask: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly provenance: {
    readonly before: PinnedProvenance;
    readonly after: PinnedProvenance;
  };
  readonly scenario: {
    readonly viewports: readonly string[];
  };
  readonly viewports: readonly ReportSummary[];
  readonly rows: readonly ReportRow[];
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const docsReadme = readFileSync(DOCS_README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

const requiredViewports = [
  '1440x1000',
  '1280x720',
  '1024x768',
  '861x800',
  '768x640',
  '667x375',
  '320x640',
];

function summaryFor(
  phase: 'before' | 'after',
  viewport: string,
): ReportSummary {
  const match = report.viewports.find(
    (entry) => entry.phase === phase && entry.viewport === viewport,
  );
  if (match === undefined) {
    throw new Error(`missing summary for ${phase} ${viewport}`);
  }
  return match;
}

function assertionPass(summary: ReportSummary, name: string): boolean {
  const assertion = summary.assertions.find((entry) => entry.name === name);
  if (assertion === undefined) {
    throw new Error(`missing assertion "${name}" for ${summary.phase} ${summary.viewport}`);
  }
  return assertion.pass;
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function afterCommitPins(text: string): string[] {
  return [
    ...new Set(
      [...text.matchAll(/--after-commit(?:[ \t]+|=)([0-9a-fA-F]{7,40})(?![0-9a-fA-F])/g)]
        .map((match) => (match[1] ?? '').toLowerCase()),
    ),
  ];
}

function relativeLinks(text: string): string[] {
  return [...text.matchAll(/\]\(([^)]+)\)/g)]
    .map((match) => match[1] ?? '')
    .filter((target) => target !== '' && !/^(?:https?:|mailto:|#)/.test(target))
    .map((target) => (target.split('#')[0] ?? '').replace(/^\.\//, ''))
    .filter((target) => target !== '');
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
    expect(error).toBeInstanceOf(Plan1472EvidenceError);
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the call to throw');
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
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

describe('plan-1472 pinned archive contract', () => {
  it('validates both pinned archive phases and rejects sha256 / file count mismatches', () => {
    for (const { phase, ...provenance } of PINNED_PHASES) {
      const { commit, productTreeSha256, fileCount } = provenance;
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
      expect(shaMismatch).toContain(`Re-extract git archive ${commit.slice(0, 8)}.`);

      // Matching sha256 but a different file count must fail too.
      const countMismatch = thrownMessage(() =>
        assertPinnedArchiveTree(phase, productDigest(productTreeSha256, fileCount + 1)),
      );
      expect(countMismatch).toContain(
        `(${String(fileCount + 1)} files), expected the pinned ${commit.slice(0, 8)}`,
      );
      expect(countMismatch).toContain(`Re-extract git archive ${commit.slice(0, 8)}.`);

      // Both dimensions wrong must fail and still name the fixed archive.
      const bothMismatch = thrownMessage(() =>
        assertPinnedArchiveTree(phase, productDigest('f'.repeat(64), fileCount - 1)),
      );
      expect(bothMismatch).toContain(`Re-extract git archive ${commit.slice(0, 8)}.`);
    }
  });

  it('rejects unknown phases and malformed archive digests', () => {
    expect(
      thrownMessage(() =>
        archivePinForPhase('during' as Plan1472ArchivePhase),
      ),
    ).toContain(
      'Unknown archive phase "during"; expected "before" or "after".',
    );
    for (const malformed of [
      null,
      undefined,
      {},
      { sha256: BEFORE_PRODUCT_TREE_SHA256 },
      { files: {} },
      { sha256: BEFORE_PRODUCT_TREE_SHA256, files: null },
      { sha256: BEFORE_PRODUCT_TREE_SHA256, files: 'not-a-map' },
    ]) {
      const message = thrownMessage(() =>
        assertPinnedArchiveTree('before', malformed),
      );
      expect(message).toContain(
        `expected the pinned ${BASELINE_SHORT} tree ${BEFORE_PRODUCT_TREE_SHA256}`,
      );
      expect(message).toContain(`Re-extract git archive ${BASELINE_SHORT}.`);
    }
  });

  it('prepares and validates both pinned archive trees and names their fixed commit in hints', () => {
    for (const expected of PINNED_PHASES) {
      const { phase, commit, root, productTreeSha256, fileCount } = expected;
      const hostRoot = `/repo/${root}`;
      const displayRoot = (path: string) => path.replace('/repo/', '');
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
          prepareCommand:
            `mkdir -p ${root} && git archive ${commit.slice(0, 8)} | ` +
            `tar -x -C ${root}`,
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
          computeDigest: () =>
            productDigest(productTreeSha256, fileCount + 1),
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
      expect(missing).not.toContain(
        `git archive ${(phase === 'before' ? AFTER_COMMIT : BASELINE_COMMIT).slice(0, 8)}`,
      );
    }
  });

  it('accepts only the pinned After archive commit through --after-commit', () => {
    expect(resolveAfterCommitFlag(['--after-commit', AFTER_COMMIT])).toBe(AFTER_COMMIT);
    expect(resolveAfterCommitFlag([`--after-commit=${AFTER_COMMIT}`])).toBe(AFTER_COMMIT);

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
      expect(mismatch).toContain(`git archive ${AFTER_COMMIT.slice(0, 8)}`);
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

describe('2048 terminal overlay Before / After evidence (Issue #1472 t1)', () => {
  it('pins both fixed archive trees, provenance and the recapture command', () => {
    expect(report.issue).toBe(1472);
    expect(report.subtask).toBe('t1');
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.baselineShort).toBe(BASELINE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance).toEqual(
      Object.fromEntries(
        PINNED_PHASES.map(({ phase, ...provenance }) => [phase, provenance]),
      ),
    );
    expect(report.provenance).not.toHaveProperty('workingTree');
    expect(report.captureCommand).toBe(
      `npm run screenshots:container -- evidence/plan-1472-t1/capture.mjs --after-commit ${AFTER_COMMIT}`,
    );
    // The capture script takes both fixed commits, digests and file counts
    // from the pinned contract module; the runtime contract tests above check
    // that module against the literal values pinned here.
    for (const { phase, ...provenance } of PINNED_PHASES) {
      expect(archivePinForPhase(phase)).toEqual(provenance);
    }
    expect(captureSource).toContain(
      "from '../../scripts/lib/plan-1472-evidence.mjs'",
    );
    expect(captureSource).toContain('resolveAfterCommitFlag(process.argv.slice(2))');
    expect(captureSource).toContain('evidence/plan-1472-t1/capture.mjs');
  });

  it('validates only the two fixed archive trees and never the current working tree', () => {
    // The report keeps only the pinned Before / After archive provenance.
    expect(Object.keys(report.provenance).sort()).toEqual(['after', 'before']);
    expect(report.provenance).not.toHaveProperty('workingTree');
    expect(captureSource).not.toContain('workingTree');
    // No digest call may hash the current checkout; the real digest function
    // is injected into the tested prepare flow, which hashes the extracted
    // fixed archive root passed by prepareRoot.
    expect(captureSource).not.toContain('computeProductTreeDigest(');
    expect(captureSource).toMatch(/computeDigest:\s*computeProductTreeDigest/);
    // The two archive roots must come from their own phase pins, and both
    // fixed archive trees must be prepared before any build.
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

    // prepareRoot is a pure delegation: stripping comments prevents a
    // commented-out call from satisfying the guard, and the normalized body
    // prevents returning fabricated provenance or shadowing the measured
    // digest without a phase conditional or direct validation call.
    const strippedSource = stripComments(captureSource);
    const prepareRootBody = functionBody(strippedSource, 'prepareRoot')
      .replace(/\s+/g, ' ')
      .trim();
    expect(prepareRootBody).toMatch(
      /^\{ return preparePinnedArchiveTree\(\{ phase, root, displayRoot, exists: existsSync, computeDigest: computeProductTreeDigest,? \}\); \}$/,
    );
    expect(prepareRootBody).not.toMatch(/['"](?:before|after)['"]/);
    expect(prepareRootBody).not.toMatch(/\bif\s*\(/);
    expect(captureSource).not.toContain('After archive product tree');
    expect(captureSource).not.toContain('differs from the working tree');
  });

  it('covers every required viewport and keeps the Before / After PNG inventory exact', () => {
    expect(report.scenario.viewports).toEqual(requiredViewports);
    expect(report.viewports).toHaveLength(requiredViewports.length * 2);
    for (const viewport of requiredViewports) {
      expect(summaryFor('before', viewport).fixedExpected).toBe(
        viewport === '320x640' ||
          viewport === '667x375' ||
          viewport === '768x640' ||
          viewport === '1280x720',
      );
      expect(summaryFor('after', viewport).fixedExpected).toBe(
        summaryFor('before', viewport).fixedExpected,
      );
    }
    // 7 Before + 7 After viewport shots + 2 After scrolled-bottom shots.
    expect(report.rows).toHaveLength(16);
    const files = report.rows.map((row) => row.file);
    expect(new Set(files).size).toBe(files.length);
    const expectedFiles = requiredViewports.flatMap((viewport) => [
      `before-2048-gameover-${viewport}.png`,
      `after-2048-gameover-${viewport}.png`,
    ]);
    expectedFiles.push(
      'after-2048-gameover-1024x768-scrolled-bottom.png',
      'after-2048-gameover-861x800-scrolled-bottom.png',
    );
    expect([...files].sort()).toEqual([...expectedFiles].sort());
    const actualPngs = readdirSync(EVIDENCE_DIR)
      .filter((name) => name.endsWith('.png'))
      .sort();
    expect(actualPngs).toEqual([...expectedFiles].sort());
  });

  it('matches every PNG dimension, byte count and sha256 to the committed bytes', () => {
    for (const row of report.rows) {
      expect(['before', 'after']).toContain(row.phase);
      expect(requiredViewports).toContain(row.viewport);
      const path = join(EVIDENCE_DIR, row.file);
      expect(existsSync(path), `${row.file} missing`).toBe(true);
      const bytes = readFileSync(path);
      expect(pngSize(bytes), `${row.file} PNG size`).toEqual(row.png);
      expect(statSync(path).size, `${row.file} byte count`).toBe(row.bytes);
      expect(bytes.length, `${row.file} byte count`).toBe(row.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${row.file} sha256`,
      ).toBe(row.sha256);
      expect(row.png.width).toBe(Number(row.viewport.split('x')[0]));
      expect(row.png.height).toBe(Number(row.viewport.split('x')[1]));
    }
  });

  it('records the falsifiable Before clipping and After scroll / sidebar assertions', () => {
    for (const summary of report.viewports) {
      for (const assertion of summary.assertions) {
        expect(
          assertion.pass,
          `${summary.phase} ${summary.viewport} ${assertion.name}`,
        ).toBe(true);
      }
    }
    for (const viewport of ['861x800', '1024x768', '1440x1000']) {
      expect(
        assertionPass(summaryFor('before', viewport), 'baseline-clips-without-scroll'),
      ).toBe(true);
      const after = summaryFor('after', viewport);
      expect(assertionPass(after, 'in-stage-at-wide-tall')).toBe(true);
      expect(assertionPass(after, 'sidebar-restart-not-covered')).toBe(true);
      expect(assertionPass(after, 'card-scroll-reveals-bottom')).toBe(true);
      expect(after.fixedExpected).toBe(false);
    }
    for (const viewport of ['320x640', '667x375', '768x640', '1280x720']) {
      const after = summaryFor('after', viewport);
      expect(after.fixedExpected).toBe(true);
      expect(assertionPass(after, 'fixed-at-narrow-short')).toBe(true);
      expect(assertionPass(after, 'card-top-visible-at-top')).toBe(true);
    }
  });

  it('keeps the evidence README links, revision labels, PNG table and recapture command in sync', () => {
    expect(readme).toContain(BASELINE_COMMIT);
    expect(readme).toContain(BASELINE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain(
      `npm run screenshots:container -- evidence/plan-1472-t1/capture.mjs \\\n  --after-commit ${AFTER_COMMIT}`,
    );
    expect(readme).toContain('capture-report.json');
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    // Provenance is pinned to the two fixed archive trees, not the current
    // main/worktree, which may have later product changes.
    const flatReadme = readme.replace(/\s+/g, ' ');
    expect(flatReadme, 'fixed archive provenance statement').toContain(
      FIXED_ARCHIVE_PROVENANCE,
    );
    expect(flatReadme, 'stale current-worktree equality removed').not.toContain(
      '与当前工作树产品树一致',
    );
    expect(flatReadme, 'stale After-equals-worktree removed').not.toContain(
      'After 产品树等于工作树',
    );
    expect(flatReadme, 'no current-worktree After equality claim').not.toMatch(
      /当前工作树[^。]{0,40}?After\s*一致/,
    );
    const links = relativeLinks(readme);
    for (const link of links) {
      expect(existsSync(resolve(EVIDENCE_DIR, link)), `missing link ${link}`).toBe(true);
    }
    for (const row of report.rows) {
      expect(links, `${row.file} not linked from README`).toContain(row.file);
      expect(readme).toContain(`\`${row.file}\``);
      expect(readme).toContain(`\`${row.sha256}\``);
      expect(readme).toContain(`| ${row.bytes} |`);
    }
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BASELINE_COMMIT.slice(0, 8),
      AFTER_COMMIT.slice(0, 8),
    ]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_SHORT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_SHORT}`);
    expect(
      checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status,
      `README After pin ${AFTER_COMMIT}`,
    ).not.toBe('unreachable');
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    const linkRefs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    for (const ref of new Set(linkRefs)) {
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
  }, 20_000);

  it('indexes the evidence line from docs/screenshots/README.md without copying PNGs there', () => {
    const marker = '\n## 2048 终局结算遮罩 Before/After 来源（Issue #1472 / 子任务 t1）\n';
    const start = docsReadme.indexOf(marker);
    expect(start, 'docs/screenshots/README.md index section missing').toBeGreaterThan(-1);
    const end = docsReadme.indexOf('\n## ', start + 1);
    const section = docsReadme.slice(start + 1, end === -1 ? undefined : end);
    expect(section).toContain('[`evidence/plan-1472-t1/`](../../evidence/plan-1472-t1/README.md)');
    expect(section).toContain(BASELINE_COMMIT);
    expect(section).toContain(BASELINE_SHORT);
    expect(section).toContain(AFTER_COMMIT);
    expect(section).toContain(AFTER_SHORT);
    expect(section).toContain(HISTORICAL_AFTER_COMMIT);
    expect(section).toContain(HISTORICAL_AFTER_SHORT);
    expect(section).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(section).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(section).toContain(
      `git archive ${BASELINE_SHORT} | tar -x -C .plan/plan-1472-t1-before`,
    );
    expect(section).toContain(
      `git archive ${AFTER_SHORT} | tar -x -C .plan/plan-1472-t1-after`,
    );
    expect(section).toContain(
      `--after-commit ${AFTER_COMMIT}`,
    );
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
    ]) {
      expect(
        section,
        `docs 索引不能把历史提交 ${historical} 写成 git archive pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(
        section,
        `docs 索引不能把历史提交 ${historical} 写成 --after-commit pin`,
      ).not.toContain(`--after-commit ${historical}`);
    }
    const docsArchivePins = extractEvidenceReproPins(section);
    expect(
      docsArchivePins.map((pin) => pin.commit),
      'docs 索引的 git archive pin',
    ).toEqual([BASELINE_SHORT, AFTER_SHORT]);
    const docsAfterPins = afterCommitPins(section);
    expect(docsAfterPins, 'docs 索引的 --after-commit pin').toEqual([
      AFTER_COMMIT,
    ]);
    const docsPinSummary = assertEvidenceReproPinsReachable(
      [...docsArchivePins, ...docsAfterPins],
      { root: ROOT },
    );
    expect(
      docsPinSummary.checked.length + docsPinSummary.skipped.length,
    ).toBe(docsArchivePins.length + docsAfterPins.length);
    for (const verdict of docsPinSummary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    expect(section).toContain('tests/unit/evidence-plan-1472-t1.test.ts');
    expect(section).toContain('capture-report.json');
    expect(section).toContain('16 张 PNG');
    // The evidence PNGs stay under evidence/; only the existing docs
    // screenshots inventory lives in docs/screenshots/.
    expect(section).not.toMatch(/[`(]after-2048-gameover-/);
    expect(existsSync(resolve(ROOT, 'docs', 'screenshots', 'after-2048-gameover-1440x1000.png'))).toBe(false);
  }, 20_000);
});
