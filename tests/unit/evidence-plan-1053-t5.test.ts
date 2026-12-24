import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Explicit budget for the README reproduction-pin guard: the shared
 * reachability helper runs several synchronous git commands per pin against
 * the complete history, which can exceed the Vitest default on a loaded host.
 * The helper's own child git timeouts are unchanged; this only relaxes how
 * long the case waits.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence/plan-1053-t5');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PATCH_PATH = join(EVIDENCE_DIR, 'after-product.patch');
const PNG_SIGNATURE = '89504e470d0a1a0a';
const BEFORE_COMMIT = 'a8986d5e655649961e290e0fbe4beae8a82d4cf7';
const AFTER_COMMIT = BEFORE_COMMIT;
const AFTER_PATCH = 'evidence/plan-1053-t5/after-product.patch';
const AFTER_PATCH_SHA256 =
  'a78008817cf14ae5cddb769c75348097dabec7c7fedb9c097d5ba32d4b0a5f7e';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1dc29025200546a1b402df939852f2c7ecb4737d4458185c3de5937322c0a809';
const AFTER_PRODUCT_TREE_SHA256 =
  'c0eb021dc8bf8087fe621499796944ffeebb49b206081501da031ea72065d301';
const HISTORICAL_AFTER_COMMIT = 'd7fc72688a79ddf7854a88024cac3820013a2b62';
const HISTORICAL_AFTER_SHORT = 'd7fc7268';
const EXPECTED_FILES = ["README.md", "after-invalid-ghost-1440x1000.png", "after-invalid-ghost-320x640.png", "after-product.patch", "before-invalid-ghost-1440x1000.png", "before-invalid-ghost-320x640.png", "capture-report.json", "capture.mjs"];

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface ReportRow {
  readonly file: string;
  readonly phase: string;
  readonly viewport: { readonly label: string };
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
}

interface CaptureReport {
  readonly beforeCommit: string;
  readonly afterCommit: string;
  readonly afterPatch: string;
  readonly afterPatchSha256: string;
  readonly beforeProductTreeSha256: string;
  readonly afterProductTreeSha256: string;
  readonly rows: readonly ReportRow[];
}

const SHOTS: readonly Shot[] = [
  {
    "file": "before-invalid-ghost-1440x1000.png",
    "phase": "before",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 531927,
    "sha256": "c7c2b3ba75fa3e18e5b65fb51173959375008602cfa7ada425a8d7ef45c8e863"
  },
  {
    "file": "before-invalid-ghost-320x640.png",
    "phase": "before",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 169381,
    "sha256": "5a6c5ffa9ddb1b5918630da23e41d00144fe67d349d05584a11cb1773c7399f2"
  },
  {
    "file": "after-invalid-ghost-1440x1000.png",
    "phase": "after",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 520370,
    "sha256": "a14f174f1630d63a3f763e07b8ab68d34af8ec9afada0a7784ad8be66bee84df"
  },
  {
    "file": "after-invalid-ghost-320x640.png",
    "phase": "after",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 168681,
    "sha256": "0da05acfe97b96716ac5b004be6613a610bffcc1683d10b36c23113a02b982ce"
  }
];

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const script = readFileSync(SCRIPT_PATH, 'utf8');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
function archiveIsLocal(commit: string): boolean {
  if (process.platform === 'win32') return false;
  if (checkEvidenceReproPin(commit, { root: ROOT }).status !== 'reachable') return false;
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

function writeMinimalProductTree(root: string): void {
  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html>\n');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'drifted-tree', private: true, type: 'module' }),
  );
  writeFileSync(join(root, 'package-lock.json'), '{}\n');
  writeFileSync(join(root, 'tsconfig.json'), '{}\n');
  writeFileSync(join(root, 'vite.config.ts'), 'export default {};\n');
  writeFileSync(join(root, 'public/placeholder.txt'), 'drift\n');
  writeFileSync(join(root, 'src/placeholder.ts'), 'export {};\n');
}

function spawnCapture(env: Record<string, string>, timeout = 120_000) {
  return spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...env },
  });
}

describe('evidence/plan-1053-t5 main-reachable evidence guard', () => {
  it('commits only the expected evidence files and the reproducible After patch', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      createHash('sha256').update(readFileSync(PATCH_PATH)).digest('hex'),
    ).toBe(AFTER_PATCH_SHA256);
  });

  it('pins the main-reachable baseline, fixed patched After tree and report provenance', () => {
    expect(report.beforeCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
    expect(report.beforeProductTreeSha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(report.afterProductTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(report.rows).toHaveLength(SHOTS.length);

    expect(script).toContain(`BASELINE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(script).toContain('const AFTER_COMMIT = BASELINE_COMMIT;');
    expect(script).toContain(`AFTER_PATCH = '${AFTER_PATCH}'`);
    expect(script).toContain(AFTER_PATCH_SHA256);
    expect(script).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(script).not.toContain('AFTER_COMMIT_MARKER');
    expect(script).not.toContain('git rev-parse');
    expect(script).not.toContain('buildTree(REPO_ROOT');
    expect(script).toContain('buildTree(afterRoot');

    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(HISTORICAL_AFTER_SHORT);
    expect(readme).toContain('git apply --unidiff-zero --directory=.plan/plan-1053-t5-after');
  });

  it(
    'keeps every README reproduction pin reachable from origin/main',
    () => {
      const pins = extractEvidenceReproPins(readme);
      expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT]);
      expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
      expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
      const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
      expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
      for (const verdict of summary.skipped) {
        expect(verdict.status).toBe('unknown');
      }
    },
    README_PIN_CASE_TIMEOUT_MS,
  );

  it('matches every PNG signature, IHDR size, byte length, sha256 and report row', () => {
    for (const shot of SHOTS) {
      const row = report.rows.find((candidate) => candidate.file === shot.file);
      expect(row, shot.file).toBeDefined();
      expect(row?.phase).toBe(shot.phase);
      expect(row?.viewport.label).toBe(shot.viewport);
      expect(row?.png).toEqual({ width: shot.width, height: shot.height });
      expect(row?.sha256).toBe(shot.sha256);

      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length).toBe(shot.bytes);
      expect(pngSize(bytes)).toEqual({ width: shot.width, height: shot.height });
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);
      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
    }
  });

  it.skipIf(!archiveIsLocal(BEFORE_COMMIT))(
    'rebuilds the pinned Before and patch-reconstructed After product trees',
    () => {
      for (const lane of [
        { name: 'before', patch: false, expected: BEFORE_PRODUCT_TREE_SHA256 },
        { name: 'after', patch: true, expected: AFTER_PRODUCT_TREE_SHA256 },
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1053-t5-${lane.name}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${BEFORE_COMMIT} | tar -x -C ${JSON.stringify(root)}`],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          if (lane.patch) {
            const applied = spawnSync(
              'git',
              ['apply', '--unidiff-zero', PATCH_PATH],
              { cwd: root, encoding: 'utf8', timeout: 60_000, env: GIT_ENV },
            );
            expect(applied.status, applied.stderr).toBe(0);
          }
          expect(computeProductTreeDigest(root).sha256).toBe(lane.expected);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );

  it('runs the fixed-tree digest guards for both lanes before building', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    const beforePrepare = source.indexOf("prepareRoot(beforeRoot, 'before')");
    const afterPrepare = source.indexOf("prepareRoot(afterRoot, 'after')");
    const beforeGuard = source.indexOf("assertFixedTree(beforeRoot, 'before')");
    const afterGuard = source.indexOf("assertFixedTree(afterRoot, 'after')");
    const beforeBuild = source.indexOf('buildTree(beforeRoot');
    const afterBuild = source.indexOf('buildTree(afterRoot');

    expect(beforePrepare).toBeGreaterThanOrEqual(0);
    expect(afterPrepare).toBeGreaterThanOrEqual(0);
    expect(beforeGuard).toBeGreaterThanOrEqual(0);
    expect(afterGuard).toBeGreaterThanOrEqual(0);
    expect(beforeBuild).toBeGreaterThanOrEqual(0);
    expect(afterBuild).toBeGreaterThanOrEqual(0);
    expect(beforePrepare).toBeLessThan(beforeGuard);
    expect(afterPrepare).toBeLessThan(afterGuard);
    expect(beforeGuard).toBeLessThan(beforeBuild);
    expect(afterGuard).toBeLessThan(afterBuild);
    expect(source).toContain(
      'const actual = computeProductTreeDigest(root).sha256;',
    );
    expect(source).toContain('if (actual !== expected) {');
    expect(source).toContain(
      'apply ${AFTER_PATCH} to the ${BASELINE_SHORT} archive.',
    );
  });

  it(
    'refuses to build a drifted Before tree instead of relabelling it',
    () => {
      const beforeRoot = mkdtempSync(join(tmpdir(), 'plan-1053-t5-drift-before-'));
      const afterRoot = mkdtempSync(join(tmpdir(), 'plan-1053-t5-drift-after-'));
      try {
        writeMinimalProductTree(beforeRoot);
        writeMinimalProductTree(afterRoot);
        const result = spawnCapture({ BEFORE_ROOT: beforeRoot, AFTER_ROOT: afterRoot });
        expect(result.status, result.stderr).not.toBe(0);
        expect(result.stderr).toContain(
          `before tree ${beforeRoot} product tree digest`,
        );
        expect(result.stderr).toContain(BEFORE_PRODUCT_TREE_SHA256);
        expect(result.stderr).toContain(
          `re-extract the ${BEFORE_COMMIT.slice(0, 8)} archive.`,
        );
      } finally {
        rmSync(beforeRoot, { recursive: true, force: true });
        rmSync(afterRoot, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it.skipIf(!archiveIsLocal(BEFORE_COMMIT))(
    'refuses to build an unpatched After tree and names the patch command',
    () => {
      const beforeRoot = mkdtempSync(join(tmpdir(), 'plan-1053-t5-valid-before-'));
      const afterRoot = mkdtempSync(join(tmpdir(), 'plan-1053-t5-drift-after-'));
      try {
        const extracted = spawnSync(
          'sh',
          [
            '-c',
            `git archive ${BEFORE_COMMIT} | tar -x -C ${JSON.stringify(beforeRoot)}`,
          ],
          { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
        );
        expect(extracted.status, extracted.stderr).toBe(0);
        writeMinimalProductTree(afterRoot);
        const result = spawnCapture({
          BEFORE_ROOT: beforeRoot,
          AFTER_ROOT: afterRoot,
        });
        expect(result.status, result.stderr).not.toBe(0);
        expect(result.stderr).toContain(
          `after tree ${afterRoot} product tree digest`,
        );
        expect(result.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);
        expect(result.stderr).toContain(
          `apply ${AFTER_PATCH} to the ${BEFORE_COMMIT.slice(0, 8)} archive.`,
        );
      } finally {
        rmSync(beforeRoot, { recursive: true, force: true });
        rmSync(afterRoot, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
