import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  capturePhase,
  runCapture,
} from '../../evidence/plan-1053-t5/capture.mjs';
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
const EXPECTED_FILES = ["README.md", "after-invalid-ghost-1440x1000.png", "after-invalid-ghost-320x640.png", "after-product.patch", "before-invalid-ghost-1440x1000.png", "before-invalid-ghost-320x640.png", "capture-report.json", "capture.d.mts", "capture.mjs"];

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

interface FixtureViewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

const FIXTURE_VIEWPORTS: readonly FixtureViewport[] = [
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
];

/** One complete record shape the capture pipeline hands to `assertRecord`. */
function phaseRecord(
  root: string,
  phase: string,
  viewport: FixtureViewport,
) {
  return {
    name: `${phase}-invalid-ghost-${viewport.label}.png`,
    path: join(root, `${phase}-invalid-ghost-${viewport.label}.png`),
    tempPath: join(root, `${phase}-invalid-ghost-${viewport.label}.png.tmp`),
    phase,
    viewport,
    url: 'http://127.0.0.1:4362/#/games/zhen-sha?debug=1&ghost=not-a-ghost-code',
    state: { ghostNotice: null },
    pageErrors: [],
    png: { width: viewport.width, height: viewport.height },
    sha256: '0'.repeat(64),
  };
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
    expect(script).toContain('build(afterRoot');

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
    const beforePrepare = source.indexOf("prepareTree(beforeRoot, 'before')");
    const afterPrepare = source.indexOf("prepareTree(afterRoot, 'after')");
    const beforeGuard = source.indexOf("assertTree(beforeRoot, 'before')");
    const afterGuard = source.indexOf("assertTree(afterRoot, 'after')");
    const beforeBuild = source.indexOf('build(beforeRoot');
    const afterBuild = source.indexOf('build(afterRoot');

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

  it('removes every .png.tmp from a capturePhase that fails in assertRecord', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1053-t5-phase-cleanup-'));
    try {
      let captures = 0;
      const temps: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport) => {
            captures += 1;
            const record = phaseRecord(temp, phase, viewport);
            writeFileSync(record.tempPath, 'png');
            temps.push(record.tempPath);
            return record;
          },
          assertRecord: () => {
            if (captures === 2) {
              throw assertionFailure;
            }
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'both viewports captured before the assertion failure',
      ).toBe(2);
      expect(temps).toHaveLength(2);
      expect(
        readdirSync(temp),
        'a failed capturePhase must not leave .png.tmp behind',
      ).toEqual([]);
      for (const tempPath of temps) {
        expect(existsSync(tempPath), `leftover temp ${tempPath}`).toBe(false);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('keeps the original assertion failure when capturePhase cleanup throws', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1053-t5-phase-cleanup-error-'));
    const firstTemp = phaseRecord(temp, 'before', FIXTURE_VIEWPORTS[0]!).tempPath;
    const secondTemp = phaseRecord(temp, 'before', FIXTURE_VIEWPORTS[1]!).tempPath;
    try {
      let captures = 0;
      const cleanupAttempts: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      const cleanupFailure = new Error('fixture cleanup unlink failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport) => {
            captures += 1;
            const record = phaseRecord(temp, phase, viewport);
            writeFileSync(record.tempPath, 'png');
            return record;
          },
          assertRecord: () => {
            if (captures === 2) {
              throw assertionFailure;
            }
          },
          unlink: (path: string) => {
            cleanupAttempts.push(path);
            if (path === firstTemp) {
              throw cleanupFailure;
            }
            unlinkSync(path);
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'both viewports captured before the assertion failure',
      ).toBe(2);
      expect(
        cleanupAttempts,
        'every recorded temp path is attempted even after an unlink error',
      ).toEqual([firstTemp, secondTemp]);
      expect(existsSync(firstTemp), 'the failed unlink leaves its temp').toBe(
        true,
      );
      expect(existsSync(secondTemp), 'later temps are still removed').toBe(
        false,
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('cleans only unpublished temps and still tears down when a partial publish fails', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1053-t5-publish-failure-'));
    const beforeRecord = phaseRecord(temp, 'before', FIXTURE_VIEWPORTS[0]!);
    const afterRecordA = phaseRecord(temp, 'after', FIXTURE_VIEWPORTS[0]!);
    const afterRecordB = phaseRecord(temp, 'after', FIXTURE_VIEWPORTS[1]!);
    const beforeTemp = beforeRecord.tempPath;
    const beforePath = beforeRecord.path;
    const afterTempA = afterRecordA.tempPath;
    const afterPathA = afterRecordA.path;
    const afterTempB = afterRecordB.tempPath;
    try {
      writeFileSync(beforeTemp, 'before');
      writeFileSync(afterTempA, 'after-a');
      writeFileSync(afterTempB, 'after-b');
      const renameFailure = new Error('fixture rename failure');
      const cleanupFailure = new Error('fixture cleanup failure');
      const closeFailure = new Error('fixture closeBrowser failure');
      const stopFailure = new Error('fixture stopServer failure');
      const renameCalls: Array<{ readonly from: string; readonly to: string }> =
        [];
      const unlinked: string[] = [];
      const servers: Array<{ readonly root: string }> = [];
      const stopped: unknown[] = [];
      let browserClosed = false;
      let reportWritten = false;

      await expect(
        runCapture({
          repoRoot: temp,
          beforeRoot: join(temp, 'before-root'),
          afterRoot: join(temp, 'after-root'),
          env: { PREVIEW_PORT: '4362' },
          prepareRoot: () => {},
          assertFixedTree: () => {},
          buildTree: () => {},
          startPreview: (root: string) => {
            const server = { root };
            servers.push(server);
            return server;
          },
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw stopFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {
            browserClosed = true;
            throw closeFailure;
          },
          capture: async (_browser, _origin, phase) => {
            if (phase === 'before') {
              return [beforeRecord];
            }
            return [afterRecordA, afterRecordB];
          },
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameCalls.push({ from, to });
            if (from === afterTempA) {
              throw renameFailure;
            }
            renameSync(from, to);
          },
          unlink: (path: string) => {
            unlinked.push(path);
            unlinkSync(path);
            throw cleanupFailure;
          },
          writeFile: () => {
            reportWritten = true;
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(renameFailure);

      expect(renameCalls).toEqual([
        { from: beforeTemp, to: beforePath },
        { from: afterTempA, to: afterPathA },
      ]);
      expect(unlinked, 'only the unpublished temp files are cleaned up').toEqual([
        afterTempA,
        afterTempB,
      ]);
      expect(existsSync(beforePath), 'published evidence stays').toBe(true);
      expect(existsSync(afterTempA), 'unpublished temp A is removed').toBe(false);
      expect(existsSync(afterTempB), 'unpublished temp B is removed').toBe(false);
      expect(
        existsSync(afterPathA),
        'failed rename creates no final file',
      ).toBe(false);
      expect(
        browserClosed,
        'browser closes even though cleanup and later teardown throw',
      ).toBe(true);
      expect(stopped, 'both preview servers are stopped').toContain(servers[0]);
      expect(
        stopped,
        'the after preview server still stops after teardown errors',
      ).toContain(servers[1]);
      expect(
        stopped,
        'teardown still attempts the already-stopped before server',
      ).toContain(null);
      expect(
        reportWritten,
        'the report must not be written after a failed publish',
      ).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('propagates the first teardown failure after a successful publish and still stops later servers', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1053-t5-teardown-failure-'));
    const beforeRecord = phaseRecord(temp, 'before', FIXTURE_VIEWPORTS[0]!);
    const afterRecord = phaseRecord(temp, 'after', FIXTURE_VIEWPORTS[0]!);
    try {
      writeFileSync(beforeRecord.tempPath, 'before');
      writeFileSync(afterRecord.tempPath, 'after');
      const teardownFailure = new Error('fixture stopServer failure');
      const servers: Array<{ readonly root: string }> = [];
      const stopped: unknown[] = [];
      let browserCloseCalls = 0;
      let reportPath = '';
      let reportContents = '';

      await expect(
        runCapture({
          repoRoot: temp,
          beforeRoot: join(temp, 'before-root'),
          afterRoot: join(temp, 'after-root'),
          env: { PREVIEW_PORT: '4362' },
          prepareRoot: () => {},
          assertFixedTree: () => {},
          buildTree: () => {},
          startPreview: (root: string) => {
            const server = { root };
            servers.push(server);
            return server;
          },
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw teardownFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {
            browserCloseCalls += 1;
          },
          capture: async (_browser, _origin, phase) =>
            phase === 'before' ? [beforeRecord] : [afterRecord],
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameSync(from, to);
          },
          unlink: () => {},
          writeFile: (path: string, content: string) => {
            reportPath = path;
            reportContents = content;
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(teardownFailure);

      expect(
        browserCloseCalls,
        'the browser closes before the failing stop',
      ).toBe(1);
      expect(stopped, 'later preview stops still run after a stop error').toEqual([
        servers[0],
        null,
        servers[1],
      ]);
      expect(reportPath, 'the successful run still wrote its report').toBe(
        join(temp, 'evidence', 'plan-1053-t5', 'capture-report.json'),
      );
      const written = JSON.parse(reportContents) as CaptureReport;
      expect(written.beforeCommit).toBe(BEFORE_COMMIT);
      expect(written.rows).toHaveLength(2);
      expect(existsSync(beforeRecord.path), 'published before evidence stays').toBe(
        true,
      );
      expect(existsSync(afterRecord.path), 'published after evidence stays').toBe(
        true,
      );
      expect(
        existsSync(beforeRecord.tempPath),
        'published before temp is gone',
      ).toBe(false);
      expect(
        existsSync(afterRecord.tempPath),
        'published after temp is gone',
      ).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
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

describe('evidence/plan-1053-t5 preview port guard', () => {
  it('rejects an overflowing pair before side effects and accepts 65534', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1053-t5-port-guard-'));
    try {
      const beforeRoot = join(temp, 'before');
      const afterRoot = join(temp, 'after');
      const mkdirCalls: string[] = [];
      const prepared: string[] = [];
      const built: string[] = [];
      const started: Array<{ readonly root: string; readonly port: number }> = [];
      const assertPorts: number[] = [];
      const origins: Array<{ readonly phase: string; readonly origin: string }> =
        [];

      let overflowError: unknown = null;
      try {
        await runCapture({
          repoRoot: temp,
          env: { PREVIEW_PORT: '65535' },
          beforeRoot,
          afterRoot,
          prepareRoot: (root: string, phase: string) => {
            prepared.push(`${phase}:${root}`);
          },
          assertFixedTree: () => {},
          buildTree: (_root: string, label: string) => {
            built.push(label);
          },
          startPreview: (root: string, port: number) => {
            started.push({ root, port });
            return { root };
          },
          stopServer: async () => {},
          assertPort: async (port: number) => {
            assertPorts.push(port);
          },
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {},
          capture: async (_browser: unknown, origin: string, phase: string) => {
            origins.push({ phase, origin });
            return [];
          },
          assertTargets: () => {},
          mkdir: (path: string) => {
            mkdirCalls.push(path);
          },
          rename: () => {},
          unlink: () => {},
          writeFile: () => {},
          log: { log: () => {} },
        });
      } catch (error) {
        overflowError = error;
      }

      expect(
        overflowError,
        'PREVIEW_PORT=65535 必须在任何副作用前抛出',
      ).toBeInstanceOf(Error);
      const message = (overflowError as Error).message;
      expect(message).toContain('PREVIEW_PORT');
      expect(message).toContain('1..65535');
      expect(mkdirCalls, '端口校验必须先于 mkdir').toEqual([]);
      expect(prepared, '端口校验必须先于产品树准备').toEqual([]);
      expect(built, '端口校验必须先于构建').toEqual([]);
      expect(started, '端口校验必须先于预览').toEqual([]);
      expect(assertPorts, '端口校验必须先于端口探测').toEqual([]);
      expect(origins, '端口校验必须先于截图').toEqual([]);

      await runCapture({
        repoRoot: temp,
        env: { PREVIEW_PORT: '65534' },
        beforeRoot,
        afterRoot,
        prepareRoot: () => {},
        assertFixedTree: () => {},
        buildTree: () => {},
        startPreview: (root: string, port: number) => {
          started.push({ root, port });
          return { root };
        },
        stopServer: async () => {},
        assertPort: async (port: number) => {
          assertPorts.push(port);
        },
        waitForPreview: async () => {},
        launchBrowser: async () => ({ fake: true }),
        closeBrowser: async () => {},
        capture: async (_browser: unknown, origin: string, phase: string) => {
          origins.push({ phase, origin });
          return [];
        },
        assertTargets: () => {},
        mkdir: () => {},
        rename: () => {},
        unlink: () => {},
        writeFile: () => {},
        log: { log: () => {} },
      });

      expect(
        assertPorts,
        '65534 必须解析为 65534/65535 配对端口',
      ).toEqual([65534, 65535]);
      expect(started).toEqual([
        { root: beforeRoot, port: 65535 },
        { root: afterRoot, port: 65534 },
      ]);
      expect(origins).toEqual([
        { phase: 'before', origin: 'http://127.0.0.1:65535' },
        { phase: 'after', origin: 'http://127.0.0.1:65534' },
      ]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('derives both ports from parsePreviewPortPair instead of incrementing by hand', () => {
    expect(script).toMatch(
      /const \{\s*port: afterPort,\s*pairedPort: beforePort\s*\} =\s*parsePreviewPortPair\(\s*env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
    );
    expect(script).not.toContain('parsePreviewPort(');
    expect(script).not.toMatch(/afterPort\s*\+\s*1/);
    expect(script).toContain('start(beforeRoot, beforePort)');
    expect(script).toContain('start(afterRoot, afterPort)');
  });
});
