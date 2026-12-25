import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
  extractEvidenceAfterCommitPins,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the Tetris gamepad hint Before / After evidence
 * (Issue #1876 t2, pinned by Issue #1908).
 *
 * The historical PR branch commit 470107cc is not reachable from origin/main
 * after the squash merge, but the main-reachable squash merge 789053b3 has a
 * byte-identical product tree (the only product-excluded change is the test
 * source). Before is the main baseline 3d82e8f6 and After is 789053b3, so both
 * reproduction pins can be expanded from a clone that only has origin/main.
 *
 * This suite never runs the capture. It re-reads the committed bytes and fails
 * when the README reproduction pins / immutable source links, capture
 * constants / --after-commit contract / report provenance, archived product
 * tree digests, PNG dimensions / byte counts / SHA-256 or the four capture rows
 * drift.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1876/tetris';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');

const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const BEFORE_SHORT = '3d82e8f6';
const AFTER_COMMIT = '789053b3e11ef51fe2b3719616ce6b2990d1c08a';
const AFTER_SHORT = '789053b3';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = '470107ccd585d3e61f4fc782d64a68e8b9786d9a';
const HISTORICAL_AFTER_SHORT = '470107cc';
const BEFORE_PRODUCT_TREE_SHA256 =
  '098cd677f0d3fefa4d5470671bfe3ab6200842c44e60d287455490244492f063';
const AFTER_PRODUCT_TREE_SHA256 =
  'd10da78e1cf2e442bdf9b80c84ef79e0f0acb1875cacf874f38678d4600cdef2';
const PRODUCT_FILE_COUNT = 178;
const BEFORE_VIEW_SHA256 =
  '1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d';
const AFTER_VIEW_SHA256 =
  '2968a0ce5429d9a1f1dd1e3b79d16927caec5b734c86b8c88d675e9ea25f6772';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const GAMEPAD_RUNTIME_SHA256 =
  '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c';
const CAPTURE_COMMAND =
  `npm run screenshots:container -- ${EVIDENCE_RELATIVE}/capture.mjs --after-commit ${AFTER_COMMIT}`;
const SCENARIO = '#/games/tetris?debug=1&piece=T&seed=2';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const BROWSER_VERSION = '156.0.8078.80';

const EXPECTED_FILES = [
  'README.md',
  'after-ready-1440x1000.png',
  'after-ready-320x640.png',
  'before-ready-1440x1000.png',
  'before-ready-320x640.png',
  'capture-report.json',
  'capture.mjs',
];

const SHOTS = [
  {
    file: 'before-ready-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 326578,
    sha256: 'f3f9a9671c93979cde027dd55d437c8f5c38783e63898d7cd0d5cc03d167a35a',
  },
  {
    file: 'before-ready-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 133455,
    sha256: 'fdd4197079390b59d8211c6dbf22d3ba9191903aa5af1c8f01010bdfe12f5684',
  },
  {
    file: 'after-ready-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 326329,
    sha256: 'd4c91cca89af610ae897e5d1c8e041f61778877b9b56ed44ac1edc98ea0b5708',
  },
  {
    file: 'after-ready-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 133144,
    sha256: '4a6625ee487778391f5e6e8e1f4f04156eb53259d518083f5361aec15bf3f2e3',
  },
] as const;

interface CaptureShot {
  readonly file: string;
  readonly phase: string;
  readonly source: string;
  readonly viewport: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly dpr: number;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly meta: {
    readonly baselineCommit: string;
    readonly baselineShort: string;
    readonly afterCommit: string;
    readonly afterShort: string;
    readonly afterSource: string;
    readonly engine: string;
    readonly browserVersion: string;
    readonly dpr: number;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly scenario: string;
    readonly captureCommand: string;
    readonly imageDigest: string;
    readonly phases: readonly string[];
  };
  readonly provenance: {
    readonly before: {
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly tetrisViewSha256: string;
    };
    readonly after: {
      readonly root: string;
      readonly commit: string;
      readonly short: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly tetrisViewSha256: string;
    };
    readonly gamepadControlsSha256: string;
    readonly gamepadRuntimeSha256: string;
  };
  readonly phases: {
    readonly before: string;
    readonly after: string;
  };
  readonly shots: Readonly<Record<string, CaptureShot>>;
}

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

function gitBlob(ref: string, path: string): Buffer | null {
  const result = spawnSync('git', ['show', `${ref}:${path}`], {
    cwd: ROOT,
    env: GIT_ENV,
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return result.status === 0 ? (result.stdout as Buffer) : null;
}

function archiveIsLocal(commit: string): boolean {
  return (
    gitSucceeds(['cat-file', '-e', `${commit}^{commit}`]) &&
    gitSucceeds(['archive', '--format=tar', commit])
  );
}

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

const HISTORICAL_ARCHIVE_AVAILABLE =
  process.platform !== 'win32' && archiveIsLocal(HISTORICAL_AFTER_COMMIT);

function extractArchive(commit: string): string {
  const root = mkdtempSync(
    join(tmpdir(), `plan-1876-tetris-${commit.slice(0, 8)}-`),
  );
  const extracted = spawnSync(
    'sh',
    ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
      env: GIT_ENV,
    },
  );
  expect(
    extracted.status,
    `git archive ${commit} failed: ${extracted.stderr ?? ''}`,
  ).toBe(0);
  return root;
}

function assertREADMEvidenceLinks(): void {
  const linkRefs = [
    ...readme.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
    ),
  ].map((match) => match[1] ?? '');
  expect(linkRefs).toContain(BEFORE_COMMIT);
  expect(linkRefs).toContain(AFTER_COMMIT);
  expect(linkRefs).not.toContain(HISTORICAL_AFTER_COMMIT);
  for (const ref of new Set(linkRefs)) {
    expect(
      ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
      `README link ref ${ref}`,
    ).toBe(true);
    if (ref === 'main') {
      continue;
    }
    expect(
      checkEvidenceReproPin(ref, { root: ROOT }).status,
      `README link commit ${ref}`,
    ).not.toBe('unreachable');
  }
  for (const match of readme.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) {
      continue;
    }
    const path = target.split('#')[0] ?? '';
    if (path.length === 0) {
      continue;
    }
    expect(
      existsSync(resolve(EVIDENCE_DIR, path)),
      `README link ${target}`,
    ).toBe(true);
  }
  for (const match of readme.matchAll(
    /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\/([^)\s]+)/g,
  )) {
    const ref = match[1] ?? '';
    const path = match[2] ?? '';
    expect(existsSync(join(ROOT, path)), `README GitHub path ${path}`).toBe(
      true,
    );
    if (!path.startsWith(`${EVIDENCE_RELATIVE}/`) || ref === 'main') {
      continue;
    }
    // The recaptured After 1440 PNG only reaches main with this PR merge, so
    // main links are path-checked above; every fixed-SHA evidence link must
    // still show bytes identical to the committed file.
    if (checkEvidenceReproPin(ref, { root: ROOT }).status !== 'reachable') {
      continue;
    }
    const blob = gitBlob(ref, path);
    expect(blob, `git show ${ref}:${path}`).not.toBeNull();
    if (blob !== null) {
      expect(
        blob.equals(readFileSync(join(ROOT, path))),
        `${ref}:${path} must match the committed evidence bytes`,
      ).toBe(true);
    }
  }
}

describe('evidence/plan-1876/tetris evidence guard', () => {
  it('commits the expected files and pins Before / After to main-reachable commits', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      EXPECTED_FILES.slice().sort(),
    );
    expect(report.meta.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.meta.baselineShort).toBe(BEFORE_SHORT);
    expect(report.meta.afterCommit).toBe(AFTER_COMMIT);
    expect(report.meta.afterShort).toBe(AFTER_SHORT);
    expect(report.meta.afterSource).toBe(`main ${AFTER_SHORT}`);
    expect(report.meta.scenario).toBe(SCENARIO);
    expect(report.meta.engine).toBe('Chromium');
    expect(report.meta.browserVersion).toBe(BROWSER_VERSION);
    expect(report.meta.imageDigest).toBe(IMAGE_DIGEST);
    expect(report.meta.dpr).toBe(1);
    expect(report.meta.theme).toBe('dark');
    expect(report.meta.reducedMotion).toBe('reduce');
    expect(report.meta.locale).toBe('zh-CN');
    expect(report.meta.timezone).toBe('UTC');
    expect(report.meta.phases).toEqual(['before', 'after']);
    expect(report.phases).toEqual({
      before: `main ${BEFORE_SHORT}`,
      after: `main ${AFTER_SHORT}`,
    });
    expect(report.provenance.before).toEqual({
      root: '.plan/plan-1876-tetris-before',
      commit: BEFORE_COMMIT,
      short: BEFORE_SHORT,
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: PRODUCT_FILE_COUNT,
      tetrisViewSha256: BEFORE_VIEW_SHA256,
    });
    expect(report.provenance.after).toEqual({
      root: '.plan/plan-1876-tetris-after',
      commit: AFTER_COMMIT,
      short: AFTER_SHORT,
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: PRODUCT_FILE_COUNT,
      tetrisViewSha256: AFTER_VIEW_SHA256,
    });
    expect(report.provenance.gamepadControlsSha256).toBe(
      GAMEPAD_CONTROLS_SHA256,
    );
    expect(report.provenance.gamepadRuntimeSha256).toBe(
      GAMEPAD_RUNTIME_SHA256,
    );
  });

  it('wires capture.mjs to the fixed archive trees and the --after-commit contract', () => {
    expect(report.meta.captureCommand).toBe(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(
      `const BEFORE_PRODUCT_TREE_SHA256 =\n  '${BEFORE_PRODUCT_TREE_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const AFTER_PRODUCT_TREE_SHA256 =\n  '${AFTER_PRODUCT_TREE_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const BEFORE_VIEW_SHA256 =\n  '${BEFORE_VIEW_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const AFTER_VIEW_SHA256 =\n  '${AFTER_VIEW_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const GAMEPAD_CONTROLS_SHA256 =\n  '${GAMEPAD_CONTROLS_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const GAMEPAD_RUNTIME_SHA256 =\n  '${GAMEPAD_RUNTIME_SHA256}';`,
    );
    expect(captureSource).toContain(
      "const AFTER_ROOT = '.plan/plan-1876-tetris-after';",
    );
    expect(captureSource).toContain(
      "const BEFORE_ROOT = '.plan/plan-1876-tetris-before';",
    );
    expect(captureSource).toContain(
      'git archive ${pinned.commit} | tar -x -C ${pinned.root}',
    );
    expect(captureSource).toContain('parseCommitFlagValue(ARGS)');
    expect(captureSource).toContain(
      'const RECORDED_AFTER_COMMIT = AFTER_COMMIT_ARG ?? AFTER_COMMIT;',
    );
    expect(captureSource).toContain(
      'does not match the pinned After commit',
    );
    expect(captureSource).toContain('computeProductTreeDigest(root)');
    expect(captureSource).toContain(
      'Refusing to capture an unpinned build',
    );
    expect(captureSource).toContain(`const TETRIS_HASH = '${SCENARIO}';`);
    expect(readme).toContain(SCENARIO);
    expect(captureSource).toContain('prepareRoot(roots[phaseId], phaseId)');
    expect(captureSource).not.toContain('      prepareRoot(root, phaseId);');
    const prepareBoth = captureSource.indexOf(
      "for (const phaseId of ['before', 'after'])",
    );
    const firstServer = captureSource.indexOf(
      'server = startDevServer(root, port)',
    );
    expect(
      prepareBoth,
      'both archive trees must be prepared before the capture loop',
    ).toBeGreaterThan(-1);
    expect(firstServer, 'capture must start a preview server').toBeGreaterThan(
      -1,
    );
    expect(
      prepareBoth,
      'both archive trees must be validated before the first server starts',
    ).toBeLessThan(firstServer);
    expect(captureSource).not.toContain('working tree (#1876 t2)');
    expect(captureSource).not.toContain('root: CAPTURE_REPO_ROOT');
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_SHORT);
  });

  it('accepts both pinned --after-commit forms and rejects mismatches before capturing', () => {
    const run = (args: readonly string[]) =>
      spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 60_000,
        env: GIT_ENV,
      });

    const plain = run(['--print-capture-targets']);
    expect(plain.status, plain.stderr).toBe(0);
    expect(plain.stderr).toBe('');
    expect(JSON.parse(plain.stdout)).toEqual({
      script: 'evidence/plan-1876/tetris/capture.mjs',
      targets: ['desktop'],
      previewPort: 4862,
    });

    const space = run([
      '--after-commit',
      AFTER_COMMIT,
      '--print-capture-targets',
    ]);
    const equals = run([
      `--after-commit=${AFTER_COMMIT}`,
      '--print-capture-targets',
    ]);
    for (const accepted of [space, equals]) {
      expect(accepted.status, accepted.stderr).toBe(0);
      expect(accepted.stderr).toBe('');
      expect(accepted.stdout).not.toContain('building');
    }
    expect(
      equals.stdout,
      'both --after-commit forms must be equivalent',
    ).toBe(space.stdout);

    const mismatchedSpace = run([
      '--after-commit',
      '1'.repeat(40),
      '--print-capture-targets',
    ]);
    const mismatchedEquals = run([
      `--after-commit=${'1'.repeat(40)}`,
      '--print-capture-targets',
    ]);
    for (const rejected of [mismatchedSpace, mismatchedEquals]) {
      expect(rejected.status, rejected.stderr).not.toBe(0);
      expect(rejected.stderr).toContain(
        'does not match the pinned After commit',
      );
      expect(rejected.stdout).not.toContain('"script"');
    }

    const malformed = run([
      '--after-commit=not-a-sha',
      '--print-capture-targets',
    ]);
    expect(malformed.status, malformed.stderr).not.toBe(0);
    expect(malformed.stderr).toContain(
      '--after-commit must be a 40-character lowercase sha',
    );
  }, 60_000);

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins).toEqual([
      { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { commit: AFTER_COMMIT, short: AFTER_SHORT },
    ]);
    const afterCommitPins = extractEvidenceAfterCommitPins(readme);
    expect(afterCommitPins).toEqual([
      { commit: AFTER_COMMIT, short: AFTER_SHORT },
    ]);
    const allPins = extractAllEvidenceReproPins(readme);
    expect(allPins).toEqual([
      { kind: 'git-archive', commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { kind: 'git-archive', commit: AFTER_COMMIT, short: AFTER_SHORT },
      { kind: 'after-commit', commit: AFTER_COMMIT, short: AFTER_SHORT },
    ]);
    expect(readme).toContain(
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1876-tetris-before`,
    );
    expect(readme).toContain(
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1876-tetris-after`,
    );
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('--after-commit');
    expect(readme).not.toContain('agent/plan-1876');
    expect(readme).not.toContain('working tree');
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit=${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_SHORT}`);
    // The historical commit stays only as a provenance note in the README.
    expect(readme).toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).toContain(HISTORICAL_AFTER_SHORT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_SHORT);
    for (const text of [
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(PRODUCT_FILE_COUNT),
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
      GAMEPAD_CONTROLS_SHA256,
      GAMEPAD_RUNTIME_SHA256,
    ]) {
      expect(readme, `README documents ${text}`).toContain(text);
    }
    const summary = assertEvidenceReproPinsReachable(allPins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(
      allPins.length,
    );
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    assertREADMEvidenceLinks();
  }, 20_000);

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds both pinned product trees from origin/main and matches the historical After tree',
    () => {
      for (const [lane, commit, expectedTreeSha, expectedViewSha] of [
        [
          'before',
          BEFORE_COMMIT,
          BEFORE_PRODUCT_TREE_SHA256,
          BEFORE_VIEW_SHA256,
        ],
        [
          'after',
          AFTER_COMMIT,
          AFTER_PRODUCT_TREE_SHA256,
          AFTER_VIEW_SHA256,
        ],
      ] as const) {
        const root = extractArchive(commit);
        try {
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} archived product tree`).toBe(
            expectedTreeSha,
          );
          expect(
            Object.keys(tree.files),
            `${lane} archived product file count`,
          ).toHaveLength(PRODUCT_FILE_COUNT);
          expect(
            createHash('sha256')
              .update(
                readFileSync(
                  join(root, 'src/games/tetris/tetris-view.ts'),
                ),
              )
              .digest('hex'),
            `${lane} tetris-view.ts sha256`,
          ).toBe(expectedViewSha);
          for (const [relativePath, expectedSha] of [
            ['src/share/gamepad-controls.ts', GAMEPAD_CONTROLS_SHA256],
            ['src/core/gamepad.ts', GAMEPAD_RUNTIME_SHA256],
          ] as const) {
            expect(
              createHash('sha256')
                .update(readFileSync(join(root, relativePath)))
                .digest('hex'),
              `${lane} ${relativePath} sha256`,
            ).toBe(expectedSha);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }

      if (HISTORICAL_ARCHIVE_AVAILABLE) {
        const root = extractArchive(HISTORICAL_AFTER_COMMIT);
        try {
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, 'historical After archived product tree').toBe(
            AFTER_PRODUCT_TREE_SHA256,
          );
          expect(
            Object.keys(tree.files),
            'historical After archived product file count',
          ).toHaveLength(PRODUCT_FILE_COUNT);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );

  it('keeps every committed PNG at its recorded dimensions, byte count and sha256', () => {
    expect(Object.keys(report.shots)).toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      expect(pngSize(bytes), `${shot.file} dimensions`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      const row = report.shots[`${shot.phase}/${shot.viewport}`];
      expect(row, `report row for ${shot.file}`).toBeDefined();
      if (row !== undefined) {
        expect(row.file).toBe(shot.file);
        expect(row.phase).toBe(shot.phase);
        expect(row.source).toBe(
          `main ${shot.phase === 'before' ? BEFORE_SHORT : AFTER_SHORT}`,
        );
        expect(row.viewport).toBe(shot.viewport);
        expect(row.engine).toBe('Chromium');
        expect(row.browserVersion).toBe(BROWSER_VERSION);
        expect(row.dpr).toBe(1);
        expect(row.theme).toBe('dark');
        expect(row.reducedMotion).toBe('reduce');
        expect(row.locale).toBe('zh-CN');
        expect(row.timezone).toBe('UTC');
        expect(row.png).toEqual({ width: shot.width, height: shot.height });
        expect(row.bytes).toBe(shot.bytes);
        expect(row.sha256).toBe(shot.sha256);
      }
      expect(
        readme,
        `README table row for ${shot.file}`,
      ).toContain(
        `| \`${shot.file}\` | \`${shot.viewport}\` | ${shot.bytes} | \`${shot.sha256}\` |`,
      );
    }
  });
});
